// Commercial billing is workspace-scoped and independent of per-user AI credits.
// A sponsor is an explicitly contracted third-party payer, not Servinexa or a carrier by implication.
export type BillingParty = "customer" | "sponsor";
export type BillingKind =
  | "plan"
  | "period"
  | "entitlement"
  | "usage"
  | "invoice"
  | "adjustment"
  | "invoice_identity"
  | "invoice_basis"
  | "invoice_snapshot"
  | "invoice_issue"
  | "payment"
  | "payment_allocation"
  | "allocation_reversal"
  | "credit_note"
  | "payment_refund"
  | "billing_reconciliation";
export interface CommercialPlan {
  // Immutable workspace-scoped plan-version key; a new version uses a new id.
  id: string;
  version: string;
  currency: string;
  minor_unit_exponent: number;
  subscription_minor: string;
  included_usage_quantity: string;
  // Explicit minor-unit numerator per unit_divisor conversations; never a step/retry price.
  usage_unit_minor: string;
  // Canonical positive integer, up to 12 digits; omitted means "1".
  unit_divisor?: string;
  // Persisted on new snapshots; omitted means cumulative period half-up rounding.
  rounding_policy?: "period_half_up";
  usage_metric: "conversation";
  overage_enabled?: boolean;
  overage_approval_ref?: string;
  overage_spend_cap_minor: string;
  subscription_owner: BillingParty;
  usage_owner: BillingParty;
  sponsor_ref?: string;
  provider_fee_policy?: "customer_direct" | "included_in_subscription";
  // Financial treatment only; this never authorizes real-SIM Trial execution.
  service_tier?: "live" | "trial";
  terms: string;
  tax_terms: string;
}
export interface BillingPeriod {
  id: string;
  plan_id: string;
  starts_at: number;
  ends_at: number;
}
export interface EntitlementChange {
  id: string;
  revision: number;
  period: BillingPeriod;
  state: "active" | "suspended";
  reason: string;
}
export interface WorkspaceEntitlement extends Omit<
  EntitlementChange,
  "revision"
> {
  revision: number;
}
export interface BillingUsage {
  // Stable logical measurement id, reused on delivery retries; never an engine-step id.
  id: string;
  period_id: string;
  metric: "conversation";
  quantity: string;
  // Conversation admission time, not each retry, recovery or engine transition.
  occurred_at: number;
  source?: ManagedConversation;
}
export interface ManagedConversation {
  tenant_id: string;
  application_id: string;
  binding_id: string;
  version_id: string;
  conversation_id: string;
  channel: "web_chat" | "whatsapp" | "ussd";
  surface: "channel" | "website" | "hybrid";
  hybrid_authority?: {
    kind: "servinexa.hybrid-online-conversation-usage/1";
    runtime_id: string;
    enrollment_id: string;
    release_id: string;
    runtime_digest: string;
    machine_key_id: string;
    business_digest: string;
    policy_digest: string;
    approval_ref: string;
  };
}
export interface BillingUsageTotals {
  reserved_quantity?: string;
  quantity: string;
  managed_quantity: string;
  positive_adjustments_minor: string;
}
export interface BillingAllowance extends BillingUsageTotals {
  included_remaining: string;
  overage_quantity: string;
  estimated_overage_minor: string;
  remaining_spend_minor: string;
  blocker: "BILLING_ALLOWANCE_EXHAUSTED" | "BILLING_SPEND_CAP_REACHED" | null;
}
export interface InvoiceRequest {
  id: string;
  period_id: string;
  payer: BillingParty;
  include_subscription: boolean;
  usage_ids: string[];
  reason: string;
}
export interface InvoiceLine {
  source: string;
  quantity: string;
  included_quantity: string;
  billable_quantity: string;
  unit_minor: string;
  unit_divisor: string;
  amount_minor: string;
}
export interface WorkspaceInvoice {
  id: string;
  period: BillingPeriod;
  plan: CommercialPlan;
  payer: BillingParty;
  lines: InvoiceLine[];
  total_minor: string;
  usage: {
    quantity: string;
    included_quantity: string;
    overage_quantity: string;
    overage_minor: string;
  };
  status: "draft";
  legal_number: null;
  tax_calculation: "not_performed";
  rounding_policy: "period_half_up";
  // Recording an invoice never collects payment or establishes settlement.
  collection: "not_enabled";
}
export interface BillingPeriodConsumption {
  included_quantity: string;
  overage_quantity: string;
  // Gross invoiced overage plus positive corrections. Credits never replenish this budget.
  overage_minor: string;
}
export interface InvoiceAdjustment {
  id: string;
  invoice_id: string;
  amount_minor: string;
  reason: string;
}
export interface InvoiceIdentity {
  // An externally approved identity version, not a mutable workspace profile.
  version_ref: string;
  legal_name: string;
  billing_address: string;
  jurisdiction: string;
  tax_identifiers: { scheme: string; value: string }[];
}
export interface InvoiceBasis {
  id: string;
  period_id: string;
  payer: BillingParty;
  seller: InvoiceIdentity;
  buyer: InvoiceIdentity;
  approval_ref: string;
  payment_terms: string;
  currency: string;
  minor_unit_exponent: number;
  // Target major units per source major unit. Same-currency bases require 1/1.
  fx: {
    numerator: string;
    denominator: string;
    source_ref: string;
    effective_at: number;
  };
  tax: {
    status: "assessed";
    treatment: string;
    decision_ref: string;
    assessed_at: number;
    // Tax-exclusive, invoice-wide rate; zero requires the same explicit assessment.
    numerator: string;
    denominator: string;
  };
  rounding_policy: "invoice_subtotal_then_tax_half_up";
}
export interface InvoiceSnapshotRequest {
  id: string;
  invoice_id: string;
  basis_id: string;
}
export interface InvoicePolicyApproval {
  policy_version: string;
  assessment_ref: string;
  approved_at: number;
  expires_at: number;
}
export interface InvoiceSnapshot {
  id: string;
  invoice: BillingRecord<WorkspaceInvoice>;
  basis: BillingRecord<InvoiceBasis>;
  // Absent on legacy snapshots; never inferred from operator-entered free text.
  policy_approval?: InvoicePolicyApproval;
  // Plan-currency adjustments recorded at snapshot time, never an FX adjustment.
  adjustments_minor: string;
  source_subtotal_minor: string;
  currency: string;
  minor_unit_exponent: number;
  subtotal_minor: string;
  tax_minor: string;
  total_minor: string;
  tax_calculation: "operator_assessed";
  rounding_policy: "invoice_subtotal_then_tax_half_up";
  status: "draft";
  legal_number: null;
  collection: "not_enabled";
}
export interface BillingRecord<T = unknown> {
  kind: BillingKind;
  id: string;
  tenant_id: string;
  actor_id: string;
  created_at: number;
  request: unknown;
  data: T;
}
export interface BillingStatus {
  entitlement: WorkspaceEntitlement | null;
  metering_enabled?: boolean;
  allowance?: BillingAllowance;
  production_allowed: boolean;
  blocker:
    | "BILLING_ENTITLEMENT_REQUIRED"
    | "BILLING_SUSPENDED"
    | "BILLING_PERIOD_INACTIVE"
    | "BILLING_ALLOWANCE_EXHAUSTED"
    | "BILLING_SPEND_CAP_REACHED"
    | null;
}
export interface BillingPage {
  items: BillingRecord[];
  offset: number;
  limit: number;
}

export interface InvoiceIssueRequest {
  id: string;
  snapshot_id: string;
  issuer_ref: string;
  legal_number: string;
  issued_at: number;
  due_at: number;
  approval_ref: string;
}
export interface IssuedInvoice extends InvoiceIssueRequest {
  invoice_id: string;
  snapshot: BillingRecord<InvoiceSnapshot>;
  status: "issued";
  collection: "manual";
}
export interface ManualPayment {
  id: string;
  payer: BillingParty;
  account_ref: string;
  reference: string;
  currency: string;
  minor_unit_exponent: number;
  amount_minor: string;
  received_at: number;
  evidence_ref: string;
}
export interface PaymentAllocation {
  id: string;
  payment_id: string;
  issue_id: string;
  amount_minor: string;
  approval_ref: string;
}
export interface PaymentRefund {
  id: string;
  payment_id: string;
  account_ref: string;
  reference: string;
  amount_minor: string;
  refunded_at: number;
  evidence_ref: string;
}
export interface PaymentBalance {
  payment_id: string;
  currency: string;
  minor_unit_exponent: number;
  amount_minor: string;
  allocated_minor: string;
  refunded_minor: string;
  available_minor: string;
}
export interface AllocationReversal {
  id: string;
  allocation_id: string;
  reason: string;
  approval_ref: string;
}
export interface InvoiceCreditNote {
  id: string;
  issue_id: string;
  legal_number: string;
  amount_minor: string;
  reason: string;
  approval_ref: string;
  issued_at: number;
}
export interface InvoiceBalance {
  issue_id: string;
  currency: string;
  minor_unit_exponent: number;
  invoice_minor: string;
  credits_minor: string;
  allocated_minor: string;
  due_minor: string;
  outstanding_minor: string;
  overpayment_minor: string;
  status: "unpaid" | "partially_paid" | "paid" | "credit_balance";
  overdue: boolean;
}
export interface BillingReconciliationRequest {
  id: string;
  issue_id: string;
  evidence_ref: string;
  approval_ref: string;
}
export interface BillingReconciliation extends BillingReconciliationRequest {
  balance: InvoiceBalance;
  status: "matched" | "open";
}
