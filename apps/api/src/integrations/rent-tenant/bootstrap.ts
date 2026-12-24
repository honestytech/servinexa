import { createHttpOperationRuns } from "../../bootstrap/http-operations.js";
import { canonicalJson } from "@servinexa/contracts";
import { ControlRejected } from "../../application/control-plane.js";
import {
  EnvironmentSecrets,
  type HttpIntegration,
} from "../../infrastructure/http-capabilities.js";
import type { ProductionExtensions } from "../../bootstrap/production.js";
import type { RentTenantConfiguration } from "./configuration.js";
import { rentTenantCapabilities } from "./contracts.js";
import { VerifiedOperationAdmissions } from "./verified-admission.js";
import type { LocalRentTenantAdmissions } from "./local-admission.js";

type Options = Omit<
  Parameters<typeof createHttpOperationRuns>[0],
  "connections" | "secrets" | "admission" | "isCredential" | "beforeDispatch"
> & {
  configuration: RentTenantConfiguration;
  bindings: readonly HttpIntegration[];
  environment?: NodeJS.ProcessEnv;
  localAdmission?: LocalRentTenantAdmissions;
};

export function rentTenantOperations(
  configuration: RentTenantConfiguration,
  bindings: readonly HttpIntegration[],
): NonNullable<ProductionExtensions["operations"]> {
  return (context) => ({
    operationRuns: createRentTenantOperationRuns({
      ...context,
      configuration,
      bindings,
    }),
  });
}

export function createRentTenantOperationRuns(options: Options) {
  const environment = options.environment ?? process.env;
  const connections = structuredClone(options.configuration.connections);
  if (
    connections.some(
      (connection) => connection.contract_mode === "legacy_raw_api",
    )
  )
    throw new ControlRejected(403, "NATIVE_OPERATION_BINDINGS_REQUIRED");
  for (const binding of options.bindings) {
    const connection = connections.find(
      (item) =>
        item.tenant_id === binding.tenant_id &&
        item.revision === binding.integration_revision,
    );
    if (
      !connection ||
      (binding.capability_id === "rent.tenant.support" &&
        connection.support_enabled !== true) ||
      binding.connector.auth_type !== "bearer" ||
      binding.connector.auth_secret !== connection.credential_reference ||
      binding.context_headers?.["x-rent-tenant-subject"] !== "subject" ||
      !binding.request_proof ||
      binding.request_proof.header !== "x-rent-tenant-admission" ||
      binding.request_proof.issuer !== connection.tenant_issuer ||
      !binding.request_proof.claims?.client_id ||
      !Object.keys(binding.failure_response ?? {}).length ||
      (binding.capability_id === "rent.tenant.enroll" &&
        !binding.sensitive_inputs?.includes("invitation_code")) ||
      binding.connector.timeout_seconds * 1000 >
        (connection.timeout_ms ?? 5000) ||
      canonicalJson(binding.egress) !== canonicalJson(connection.egress) ||
      new URL(binding.connector.base_url).origin !==
        new URL(connection.egress.origin).origin
    )
      throw new ControlRejected(403, "OPERATION_DESTINATION_SCOPE_REQUIRED");
  }
  const secrets = new EnvironmentSecrets(
    [
      ...connections.map((item) => ({
        tenant: item.tenant_id,
        revision: item.revision,
        reference: item.credential_reference,
        environment: item.credential_environment,
      })),
      ...(options.configuration.secret_references ?? []),
    ],
    environment,
  );
  const admissions = new Map(
    connections.map((item) => [
      JSON.stringify([item.tenant_id, item.application_id]),
      new VerifiedOperationAdmissions(item, options.clock, environment),
    ]),
  );
  if (
    options.localAdmission &&
    (connections.length !== 1 ||
      !options.localAdmission.matches(connections[0]!))
  )
    throw new ControlRejected(403, "LOCAL_TENANT_ADMISSION_SCOPE_REQUIRED");
  return createHttpOperationRuns({
    ...options,
    secrets,
    checkAvailability(connection) {
      const item = connections.find(
        (candidate) =>
          candidate.tenant_id === connection.tenant_id &&
          candidate.application_id === connection.application_id,
      )!;
      let credential: string;
      const signingKeys: string[] = [];
      try {
        credential = secrets.resolve(
          item.tenant_id,
          item.revision,
          item.credential_reference,
        );
        for (const binding of options.bindings.filter(
          (binding) =>
            binding.tenant_id === item.tenant_id &&
            binding.integration_revision === item.revision,
        )) {
          if (binding.request_proof)
            signingKeys.push(
              secrets.resolve(
                item.tenant_id,
                item.revision,
                binding.request_proof.private_key_reference,
              ),
            );
        }
      } catch {
        throw new ControlRejected(503, "SCOPED_RENT_CREDENTIAL_REQUIRED");
      }
      if (options.localAdmission?.isSensitive(credential))
        throw new ControlRejected(503, "INDEPENDENT_LOCAL_ACCESS_KEY_REQUIRED");
      if (
        signingKeys.some(
          (key) =>
            key === credential ||
            key === environment[item.subject_key_environment] ||
            key === Buffer.from(options.key).toString("hex") ||
            options.localAdmission?.isSensitive(key),
        )
      )
        throw new ControlRejected(
          503,
          "INDEPENDENT_REQUEST_SIGNING_KEY_REQUIRED",
        );
      if (
        environment[item.subject_key_environment] === credential ||
        environment[item.subject_key_environment] ===
          Buffer.from(options.key).toString("hex")
      )
        throw new ControlRejected(503, "INDEPENDENT_SUBJECT_KEY_REQUIRED");
    },
    allowDevelopmentAdmission:
      !!options.localAdmission ||
      (options.allowDevelopmentAdmission === true &&
        process.env.NODE_ENV === "test"),
    connections: connections.map((item) => ({
      tenant_id: item.tenant_id,
      application_id: item.application_id,
      revision: item.revision,
      permission: "rent.tenant",
      approved_at: item.approved_at,
      expires_at: item.expires_at,
      read_only: !["enrollment", "fixture_enrollment"].includes(
        item.access_mode ?? "read_only",
      ),
      capabilities: rentTenantCapabilities(item),
      bindings: options.bindings.filter(
        (binding) =>
          binding.tenant_id === item.tenant_id &&
          binding.integration_revision === item.revision,
      ),
    })),
    admission(proof, scope) {
      const admission =
        options.localAdmission ??
        admissions.get(JSON.stringify([scope.tenant_id, scope.application_id]));
      if (!admission)
        throw new ControlRejected(403, "VERIFIED_TENANT_ADMISSION_REQUIRED");
      return admission.verify(proof, scope);
    },
    isCredential: (value, scope) => {
      const connection = connections.find((item) =>
        item.tenant_id === scope.tenant_id && item.application_id === scope.application_id);
      if (!connection) return false;
      const names = [
        connection.credential_environment,
        connection.subject_key_environment,
        ...(options.configuration.secret_references ?? []).filter((reference) =>
          reference.tenant === connection.tenant_id && reference.revision === connection.revision,
        ).map((reference) => reference.environment),
      ];
      return options.localAdmission?.isSensitive(value) === true || names.some((name) =>
        !!environment[name] &&
        (value === environment[name] ||
          (environment[name]!.length >= 8 && value.includes(environment[name]!))),
      );
    },
    beforeDispatch: async (request, admission, scope) => {
      await options.localAdmission?.authorize(
        request.capability.id,
        request.inputs,
        admission.subject,
        {
          invocation_id: request.invocation_id,
          conversation_id: scope.conversation_id,
        },
      );
    },
  });
}
