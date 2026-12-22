import { ControlRejected } from "../application/control-plane.js";
import { secretReferences } from "../application/connectors.js";
import { EnvironmentSecrets } from "../infrastructure/http-capabilities.js";
import { VerifiedOperationAdmissions } from "../infrastructure/verified-operation-admission.js";
import { httpOperationsConfiguration } from "../config/http-operations.js";
import type { HttpOperationsConfiguration } from "../config/http-operations.js";
import { createHttpOperationRuns } from "./http-operations.js";
import type { ApprovedManagedHttpOperations } from "./managed-http-operations.js";

export function createConfiguredHttpOperations(
  options: Pick<
    Parameters<typeof createHttpOperationRuns>[0],
    "control" | "journal" | "key" | "clock"
  > & {
    configuration: HttpOperationsConfiguration;
    environment?: NodeJS.ProcessEnv;
    managed?: ApprovedManagedHttpOperations;
  },
) {
  const configuration = httpOperationsConfiguration(options.configuration);
  const environment = options.environment ?? process.env;
  const environmentSecrets = new EnvironmentSecrets(
    configuration.secret_references,
    environment,
  );
  const secrets = {
    resolve(tenant: string, revision: string, reference: string) {
      if (options.managed) {
        try { return options.managed.secrets.resolve(tenant, revision, reference); }
        catch { /* Environment-backed references retain their existing scope. */ }
      }
      return environmentSecrets.resolve(tenant, revision, reference);
    },
  };
  if (configuration.managed_revisions?.length && !options.managed)
    throw new ControlRejected(422, "MANAGED_CONNECTION_APPROVAL_REQUIRED");
  const admission = new Map(
    configuration.connections.map((connection) => [
      JSON.stringify([connection.tenant_id, connection.application_id]),
      new VerifiedOperationAdmissions(
        connection.admission,
        options.clock,
        environment,
      ),
    ]),
  );
  return createHttpOperationRuns({
    ...options,
    ...(options.managed ? {unavailableScopes: options.managed.staleApprovals} : {}),
    connections: configuration.connections.filter((connection) =>
      !options.managed?.staleApprovals.has(JSON.stringify([connection.tenant_id, connection.application_id])),
    ).map((connection) => {
      const scope = JSON.stringify([connection.tenant_id, connection.application_id]);
      return {
        ...connection,
        bindings: options.managed?.bindings.get(scope) ?? connection.bindings,
        ...(options.managed?.revisions.get(scope) ? {
          tenant_revisions: options.managed.revisions.get(scope)!,
        } : {}),
      };
    }),
    secrets,
    admission(proof, scope) {
      const verifier = admission.get(
        JSON.stringify([scope.tenant_id, scope.application_id]),
      );
      if (!verifier)
        throw new ControlRejected(403, "VERIFIED_ADMISSION_REQUIRED");
      return verifier.verify(proof, scope);
    },
    isCredential: (value, scope) => {
      const connection = configuration.connections.find((item) =>
        item.tenant_id === scope.tenant_id && item.application_id === scope.application_id);
      if (!connection) return false;
      const secretNames = [
        connection.admission.subject_key_environment,
        ...configuration.secret_references.filter((reference) =>
          reference.tenant === connection.tenant_id && reference.revision === connection.revision,
        ).map((reference) => reference.environment),
      ];
      return options.managed?.isCredential(value, scope.tenant_id, scope.application_id) === true || secretNames.some(
        (name) =>
          !!environment[name] &&
          (value === environment[name] ||
            (environment[name]!.length >= 8 &&
              value.includes(environment[name]!))),
      );
    },
    checkAvailability(connection) {
      const source = configuration.connections.find(
        (item) =>
          item.tenant_id === connection.tenant_id &&
          item.application_id === connection.application_id,
      )!;
      try {
        if (
          environment[source.admission.subject_key_environment] ===
          Buffer.from(options.key).toString("hex")
        )
          throw new Error("Independent secrets required");
        for (const binding of connection.bindings)
          for (const reference of new Set([
            ...secretReferences(binding.connector),
            ...(binding.request_proof
              ? [binding.request_proof.private_key_reference]
              : []),
          ])) {
            const credential = secrets.resolve(
              connection.tenant_id,
              connection.revision,
              reference,
            );
            if (
              credential ===
                environment[source.admission.subject_key_environment] ||
              credential === Buffer.from(options.key).toString("hex")
            )
              throw new Error("Independent secrets required");
          }
      } catch {
        throw new ControlRejected(503, "SCOPED_OPERATION_CREDENTIAL_REQUIRED");
      }
    },
  });
}
