import { closeSync, constants, fstatSync, openSync, readSync, realpathSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { billingCurrencyExponent, canonicalJson, parseJson } from "@servinexa/contracts";
import {
  ConfiguredCommercialPolicy,
  ConfiguredInvoicePolicy,
  type ApprovedCommercialPolicy,
  type ApprovedInvoicePolicy,
  type CommercialPolicy,
  type InvoicePolicy,
} from "../application/commercial-policy.js";
import { validateInvoiceBasis } from "../application/billing-invoice-snapshot.js";
import type { InvoiceBasis } from "@servinexa/contracts";

export interface CommercialPolicyConfiguration {
  invoicePolicy?: InvoicePolicy;
  commercialPolicy?: CommercialPolicy;
}

const error = () => new Error("Invalid protected commercial policy configuration");
const maxBytes = 256 * 1024;
const maxEpoch = 253402300799;
const approvalFields = ["status", "approval_ref", "approved_at", "expires_at"];
const scopeFields = ["country", "sector", "channel", "provider", "runtime_placement", "processing_region"];
const profileFields = [
  "revision", "legal_name", "billing_address", "jurisdiction", "currency",
  "minor_unit_exponent", "tax_treatment", "payment_terms", "runtime_placement", "contract_refs",
];
const requirementFields = [
  "consent_ref", "opt_out_ref", "residency_ref", "retention_ref",
  "provider_asset_ownership", "provider_asset_ref", "export_ref", "offboarding_ref",
];
type ObjectValue = Record<string, unknown>;
function object(value: unknown, fields: string[]): ObjectValue {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
    Object.keys(value).length !== fields.length ||
    fields.some((field) => !Object.hasOwn(value, field)) ||
    Object.keys(value).some((field) => !fields.includes(field))) throw error();
  return value as ObjectValue;
}
function text(value: unknown, limit = 2000): asserts value is string {
  if (typeof value !== "string" || !value.trim() || value.length > limit) throw error();
}
function key(value: unknown, limit = 128): asserts value is string {
  if (typeof value !== "string" || value.length > limit ||
    !/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(value)) throw error();
}
function choice(value: unknown, choices: readonly string[]) {
  if (typeof value !== "string" || !choices.includes(value)) throw error();
}
function integer(value: unknown, minimum: number, maximum: number) {
  if (!Number.isSafeInteger(value) || Number(value) < minimum || Number(value) > maximum) throw error();
}
function epoch(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > maxEpoch) throw error();
}
function list(value: unknown, maximum: number, validate: (entry: unknown) => void): unknown[] {
  if (!Array.isArray(value) || value.length > maximum) throw error();
  value.forEach(validate);
  return value;
}
function unique(values: unknown[], identify: (value: unknown) => unknown = (value) => value) {
  const keys = values.map((value) => canonicalJson(identify(value)));
  if (new Set(keys).size !== values.length) throw error();
}
function approval(value: ObjectValue) {
  choice(value.status, ["unapproved", "approved"]);
  text(value.approval_ref);
  epoch(value.approved_at);
  epoch(value.expires_at);
  if (Number(value.approved_at) >= Number(value.expires_at)) throw error();
}
function currency(value: ObjectValue) {
  if (typeof value.currency !== "string" || !/^[A-Z]{3}$/.test(value.currency)) throw error();
  integer(value.minor_unit_exponent, 0, 6);
  if (billingCurrencyExponent(value.currency) !== value.minor_unit_exponent) throw error();
}
function placement(value: unknown) {
  choice(value, ["managed_gcp", "customer_premises", "hybrid"]);
}
function identity(value: unknown) {
  const source = object(value, ["version_ref", "legal_name", "billing_address", "jurisdiction", "tax_identifiers"]);
  key(source.version_ref);
  text(source.legal_name, 500);
  text(source.billing_address);
  text(source.jurisdiction, 200);
  const identifiers = list(source.tax_identifiers, 10, (entry) => {
    const identifier = object(entry, ["scheme", "value"]);
    text(identifier.scheme, 100);
    text(identifier.value, 200);
  });
  unique(identifiers);
}
function profile(value: unknown) {
  const source = object(value, profileFields);
  integer(source.revision, 1, 2147483646);
  text(source.legal_name, 300);
  text(source.billing_address);
  text(source.jurisdiction, 200);
  currency(source);
  text(source.tax_treatment);
  text(source.payment_terms);
  placement(source.runtime_placement);
  unique(list(source.contract_refs, 20, (entry) => key(entry, 64)));
}
function scope(value: ObjectValue) {
  if (typeof value.country !== "string" || !/^[A-Z]{2}$/.test(value.country)) throw error();
  for (const field of ["sector", "channel", "provider", "processing_region"]) key(value[field]);
  placement(value.runtime_placement);
}
function scopeKey(value: unknown) {
  const record = value as ObjectValue;
  return scopeFields.map((field) => record[field]);
}
function invoice(value: unknown) {
  const source = object(value, [...approvalFields, "version", "sellers", "buyer_jurisdictions", "currencies", "fx_sources", "assessments"]);
  approval(source);
  key(source.version);
  unique(list(source.sellers, 64, identity), (entry) => (entry as ObjectValue).version_ref);
  unique(list(source.buyer_jurisdictions, 64, (entry) => text(entry, 200)));
  unique(list(source.currencies, 64, (entry) => currency(object(entry, ["currency", "minor_unit_exponent"]))),
    (entry) => (entry as ObjectValue).currency);
  unique(list(source.fx_sources, 64, (entry) => text(entry)));
  unique(list(source.assessments, 256, (entry) => {
    const assessment = object(entry, [...approvalFields, "tenant_id", "basis"]);
    approval(assessment);
    key(assessment.tenant_id);
    validateInvoiceBasis(assessment.basis as InvoiceBasis, maxEpoch);
    currency(assessment.basis as unknown as ObjectValue);
  }), (entry) => {
    const assessment = entry as ObjectValue;
    return [assessment.tenant_id, assessment.basis];
  });
}
function commercial(value: unknown) {
  const source = object(value, [...approvalFields, "version", "markets", "qualifications"]);
  approval(source);
  key(source.version);
  unique(list(source.markets, 512, (entry) => {
    const market = object(entry, [...scopeFields, ...approvalFields]);
    scope(market);
    approval(market);
  }), scopeKey);
  unique(list(source.qualifications, 256, (entry) => {
    const qualification = object(entry, [...approvalFields, "tenant_id", "profile", "scope", ...requirementFields]);
    approval(qualification);
    key(qualification.tenant_id, 64);
    profile(qualification.profile);
    unique(list(qualification.scope, 100, (item) => scope(object(item, scopeFields))), scopeKey);
    for (const field of requirementFields.filter((field) => field !== "provider_asset_ownership"))
      text(qualification[field]);
    choice(qualification.provider_asset_ownership, ["customer", "approved_platform", "not_applicable"]);
  }), (entry) => {
    const qualification = entry as ObjectValue;
    return [qualification.tenant_id, qualification.profile];
  });
}

export function commercialPolicyConfiguration(value: unknown): CommercialPolicyConfiguration {
  try {
    // Bound object callers as well as file callers, and preserve the closed JSON boundary.
    const document: unknown = JSON.parse(canonicalJson(value));
    const source = object(document, ["schema_version", "invoice", "commercial"]);
    if (source.schema_version !== 1) throw error();
    const result: CommercialPolicyConfiguration = {};
    if (source.invoice !== null) {
      invoice(source.invoice);
      result.invoicePolicy = new ConfiguredInvoicePolicy(source.invoice as ApprovedInvoicePolicy);
    }
    if (source.commercial !== null) {
      commercial(source.commercial);
      result.commercialPolicy = new ConfiguredCommercialPolicy(source.commercial as ApprovedCommercialPolicy);
    }
    return result;
  } catch {
    throw error();
  }
}

export function protectedCommercialPolicyConfiguration(path: string): CommercialPolicyConfiguration {
  let fd: number | undefined;
  try {
    if (!isAbsolute(path) || path.length > 4096 || realpathSync(path) !== resolve(path)) throw error();
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = fstatSync(fd);
    const protectedFile = (entry: typeof stat) => entry.isFile() &&
      entry.uid === process.getuid?.() && (entry.mode & 0o177) === 0 &&
      (entry.mode & 0o400) !== 0 && entry.nlink === 1 && entry.size > 0 && entry.size <= maxBytes;
    if (!protectedFile(stat)) throw error();
    const buffer = Buffer.alloc(maxBytes + 1);
    let length = 0;
    while (length < buffer.length) {
      const read = readSync(fd, buffer, length, buffer.length - length, null);
      if (!read) break;
      length += read;
    }
    const after = fstatSync(fd);
    if (length > maxBytes || length !== stat.size || !protectedFile(after) ||
      stat.size !== after.size || stat.mtimeMs !== after.mtimeMs || stat.ctimeMs !== after.ctimeMs) throw error();
    const text = new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, length));
    return commercialPolicyConfiguration(parseJson(text));
  } catch {
    throw error();
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export function commercialPolicies(env: NodeJS.ProcessEnv = process.env): CommercialPolicyConfiguration | undefined {
  const path = env.SERVINEXA_COMMERCIAL_POLICY_FILE;
  return path === undefined ? undefined : protectedCommercialPolicyConfiguration(path);
}
