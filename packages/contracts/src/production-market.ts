import type { CommercialMarketScope } from "./commercial-onboarding.js";

export interface ProductionMarketProfile {
  id: string;
  approval_ref: string;
  approved_at: number;
  expires_at: number;
  scopes: CommercialMarketScope[];
}
export interface ProductionMarketQualification {
  tenant_id: string;
  profile_id: string;
  revision: number;
  state: "approved" | "revoked";
  country: string;
  sector: string;
  profile_digest: string;
  verification_revision: number;
  verification_digest: string;
  approved_by: string;
  approved_at: number;
  expires_at: number;
  reason: string;
}
export interface ProductionMarketQualificationChange {
  expected_revision: number;
  profile_id: string;
  sector: string;
  state: ProductionMarketQualification["state"];
  expires_at: number;
  reason: string;
}
