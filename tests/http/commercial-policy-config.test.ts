import { randomUUID } from "node:crypto";
import { chmodSync, linkSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CommercialPlan, CommercialProfile } from "@servinexa/contracts";
import type { ApprovedCommercialPolicy, ApprovedInvoicePolicy } from "../../apps/api/src/application/commercial-policy.js";
import {
  commercialPolicies,
  commercialPolicyConfiguration,
  protectedCommercialPolicyConfiguration,
} from "../../apps/api/src/config/commercial-policy.js";
import { invoiceBasisFixture } from "./billing-invoice-fixture.js";
import { marketCatalogFixture } from "./commercial-market-fixture.js";

const genericError = "Invalid protected commercial policy configuration";
const profile: CommercialProfile = {
  revision: 1, legal_name: "Synthetic company", billing_address: "Owned fixture address",
  jurisdiction: "Synthetic jurisdiction", currency: "USD", minor_unit_exponent: 2,
  tax_treatment: "Unassessed offer terms", payment_terms: "Synthetic invoice-first terms",
  runtime_placement: "managed_gcp", contract_refs: ["synthetic-contract"],
};
const plan: CommercialPlan = {
  id: "synthetic-plan", version: "1", currency: "USD", minor_unit_exponent: 2,
  subscription_minor: "100", included_usage_quantity: "0", usage_unit_minor: "0",
  usage_metric: "conversation", overage_spend_cap_minor: "0", subscription_owner: "customer",
  usage_owner: "customer", terms: "Synthetic terms", tax_terms: "No tax calculation",
};
function document(): { schema_version: number; invoice: ApprovedInvoicePolicy; commercial: ApprovedCommercialPolicy } {
  const approval = { status: "approved" as const, approval_ref: "synthetic-approval", approved_at: 100.5, expires_at: 200.5 };
  const basis = invoiceBasisFixture();
  const scope = {
    country: "CD", sector: "synthetic-sector", channel: "web_chat", provider: "none",
    runtime_placement: "managed_gcp" as const, processing_region: "synthetic-region",
  };
  return {
    schema_version: 1,
    invoice: {
      ...approval, version: "synthetic-invoice-v1", sellers: [basis.seller],
      buyer_jurisdictions: [basis.buyer.jurisdiction],
      currencies: [{ currency: "USD", minor_unit_exponent: 2 }, { currency: "JPY", minor_unit_exponent: 0 }],
      fx_sources: [basis.fx.source_ref],
      assessments: [{ ...approval, tenant_id: "workspace", basis }],
    },
    commercial: {
      ...approval, version: "synthetic-markets-v1", markets: [{ ...scope, ...approval }],
      qualifications: [{
        ...approval, tenant_id: "workspace", profile: structuredClone(profile), scope: [scope],
        consent_ref: "synthetic-consent", opt_out_ref: "synthetic-opt-out",
        residency_ref: "synthetic-residency", retention_ref: "synthetic-retention",
        provider_asset_ownership: "not_applicable", provider_asset_ref: "synthetic-no-provider",
        export_ref: "synthetic-export", offboarding_ref: "synthetic-offboarding",
      }],
    },
  };
}
describe("protected bounded commercial policy configuration", () => {
  let directory: string;
  const file = () => resolve(directory, "policy.json");
  const write = (value: unknown = document()) => {
    writeFileSync(file(), JSON.stringify(value), { mode: 0o600 });
    return file();
  };
  beforeEach(() => {
    directory = resolve("test-results", `commercial-policy-config-${randomUUID()}`);
    mkdirSync(directory, { recursive: true, mode: 0o700 });
  });
  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });
  it("keeps an absent env selection and explicit null policies unconfigured, without manufacturing defaults", () => {
    expect(commercialPolicies({})).toBeUndefined();
    expect(commercialPolicyConfiguration({ schema_version: 1, invoice: null, commercial: null })).toEqual({});
    expect(() => commercialPolicyConfiguration({ schema_version: 1, invoice: null })).toThrow(genericError);
    expect(() => commercialPolicies({ SERVINEXA_COMMERCIAL_POLICY_FILE: "" })).toThrow(genericError);
    expect(() => commercialPolicies({ SERVINEXA_COMMERCIAL_POLICY_FILE: "relative-policy.json" })).toThrow(genericError);
    expect(() => protectedCommercialPolicyConfiguration(resolve(directory, "missing-private-file.json"))).toThrow(genericError);
  });
  it("constructs both runnable policies only from explicit synthetic configuration, preserving epoch doubles and exact arithmetic strings", () => {
    const config = commercialPolicies({ SERVINEXA_COMMERCIAL_POLICY_FILE: write() })!;
    expect(config.invoicePolicy!.assertApproved("workspace", invoiceBasisFixture(), plan, 150))
      .toEqual({ policy_version: "synthetic-invoice-v1", assessment_ref: "synthetic-approval", approved_at: 100.5, expires_at: 200.5 });
    expect(config.commercialPolicy!.assertApproved("workspace", profile, 150)).toMatchObject({
      policy_version: "synthetic-markets-v1", qualification_ref: "synthetic-approval",
      scope: [{ country: "CD", provider: "none" }],
      requirements: { retention_ref: "synthetic-retention", export_ref: "synthetic-export" },
    });
    const single = document();
    expect(commercialPolicyConfiguration({ ...single, commercial: null })).not.toHaveProperty("commercialPolicy");
    chmodSync(file(), 0o400);
    expect(protectedCommercialPolicyConfiguration(file())).toHaveProperty("invoicePolicy");
  });
  it("loads a version-two market catalog through the same protected file selection, without changing version-one selection", () => {
    const basis = invoiceBasisFixture();
    const document = marketCatalogFixture(basis, {
      ...profile, jurisdiction: basis.buyer.jurisdiction, currency: basis.currency,
      minor_unit_exponent: basis.minor_unit_exponent, tax_treatment: basis.tax.treatment,
      payment_terms: basis.payment_terms,
    });
    const config = commercialPolicies({ SERVINEXA_COMMERCIAL_POLICY_FILE: write(document) })!;
    expect(config.marketCatalog!.select({
      tenant_id: "workspace", application_id: null, environment: "production",
    }, 150).defaults.retention_profile_ref).toBe("synthetic-retention-v1");
    expect(config.invoicePolicy!.assertApproved("workspace", basis, plan, 150))
      .toHaveProperty("policy_version", '["synthetic-market-v1","synthetic-invoice-v1"]');
  });
  it("loads explicit unapproved/expired decisions without making general configuration unavailable, while gated decisions reject", () => {
    const value = document();
    value.invoice.status = "unapproved";
    value.commercial.status = "unapproved";
    const unapproved = protectedCommercialPolicyConfiguration(write(value));
    expect(() => unapproved.invoicePolicy!.assertApproved("workspace", invoiceBasisFixture(), plan, 150))
      .toThrow("BILLING_POLICY_NOT_APPROVED");
    expect(() => unapproved.commercialPolicy!.assertApproved("workspace", profile, 150))
      .toThrow("COMMERCIAL_POLICY_NOT_APPROVED");
    const valid = commercialPolicyConfiguration(document());
    expect(() => valid.commercialPolicy!.assertApproved("workspace", profile, 201)).toThrow("COMMERCIAL_POLICY_NOT_APPROVED");
    expect(() => valid.invoicePolicy!.assertApproved("workspace", invoiceBasisFixture(), plan, 201)).toThrow("BILLING_POLICY_NOT_APPROVED");
  });
  it("rejects public/executable/nonregular files, symlinks in the selected path and multiply linked files", () => {
    write();
    for (const mode of [0o644, 0o640, 0o601, 0o700]) {
      chmodSync(file(), mode);
      expect(() => protectedCommercialPolicyConfiguration(file())).toThrow(genericError);
    }
    chmodSync(file(), 0o600);
    const symlink = resolve(directory, "policy-link.json");
    symlinkSync(file(), symlink);
    expect(() => protectedCommercialPolicyConfiguration(symlink)).toThrow(genericError);
    const linkDirectory = resolve(directory, "linked-directory");
    symlinkSync(directory, linkDirectory);
    expect(() => protectedCommercialPolicyConfiguration(resolve(linkDirectory, "policy.json"))).toThrow(genericError);
    expect(() => protectedCommercialPolicyConfiguration(directory)).toThrow(genericError);
    linkSync(file(), resolve(directory, "policy-hardlink.json"));
    expect(() => protectedCommercialPolicyConfiguration(file())).toThrow(genericError);
  });
  it("bounds bytes and rejects invalid encoding, JSON, duplicate keys and schema without exposing private data or paths", () => {
    for (const contents of [
      Buffer.alloc(256 * 1024 + 1, 32),
      Buffer.from([0xff]),
      Buffer.from('{"private_customer_name":"SENSITIVE SYNTHETIC PII",'),
      Buffer.from('{"schema_version":1,"invoice":null,"commercial":null,"commercial":null}'),
      Buffer.from('{"schema_version":1,"invoice":null,"commercial":null,"private_note":"SENSITIVE SYNTHETIC PII"}'),
    ]) {
      writeFileSync(file(), contents, { mode: 0o600 });
      try {
        protectedCommercialPolicyConfiguration(file());
        expect.fail("Configuration should reject");
      } catch (error) {
        expect(error).toBeInstanceOf(Error);
        expect((error as Error).message).toBe(genericError);
        expect(String(error)).not.toContain(directory);
        expect(String(error)).not.toContain("SENSITIVE SYNTHETIC PII");
      }
    }
  });
  it("uses a closed recursively bounded schema rather than accepting arbitrary policy/identity/profile fields", () => {
    const invalid: ((value: ReturnType<typeof document>) => void)[] = [
      (v) => { v.schema_version = 2; },
      (v) => { Object.assign(v.invoice, { enabled: true }); },
      (v) => { Object.assign(v.invoice.sellers[0]!, { private_note: "must-not-be-accepted" }); },
      (v) => { Object.assign(v.invoice.assessments[0]!.basis.fx, { default_rate: true }); },
      (v) => { Object.assign(v.invoice.assessments[0]!.basis.tax, { exemption: true }); },
      (v) => { Reflect.deleteProperty(v.invoice.assessments[0]!.basis, "tax"); },
      (v) => { Object.assign(v.commercial.qualifications[0]!.profile, { private_business_note: "not-a-public-profile" }); },
      (v) => { Object.assign(v.commercial.markets[0]!, { worldwide: true }); },
      (v) => { Object.assign(v.commercial.qualifications[0]!.scope[0]!, { wildcard: true }); },
      (v) => { v.invoice.sellers = Array.from({ length: 65 }, () => invoiceBasisFixture().seller); },
      (v) => { v.invoice.assessments = Array.from({ length: 257 }, () => v.invoice.assessments[0]!); },
      (v) => { v.commercial.qualifications[0]!.scope = Array.from({ length: 101 }, () => v.commercial.qualifications[0]!.scope[0]!); },
      (v) => { v.invoice.currencies[0]!.minor_unit_exponent = 0; },
      (v) => { v.invoice.expires_at = Number.POSITIVE_INFINITY; },
      (v) => { v.commercial.approved_at = v.commercial.expires_at; },
      (v) => { v.commercial.qualifications[0]!.export_ref = ""; },
      (v) => { v.invoice.assessments[0]!.basis.tax.numerator = "1e2"; },
      (v) => { v.invoice.assessments.push(structuredClone(v.invoice.assessments[0]!)); },
      (v) => { v.commercial.markets.push(structuredClone(v.commercial.markets[0]!)); },
      (v) => { v.commercial.qualifications.push(structuredClone(v.commercial.qualifications[0]!)); },
    ];
    for (const mutate of invalid) {
      const value = document();
      mutate(value);
      expect(() => commercialPolicyConfiguration(value)).toThrow(genericError);
    }
  });
});
