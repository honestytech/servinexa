import { digest } from "@servinexa/contracts";
import { parseConnector } from "../../application/connectors.js";
import type { HttpIntegration } from "../../infrastructure/http-capabilities.js";
import {
  EgressPolicy,
  type EgressConfiguration,
} from "../../infrastructure/http-egress.js";
import { rentTenantCapabilities } from "./contracts.js";

export interface RentTenantPhoneBindingConfiguration {
  schema_version: 1;
  profile: "verified_phone";
  tenant_id: string;
  application_id: string;
  revision: string;
  client_id: string;
  landlord_reference: string;
  tenant_issuer: string;
  credential_scope: "tenants:access";
  credential_reference: string;
  approval_ref: string;
  approved_at: number;
  expires_at: number;
  egress: EgressConfiguration;
  timeout_ms?: number;
  support_enabled?: boolean;
}

const invalid = (): never => {
  throw new Error("Invalid protected tenant phone binding configuration");
};
const id = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$(?![\s\S])/.test(value);

/**
 * Optional, explicitly approved phone profile; never converts signed configs.
 * The caller must enforce this scope at its verified-admission boundary.
 */
export function rentTenantPhoneBindings(
  source: unknown,
  now: number,
  allowFixture = false,
): HttpIntegration[] {
  if (!source || typeof source !== "object" || Array.isArray(source))
    return invalid();
  const configuration = source as RentTenantPhoneBindingConfiguration;
  const required = [
    "schema_version",
    "profile",
    "tenant_id",
    "application_id",
    "revision",
    "client_id",
    "landlord_reference",
    "tenant_issuer",
    "credential_scope",
    "credential_reference",
    "approval_ref",
    "approved_at",
    "expires_at",
    "egress",
  ];
  if (
    required.some((key) => !Object.hasOwn(configuration, key)) ||
    Object.keys(configuration).some(
      (key) =>
        !required.includes(key) &&
        !["timeout_ms", "support_enabled"].includes(key),
    ) ||
    configuration.schema_version !== 1 ||
    configuration.profile !== "verified_phone" ||
    !id(configuration.tenant_id) ||
    typeof configuration.application_id !== "string" ||
    !/^[a-f0-9]{32}$(?![\s\S])/.test(configuration.application_id) ||
    !id(configuration.revision) ||
    !configuration.revision.startsWith(configuration.application_id + ".") ||
    !id(configuration.client_id) ||
    !id(configuration.landlord_reference) ||
    typeof configuration.tenant_issuer !== "string" ||
    !/^[a-z0-9_-]{1,64}$(?![\s\S])/.test(configuration.tenant_issuer) ||
    configuration.credential_scope !== "tenants:access" ||
    typeof configuration.credential_reference !== "string" ||
    !/^CONNECTOR_[A-Z0-9_]{1,100}$(?![\s\S])/.test(
      configuration.credential_reference,
    ) ||
    !id(configuration.approval_ref) ||
    !Number.isFinite(now) ||
    now < 0 ||
    !Number.isSafeInteger(configuration.approved_at) ||
    !Number.isSafeInteger(configuration.expires_at) ||
    configuration.approved_at < 0 ||
    configuration.approved_at > now ||
    configuration.expires_at <= now ||
    configuration.expires_at <= configuration.approved_at ||
    configuration.expires_at - configuration.approved_at > 30 * 86400 ||
    (configuration.support_enabled !== undefined &&
      typeof configuration.support_enabled !== "boolean") ||
    (configuration.timeout_ms !== undefined &&
      (!Number.isSafeInteger(configuration.timeout_ms) ||
        configuration.timeout_ms < 100 ||
        configuration.timeout_ms > 5000))
  )
    return invalid();
  const egress = configuration.egress;
  if (
    !egress ||
    typeof egress !== "object" ||
    Array.isArray(egress) ||
    Object.keys(egress).some(
      (key) => !["origin", "addresses", "local_fixture"].includes(key),
    ) ||
    typeof egress.origin !== "string" ||
    (egress.local_fixture !== undefined &&
      typeof egress.local_fixture !== "boolean") ||
    (egress.local_fixture && !(allowFixture && process.env.NODE_ENV === "test"))
  )
    return invalid();
  const policy = new EgressPolicy(egress);
  if (new URL(policy.origin).origin !== policy.origin) return invalid();
  return rentTenantCapabilities(configuration).map((capability) => {
    const enrollment = capability.id === "rent.tenant.enroll";
    const errors: Record<string, string[]> = {
      "400": ["INVALID_REQUEST", "INVALID_CURSOR"],
      "401": ["UNAUTHORIZED", "TENANT_ADMISSION_REQUIRED"],
      "403": ["FORBIDDEN", "TENANT_TRANSPORT_REQUIRED"],
      "404": ["NOT_FOUND"],
      "409": enrollment
        ? ["CONFIRMATION_REQUIRED", "ENROLLMENT_CANCELLED"]
        : ["LEASE_NOT_ACTIVE"],
      "413": ["INVALID_REQUEST"],
      "415": ["INVALID_REQUEST"],
    };
    return {
      tenant_id: configuration.tenant_id,
      capability_id: capability.id,
      version: capability.contract_version,
      integration_revision: configuration.revision,
      capability_digest: digest(capability),
      connector: parseConnector({
        name: "Rent tenant phone",
        base_url: policy.origin,
        auth_type: "bearer",
        auth_secret: configuration.credential_reference,
        headers: {
          "Content-Type": "application/json",
          "X-Rent-Operation-Version": "1.0",
          "X-Rent-Contract-Version": capability.contract_version,
        },
        timeout_seconds: (configuration.timeout_ms ?? 5000) / 1000,
      }),
      egress: {
        origin: policy.origin,
        addresses: [...policy.addresses],
        ...(policy.local_fixture ? { local_fixture: true } : {}),
      },
      transport: {
        method: "POST",
        path: `/api/v1/tenant/operations/${capability.id.split(".").at(-1)!}`,
        ...(enrollment ? {} : { read_only: true as const }),
      },
      context_headers: {
        "x-rent-tenant-subject": "verified_phone",
        ...(enrollment
          ? { "x-rent-tenant-confirmation": "confirmation" as const }
          : {}),
      },
      body_parameters: Object.fromEntries(
        Object.keys(capability.inputs.properties).map((name) => [name, name]),
      ),
      output_parameters: Object.fromEntries(
        Object.keys(capability.outputs.properties).map((name) => [
          name,
          "/" + name,
        ]),
      ),
      success_statuses: [200],
      success_contract:
        "Rent manifest 1.1: HTTP 200 JSON root is the exact capability output.",
      definitive_failure_statuses: Object.keys(errors).map(Number),
      ...(capability.id === "rent.tenant.support"
        ? {
            failure_codes: {
              "401": "FORBIDDEN",
              "403": "FORBIDDEN",
              "404": "FORBIDDEN",
            },
          }
        : {}),
      failure_response: Object.fromEntries(
        Object.entries(errors).map(([status, codes]) => [
          status,
          {
            "/error/code": codes,
            ...(enrollment
              ? { "/error/outcome": "not_applied", "/cleared_code": "" }
              : {}),
          },
        ]),
      ),
      failure_contract:
        "Only the expected rent-service error envelope is definitive; uncertain enrollment must be reconciled through rental discovery, never automatically retried.",
      provider_idempotency: false,
      sensitive_inputs: enrollment ? ["invitation_code"] : [],
      request_limit: 16384,
      response_limit: 65536,
    };
  });
}
