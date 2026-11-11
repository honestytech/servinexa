import { describe, expect, it } from "vitest";
import type { CommercialPlan, CommercialProfile } from "@servinexa/contracts";
import {
  ConfiguredCommercialPolicy,
  ConfiguredInvoicePolicy,
  type ApprovedCommercialPolicy,
  type ApprovedInvoicePolicy,
} from "../../apps/api/src/application/commercial-policy.js";
import { invoiceBasisFixture } from "./billing-invoice-fixture.js";

const window = { status: "approved" as const, approval_ref: "synthetic-approval", approved_at: 100, expires_at: 200 };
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
function invoiceConfiguration(): ApprovedInvoicePolicy {
  const basis = invoiceBasisFixture();
  return {
    ...window, version: "synthetic-invoice-v1", sellers: [basis.seller],
    buyer_jurisdictions: [basis.buyer.jurisdiction],
    currencies: [{ currency: "USD", minor_unit_exponent: 2 }, { currency: "JPY", minor_unit_exponent: 0 }],
    fx_sources: [basis.fx.source_ref],
    assessments: [{ ...window, approval_ref: "synthetic-assessment", tenant_id: "workspace", basis }],
  };
}
function marketConfiguration(): ApprovedCommercialPolicy {
  const scope = {
    country: "CD", sector: "synthetic-sector", channel: "web_chat", provider: "none",
    runtime_placement: "managed_gcp" as const, processing_region: "synthetic-region",
  };
  return {
    ...window, version: "synthetic-markets-v1", markets: [{ ...scope, ...window }],
    qualifications: [{
      ...window, approval_ref: "synthetic-qualification", tenant_id: "workspace",
      profile, scope: [scope],
      consent_ref: "synthetic-consent", opt_out_ref: "synthetic-opt-out",
      residency_ref: "synthetic-residency", retention_ref: "synthetic-retention",
      provider_asset_ownership: "not_applicable", provider_asset_ref: "synthetic-no-provider",
      export_ref: "synthetic-export", offboarding_ref: "synthetic-offboarding",
    }],
  };
}

describe("approved invoice identity, currency and tax policy", () => {
  it("requires independently approved exact tenant, identity, payer, FX and tax decisions, including zero", () => {
    const configuration = invoiceConfiguration();
    const policy = new ConfiguredInvoicePolicy(configuration);
    const basis = invoiceBasisFixture();
    expect(policy.assertApproved("workspace", basis, plan, 150)).toEqual({
      policy_version: configuration.version, assessment_ref: "synthetic-assessment",
      approved_at: 100, expires_at: 200,
    });
    expect(() => policy.assertApproved("other", basis, plan, 150)).toThrow("BILLING_TAX_ASSESSMENT_NOT_APPROVED");
    for (const change of [
      { tax: { ...basis.tax, numerator: "0" } },
      { tax: { ...basis.tax, decision_ref: "claimed-independent-review" } },
      { buyer: { ...basis.buyer, legal_name: "Changed buyer" } },
      { fx: { ...basis.fx, numerator: "99" } },
      { payer: "sponsor" as const },
      { period_id: "other-period" },
      { payment_terms: "Unapproved terms" },
    ]) expect(() => policy.assertApproved("workspace", { ...basis, ...change }, plan, 150))
      .toThrow("BILLING_TAX_ASSESSMENT_NOT_APPROVED");
    const zero = invoiceConfiguration();
    zero.assessments[0]!.basis.tax.numerator = "0";
    expect(new ConfiguredInvoicePolicy(zero).assertApproved("workspace", zero.assessments[0]!.basis, plan, 150))
      .toHaveProperty("assessment_ref", "synthetic-assessment");
  });
  it("rejects unapproved, expired, ambiguous, changed-entity and unsupported-currency/FX policies", () => {
    const basis = invoiceBasisFixture();
    const cases: ((config: ApprovedInvoicePolicy) => void)[] = [
      (c) => { c.status = "unapproved"; },
      (c) => { c.expires_at = 150; },
      (c) => { c.approved_at = 151; },
      (c) => { c.sellers = []; },
      (c) => { c.sellers[0]!.billing_address = "Changed approved entity"; },
      (c) => { c.buyer_jurisdictions = []; },
      (c) => { c.currencies[0]!.minor_unit_exponent = 0; },
      (c) => { c.currencies.pop(); },
      (c) => { c.fx_sources = []; },
      (c) => { c.assessments[0]!.status = "unapproved"; },
      (c) => { c.assessments[0]!.expires_at = 150; },
      (c) => { c.assessments.push(structuredClone(c.assessments[0]!)); },
    ];
    for (const change of cases) {
      const config = invoiceConfiguration();
      change(config);
      expect(() => new ConfiguredInvoicePolicy(config).assertApproved("workspace", basis, plan, 150)).toThrow();
    }
    const config = invoiceConfiguration();
    const policy = new ConfiguredInvoicePolicy(config);
    config.sellers[0]!.legal_name = "Mutation after construction";
    expect(policy.assertApproved("workspace", basis, plan, 150)).toHaveProperty("policy_version");
  });
});

describe("exact market, sector, provider and data qualification", () => {
  it("snapshots explicit scope and requirements without making CD or any other country globally eligible", () => {
    const config = marketConfiguration();
    const approval = new ConfiguredCommercialPolicy(config).assertApproved("workspace", profile, 150);
    expect(approval.scope).toEqual(config.qualifications[0]!.scope);
    expect(approval.requirements).toMatchObject({
      consent_ref: "synthetic-consent", opt_out_ref: "synthetic-opt-out",
      retention_ref: "synthetic-retention", export_ref: "synthetic-export",
      provider_asset_ownership: "not_applicable", offboarding_ref: "synthetic-offboarding",
    });
    expect(() => new ConfiguredCommercialPolicy(config).assertApproved("other", profile, 150))
      .toThrow("COMMERCIAL_QUALIFICATION_REQUIRED");
    expect(() => new ConfiguredCommercialPolicy(config).assertApproved("workspace", { ...profile, revision: 2 }, 150))
      .toThrow("COMMERCIAL_QUALIFICATION_REQUIRED");
    const otherMarket = marketConfiguration();
    otherMarket.markets[0]!.country = "FR";
    otherMarket.qualifications[0]!.scope[0]!.country = "FR";
    expect(new ConfiguredCommercialPolicy(otherMarket).assertApproved("workspace", profile, 150).scope[0]!.country).toBe("FR");
  });
  it("fails closed for missing controls, unapproved tuples, mismatched placement, absent asset ownership and expiry", () => {
    const cases: ((config: ApprovedCommercialPolicy) => void)[] = [
      (c) => { c.status = "unapproved"; },
      (c) => { c.qualifications = []; },
      (c) => { c.qualifications[0]!.expires_at = 150; },
      (c) => { c.qualifications[0]!.consent_ref = ""; },
      (c) => { c.qualifications[0]!.opt_out_ref = ""; },
      (c) => { c.qualifications[0]!.residency_ref = ""; },
      (c) => { c.qualifications[0]!.retention_ref = ""; },
      (c) => { c.qualifications[0]!.export_ref = ""; },
      (c) => { c.qualifications[0]!.offboarding_ref = ""; },
      (c) => { c.qualifications[0]!.scope = []; },
      (c) => { c.qualifications[0]!.scope[0]!.runtime_placement = "hybrid"; },
      (c) => { c.qualifications[0]!.scope[0]!.country = "US"; },
      (c) => { c.qualifications[0]!.scope[0]!.sector = "other-sector"; },
      (c) => { c.qualifications[0]!.scope[0]!.processing_region = "other-region"; },
      (c) => { c.qualifications[0]!.scope[0]!.provider = "synthetic-provider"; },
      (c) => { c.markets[0]!.status = "unapproved"; },
      (c) => { c.markets[0]!.expires_at = 150; },
      (c) => { c.markets.push(structuredClone(c.markets[0]!)); },
      (c) => { c.qualifications.push(structuredClone(c.qualifications[0]!)); },
    ];
    for (const change of cases) {
      const config = marketConfiguration();
      change(config);
      expect(() => new ConfiguredCommercialPolicy(config).assertApproved("workspace", profile, 150)).toThrow();
    }
  });
});
