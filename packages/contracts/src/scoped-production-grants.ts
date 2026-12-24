import type { CommercialMarketScope } from "./commercial-onboarding.js";

/** Exact immutable publication scope; never accepted as tenant authority. */
export interface ScopedProductionTarget {
  tenant_id: string;
  application_id: string;
  binding_id: string;
  publication_id: string;
}

export type ProductionMarketScope = CommercialMarketScope;

export interface ProductionWorkspaceSuspension {
  tenant_id: string;
  revision: number;
  state: "active" | "suspended";
  changed_by: string;
  changed_at: number;
  reason: string;
}

export interface ProductionStandingRule {
  tenant_id: string;
  market: ProductionMarketScope;
  revision: number;
  state: "approved" | "revoked";
  approved_by: string;
  approved_at: number;
  expires_at: number;
  max_grant_seconds: number;
  reason: string;
}

export interface ProductionGlobalStandingRule extends Omit<
  ProductionStandingRule,
  "tenant_id"
> {
  market_profile_id: string;
}

export interface ScopedProductionGrant extends ScopedProductionTarget {
  revision: number;
  state: "active" | "denied" | "revoked";
  operator_revoked?: true;
  fingerprint: string;
  market: ProductionMarketScope;
  market_profile_id: string;
  verification_revision: number;
  verification_digest: string;
  eligibility_digest: string;
  authorization: "standing_rule" | "operator" | "channel_owner";
  channel_revision?: number;
  rule_revision: number | null;
  global_rule_revision: number | null;
  authorized_by: string;
  updated_at: number;
  expires_at: number;
  reason: string;
}

export interface ProductionActivationRequest {
  request_id: string;
  expected_revision: number;
  expires_at: number;
  reason: string;
  expected_eligibility_digest?: string;
}

export interface ProductionGrantDecision {
  id: string;
  request_id: string;
  target: ScopedProductionTarget;
  actor_id: string;
  operation: "request" | "approve" | "revoke";
  decided_at: number;
  outcome: "active" | "denied" | "revoked";
  blockers: string[];
  grant: ScopedProductionGrant;
}

export interface ScopedProductionGrantPage {
  state_basis: "recorded";
  grants: ScopedProductionGrant[];
  next_cursor: { binding_id: string; publication_id: string } | null;
}

export interface ScopedProductionGrantInspection {
  grant: ScopedProductionGrant | null;
  admission: "absent" | "allowed" | "denied";
  approval_context?: {
    eligibility_digest: string;
    provider_connection_id: string;
    configuration_revision: number;
  };
}
