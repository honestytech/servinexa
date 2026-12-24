import { cloneJson, parseJson } from "@servinexa/contracts";
import { parseConnector } from "../application/connectors.js";
import type { HttpOperationConnection } from "../bootstrap/http-operations.js";
import type { VerifiedAdmissionConfiguration } from "../infrastructure/verified-operation-admission.js";
import { readProtectedText } from "./protected-json.js";

export interface HttpOperationsConfiguration {
  schema_version: 1;
  managed_revisions?: {
    tenant_id: string;
    application_id: string;
    integration_id: string;
  }[];
  connections: (HttpOperationConnection & {
    admission: VerifiedAdmissionConfiguration;
  })[];
  secret_references: {
    tenant: string;
    revision: string;
    reference: string;
    environment: string;
  }[];
}

export function httpOperationsConfiguration(
  source: unknown,
): HttpOperationsConfiguration {
  const fail = (): never => {
    throw new Error("Invalid protected HTTP operations configuration");
  };
  if (!source || typeof source !== "object" || Array.isArray(source))
    return fail();
  const config = source as HttpOperationsConfiguration;
  if (
    Object.keys(config).some((key) => !["connections", "schema_version", "secret_references", "managed_revisions"].includes(key)) ||
    config.schema_version !== 1 ||
    !Array.isArray(config.connections) ||
    !config.connections.length ||
    config.connections.length > 32 ||
    !Array.isArray(config.secret_references) ||
    config.secret_references.length > 128
  )
    return fail();
  if (config.managed_revisions !== undefined && (
    !Array.isArray(config.managed_revisions) || config.managed_revisions.length > 64 ||
    config.managed_revisions.some((item) =>
      !item || typeof item !== "object" ||
      Object.keys(item).sort().join(",") !== "application_id,integration_id,tenant_id" ||
      !/^[a-f0-9]{32}$/.test(item.integration_id) ||
      !config.connections.some((connection) =>
        connection.tenant_id === item.tenant_id && connection.application_id === item.application_id,
      ),
    ) ||
    new Set(config.managed_revisions.map((item) => item.integration_id)).size !== config.managed_revisions.length
  )) return fail();
  for (const connection of config.connections) {
    if (
      !connection ||
      typeof connection !== "object" ||
      Array.isArray(connection) ||
      Object.keys(connection).some(
        (key) =>
          ![
            "tenant_id",
            "application_id",
            "revision",
            "permission",
            "approved_at",
            "expires_at",
            "read_only",
            "capabilities",
            "bindings",
            "admission",
          ].includes(key),
      ) ||
      !connection.admission ||
      typeof connection.admission !== "object" ||
      typeof connection.tenant_id !== "string" ||
      typeof connection.application_id !== "string" ||
      typeof connection.revision !== "string" ||
      typeof connection.permission !== "string" ||
      typeof connection.approved_at !== "number" ||
      typeof connection.expires_at !== "number" ||
      (connection.read_only !== undefined &&
        typeof connection.read_only !== "boolean") ||
      connection.admission.tenant_id !== connection.tenant_id ||
      connection.admission.application_id !== connection.application_id ||
      connection.admission.permission !== connection.permission ||
      !Array.isArray(connection.capabilities) ||
      !Array.isArray(connection.bindings)
    )
      return fail();
  }
  const environments = new Map<string, string>();
  for (const reference of config.secret_references) {
    if (
      !reference ||
      typeof reference !== "object" ||
      Array.isArray(reference) ||
      Object.keys(reference).sort().join(",") !==
        "environment,reference,revision,tenant" ||
      !/^SERVINEXA_OPERATION_SECRET_[A-Z0-9_]{1,100}$(?![\s\S])/.test(
        reference.environment,
      ) ||
      config.connections.some((connection) =>
        [
          connection.admission.subject_key_environment,
          connection.admission.admission_public_key_environment,
        ].includes(reference.environment),
      ) ||
      !/^CONNECTOR_[A-Z0-9_]{1,100}$(?![\s\S])/.test(reference.reference) ||
      !config.connections.some(
        (connection) =>
          connection.tenant_id === reference.tenant &&
          connection.revision === reference.revision,
      ) ||
      (environments.has(reference.environment) &&
        environments.get(reference.environment) !== reference.tenant)
    )
      return fail();
    environments.set(reference.environment, reference.tenant);
  }
  const result = cloneJson(config);
  for (const connection of result.connections)
    for (const binding of connection.bindings)
      binding.connector = parseConnector(binding.connector);
  return result;
}
export function loadHttpOperationsConfiguration(
  env: NodeJS.ProcessEnv,
): HttpOperationsConfiguration | undefined {
  const path = env.SERVINEXA_HTTP_OPERATIONS_CONFIG_FILE;
  return path === undefined
    ? undefined
    : httpOperationsConfiguration(parseJson(readProtectedText(path)));
}
