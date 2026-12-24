import {
  constants,
  openSync,
  fstatSync,
  readSync,
  closeSync,
  realpathSync,
} from "node:fs";
import { isAbsolute } from "node:path";
import { parseJson } from "@servinexa/contracts";
import type { CustomerOwnedUssdConnection } from "./native-ussd.js";
import { commercialMarketScope } from "./commercial-policy.js";
import { EgressPolicy } from "../infrastructure/http-egress.js";
import { metaCommerceConfiguration, type MetaCommerceConfiguration } from "../application/meta-commerce.js";
import { maxMenuPrivacyFields, maxMenuPrivacyPolicies, type MenuSensitiveInput } from "../application/channel-menu-authority.js";

export interface MetaWorkflowConnection extends Omit<
  CustomerOwnedUssdConnection,
  "service_key"
> {
  app_id: string;
  waba_id: string;
  phone_number_id: string;
  graph_version: "v25.0" | "v27.0";
  graph_addresses: string[];
  locale: "en" | "fr";
  commerce?: MetaCommerceConfiguration;
  privacy_inputs?: MenuSensitiveInput[];
}
export interface MetaWorkflowConfiguration {
  schema_version: 1;
  connections: MetaWorkflowConnection[];
}
const invalid = () =>
  new Error("Invalid protected Meta workflow configuration");
const identifier = (value: unknown) =>
  typeof value === "string" &&
  /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$(?![\s\S])/.test(value);

export function metaWorkflowConfiguration(
  source: unknown,
): MetaWorkflowConfiguration {
  if (!source || typeof source !== "object" || Array.isArray(source))
    throw invalid();
  const root = source as Record<string, unknown>;
  if (
    Object.keys(root).length !== 2 ||
    root.schema_version !== 1 ||
    !Array.isArray(root.connections) ||
    root.connections.length > 20
  )
    throw invalid();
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
    "provider_connection_id",
    "provider_revision",
    "integrations",
    "grants",
    "secrets",
    "app_id",
    "waba_id",
    "phone_number_id",
    "graph_version",
    "graph_addresses",
    "locale",
  ];
  const bindings = new Set<string>();
  const phones = new Set<string>();
  const providers = new Set<string>();
  for (const raw of root.connections) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw invalid();
    const item = raw as MetaWorkflowConnection;
    if (
      Object.keys(item).some((key) => ![...keys, "commerce", "privacy_inputs"].includes(key)) ||
      keys.some((key) => !Object.hasOwn(item, key)) ||
      ![item.market_id, item.tenant_id].every(identifier) ||
      ![
        item.application_id,
        item.binding_id,
        item.version_id,
        item.provider_connection_id,
      ].every(
        (value) =>
          typeof value === "string" && /^[a-f0-9]{32}$(?![\s\S])/.test(value),
      ) ||
      typeof item.fingerprint !== "string" ||
      !/^[a-f0-9]{64}$(?![\s\S])/.test(item.fingerprint) ||
      ![item.app_id, item.waba_id, item.phone_number_id].every(
        (value) =>
          typeof value === "string" &&
          /^[1-9][0-9]{0,31}$(?![\s\S])/.test(value),
      ) ||
      !["v25.0", "v27.0"].includes(item.graph_version) ||
      !Array.isArray(item.graph_addresses) ||
      new Set(item.graph_addresses).size !== item.graph_addresses.length ||
      !["en", "fr"].includes(item.locale) ||
      typeof item.approval_ref !== "string" ||
      !/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,199}$(?![\s\S])/.test(
        item.approval_ref,
      ) ||
      !Number.isFinite(item.approved_at) ||
      item.approved_at < 0 ||
      !Number.isFinite(item.expires_at) ||
      item.expires_at <= item.approved_at ||
      item.expires_at - item.approved_at > 30 * 86400 ||
      !Number.isSafeInteger(item.provider_revision) ||
      item.provider_revision < 1 ||
      item.provider_revision >= 2147483647 ||
      !Array.isArray(item.integrations) ||
      item.integrations.length > 64 ||
      !Array.isArray(item.grants) ||
      item.grants.length > 64 ||
      !Array.isArray(item.secrets) ||
      item.secrets.length > 64 ||
      (item.privacy_inputs !== undefined && (!Array.isArray(item.privacy_inputs) ||
        item.privacy_inputs.length > maxMenuPrivacyPolicies ||
        item.privacy_inputs.reduce((total, input) => total + (Array.isArray(input?.fields) ? input.fields.length : 0), 0) > maxMenuPrivacyFields ||
        item.privacy_inputs.some(input =>
          !input || typeof input !== "object" || Array.isArray(input) ||
          Object.keys(input).some(key => !["capability_digest", "publication_digest", "fields"].includes(key)) ||
          ("capability_digest" in input) === ("publication_digest" in input) ||
          typeof ("capability_digest" in input ? input.capability_digest : input.publication_digest) !== "string" ||
          !/^[a-f0-9]{64}$(?![\s\S])/.test("capability_digest" in input
            ? input.capability_digest : input.publication_digest) ||
          !Array.isArray(input.fields) || input.fields.length > maxMenuPrivacyFields ||
          new Set(input.fields).size !== input.fields.length ||
          input.fields.some(field => typeof field !== "string" || !field.length || field.length > 256)))) ||
      bindings.has(item.binding_id) ||
      providers.has(item.provider_connection_id) ||
      phones.has(item.phone_number_id)
    )
      throw invalid();
    bindings.add(item.binding_id);
    providers.add(item.provider_connection_id);
    phones.add(item.phone_number_id);
    if (item.commerce !== undefined) metaCommerceConfiguration(item.commerce);
    const eligibility = commercialMarketScope(item.eligibility);
    if (
      eligibility.channel !== "whatsapp" ||
      eligibility.provider !== "meta_cloud" ||
      eligibility.runtime_placement !== "managed_gcp"
    )
      throw invalid();
    new EgressPolicy({
      origin: "https://graph.facebook.com",
      addresses: item.graph_addresses,
    });
    for (const grant of item.grants) {
      if (
        !grant ||
        typeof grant !== "object" ||
        Array.isArray(grant) ||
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
          identifier,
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
        !integration ||
        typeof integration !== "object" ||
        integration.tenant_id !== item.tenant_id ||
        integration.egress?.local_fixture
      )
        throw invalid();
      new EgressPolicy(integration.egress);
      if (item.privacy_inputs !== undefined && integration.sensitive_inputs?.some(field =>
        !item.privacy_inputs!.some(input => "capability_digest" in input &&
          input.capability_digest === integration.capability_digest && input.fields.includes(field))))
        throw invalid();
    }
    const references = new Set<string>();
    for (const secret of item.secrets) {
      if (
        !secret ||
        typeof secret !== "object" ||
        Array.isArray(secret) ||
        Object.keys(secret).length !== 3 ||
        ![secret.revision, secret.reference].every(
          (value) =>
            typeof value === "string" &&
            /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$(?![\s\S])/.test(value),
        ) ||
        typeof secret.environment !== "string" ||
        !/^[A-Z][A-Z0-9_]{0,127}$(?![\s\S])/.test(secret.environment) ||
        references.has(JSON.stringify([secret.revision, secret.reference]))
      )
        throw invalid();
      references.add(JSON.stringify([secret.revision, secret.reference]));
    }
    if (item.commerce?.checkout) {
      const checkout = item.commerce.checkout;
      new EgressPolicy({origin: checkout.origin, addresses: checkout.addresses});
      if (!references.has(JSON.stringify([checkout.secret_revision, checkout.secret_reference]))) throw invalid();
    }
  }
  return structuredClone(root) as unknown as MetaWorkflowConfiguration;
}

export function metaWorkflow(
  env: NodeJS.ProcessEnv,
): MetaWorkflowConfiguration | undefined {
  const mode = env.SERVINEXA_META_WORKFLOW ?? "disabled";
  if (mode === "disabled") return undefined;
  const path = env.SERVINEXA_META_WORKFLOW_CONFIG_FILE;
  if (
    mode !== "approved" ||
    env.SERVINEXA_META_WORKFLOW_APPROVED !== env.DEPLOY_ID ||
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
    const text = new TextDecoder("utf-8", { fatal: true }).decode(
      bytes.subarray(0, length),
    );
    parseJson(text);
    return metaWorkflowConfiguration(JSON.parse(text));
  } finally {
    closeSync(fd);
  }
}
