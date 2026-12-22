import {
  applicationEnvironment,
  digest,
  parseCapability,
  parseJson,
} from "@servinexa/contracts";
import { ControlPlane, ControlRejected } from "../application/control-plane.js";
import {
  managedConnectionDocument,
  validateManagedConnection,
  validateManagedCredential,
} from "../application/managed-connections.js";
import type { HttpOperationsConfiguration } from "../config/http-operations.js";
import { ManagedConnectionCredentials } from "../infrastructure/managed-connection-credentials.js";
import { parseConnector } from "../application/connectors.js";
import {
  EnvironmentSecrets,
  type HttpIntegration,
  type SecretProvider,
} from "../infrastructure/http-capabilities.js";
import { createConfiguredHttpOperations } from "./configured-http-operations.js";
import type { OperationRuns } from "../infrastructure/operation-runs.js";

export interface ApprovedManagedHttpOperations {
  bindings: Map<string, HttpIntegration[]>;
  revisions: Map<string, Record<string, string>>;
  staleApprovals: Map<string, "MANAGED_CONNECTION_APPROVAL_STALE">;
  secrets: SecretProvider;
  isCredential(value: string, tenant: string, app: string): boolean;
}
const scopeKey = (tenant: string, app: string) => JSON.stringify([tenant, app]);

export function deferredManagedHttpOperations(
  options: Parameters<typeof createConfiguredHttpOperations>[0],
) {
  let current: OperationRuns | undefined;
  const ready = () => {
    if (!current)
      throw new ControlRejected(503, "MANAGED_CONNECTION_APPROVAL_REQUIRED");
    return current;
  };
  return {
    operationRuns: {
      run: (...args: Parameters<OperationRuns["run"]>) => ready().run(...args),
      policy: (...args: Parameters<OperationRuns["policy"]>) =>
        ready().policy(...args),
      connectionConfiguration: (
        ...args: Parameters<
          NonNullable<OperationRuns["connectionConfiguration"]>
        >
      ) => ready().connectionConfiguration?.(...args),
      isConnectionCredential: (
        ...args: Parameters<NonNullable<OperationRuns["isConnectionCredential"]>>
      ) => ready().isConnectionCredential?.(...args) ?? false,
    },
    async initialize() {
      current = createConfiguredHttpOperations({
        ...options,
        managed: await approvedManagedHttpOperations(
          options.control,
          options.configuration,
          options.environment,
        ),
      });
    },
  };
}

export async function approvedManagedHttpOperations(
  control: ControlPlane,
  configuration: HttpOperationsConfiguration,
  environment: NodeJS.ProcessEnv = process.env,
): Promise<ApprovedManagedHttpOperations> {
  const cipher = new ManagedConnectionCredentials(
    control.options.validationKey,
  );
  const bindings = new Map<string, HttpIntegration[]>();
  const revisions = new Map<string, Record<string, string>>();
  const staleApprovals = new Map<string, "MANAGED_CONNECTION_APPROVAL_STALE">();
  const secrets = new Map<string, string>();
  const scopedCredentials = new Map<string, Set<string>>();
  const references = new EnvironmentSecrets(
    configuration.secret_references,
    environment,
  );
  const key = (tenant: string, revision: string, reference: string) =>
    JSON.stringify([tenant, revision, reference]);
  const fail = (): never => {
    throw new ControlRejected(422, "MANAGED_CONNECTION_APPROVAL_INVALID");
  };
  for (const approval of configuration.managed_revisions ?? []) {
    const connection = configuration.connections.find(
      (item) =>
        item.tenant_id === approval.tenant_id &&
        item.application_id === approval.application_id,
    );
    if (!connection) fail();
    const current = connection!;
    const scope = scopeKey(current.tenant_id, current.application_id);
    const app = await control.options.repository.application(
      current.tenant_id,
      current.application_id,
    );
    if (!app || app.status !== "active" || app.offboarding) {
      staleApprovals.set(scope, "MANAGED_CONNECTION_APPROVAL_STALE");
      bindings.delete(scope);
      revisions.delete(scope);
      continue;
    }
    const record = await control.options.repository.managedRevision?.(
      current.tenant_id,
      current.application_id,
      approval.integration_id,
    );
    if (!record) fail();
    const saved = record!;
    const document = managedConnectionDocument(saved);
    const capability = parseCapability(parseJson(saved.capability));
    const capabilityDigest = digest(capability);
    if (
      document.capability_digest !== capabilityDigest ||
      !current.capabilities.some((item) => digest(item) === capabilityDigest) ||
      document.registered_revision === current.revision ||
      revisions.get(scope)?.[capabilityDigest]
    )
      fail();
    const existing = (bindings.get(scope) ?? [...current.bindings]).find(
      (item) =>
        item.capability_id === capability.id &&
        item.version === capability.contract_version &&
        item.capability_digest === capabilityDigest,
    );
    if (!existing) fail();
    const settings = validateManagedConnection(
      capability,
      document.configuration,
      existing!.transport?.read_only === true,
      {
        connectorHeaderNames: [...Object.keys(existing!.connector.headers), ...Object.keys(existing!.connector.header_secrets)],
        contextHeaderNames: Object.keys(existing!.context_headers ?? {}),
        ...(existing!.request_proof ? {requestProofHeader: existing!.request_proof.header} : {}),
      },
      existing!.xml_root ?? "",
    );
    // Pins, approval, proofs, context injection and result contracts stay operator-owned.
    if (
      new URL(settings.base_url).origin !==
      new URL(existing!.egress.origin).origin
    )
      fail();
    const credentialReference = async (slot: "secret" | "username") => {
      const credential = document.credentials[slot];
      if (!credential) return fail();
      const reference =
        "CONNECTOR_MANAGED_" +
        saved.id.toUpperCase() +
        "_" +
        slot.toUpperCase();
      let value: string;
      if ("reference" in credential) {
        const rebound = configuration.secret_references.find(
          (item) =>
            item.tenant === current.tenant_id &&
            item.revision === current.revision &&
            item.reference === credential.reference,
        );
        if (!rebound) fail();
        try {
          value = references.resolve(
            current.tenant_id,
            current.revision,
            credential.reference,
          );
        } catch {
          return fail();
        }
      } else {
        value = cipher.open(
          current.tenant_id,
          current.application_id,
          applicationEnvironment(app),
          saved.id,
          slot,
          credential.sealed,
        );
      }
      validateManagedCredential(settings.auth_type, slot, value);
      const privateValues = scopedCredentials.get(scope) ?? new Set<string>();
      privateValues.add(value);
      scopedCredentials.set(scope, privateValues);
      if ("reference" in credential) return credential.reference;
      secrets.set(key(current.tenant_id, current.revision, reference), value);
      return reference;
    };
    const secret =
      settings.auth_type === "none"
        ? null
        : await credentialReference("secret");
    const username =
      settings.auth_type === "basic"
        ? await credentialReference("username")
        : null;
    const replacement: HttpIntegration = {
      ...existing!,
      connector: parseConnector({
        ...existing!.connector,
        name: settings.name,
        base_url: settings.base_url,
        auth_type: settings.auth_type,
        auth_header: settings.auth_header,
        auth_location: settings.auth_location,
        auth_secret: secret,
        auth_username_secret: username,
        timeout_seconds: settings.timeout_seconds,
      }),
      transport: {
        method: settings.method,
        path: settings.path,
        ...(settings.method === "POST" &&
        existing!.transport?.read_only === true
          ? { read_only: true as const }
          : {}),
      },
      path_parameters: settings.path_parameters,
      query_parameters: settings.query_parameters,
      body_parameters: settings.body_parameters,
      output_parameters: settings.output_parameters,
    };
    bindings.set(
      scope,
      (bindings.get(scope) ?? [...current.bindings]).map((item) =>
        item === existing ? replacement : item,
      ),
    );
    revisions.set(scope, {
      ...revisions.get(scope),
      [capabilityDigest]: saved.id,
    });
  }
  return {
    bindings,
    revisions,
    staleApprovals,
    secrets: {
      resolve(tenant, revision, reference) {
        const value = secrets.get(key(tenant, revision, reference));
        if (value === undefined)
          throw new Error("Managed credential unavailable");
        return value;
      },
    },
    isCredential: (value, tenant, app) =>
      [...(scopedCredentials.get(scopeKey(tenant, app)) ?? [])].some(
        (credential) =>
          value === credential ||
          (credential.length >= 8 && value.includes(credential)),
      ),
  };
}
