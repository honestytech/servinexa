import type { CommercialProfile, InvoiceBasis } from "@servinexa/contracts";
import type { CommercialMarketCatalogDocument } from "../../apps/api/src/application/commercial-market-catalog.js";

export function marketCatalogFixture(basis: InvoiceBasis, profile: CommercialProfile): CommercialMarketCatalogDocument {
  const approval = {
    status: "approved" as const, approval_ref: "synthetic-market-approval",
    approved_at: 100, expires_at: 1000,
  };
  const scope = {
    country: "CD", sector: "synthetic-sector", channel: "web_chat", provider: "none",
    runtime_placement: profile.runtime_placement, processing_region: "synthetic-region",
  };
  return {
    schema_version: 2,
    profiles: [{
      ...approval, id: "synthetic-market-v1",
      defaults: {
        seller: structuredClone(basis.seller),
        buyer_jurisdiction: basis.buyer.jurisdiction,
        currency: basis.currency, minor_unit_exponent: basis.minor_unit_exponent,
        fx: structuredClone(basis.fx), tax: structuredClone(basis.tax),
        payment_terms: basis.payment_terms, eligibility: [structuredClone(scope)],
        retention_profile_ref: "synthetic-retention-v1",
      },
      invoice: {
        ...approval, version: "synthetic-invoice-v1",
        sellers: [structuredClone(basis.seller)], buyer_jurisdictions: [basis.buyer.jurisdiction],
        currencies: [{ currency: "USD", minor_unit_exponent: 2 },
          { currency: basis.currency, minor_unit_exponent: basis.minor_unit_exponent }],
        fx_sources: [basis.fx.source_ref],
        assessments: [{ ...approval, tenant_id: "workspace", basis: structuredClone(basis) }],
      },
      commercial: {
        ...approval, version: "synthetic-commercial-v1", markets: [{ ...approval, ...scope }],
        qualifications: [{
          ...approval, tenant_id: "workspace", profile: structuredClone(profile), scope: [structuredClone(scope)],
          consent_ref: "synthetic-consent", opt_out_ref: "synthetic-opt-out",
          residency_ref: "synthetic-residency", retention_ref: "synthetic-retention-v1",
          provider_asset_ownership: "not_applicable", provider_asset_ref: "synthetic-no-provider",
          export_ref: "synthetic-export", offboarding_ref: "synthetic-offboarding",
        }],
      },
    }],
    assignments: [{ tenant_id: "workspace", application_id: null, environment: "production", profile_id: "synthetic-market-v1" }],
  };
}
