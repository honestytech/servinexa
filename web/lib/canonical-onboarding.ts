import {
  emptyProfile,
  type BusinessProfile,
  type VerificationCase,
} from "./onboarding";

export interface CanonicalOnboarding {
  approval_mode?: "external";
  workspace_approval?: VerificationCase["workspace_approval"];
  workspace_approval_current?: boolean;
  profile: Partial<BusinessProfile>;
  status: VerificationCase["status"];
  revision: number;
  production_allowed: boolean;
  documents_configured?: boolean;
  review_due_at: number | null;
  requirements: string[];
  documents: (VerificationCase["documents"][number] & {
    retention_until: number;
  })[];
  members: VerificationCase["members"];
  events?: VerificationCase["events"];
}
export function canonicalOnboarding(
  tenant: string,
  source: CanonicalOnboarding,
): VerificationCase {
  const labels: Record<string, string> = {
    business_registration: "Business registration",
    representative_authorization: "Representative authorization",
  };
  return {
    approval_mode: source.approval_mode,
    workspace_approval: source.workspace_approval,
    workspace_approval_current: source.workspace_approval_current === true,
    customer_id: tenant,
    profile: { ...emptyProfile, ...source.profile },
    status: source.status,
    revision: source.revision,
    production_allowed: source.production_allowed === true,
    documents_configured: source.documents_configured === true,
    review_due_at: source.review_due_at,
    requirements: source.requirements.map((id) => ({
      id,
      label: labels[id] ?? id,
      required: true,
    })),
    documents: source.documents,
    members: source.members,
    events: source.events ?? [],
  };
}
