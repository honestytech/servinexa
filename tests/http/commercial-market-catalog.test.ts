import { describe, expect, it } from "vitest";
import { digest, type CommercialPlan, type CommercialProfile } from "@servinexa/contracts";
import { CommercialMarketCatalog } from "../../apps/api/src/application/commercial-market-catalog.js";
import { commercialMarketScope, commercialPolicyConfiguration } from "../../apps/api/src/config/commercial-policy.js";
import { marketCatalogFixture } from "./commercial-market-fixture.js";
import { invoiceBasisFixture } from "./billing-invoice-fixture.js";

const basis = invoiceBasisFixture();
const profile: CommercialProfile = {
  revision: 1, legal_name: "Synthetic company", billing_address: "Owned address",
  jurisdiction: basis.buyer.jurisdiction, currency: basis.currency,
  minor_unit_exponent: basis.minor_unit_exponent, tax_treatment: basis.tax.treatment,
  payment_terms: basis.payment_terms, runtime_placement: "managed_gcp", contract_refs: [],
};
const plan = { currency: "USD", minor_unit_exponent: 2 } as CommercialPlan;
const context = { tenant_id: "workspace", application_id: null, environment: "production" as const };
describe("governed exact market profile catalog", () => {
  it("exports the same closed eligibility grammar for native-channel configuration without authorizing the tuple", () => {
    const scope = {
      country: "CD", sector: "synthetic-sector", channel: "ussd", provider: "ussd_xmlrpc",
      runtime_placement: "managed_gcp", processing_region: "synthetic-region",
    };
    expect(commercialMarketScope(scope)).toEqual(scope);
    for (const invalid of [null, { ...scope, country: "*" }, { ...scope, extra: true }, { ...scope, provider: "" }])
      expect(() => commercialMarketScope(invalid)).toThrow("Invalid protected commercial policy configuration");
  });
  it("selects different market defaults only through explicit tenant/application/environment assignments", () => {
    const document = marketCatalogFixture(basis, profile);
    const otherBasis = structuredClone(basis);
    otherBasis.currency = "EUR";
    otherBasis.minor_unit_exponent = 2;
    otherBasis.seller.version_ref = "synthetic-other-seller";
    otherBasis.buyer.jurisdiction = "Synthetic other jurisdiction";
    const otherProfile = {
      ...profile, jurisdiction: otherBasis.buyer.jurisdiction,
      currency: "EUR", minor_unit_exponent: 2,
    };
    const other = marketCatalogFixture(otherBasis, otherProfile).profiles[0]!;
    other.id = "synthetic-other-market";
    other.defaults.currency = "EUR";
    other.defaults.minor_unit_exponent = 2;
    other.defaults.eligibility[0]!.country = "FR";
    other.defaults.eligibility[0]!.provider = "synthetic-provider";
    other.defaults.retention_profile_ref = "synthetic-other-retention";
    other.commercial!.markets[0]!.country = "FR";
    other.commercial!.markets[0]!.provider = "synthetic-provider";
    const qualification = other.commercial!.qualifications[0]!;
    qualification.scope = structuredClone(other.defaults.eligibility);
    qualification.provider_asset_ownership = "customer";
    qualification.retention_ref = other.defaults.retention_profile_ref;
    document.profiles.push(other);
    document.assignments.push({
      tenant_id: "workspace", application_id: "app-fr", environment: "production", profile_id: other.id,
    }, {
      tenant_id: "workspace", application_id: "app-fr", environment: "sandbox", profile_id: "synthetic-market-v1",
    });
    const catalog = commercialPolicyConfiguration(document).marketCatalog!;
    expect(catalog.select(context, 150).defaults.currency).toBe("JPY");
    expect(catalog.select({ ...context, application_id: "app-fr" }, 150)).toMatchObject({
      profile_id: other.id, defaults: {
        currency: "EUR", retention_profile_ref: "synthetic-other-retention",
        eligibility: [{ country: "FR", provider: "synthetic-provider" }],
      },
    });
    const selectedOther = catalog.select({ ...context, application_id: "app-fr" }, 150);
    expect(selectedOther.invoicePolicy!.assertApproved("workspace", otherBasis, plan, 150)).toHaveProperty("policy_version");
    expect(selectedOther.commercialPolicy!.assertApproved("workspace", otherProfile, 150).scope[0]!.provider)
      .toBe("synthetic-provider");
    expect(() => selectedOther.invoicePolicy!.assertApproved("workspace", basis, plan, 150))
      .toThrow("BILLING_MARKET_PROFILE_MISMATCH");
    expect(catalog.select({ ...context, application_id: "app-fr", environment: "sandbox" }, 150).defaults.currency).toBe("JPY");
    for (const change of [{ tenant_id: "other" }, { application_id: "other-app" }, { environment: "sandbox" as const }])
      expect(() => catalog.select({ ...context, ...change }, 150)).toThrow("COMMERCIAL_MARKET_ASSIGNMENT_REQUIRED");
    const selected = catalog.select(context, 150);
    const crossMarket = { ...basis, currency: "EUR", minor_unit_exponent: 2 };
    expect(() => selected.invoicePolicy!.assertApproved("workspace", crossMarket, plan, 150))
      .toThrow("BILLING_MARKET_PROFILE_MISMATCH");
  });
  it("never falls back from an application assignment to workspace billing authority", () => {
    const document = marketCatalogFixture(basis, profile);
    document.assignments[0]!.application_id = "only-app";
    const policies = commercialPolicyConfiguration(document);
    expect(() => policies.invoicePolicy!.assertApproved("workspace", basis, plan, 150))
      .toThrow("COMMERCIAL_MARKET_ASSIGNMENT_REQUIRED");
    expect(() => policies.commercialPolicy!.assertApproved("workspace", profile, 150))
      .toThrow("COMMERCIAL_MARKET_ASSIGNMENT_REQUIRED");
  });
  it("allows explicit commercial-only market authoring without inventing a seller, FX or tax assessment", () => {
    const document = marketCatalogFixture(basis, profile);
    const market = document.profiles[0]!;
    market.invoice = null;
    market.defaults.seller = null;
    market.defaults.fx = null;
    market.defaults.tax = null;
    const policies = commercialPolicyConfiguration(document);
    expect(policies.commercialPolicy!.assertApproved("workspace", profile, 150))
      .toHaveProperty("qualification_ref");
    expect(() => policies.invoicePolicy!.assertApproved("workspace", basis, plan, 150)).toThrow("BILLING_POLICY_UNCONFIGURED");
    market.invoice = marketCatalogFixture(basis, profile).profiles[0]!.invoice;
    expect(() => commercialPolicyConfiguration(document)).toThrow("Invalid protected commercial policy configuration");
  });
  it("provides the canonical native-channel admission assertion for exact app/production market, provider and approval window", () => {
    const document = marketCatalogFixture(basis, profile);
    document.assignments[0]!.application_id = "native-app";
    const scoped = { ...context, application_id: "native-app" };
    const market = document.profiles[0]!;
    const scope = market.defaults.eligibility[0]!;
    scope.channel = "ussd";
    scope.provider = "synthetic-carrier";
    market.commercial!.markets[0] = {
      ...market.commercial!.markets[0]!, ...scope, approved_at: 120, expires_at: 180,
    };
    const catalog = commercialPolicyConfiguration(document).marketCatalog!;
    expect(catalog.assertEligible(scoped, market.id, scope, 150)).toMatchObject({
      profile_id: market.id, approved_at: 120, expires_at: 180,
      defaults: { retention_profile_ref: "synthetic-retention-v1" },
    });
    expect(() => catalog.assertEligible(scoped, "other-market", scope, 150)).toThrow("COMMERCIAL_MARKET_PROFILE_MISMATCH");
    for (const change of [{ provider: "different-carrier" }, { channel: "whatsapp" }, { country: "FR" }])
      expect(() => catalog.assertEligible(scoped, market.id, { ...scope, ...change }, 150))
        .toThrow("COMMERCIAL_MARKET_PROFILE_MISMATCH");
    expect(() => catalog.assertEligible({ ...scoped, environment: "sandbox" }, market.id, scope, 150))
      .toThrow("COMMERCIAL_MARKET_ASSIGNMENT_REQUIRED");
    expect(() => catalog.assertEligible(scoped, market.id, scope, 180)).toThrow("COMMERCIAL_MARKET_NOT_SUPPORTED");
    market.commercial!.status = "unapproved";
    expect(() => commercialPolicyConfiguration(document).marketCatalog!.assertEligible(scoped, market.id, scope, 150))
      .toThrow("COMMERCIAL_POLICY_NOT_APPROVED");
  });
  it("checks expiry on each operation, isolates tenant/default mutations and preserves exact assessments", () => {
    const document = marketCatalogFixture(basis, profile);
    const catalog = commercialPolicyConfiguration(document).marketCatalog!;
    const mutableContext = { ...context };
    const selected = catalog.select(mutableContext, 150);
    mutableContext.tenant_id = "other";
    selected.defaults.currency = "EUR";
    expect(selected.invoicePolicy!.assertApproved("workspace", basis, plan, 150)).toHaveProperty("policy_version");
    expect(() => selected.invoicePolicy!.assertApproved("other", basis, plan, 150)).toThrow("COMMERCIAL_MARKET_SCOPE_MISMATCH");
    expect(() => selected.invoicePolicy!.assertApproved("workspace", basis, plan, 1000)).toThrow("COMMERCIAL_MARKET_PROFILE_NOT_APPROVED");
    expect(() => selected.commercialPolicy!.assertApproved("workspace", profile, 1000)).toThrow("COMMERCIAL_MARKET_PROFILE_NOT_APPROVED");
    expect(() => selected.invoicePolicy!.assertApproved("workspace", { ...basis, period_id: "unassessed-period" }, plan, 150))
      .toThrow("BILLING_TAX_ASSESSMENT_NOT_APPROVED");
    expect(() => selected.commercialPolicy!.assertApproved("workspace", { ...profile, legal_name: "other buyer" }, 150))
      .toThrow("COMMERCIAL_QUALIFICATION_REQUIRED");
  });
  it.each([
    "profile.approval_ref", "profile.approved_at", "profile.expires_at",
    "commercial.version", "commercial.approval_ref", "commercial.approved_at", "commercial.expires_at",
    "market.approval_ref", "market.approved_at", "market.expires_at",
  ] as const)("retains exact approval identity after %s rotation even when the effective window is unchanged", (field) => {
    const document = marketCatalogFixture(basis, profile);
    const source = document.profiles[0]!;
    source.commercial!.approved_at = field.startsWith("market.") ? 130 : 110;
    source.commercial!.expires_at = field.startsWith("market.") ? 170 : 900;
    source.commercial!.markets[0]!.approved_at = 120;
    source.commercial!.markets[0]!.expires_at = 180;
    const scope = source.defaults.eligibility[0]!;
    const before = new CommercialMarketCatalog(document).assertEligible(context, source.id, scope, 150);
    const replacement = structuredClone(document);
    const target = replacement.profiles[0]!;
    switch (field) {
      case "profile.approval_ref": target.approval_ref += "-replacement"; break;
      case "profile.approved_at": target.approved_at = 105; break;
      case "profile.expires_at": target.expires_at = 950; break;
      case "commercial.version": target.commercial!.version += "-replacement"; break;
      case "commercial.approval_ref": target.commercial!.approval_ref += "-replacement"; break;
      case "commercial.approved_at": target.commercial!.approved_at = 115; break;
      case "commercial.expires_at": target.commercial!.expires_at = 850; break;
      case "market.approval_ref": target.commercial!.markets[0]!.approval_ref += "-replacement"; break;
      case "market.approved_at": target.commercial!.markets[0]!.approved_at = 125; break;
      case "market.expires_at": target.commercial!.markets[0]!.expires_at = 175; break;
    }
    const after = new CommercialMarketCatalog(replacement).assertEligible(context, source.id, scope, 150);
    expect([after.approved_at, after.expires_at]).toEqual([before.approved_at, before.expires_at]);
    expect(digest(after.approval_identity)).not.toBe(digest(before.approval_identity));
    expect(new CommercialMarketCatalog(document).assertEligible(context, source.id, scope, 150).approval_identity)
      .toEqual(before.approval_identity);
  });
  it("fails closed for missing, ambiguous, unapproved and expired profiles without inventing approvals", () => {
    for (const mutate of [
      (d: ReturnType<typeof marketCatalogFixture>) => { d.profiles[0]!.status = "unapproved"; },
      (d: ReturnType<typeof marketCatalogFixture>) => { d.profiles[0]!.approved_at = 151; },
      (d: ReturnType<typeof marketCatalogFixture>) => { d.profiles[0]!.expires_at = 150; },
    ]) {
      const document = marketCatalogFixture(basis, profile);
      mutate(document);
      const catalog = commercialPolicyConfiguration(document).marketCatalog!;
      expect(() => catalog.select(context, 150)).toThrow("COMMERCIAL_MARKET_PROFILE_NOT_APPROVED");
    }
    const document = marketCatalogFixture(basis, profile);
    document.assignments.push(structuredClone(document.assignments[0]!));
    expect(() => new CommercialMarketCatalog(document).select(context, 150)).toThrow("COMMERCIAL_MARKET_ASSIGNMENT_REQUIRED");
    document.assignments.pop();
    document.profiles.push(structuredClone(document.profiles[0]!));
    expect(() => new CommercialMarketCatalog(document).select(context, 150)).toThrow("COMMERCIAL_MARKET_PROFILE_REQUIRED");
  });
  it("rejects unknown fields, ambiguous assignments, malformed defaults, overbound catalogs and dangling references", () => {
    const mutations = [
      (d: ReturnType<typeof marketCatalogFixture>) => { Object.assign(d, { worldwide: true }); },
      (d: ReturnType<typeof marketCatalogFixture>) => { Object.assign(d.profiles[0]!.defaults, { tax_exempt: true }); },
      (d: ReturnType<typeof marketCatalogFixture>) => { d.profiles[0]!.defaults.tax!.numerator = "1e2"; },
      (d: ReturnType<typeof marketCatalogFixture>) => { d.profiles[0]!.defaults.eligibility = []; },
      (d: ReturnType<typeof marketCatalogFixture>) => { d.profiles[0]!.defaults.retention_profile_ref = ""; },
      (d: ReturnType<typeof marketCatalogFixture>) => { d.assignments[0]!.profile_id = "missing"; },
      (d: ReturnType<typeof marketCatalogFixture>) => { d.assignments.push(structuredClone(d.assignments[0]!)); },
      (d: ReturnType<typeof marketCatalogFixture>) => { d.profiles.push(structuredClone(d.profiles[0]!)); },
      (d: ReturnType<typeof marketCatalogFixture>) => { d.profiles = Array.from({ length: 65 }, () => d.profiles[0]!); },
    ];
    for (const mutate of mutations) {
      const document = marketCatalogFixture(basis, profile);
      mutate(document);
      expect(() => commercialPolicyConfiguration(document)).toThrow("Invalid protected commercial policy configuration");
    }
  });
});
