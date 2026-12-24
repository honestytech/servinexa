import {
  constants,
  openSync,
  fstatSync,
  readSync,
  closeSync,
  realpathSync,
} from "node:fs";
import { isAbsolute } from "node:path";
import { parseJson, type CommercialMarketScope } from "@servinexa/contracts";
import type { HttpIntegration } from "../infrastructure/http-capabilities.js";
import { EgressPolicy } from "../infrastructure/http-egress.js";
import type { CapabilityGrant } from "../application/authorization.js";
import { commercialMarketScope } from "./commercial-policy.js";

export interface NativeUssdCredentialSource {
  tenant_id: string;
  application_id: string;
  provider_connection_id: string;
  provider_revision: number;
  service_key: string;
}
export interface NativeUssdGateway extends NativeUssdCredentialSource {
  id: string;
  operator_id: string;
  approval_ref: string;
  approved_at: number;
  expires_at: number;
}
interface NativeUssdPublicationConnection {
  verified_phone_format?: "international_digits";
  market_id: string;
  eligibility: CommercialMarketScope;
  tenant_id: string;
  application_id: string;
  binding_id: string;
  version_id: string;
  fingerprint: string;
  approval_ref: string;
  approved_at: number;
  expires_at: number;
  service_key: string;
  integrations: HttpIntegration[];
  grants: CapabilityGrant[];
  secrets: { revision: string; reference: string; environment: string }[];
}
export interface CustomerOwnedUssdConnection extends NativeUssdPublicationConnection {
  gateway_id?: never;
  provider_connection_id: string;
  provider_revision: number;
}
export type NativeUssdConnection =
  | CustomerOwnedUssdConnection
  | (NativeUssdPublicationConnection & {
      gateway_id: string;
      provider_connection_id?: never;
      provider_revision?: never;
    });
export interface NativeUssdConfiguration {
  schema_version: 1 | 2;
  connections: NativeUssdConnection[];
  gateways?: NativeUssdGateway[];
}
const invalid = () => new Error("Invalid protected native USSD configuration");
const identifier = (value: unknown) =>
  typeof value === "string" &&
  /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$(?![\s\S])/.test(value);
const durableId = (value: unknown) =>
  typeof value === "string" && /^[a-f0-9]{32}$(?![\s\S])/.test(value);
const serviceKey = (value: unknown) =>
  typeof value === "string" && /^[0-9]{1,16}$(?![\s\S])/.test(value);
const providerRevision = (value: unknown) =>
  typeof value === "number" &&
  Number.isSafeInteger(value) &&
  value >= 1 &&
  value < 2147483647;
const approvedScope = (value: {
  approval_ref: string;
  approved_at: number;
  expires_at: number;
}) =>
  typeof value.approval_ref === "string" &&
  /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,199}$(?![\s\S])/.test(value.approval_ref) &&
  Number.isFinite(value.approved_at) &&
  value.approved_at >= 0 &&
  Number.isFinite(value.expires_at) &&
  value.expires_at > value.approved_at &&
  value.expires_at - value.approved_at <= 30 * 86400;
export function nativeUssdConfiguration(
  source: unknown,
): NativeUssdConfiguration {
  if (!source || typeof source !== "object" || Array.isArray(source))
    throw invalid();
  const root = source as Record<string, unknown>;
  if (
    ![1, 2].includes(root.schema_version as number) ||
    Object.keys(root).length !== (root.schema_version === 1 ? 2 : 3) ||
    (root.schema_version === 2 &&
      (!Array.isArray(root.gateways) || root.gateways.length > 20)) ||
    !Array.isArray(root.connections) ||
    root.connections.length > 20
  )
    throw invalid();
  const gateways = new Map<string, NativeUssdGateway>();
  const gatewayCredentials = new Set<string>();
  const gatewayKeys = [
    "id",
    "operator_id",
    "tenant_id",
    "application_id",
    "provider_connection_id",
    "provider_revision",
    "service_key",
    "approval_ref",
    "approved_at",
    "expires_at",
  ];
  for (const raw of (root.gateways ?? []) as unknown[]) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw invalid();
    const gateway = raw as NativeUssdGateway;
    const credentialScope = JSON.stringify([
      gateway.tenant_id,
      gateway.application_id,
      gateway.provider_connection_id,
    ]);
    if (
      Object.keys(gateway).length !== gatewayKeys.length ||
      gatewayKeys.some((key) => !Object.hasOwn(gateway, key)) ||
      !identifier(gateway.id) ||
      !identifier(gateway.operator_id) ||
      typeof gateway.tenant_id !== "string" ||
      !/^[A-Za-z0-9_-]{1,64}$(?![\s\S])/.test(gateway.tenant_id) ||
      !durableId(gateway.application_id) ||
      !durableId(gateway.provider_connection_id) ||
      !providerRevision(gateway.provider_revision) ||
      !serviceKey(gateway.service_key) ||
      !approvedScope(gateway) ||
      gateways.has(gateway.id) ||
      gatewayCredentials.has(credentialScope)
    )
      throw invalid();
    gateways.set(gateway.id, gateway);
    gatewayCredentials.add(credentialScope);
  }
  const keys = [
    "market_id",
    "eligibility",
    "tenant_id",
    "application_id",
    "binding_id",
    "version_id",
    "fingerprint",
    "approval_ref",
    "approved_at",
    "expires_at",
    "service_key",
    "integrations",
    "grants",
    "secrets",
  ];
  const services = new Set<string>();
  const channels = new Set<string>();
  const bindings = new Set<string>();
  for (const raw of root.connections) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw invalid();
    const item = raw as NativeUssdConnection;
    const channel = JSON.stringify([item.tenant_id, item.application_id, item.service_key]);
    const managed = Object.hasOwn(item, "gateway_id");
    const authenticationKeys = managed
      ? ["gateway_id"]
      : ["provider_connection_id", "provider_revision"];
    const route = managed
      ? JSON.stringify(["gateway", item.gateway_id, item.service_key])
      : JSON.stringify([
          "customer",
          item.tenant_id,
          item.provider_connection_id,
          item.service_key,
        ]);
    if (
      Object.keys(item).length !== keys.length + authenticationKeys.length +
        (Object.hasOwn(item, "verified_phone_format") ? 1 : 0) ||
      (Object.hasOwn(item, "verified_phone_format") &&
        item.verified_phone_format !== "international_digits") ||
      [...keys, ...authenticationKeys].some(
        (key) => !Object.hasOwn(item, key),
      ) ||
      ![item.market_id, item.tenant_id].every(identifier) ||
      ![item.application_id, item.binding_id, item.version_id].every(
        durableId,
      ) ||
      !/^[a-f0-9]{64}$(?![\s\S])/.test(item.fingerprint) ||
      !serviceKey(item.service_key) ||
      !approvedScope(item) ||
      (managed
        ? root.schema_version !== 2 ||
          !identifier(item.gateway_id) ||
          !gateways.has(item.gateway_id!)
        : !durableId(item.provider_connection_id) ||
          !providerRevision(item.provider_revision)) ||
      !Array.isArray(item.integrations) ||
      item.integrations.length > 64 ||
      !Array.isArray(item.grants) ||
      item.grants.length > 64 ||
      !Array.isArray(item.secrets) ||
      item.secrets.length > 64 ||
      services.has(route) ||
      channels.has(channel) ||
      bindings.has(item.binding_id)
    )
      throw invalid();
    services.add(route);
    channels.add(channel);
    bindings.add(item.binding_id);
    const eligibility = commercialMarketScope(item.eligibility);
    if (
      eligibility.channel !== "ussd" ||
      eligibility.provider !== "ussd_xmlrpc" ||
      eligibility.runtime_placement !== "managed_gcp"
    )
      throw invalid();
    for (const grant of item.grants) {
      if (
        !grant ||
        Object.keys(grant).some(
          (key) =>
            ![
              "capability_id",
              "version",
              "permission",
              "risks",
              "resource_field",
              "resource_ids",
            ].includes(key),
        ) ||
        ![grant.capability_id, grant.version, grant.permission].every(
          (value) =>
            typeof value === "string" &&
            /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$(?![\s\S])/.test(value),
        ) ||
        !Array.isArray(grant.risks) ||
        !grant.risks.length ||
        grant.risks.length > 4 ||
        grant.risks.some(
          (value) => !["R0", "R1", "R2", "R3"].includes(value),
        ) ||
        ((grant.resource_field !== undefined ||
          grant.resource_ids !== undefined) &&
          (typeof grant.resource_field !== "string" ||
            !/^[A-Za-z0-9_.-]{1,64}$(?![\s\S])/.test(grant.resource_field) ||
            !Array.isArray(grant.resource_ids) ||
            !grant.resource_ids.length ||
            grant.resource_ids.length > 1000 ||
            grant.resource_ids.some(
              (value) =>
                typeof value !== "string" || !value || value.length > 256,
            )))
      )
        throw invalid();
    }
    for (const integration of item.integrations) {
      if (
        integration.tenant_id !== item.tenant_id ||
        integration.egress?.local_fixture ||
        (Object.values(integration.context_headers ?? {}).includes("verified_phone") &&
          item.verified_phone_format !== "international_digits")
      )
        throw invalid();
      new EgressPolicy(integration.egress);
    }
    const references = new Set<string>();
    for (const secret of item.secrets) {
      if (
        !secret ||
        Object.keys(secret).length !== 3 ||
        ![secret.revision, secret.reference].every(
          (value) =>
            typeof value === "string" &&
            /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$(?![\s\S])/.test(value),
        ) ||
        !/^[A-Z][A-Z0-9_]{0,127}$(?![\s\S])/.test(secret.environment) ||
        references.has(JSON.stringify([secret.revision, secret.reference]))
      )
        throw invalid();
      references.add(JSON.stringify([secret.revision, secret.reference]));
    }
  }
  return structuredClone(root) as unknown as NativeUssdConfiguration;
}
export function nativeUssd(
  env: NodeJS.ProcessEnv,
): NativeUssdConfiguration | undefined {
  const mode = env.SERVINEXA_NATIVE_USSD ?? "disabled";
  if (mode === "disabled") return undefined;
  const path = env.SERVINEXA_NATIVE_USSD_CONFIG_FILE;
  if (
    mode !== "xmlrpc" ||
    env.SERVINEXA_NATIVE_USSD_APPROVED !== env.DEPLOY_ID ||
    !env.DEPLOY_ID ||
    !path ||
    !isAbsolute(path) ||
    realpathSync(path) !== path
  )
    throw invalid();
  const fd = openSync(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = fstatSync(fd);
    if (
      !stat.isFile() ||
      stat.uid !== process.getuid?.() ||
      stat.nlink !== 1 ||
      (stat.mode & 0o177) !== 0 ||
      !(stat.mode & 0o400) ||
      stat.size < 1 ||
      stat.size > 256 * 1024
    )
      throw invalid();
    const bytes = Buffer.alloc(stat.size + 1);
    const length = readSync(fd, bytes, 0, bytes.length, 0);
    const current = fstatSync(fd);
    if (
      length !== stat.size ||
      current.size !== stat.size ||
      current.mtimeMs !== stat.mtimeMs ||
      current.ctimeMs !== stat.ctimeMs
    )
      throw invalid();
    const text = bytes.subarray(0, length);
    return nativeUssdConfiguration(
      parseJson(new TextDecoder("utf-8", { fatal: true }).decode(text)),
    );
  } finally {
    closeSync(fd);
  }
}
