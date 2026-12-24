export type StudioRole = "admin" | "editor" | "viewer" | "operator";
export interface ControlIdentity {
  actor_id: string;
  tenant_id: string | null;
  role: StudioRole;
  development: boolean;
  production_allowed: boolean;
  session_expires_at?: number;
  native_ussd_configured?: true;
  native_whatsapp_configured?: true;
  native_meta_whatsapp_configured?: true;
  scoped_production_configured?: true;
  meta_onboarding_configured?: true;
}
export interface ProductionGrant {
  binding_id: string;
  version_id: string;
  fingerprint: string;
}
export interface WorkspaceApproval {
  revision: number;
  state: "approved" | "revoked";
  reference: string;
  approved_by: string;
  approved_at: number;
  expires_at: number;
  changed_by: string;
  changed_at: number;
  reason: string;
}
export interface WorkspaceApprovalEvent {
  id: string;
  actor: string;
  reason: string;
  created_at: number;
  approval: WorkspaceApproval;
}
export interface WorkspaceApprovalChange {
  revision: number;
  state: "approved" | "revoked";
  reason: string;
  reference?: string;
  expires_at?: number;
}
export interface ProductionStatus {
  approval_mode?: "external";
  workspace_approval?: WorkspaceApproval | null;
  workspace_approval_current?: boolean;
  workspace_approval_events?: WorkspaceApprovalEvent[];
  configured: boolean;
  production_allowed: boolean;
  state: "inactive" | "active" | "suspended" | "blocked";
  revision: number;
  expires_at: number | null;
  blockers: string[];
  grants: ProductionGrant[];
  candidates: (ProductionGrant & {
    name: string;
    audience?: "website_visitors";
    origins?: string[];
  })[];
}
export interface CanvasMetadata {
  positions: Record<string, { x: number; y: number }>;
  names: Record<string, string>;
}
export interface ExperienceDocument {
  definition: string;
  capabilities: string;
  canvas: CanvasMetadata;
  api_imports?: Record<string, { document: string; operation: string }>;
  api_connections?: Record<string, string>;
}
export interface StudioApplication {
  id: string;
  tenant_id: string;
  name: string;
  description: string;
  status: "active" | "archived";
  version: number;
  created_at: number;
  availability?: AvailabilityRecord;
  version_availability?: Record<string, AvailabilityRecord>;
  environment?: ApplicationEnvironment;
  source_application_id?: string;
  offboarding?: {
    requested_at: number;
    requested_by: string;
    reason: string;
    credentials_revoked_at: number | null;
  };
}
export type ApplicationEnvironment = "sandbox" | "production";
export function applicationEnvironment(
  application: Pick<StudioApplication, "environment">,
): ApplicationEnvironment {
  return application.environment ?? "production";
}
export interface PublicationSource {
  application_id: string;
  version_id: string;
  fingerprint: string;
}
export interface ApplicationPromotion {
  application: StudioApplication;
  draft: StudioDraft;
  created: boolean;
}
export type AvailabilityState = "active" | "paused" | "unpublished";
export interface AvailabilityRecord {
  state: AvailabilityState;
  revision: number;
  changed_at: number | null;
  changed_by: string | null;
  reason: string;
}
export interface ApplicationAvailability {
  application_id: string;
  scope: "app" | "version";
  version_id: string | null;
  version: number;
  availability: AvailabilityRecord;
  application_availability: AvailabilityRecord;
  binding_count: number;
}
export interface StudioDraft extends ExperienceDocument {
  id: string;
  title: string;
  base_version: number;
  revision: number;
  status: "draft" | "published";
  created_at: number;
  promoted_from?: PublicationSource;
}
export interface StudioVersion extends ExperienceDocument {
  id: string;
  draft_id: string;
  version: number;
  fingerprint: string;
  published_by: string;
  published_at: number;
  promoted_from?: PublicationSource;
}
export interface ConnectIntegration {
  id: string;
  revision: number;
  name: string;
  mode: "mock" | "http" | "managed";
  capability: string;
  response: string;
  configuration: string;
  approved: false;
  execution_enabled: false;
}
export interface ChannelBinding {
  runtime_placement?: "hybrid";
  sandbox_http?: {
    integration_id: string;
    fingerprint: string;
    consented_by: string;
  };
  sandbox_test_routing?: SandboxTestRouting;
  website_chat?: {
    revision: number;
    enabled: boolean;
    title: string;
    origins: string[];
    privacy_url: string;
  };
  id: string;
  name: string;
  channel: "ussd" | "whatsapp" | "web_chat";
  enabled: boolean;
  execution_mode?: "production";
  service_key?: string;
  version_id?: string;
  local_active?: true;
  responses?: Record<string, string>;
  translations?: import("./channels.js").ChannelTranslations;
  account_id?: string;
  account_mode?: import("./channels.js").WhatsAppAccountMode;
}
export interface SandboxTestRouting {
  revision: number;
  enabled: boolean;
  application_id: string;
  version_id: string;
  fingerprint: string;
  expires_at: number;
  testers: { id: string; label: string }[];
}
export interface SandboxTestRoutingChange {
  revision: number;
  enabled: boolean;
  application_id: string;
  version_id: string;
  expires_at: number;
  add_user_ids: string[];
  remove_tester_ids: string[];
}
export interface SandboxTestRoutingSettings {
  available: boolean;
  application_id: string | null;
  versions: Pick<StudioVersion, "id" | "version">[];
  bindings: ChannelBinding[];
}
export interface StudioSimulation extends ExperienceDocument {
  context?: import("./models.js").ChannelContext;
  id: string;
  actor_id: string;
  responses: Record<string, string>;
}
export interface StudioAudit {
  payment_receipt?: {
    event_id: string;
    state: "uncertain" | "delivered";
  };
  operation_configuration_digest?: string;
  operation?: {
    conversation_id: string;
    capability_id: string;
    invocation_id: string;
    status: "dispatching" | "succeeded" | "failed" | "unknown";
  };
  tester_routing?: {
    binding_id: string;
    revision: number;
    enabled: boolean;
    application_id: string;
    version_id: string;
    tester_count: number;
    expires_at: number;
  };
  id: string;
  action: string;
  actor_id: string;
  resource_id: string;
  created_at: number;
  promotion?: PublicationSource & { reason: string; draft_id: string };
  details?: {
    scope: "app" | "version";
    version_id?: string;
    previous_state: AvailabilityState;
    state: AvailabilityState;
    reason: string;
  };
}
export interface Page<T> {
  items: T[];
  total: number;
  offset: number;
  limit: number;
  next_cursor?: string;
}
export interface StudioVersionSummary {
  id: string;
  version: number;
}
export interface SimulationResponse {
  id: string;
  view: string;
  mode: "mock" | "production" | "sandbox_http";
}
/**
 * Optional guided-starter metadata. `choices` names existing public string
 * variables whose defaults a customer may review before the draft is saved.
 * It is presentation guidance only: it grants no capability, provider setup,
 * publication or activation, and the Runtime never reads it.
 */
export interface StudioTemplateGuide {
  kind: "whatsapp_commerce";
  choices: string[];
}
export interface StudioTemplate extends ExperienceDocument {
  name: string;
  responses: Record<string, string>;
  guide?: StudioTemplateGuide;
}
