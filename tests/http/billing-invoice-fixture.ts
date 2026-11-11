import type { InvoiceBasis } from "@servinexa/contracts";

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
      tax_identifiers: [{ scheme: "synthetic-registration", value: "fixture-seller" }],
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
      treatment: "Synthetic invoice-wide tax-exclusive assessment; not a legal rule.",
      decision_ref: "synthetic-tax-review",
      assessed_at: 140,
      numerator: "1",
      denominator: "10",
    },
    rounding_policy: "invoice_subtotal_then_tax_half_up",
  };
}
