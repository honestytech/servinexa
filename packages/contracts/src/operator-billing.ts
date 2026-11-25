// Company expenses are a separate, Operator-only ledger, never customer prices.
export type OperatorBillingKind =
  | "tariff"
  | "period"
  | "usage"
  | "cost_snapshot"
  | "statement"
  | "reconciliation"
  | "payment";
export interface OperatorBillingRecord<T = unknown> {
  kind: OperatorBillingKind;
  id: string;
  operator_id: string;
  actor_id: string;
  created_at: number;
  request: unknown;
  data: T;
}
export interface OperatorTariff {
  id: string;
  agreement_ref: string;
  currency: string;
  minor_unit_exponent: number;
  effective_at: number;
  expires_at: number;
  fixed_fee_minor: string;
  included_quantity: string;
  unit_divisor: string;
  tier_method: "flat" | "graduated" | "volume";
  // Limits apply to billable units after the included allowance.
  bands: { up_to_quantity: string | null; unit_minor: string }[];
  approval_ref: string;
  terms: string;
}
export interface OperatorCostPeriod {
  id: string;
  tariff_id: string;
  starts_at: number;
  ends_at: number;
  approval_ref: string;
}
export interface OperatorCostUsage {
  id: string;
  period_id: string;
  receipt_ref: string;
  tenant_id: string;
  application_id: string;
  quantity: string;
  occurred_at: number;
  service_tier: "live" | "trial";
  evidence_ref: string;
  customer_usage_id?: string;
}
export interface OperatorCostSnapshot {
  id: string;
  period: OperatorCostPeriod;
  tariff: OperatorTariff;
  quantity: string;
  trial_quantity: string;
  billable_quantity: string;
  usage_minor: string;
  subtotal_minor: string;
  rounding_policy: "period_half_up";
  liability: "servinexa";
}
export interface OperatorStatement {
  id: string;
  period_id: string;
  reference: string;
  currency: string;
  minor_unit_exponent: number;
  quantity: string;
  subtotal_minor: string;
  tax_minor: string;
  total_minor: string;
  issued_at: number;
  evidence_ref: string;
}
export interface OperatorReconciliationRequest {
  id: string;
  snapshot_id: string;
  statement_id: string;
  evidence_ref: string;
  approval_ref: string;
  approved_difference_minor?: string;
  accept_quantity_difference?: boolean;
  reason?: string;
}
export interface OperatorReconciliation extends OperatorReconciliationRequest {
  expected_quantity: string;
  statement_quantity: string;
  expected_subtotal_minor: string;
  statement_subtotal_minor: string;
  difference_minor: string;
  operator_tax_minor: string;
  status: "matched" | "open" | "variance_approved";
}
export interface OperatorStatementPayment {
  id: string;
  statement_id: string;
  account_ref: string;
  reference: string;
  amount_minor: string;
  paid_at: number;
  evidence_ref: string;
}
export interface OperatorStatementBalance {
  statement_id: string;
  currency: string;
  minor_unit_exponent: number;
  total_minor: string;
  paid_minor: string;
  outstanding_minor: string;
  status: "unpaid" | "partially_paid" | "paid";
}
