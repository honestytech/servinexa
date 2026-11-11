export interface BusinessProfile {
  name: string;
  country: string;
  registration_number: string;
  business_address: string;
  representative_name: string;
  representative_email: string;
  service_description: string;
}
export type VerificationStatus =
  | "draft"
  | "submitted"
  | "under_review"
  | "needs_information"
  | "approved"
  | "rejected"
  | "suspended";
export interface VerificationCase {
  approval_mode?: "external";
  workspace_approval?: import("@servinexa/contracts").WorkspaceApproval | null;
  workspace_approval_current?: boolean;
  legacy?: boolean;
  customer_id: string;
  profile: BusinessProfile;
  status: VerificationStatus;
  revision: number;
  production_allowed: boolean;
  documents_configured?: boolean;
  review_due_at: number | null;
  requirements: { id: string; label: string; required: boolean }[];
  documents: {
    stored?: boolean;
    id: string;
    category: string;
    content_type: string;
    size: number;
    created_at: number;
    expires_at: number | null;
  }[];
  events: {
    id: string;
    action: string;
    actor: string;
    reason: string;
    created_at: number;
  }[];
  members: { id: string; email: string; role: "admin" | "editor" | "viewer" }[];
}
export const profileFields: {
  key: keyof BusinessProfile;
  label: string;
  max: number;
}[] = [
  { key: "name", label: "Business name", max: 120 },
  { key: "country", label: "Country (two-letter code)", max: 2 },
  { key: "registration_number", label: "Registration number", max: 120 },
  { key: "business_address", label: "Business address", max: 500 },
  { key: "representative_name", label: "Authorized representative", max: 120 },
  { key: "representative_email", label: "Representative email", max: 254 },
  { key: "service_description", label: "Intended USSD service", max: 2000 },
];
export const emptyProfile: BusinessProfile = {
  name: "",
  country: "",
  registration_number: "",
  business_address: "",
  representative_name: "",
  representative_email: "",
  service_description: "",
};
export const dateLabel = (value: number | null) =>
  value ? new Date(value * 1000).toLocaleDateString() : "Not specified";
