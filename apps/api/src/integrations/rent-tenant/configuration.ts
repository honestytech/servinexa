import {
  readProtectedJson as readProtectedRentJson,
  readProtectedText as readProtectedRentText,
} from "../../config/protected-json.js";
export { readProtectedRentJson, readProtectedRentText };
import { EgressPolicy } from "../../infrastructure/http-egress.js";
import type { RentTenantConnection } from "./adapter.js";

export interface RentTenantIntegration extends RentTenantConnection {
  support_enabled?: boolean;
  contract_mode?: "native_http" | "legacy_raw_api";
  landlord_reference: string;
  tenant_issuer: string;
  credential_scope: "tenants:access";
  credential_environment: string;
  admission_issuer: string;
  admission_audience: string;
  admission_public_key_environment: string;
  subject_key_environment: string;
  channels: ("ussd" | "whatsapp" | "webchat")[];
}
export interface RentTenantConfiguration {
  schema_version: 1;
  connections: RentTenantIntegration[];
  secret_references?: {
    tenant: string;
    revision: string;
    reference: string;
    environment: string;
  }[];
}
const invalid = (): never => {
  throw new Error("Invalid protected tenant operation configuration");
};
const id = (v: unknown) =>
  typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(v);
const environment = (v: unknown) =>
  typeof v === "string" && /^[A-Z][A-Z0-9_]{0,127}$/.test(v);
export function rentTenantConfiguration(
  source: unknown,
  now: number,
  allowFixture = false,
): RentTenantConfiguration {
  if (!Number.isFinite(now) || now < 0) return invalid();
  if (!source || typeof source !== "object" || Array.isArray(source))
    return invalid();
  const root = source as RentTenantConfiguration;
  if (
    Object.keys(root).some(
      (key) =>
        !["connections", "schema_version", "secret_references"].includes(key),
    ) ||
    root.schema_version !== 1 ||
    !Array.isArray(root.connections) ||
    root.connections.length > 32
  )
    return invalid();
  const seen = new Set<string>();
  const credentials = new Set<string>();
  const landlords = new Map<string, string>();
  const fields = [
    "tenant_id",
    "application_id",
    "revision",
    "egress",
    "credential_reference",
    "approval_ref",
    "approved_at",
    "expires_at",
    "landlord_reference",
    "tenant_issuer",
    "credential_scope",
    "credential_environment",
    "admission_issuer",
    "admission_audience",
    "admission_public_key_environment",
    "subject_key_environment",
    "channels",
  ];
  for (const item of root.connections) {
    if (
      !item ||
      typeof item !== "object" ||
      Object.keys(item).some(
        (key) =>
          !fields.includes(key) &&
          !["timeout_ms", "access_mode", "contract_mode", "support_enabled"].includes(key),
      ) ||
      fields.some((key) => !Object.hasOwn(item, key)) ||
      !id(item.tenant_id) ||
      !/^[a-f0-9]{32}$/.test(item.application_id) ||
      !id(item.landlord_reference) ||
      typeof item.tenant_issuer !== "string" ||
      !/^[a-z0-9_-]{1,64}$/.test(item.tenant_issuer) ||
      !id(item.revision) ||
      !item.revision.startsWith(item.application_id + ".") ||
      !/^CONNECTOR_[A-Z0-9_]{1,100}$/.test(item.credential_reference) ||
      item.credential_scope !== "tenants:access" ||
      ![
        item.credential_environment,
        item.admission_public_key_environment,
        item.subject_key_environment,
      ].every(environment) ||
      new Set([
        item.credential_environment,
        item.admission_public_key_environment,
        item.subject_key_environment,
      ]).size !== 3 ||
      !/^https:\/\/[^/?#@\s\\]+$/.test(item.admission_issuer) ||
      item.admission_audience !== "servinexa.rent.tenant" ||
      !Array.isArray(item.channels) ||
      !item.channels.length ||
      item.channels.length > 3 ||
      new Set(item.channels).size !== item.channels.length ||
      item.channels.some(
        (channel) => !["ussd", "whatsapp", "webchat"].includes(channel),
      ) ||
      !id(item.approval_ref) ||
      !Number.isSafeInteger(item.approved_at) ||
      !Number.isSafeInteger(item.expires_at) ||
      item.approved_at < 0 ||
      item.expires_at <= item.approved_at ||
      item.expires_at - item.approved_at > 30 * 86400 ||
      (item.timeout_ms !== undefined &&
        (!Number.isSafeInteger(item.timeout_ms) ||
          item.timeout_ms < 100 ||
          item.timeout_ms > 5000)) ||
      (item.contract_mode !== undefined &&
        !["native_http", "legacy_raw_api"].includes(item.contract_mode)) ||
      (item.support_enabled !== undefined &&
        typeof item.support_enabled !== "boolean") ||
      (item.support_enabled === true &&
        item.contract_mode === "legacy_raw_api") ||
      (item.access_mode !== undefined &&
        !["read_only", "enrollment", "fixture_enrollment"].includes(
          item.access_mode,
        )) ||
      (item.access_mode === "fixture_enrollment" &&
        !(
          item.egress?.local_fixture &&
          allowFixture &&
          process.env.NODE_ENV === "test"
        )) ||
      (item.egress?.local_fixture &&
        (!allowFixture || process.env.NODE_ENV !== "test"))
    )
      return invalid();
    new EgressPolicy(item.egress);
    const scope = JSON.stringify([item.tenant_id, item.application_id]);
    if (seen.has(scope)) return invalid();
    if (credentials.has(item.credential_environment)) return invalid();
    const landlordTenant = landlords.get(item.landlord_reference);
    if (landlordTenant !== undefined && landlordTenant !== item.tenant_id)
      return invalid();
    seen.add(scope);
    credentials.add(item.credential_environment);
    landlords.set(item.landlord_reference, item.tenant_id);
  }
  if (root.secret_references !== undefined) {
    const environments = new Set<string>();
    const references = new Set<string>();
    if (
      !Array.isArray(root.secret_references) ||
      root.secret_references.length > 32
    )
      return invalid();
    for (const reference of root.secret_references) {
      if (
        !reference ||
        typeof reference !== "object" ||
        Object.keys(reference).sort().join(",") !==
          "environment,reference,revision,tenant" ||
        !/^CONNECTOR_[A-Z0-9_]{1,100}$/.test(reference.reference) ||
        !/^SERVINEXA_OPERATION_SECRET_[A-Z0-9_]{1,100}$/.test(
          reference.environment,
        ) ||
        root.connections.some((item) =>
          [
            item.credential_environment,
            item.subject_key_environment,
            item.admission_public_key_environment,
          ].includes(reference.environment),
        ) ||
        environments.has(reference.environment) ||
        references.has(
          JSON.stringify([
            reference.tenant,
            reference.revision,
            reference.reference,
          ]),
        ) ||
        root.connections.some(
          (item) =>
            item.tenant_id === reference.tenant &&
            item.revision === reference.revision &&
            item.credential_reference === reference.reference,
        ) ||
        !root.connections.some(
          (item) =>
            item.tenant_id === reference.tenant &&
            item.revision === reference.revision,
        )
      )
        return invalid();
      environments.add(reference.environment);
      references.add(
        JSON.stringify([
          reference.tenant,
          reference.revision,
          reference.reference,
        ]),
      );
    }
  }
  return structuredClone(root);
}
export function loadRentTenantConfiguration(
  env: NodeJS.ProcessEnv,
  now: number,
): RentTenantConfiguration | undefined {
  const path = env.SERVINEXA_RENT_TENANT_CONFIG_FILE;
  if (path === undefined) return undefined;
  return rentTenantConfiguration(readProtectedRentJson(path), now);
}
