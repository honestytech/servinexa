import {
  canonicalJson,
  compileOpenApi,
  digest,
  parseCapability,
  readOpenApi,
  type JsonObject,
} from "@servinexa/contracts";
import {
  ControlRejected,
  type IntegrationValidator,
} from "../application/control-plane.js";
import {
  HttpCapabilityExecutor,
  type HttpIntegration,
} from "./http-capabilities.js";
import { ConnectorError } from "../application/connectors.js";

export class DisabledHttpConfiguration implements IntegrationValidator {
  constructor(private readonly resultKey: Uint8Array) {}
  validate(source: unknown, configuration: unknown) {
    const capability = parseCapability(source);
    if (
      configuration === null ||
      typeof configuration !== "object" ||
      Array.isArray(configuration)
    )
      throw new ControlRejected(422, "INVALID_HTTP_CONFIGURATION");
    const value = configuration as JsonObject;
    const evidence = value.openapi as JsonObject | undefined;
    if (
      !evidence ||
      typeof evidence.document !== "string" ||
      typeof evidence.operation !== "string"
    )
      throw new ControlRejected(422, "OPENAPI_REQUIRED");
    try {
      const source = readOpenApi(evidence.document);
      const operation = source.operations.find(
        (item) => item.key === evidence.operation,
      );
      if (
        !operation ||
        Object.keys(evidence).some(
          (key) => !["document", "operation"].includes(key),
        )
      )
        throw new Error("Invalid operation");
      const imported = compileOpenApi(source, operation);
      const expected = imported.capability;
      const authored = source.resolve(
        source.resolve(
          (source.specification.paths as Record<string, unknown>)[
            operation.path
          ],
        )[operation.method.toLowerCase()],
      );
      if (
        capability.execution.kind !== "http" ||
        expected.execution.kind !== "http" ||
        capability.id !== expected.id ||
        capability.contract_version !== expected.contract_version ||
        capability.execution.method !== expected.execution.method ||
        capability.execution.path !== expected.execution.path ||
        ((authored["x-servinexa-request-editor"] === true ||
          Object.keys(imported.connection.headers ?? {}).length > 0 ||
          imported.connection.xmlRoot !== undefined) &&
          capability.execution.integration_revision !==
            expected.execution.integration_revision) ||
        canonicalJson(capability.inputs, false) !==
          canonicalJson(expected.inputs, false) ||
        canonicalJson(capability.outputs, false) !==
          canonicalJson(expected.outputs, false) ||
        (expected.policy.effect === "write" &&
          capability.policy.effect !== "write") ||
        capability.policy.risk < expected.policy.risk ||
        (expected.policy.confirmation_required &&
          !capability.policy.confirmation_required)
      )
        throw new Error("Contract mismatch");
      const connector = value.connector as JsonObject | undefined;
      if (
        !connector ||
        (connector.auth_type ?? "none") !== imported.connection.auth ||
        (imported.connection.auth === "api_key" &&
          connector.auth_header !== imported.connection.header)
      )
        throw new Error("Authentication mismatch");
      if (
        imported.connection.headers &&
        canonicalJson(connector.headers ?? {}) !==
          canonicalJson(imported.connection.headers)
      )
        throw new Error("Header mismatch");
      if ((value.xml_root ?? "") !== (imported.connection.xmlRoot ?? ""))
        throw new Error("Body format mismatch");
      for (const location of ["path", "query", "body"]) {
        const fields = (value[`${location}_parameters`] ?? {}) as JsonObject;
        if (
          typeof fields !== "object" ||
          Array.isArray(fields) ||
          Object.entries(fields).some(
            ([field, target]) =>
              !Object.hasOwn(imported.connection.locations, field) ||
              imported.connection.locations[field] !== location ||
              target !== field,
          ) ||
          capability.inputs.required.some(
            (field) =>
              imported.connection.locations[field] === location &&
              !Object.hasOwn(fields, field),
          )
        )
          throw new Error("Request mapping mismatch");
      }
      const outputs = (value.output_parameters ?? {}) as JsonObject;
      if (
        !outputs ||
        typeof outputs !== "object" ||
        Array.isArray(outputs) ||
        Object.entries(outputs).some(
          ([field, pointer]) =>
            !Object.hasOwn(capability.outputs.properties, field) ||
            pointer !== "/" + field.replaceAll("~", "~0").replaceAll("/", "~1"),
        ) ||
        capability.outputs.required.some(
          (field) => !Object.hasOwn(outputs, field),
        )
      )
        throw new Error("Response mapping mismatch");
      if (
        canonicalJson(value.success_statuses, false) !==
        canonicalJson(imported.connection.successStatuses, false)
      )
        throw new Error("Response status mismatch");
    } catch {
      throw new ControlRejected(422, "INVALID_OPENAPI_CONTRACT");
    }
    const allowed = new Set([
      "connector",
      "egress",
      "success_contract",
      "path_parameters",
      "query_parameters",
      "body_parameters",
      "xml_root",
      "output_parameters",
      "success_statuses",
      "definitive_failure_statuses",
      "failure_contract",
      "provider_idempotency",
      "idempotency_contract",
      "request_limit",
      "response_limit",
      "openapi",
      "sandbox_origin",
    ]);
    if (Object.keys(value).some((key) => !allowed.has(key)))
      throw new ControlRejected(422, "TRUSTED_CONFIGURATION_FIELD");
    if ((value.egress as JsonObject | undefined)?.local_fixture === true)
      throw new ControlRejected(422, "FIXTURE_EGRESS_FORBIDDEN");
    // Reuse the real registry validator, but never resolve a secret, approve governance or open a connection.
    try {
      new HttpCapabilityExecutor({
        capabilities: [capability],
        resultKey: this.resultKey,
        enableNonproduction: false,
        secrets: {
          resolve: () => {
            throw new Error("Production secrets disabled");
          },
        },
        integrations: [
          {
            ...value,
            tenant_id: "configuration.only",
            capability_id: capability.id,
            version: capability.contract_version,
            integration_revision:
              capability.execution.kind === "http"
                ? capability.execution.integration_revision
                : "",
            capability_digest: digest(capability),
          } as unknown as HttpIntegration,
        ],
      });
    } catch (error) {
      if (error instanceof ConnectorError)
        throw new ControlRejected(422, "INVALID_HTTP_CONFIGURATION");
      throw error;
    }
  }
}
