import type { BillingPeriod, CommercialPlan } from "./billing.js";

export interface CommercialProfile {
  revision: number;
  legal_name: string;
  billing_address: string;
  jurisdiction: string;
  currency: string;
  minor_unit_exponent: number;
  tax_treatment: string;
  payment_terms: string;
  runtime_placement: "managed_gcp" | "customer_premises" | "hybrid";
  contract_refs: string[];
}
export interface CommercialProfileChange extends Omit<
  CommercialProfile,
  "revision"
> {
  revision: number;
  // Server-only metadata; neither audit events nor response DTOs contain these.
  source_ref?: string;
  private_business_note?: string;
}
export interface CommercialOfferRequest {
  id: string;
  revision: number;
  profile_revision: number;
  plan: CommercialPlan;
}
export interface CommercialOffer {
  id: string;
  created_at: number;
  profile: CommercialProfile;
  plan: CommercialPlan;
}
export interface CommercialAcceptance {
  offer_id: string;
  actor_id: string;
  accepted_at: number;
}
export interface CommercialAcceptanceRequest {
  revision: number;
  offer_id: string;
}
export interface CommercialActivationRequest {
  id: string;
  revision: number;
  offer_id: string;
  state: "active" | "suspended";
  starts_at: number;
  ends_at: number;
  reason: string;
}
export interface CommercialActivation {
  id: string;
  offer_id: string;
  state: "active" | "suspended";
  period: BillingPeriod;
  entitlement_id: string;
  entitlement_revision: number;
  reason: string;
  requested_at: number;
  requested_by: string;
  phase: "pending" | "completed";
}
export interface CommercialOnboardingStatus {
  revision: number;
  profile: CommercialProfile | null;
  offers: { offer: CommercialOffer; acceptance: CommercialAcceptance | null }[];
  pending_activation: CommercialActivation | null;
  current_activation: CommercialActivation | null;
  collection: "not_enabled";
}
