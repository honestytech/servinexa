import type { ApplicationEnvironment } from "./control-plane.js";

export interface ManagedConnectionSettings {
  name: string;
  base_url: string;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS";
  path: string;
  auth_type: "none" | "header" | "bearer" | "basic" | "api_key";
  auth_header: string;
  auth_location: "header" | "query";
  timeout_seconds: number;
  path_parameters: Record<string, string>;
  query_parameters: Record<string, string>;
  body_parameters: Record<string, string>;
  output_parameters: Record<string, string>;
}

export interface ManagedConnectionView {
  capability_id: string;
  contract_version: string;
  capability_digest: string;
  environment: ApplicationEnvironment;
  editable: boolean;
  revision: number;
  state: "unconfigured" | "registered" | "pending_activation";
  configuration: ManagedConnectionSettings | null;
  active_configuration: ManagedConnectionSettings | null;
  registered_revision: string | null;
  credentials: { secret: boolean; username: boolean };
  history: {
    id: string;
    revision: number;
    created_at: number;
    created_by: string;
  }[];
}

export interface ManagedConnectionChange {
  capability_digest: string;
  environment: ApplicationEnvironment;
  expected_revision: number;
  registered_revision: string | null;
  configuration: ManagedConnectionSettings;
  credentials?: { secret?: string | null; username?: string | null };
}
