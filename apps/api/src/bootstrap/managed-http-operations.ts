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
} from "../application/managed-connections.js";
import type { HttpOperationsConfiguration } from "../config/http-operations.js";
import { ManagedConnectionCredentials } from "../infrastructure/managed-connection-credentials.js";
import { parseConnector } from "../application/connectors.js";
import type {
  HttpIntegration,
  SecretProvider,
} from "../infrastructure/http-capabilities.js";
import { createConfiguredHttpOperations } from "./configured-http-operations.js";
import type { OperationRuns } from "../infrastructure/operation-runs.js";

export interface ApprovedManagedHttpOperations {
  bindings: Map<string, HttpIntegration[]>;
  revisions: Map<string, Record<string, string>>;
  secrets: SecretProvider;
  isCredential(value: string): boolean;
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
    },
    async initialize() {
      current = createConfiguredHttpOperations({
        ...options,
        managed: await approvedManagedHttpOperations(
          options.control,
          options.configuration,
        ),
      });
    },
  };
}

export async function approvedManagedHttpOperations(
  control: ControlPlane,
  configuration: HttpOperationsConfiguration,
): Promise<ApprovedManagedHttpOperations> {
  const cipher = new ManagedConnectionCredentials(
    control.options.validationKey,
  );
  const bindings = new Map<string, HttpIntegration[]>();
  const revisions = new Map<string, Record<string, string>>();
  const secrets = new Map<string, string>();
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
    await control.options.repository.workspace(
      current.tenant_id,
      current.application_id,
      (workspace) => {
        if (workspace.app.status !== "active" || workspace.app.offboarding)
          fail();
        const record = workspace.integrations.find(
          (item) =>
            item.id === approval.integration_id && item.mode === "managed",
        );
        if (!record) fail();
        const saved = record!;
        const document = managedConnectionDocument(saved);
        const capability = parseCapability(parseJson(saved.capability));
        const capabilityDigest = digest(capability);
        if (
          document.capability_digest !== capabilityDigest ||
          !current.capabilities.some(
            (item) => digest(item) === capabilityDigest,
          ) ||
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
        );
        // Pins, approval, proofs, context injection and result contracts stay operator-owned.
        if (new URL(settings.base_url).origin !== existing!.egress.origin)
          fail();
        const credentialReference = (slot: "secret" | "username") => {
          const credential = document.credentials[slot];
          if (!credential) return null;
          const reference =
            "CONNECTOR_MANAGED_" +
            saved.id.toUpperCase() +
            "_" +
            slot.toUpperCase();
          if ("reference" in credential) {
            const rebound = configuration.secret_references.find(
              (item) =>
                item.tenant === current.tenant_id &&
                item.revision === current.revision &&
                item.reference === credential.reference,
            );
            if (!rebound) fail();
            return credential.reference;
          }
          secrets.set(
            key(current.tenant_id, current.revision, reference),
            cipher.open(
              current.tenant_id,
              current.application_id,
              applicationEnvironment(workspace.app),
              saved.id,
              slot,
              credential.sealed,
            ),
          );
          return reference;
        };
        const replacement: HttpIntegration = {
          ...existing!,
          connector: parseConnector({
            ...existing!.connector,
            name: settings.name,
            base_url: settings.base_url,
            auth_type: settings.auth_type,
            auth_header: settings.auth_header,
            auth_location: settings.auth_location,
            auth_secret:
              settings.auth_type === "none"
                ? null
                : credentialReference("secret"),
            auth_username_secret:
              settings.auth_type === "basic"
                ? credentialReference("username")
                : null,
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
      },
    );
  }
  return {
    bindings,
    revisions,
    secrets: {
      resolve(tenant, revision, reference) {
        const value = secrets.get(key(tenant, revision, reference));
        if (value === undefined)
          throw new Error("Managed credential unavailable");
        return value;
      },
    },
    isCredential: (value) =>
      [...secrets.values()].some(
        (credential) => credential.length >= 8 && value.includes(credential),
      ),
  };
}
