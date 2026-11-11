import {
  type InvoiceBasis,
  type InvoiceIdentity,
  type InvoiceSnapshot,
  type BillingRecord,
  type WorkspaceInvoice,
} from "@servinexa/contracts";
import { ControlRejected } from "./control-policy.js";

const invalid = (): never => {
  throw new ControlRejected(422, "INVALID_BILLING_INPUT");
};
function fields(value: unknown, keys: string[]) {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  const record = value as Record<string, unknown>;
  if (Object.keys(record).length !== keys.length ||
    keys.some((key) => record[key] === undefined) ||
    Object.keys(record).some((key) => !keys.includes(key))) invalid();
}
function text(value: unknown, limit = 2000): asserts value is string {
  if (typeof value !== "string" || !value.trim() || value.length > limit) invalid();
}
function key(value: unknown) {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value)) invalid();
}
function ratio(numerator: unknown, denominator: unknown, zero = false) {
  for (const value of [numerator, denominator])
    if (typeof value !== "string" || !/^(0|[1-9][0-9]{0,17})$/.test(value)) invalid();
  if (denominator === "0" || (!zero && numerator === "0")) invalid();
}
function time(value: unknown, now: number) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 ||
    value > now || value > 253402300799) invalid();
}
function identity(value: InvoiceIdentity) {
  fields(value, ["version_ref", "legal_name", "billing_address", "jurisdiction", "tax_identifiers"]);
  key(value.version_ref);
  text(value.legal_name, 500);
  text(value.billing_address);
  text(value.jurisdiction, 200);
  if (!Array.isArray(value.tax_identifiers) || value.tax_identifiers.length > 10) invalid();
  for (const identifier of value.tax_identifiers) {
    fields(identifier, ["scheme", "value"]);
    text(identifier.scheme, 100);
    text(identifier.value, 200);
  }
}
export function validateInvoiceBasis(value: InvoiceBasis, now: number) {
  if (value && typeof value === "object" && (!value.tax || value.tax.status !== "assessed"))
    throw new ControlRejected(422, "BILLING_TAX_ASSESSMENT_REQUIRED");
  fields(value, ["id", "period_id", "payer", "seller", "buyer", "approval_ref",
    "payment_terms", "currency", "minor_unit_exponent", "fx", "tax", "rounding_policy"]);
  key(value.id);
  key(value.period_id);
  if (!["customer", "sponsor"].includes(value.payer)) invalid();
  identity(value.seller);
  identity(value.buyer);
  text(value.approval_ref);
  text(value.payment_terms);
  if (typeof value.currency !== "string" || !/^[A-Z]{3}$/.test(value.currency) ||
    !Number.isInteger(value.minor_unit_exponent) || value.minor_unit_exponent < 0 ||
    value.minor_unit_exponent > 6 ||
    value.rounding_policy !== "invoice_subtotal_then_tax_half_up") invalid();
  fields(value.fx, ["numerator", "denominator", "source_ref", "effective_at"]);
  ratio(value.fx.numerator, value.fx.denominator);
  text(value.fx.source_ref);
  time(value.fx.effective_at, now);
  if (!value.tax || value.tax.status !== "assessed")
    throw new ControlRejected(422, "BILLING_TAX_ASSESSMENT_REQUIRED");
  fields(value.tax, ["status", "treatment", "decision_ref", "assessed_at", "numerator", "denominator"]);
  text(value.tax.treatment);
  text(value.tax.decision_ref);
  time(value.tax.assessed_at, now);
  ratio(value.tax.numerator, value.tax.denominator, true);
}
export function assertInvoiceBasisCurrency(basis: InvoiceBasis, plan: WorkspaceInvoice["plan"]) {
  if (basis.currency === plan.currency &&
    (basis.fx.numerator !== "1" || basis.fx.denominator !== "1")) invalid();
}
function bounded(value: bigint) {
  if (value < 0n || value > 999999999999999999n) invalid();
  return value.toString();
}
function halfUp(numerator: bigint, denominator: bigint) {
  return (2n * numerator + denominator) / (2n * denominator);
}
export function calculateInvoiceSnapshot(
  id: string,
  invoice: BillingRecord<WorkspaceInvoice>,
  basis: BillingRecord<InvoiceBasis>,
  adjustments: string,
): InvoiceSnapshot {
  const terms = basis.data;
  const source = invoice.data;
  const subtotal = bounded(BigInt(source.total_minor) + BigInt(adjustments));
  const converted = bounded(halfUp(
    BigInt(subtotal) * BigInt(terms.fx.numerator) * 10n ** BigInt(terms.minor_unit_exponent),
    BigInt(terms.fx.denominator) * 10n ** BigInt(source.plan.minor_unit_exponent),
  ));
  const tax = bounded(halfUp(BigInt(converted) * BigInt(terms.tax.numerator), BigInt(terms.tax.denominator)));
  return {
    id,
    invoice,
    basis,
    adjustments_minor: adjustments,
    source_subtotal_minor: subtotal,
    currency: terms.currency,
    minor_unit_exponent: terms.minor_unit_exponent,
    subtotal_minor: converted,
    tax_minor: tax,
    total_minor: bounded(BigInt(converted) + BigInt(tax)),
    tax_calculation: "operator_assessed",
    rounding_policy: terms.rounding_policy,
    status: "draft",
    legal_number: null,
    collection: "not_enabled",
  };
}
