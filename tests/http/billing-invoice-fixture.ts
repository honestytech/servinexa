import type { InvoiceBasis } from "@servinexa/contracts";
import type {
  CommercialPolicy,
  InvoicePolicy,
} from "../../apps/api/src/application/commercial-policy.js";

// Test doubles isolate existing ledger/lifecycle tests from policy qualification tests.
export const syntheticInvoicePolicy: InvoicePolicy = {
  assertApproved: () => ({
    policy_version: "synthetic-policy-v1",
    assessment_ref: "synthetic-review",
    approved_at: 100,
    expires_at: 1000,
  }),
};
export const syntheticCommercialPolicy: CommercialPolicy = {
  assertApproved: (_tenant, profile) => ({
    policy_version: "synthetic-policy-v1",
    qualification_ref: "synthetic-qualification",
    approved_at: 100,
    expires_at: 1000,
    scope: [
      {
        country: "CD",
        sector: "synthetic-sector",
        channel: "web_chat",
        provider: "none",
        runtime_placement: profile.runtime_placement,
        processing_region: "synthetic-region",
      },
    ],
    requirements: {
      consent_ref: "synthetic-consent",
      opt_out_ref: "synthetic-opt-out",
      residency_ref: "synthetic-residency",
      retention_ref: "synthetic-retention",
      provider_asset_ownership: "not_applicable",
      provider_asset_ref: "synthetic-none",
      export_ref: "synthetic-export",
      offboarding_ref: "synthetic-offboarding",
    },
  }),
};

export function invoiceBasisFixture(period = "period-1"): InvoiceBasis {
  return {
    id: "basis-v1",
    period_id: period,
    payer: "customer",
    seller: {
      version_ref: "synthetic-seller-v1",
      legal_name: "Synthetic Seller",
      billing_address: "Owned fixture address A",
      jurisdiction: "Synthetic seller jurisdiction",
      tax_identifiers: [
        { scheme: "synthetic-registration", value: "fixture-seller" },
      ],
    },
    buyer: {
      version_ref: "synthetic-buyer-v1",
      legal_name: "Synthetic Buyer",
      billing_address: "Owned fixture address B",
      jurisdiction: "Synthetic buyer jurisdiction",
      tax_identifiers: [],
    },
    approval_ref: "synthetic-finance-approval",
    payment_terms: "Synthetic reviewed invoice-first terms; no collection.",
    currency: "JPY",
    minor_unit_exponent: 0,
    fx: {
      numerator: "3",
      denominator: "2",
      source_ref: "synthetic-fx-decision",
      effective_at: 140,
    },
    tax: {
      status: "assessed",
      treatment:
        "Synthetic invoice-wide tax-exclusive assessment; not a legal rule.",
      decision_ref: "synthetic-tax-review",
      assessed_at: 140,
      numerator: "1",
      denominator: "10",
    },
    rounding_policy: "invoice_subtotal_then_tax_half_up",
  };
}

export function commercialBrowserInvoiceBasis(): InvoiceBasis {
  const basis = invoiceBasisFixture("synthetic-financial-period");
  return {
    ...basis,
    id: "synthetic-financial-basis",
    fx: { ...basis.fx, numerator: "1", denominator: "1" },
    tax: { ...basis.tax, numerator: "0" },
  };
}
