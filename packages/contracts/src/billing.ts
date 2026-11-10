// Commercial billing is workspace-scoped and independent of per-user AI credits.
// A sponsor is an explicitly contracted third-party payer, not Servinexa or a carrier by implication.
export type BillingParty = "customer" | "sponsor";
export type BillingKind =
  "plan" | "period" | "entitlement" | "usage" | "invoice" | "adjustment";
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
  production_allowed: boolean;
  blocker:
    | "BILLING_ENTITLEMENT_REQUIRED"
    | "BILLING_SUSPENDED"
    | "BILLING_PERIOD_INACTIVE"
    | null;
}
export interface BillingPage {
  items: BillingRecord[];
  offset: number;
  limit: number;
}
