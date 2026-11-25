/** Offline maintenance evidence, not a claim of subject-wide or provider erasure. */
export interface PrivacyScope {
  tenantId: string;
  applicationId: string;
  environment: "sandbox" | "production";
}

export interface PrivacyReport {
  scope: "application-preview-retention";
  deleteCounts: {
    conversations: number;
    invocations: number;
    confirmations: number;
    turns: number;
    simulations: number;
  };
  retained: readonly string[];
  unsupported: readonly string[];
  youngerPreviews: number;
  replayFences: number;
}

export interface PrivacyPlan {
  digest: string;
  fingerprint: string;
  policyDigest: string;
  cutoff: number;
  expiresAt: number;
  report: PrivacyReport;
}

export interface PrivacyRequest extends PrivacyScope {
  requestId: string;
  evidenceRef: string;
  createdBy: string;
  verifiedBy: string | null;
  verificationRef: string | null;
  revision: number;
  hold: boolean;
  status: "unverified" | "verified" | "planned" | "partial";
  plan: PrivacyPlan | null;
  removed: PrivacyReport["deleteCounts"] | null;
  inventory: Pick<PrivacyReport, "retained" | "unsupported"> & {
    supported: readonly string[];
  };
}

export interface PrivacyLedgerExport {
  schemaVersion: 1;
  deployment: string;
  sequence: number;
  headDigest: string;
  requests: readonly Pick<
    PrivacyRequest,
    | "requestId"
    | "tenantId"
    | "applicationId"
    | "environment"
    | "evidenceRef"
    | "createdBy"
    | "verifiedBy"
    | "verificationRef"
    | "revision"
    | "hold"
    | "status"
    | "plan"
    | "removed"
    | "inventory"
  >[];
  replayFenceCount: number;
  replayFenceDigest: string;
  exportDigest: string;
}
