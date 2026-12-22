import { digest } from "@servinexa/contracts";
import type { InvocationJournal } from "../../application/journal.js";
import {
  ControlPlane,
  ControlRejected,
} from "../../application/control-plane.js";
import type { ProductionExtensions } from "../../bootstrap/production.js";
import type { RentTenantConfiguration } from "./configuration.js";
import { EnvironmentSecrets } from "../../infrastructure/http-capabilities.js";
import { OperationRuns } from "../../infrastructure/operation-runs.js";
import { RentTenantAdapter } from "./adapter.js";
import { rentTenantCapabilities } from "./contracts.js";
import { VerifiedOperationAdmissions } from "./verified-admission.js";
import type { LocalRentTenantAdmissions } from "./local-admission.js";

export function legacyRentTenantOperations(
  configuration: RentTenantConfiguration,
): NonNullable<ProductionExtensions["operations"]> {
  return (context) => ({
    operationRuns: createLegacyRentTenantOperationRuns({
      ...context,
      configuration,
    }),
  });
}

export function createLegacyRentTenantOperationRuns(options: {
  control: ControlPlane;
  configuration: RentTenantConfiguration;
  journal: InvocationJournal;
  key: Uint8Array;
  clock: () => number;
  allowLocalFixture?: boolean;
  fixtureCertificate?: string;
  environment?: NodeJS.ProcessEnv;
  localAdmission?: LocalRentTenantAdmissions;
}) {
  const environment = options.environment ?? process.env;
  const connections = structuredClone(options.configuration.connections);
  if (connections.some((item) => item.contract_mode !== "legacy_raw_api"))
    throw new ControlRejected(403, "EXPLICIT_LEGACY_COMPATIBILITY_REQUIRED");
  const catalog = rentTenantCapabilities();
  const secrets = new EnvironmentSecrets(
    connections.map((item) => ({
      tenant: item.tenant_id,
      revision: item.revision,
      reference: item.credential_reference,
      environment: item.credential_environment,
    })),
    environment,
  );
  const registry = new Map(
    connections.map((item) => {
      const local = options.localAdmission;
      if (local && !local.matches(item))
        throw new ControlRejected(403, "LOCAL_TENANT_ADMISSION_SCOPE_REQUIRED");
      const adapter = new RentTenantAdapter({
        connection: item,
        secrets,
        clock: options.clock,
        ...(local?.enrollmentLeaseId
          ? { expectedEnrollmentLeaseId: local.enrollmentLeaseId }
          : {}),
        ...(options.allowLocalFixture ? { allowLocalFixture: true } : {}),
        ...(options.fixtureCertificate
          ? { fixtureCertificate: options.fixtureCertificate }
          : {}),
      });
      const admissions = new VerifiedOperationAdmissions(
        item,
        options.clock,
        environment,
      );
      const value = {
        sensitiveInputs: catalog
          .filter((capability) => capability.id === "rent.tenant.enroll")
          .map((capability) => ({
            capability_digest: digest(capability),
            fields: ["invitation_code"],
          })),
        readOnly: !["enrollment", "fixture_enrollment"].includes(
          item.access_mode ?? "read_only",
        ),
        allowDevelopmentAdmission:
          !!local ||
          (item.egress.local_fixture === true &&
            options.allowLocalFixture === true &&
            process.env.NODE_ENV === "test"),
        operations: catalog.map((capability) => ({
          capability,
          permission: "rent.tenant",
          revision: item.revision,
          prepare: async (
            inputs: Parameters<RentTenantAdapter["prepare"]>[1],
            admission: { subject: string },
            signal: AbortSignal,
            invocation: { invocation_id: string; conversation_id: string },
          ) => {
            const prepared = await adapter.prepare(
              capability.id,
              inputs,
              admission.subject,
              signal,
            );
            await local?.authorize(
              capability.id,
              inputs,
              admission.subject,
              invocation,
            );
            return prepared;
          },
        })),
        admission: local
          ? local.verify.bind(local)
          : admissions.verify.bind(admissions),
        isCredential: (value: string) =>
          [item.credential_environment, item.subject_key_environment].some(
            (name) => {
              const secret = environment[name];
              return !!secret && (value === secret || (secret.length >= 8 && value.includes(secret)));
            },
          ) || local?.isSensitive(value) === true,
      };
      return [
        JSON.stringify([item.tenant_id, item.application_id]),
        { item, value },
      ] as const;
    }),
  );
  return new OperationRuns({
    ...options,
    isConnectionCredential: (value, tenant, app) =>
      registry.get(JSON.stringify([tenant, app]))?.value.isCredential(value) === true,
    registry: (tenant, app) => {
      const found = registry.get(JSON.stringify([tenant, app]));
      if (!found) return undefined;
      const now = options.clock();
      if (now < found.item.approved_at || now >= found.item.expires_at)
        throw new ControlRejected(403, "RENT_TENANT_APPROVAL_EXPIRED");
      let credential: string;
      try {
        credential = secrets.resolve(
          tenant,
          found.item.revision,
          found.item.credential_reference,
        );
      } catch {
        throw new ControlRejected(503, "SCOPED_RENT_CREDENTIAL_REQUIRED");
      }
      if (options.localAdmission?.isSensitive(credential))
        throw new ControlRejected(503, "INDEPENDENT_LOCAL_ACCESS_KEY_REQUIRED");
      if (
        environment[found.item.subject_key_environment] === credential ||
        environment[found.item.subject_key_environment] ===
          Buffer.from(options.key).toString("hex")
      )
        throw new ControlRejected(503, "INDEPENDENT_SUBJECT_KEY_REQUIRED");
      return found.value;
    },
  });
}
