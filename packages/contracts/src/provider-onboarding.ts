import type { ApplicationEnvironment } from "./control-plane.js";

export type ChannelProvider = "ussd_xmlrpc" | "meta_cloud" | "whatsapp_bsp";
export interface ProviderOnboardingPolicy {
  configured: boolean;
  can_configure: boolean;
  providers: Record<ChannelProvider, string[]>;
  execution_enabled: false;
}
export interface ProviderConnectionChange {
  revision: number;
  name: string;
  provider: ChannelProvider;
  assets: Record<string, string>;
  provider_reference: string;
  provider_approved: boolean;
  expires_at: number;
}
export interface ProviderConnection extends ProviderConnectionChange {
  id: string;
  application_id: string;
  environment: ApplicationEnvironment;
  credential_slots: string[];
  changed_at: number;
  changed_by: string;
  execution_enabled: false;
}

export interface ProviderReadiness {
  connection_id: string;
  revision: number;
  environment: ApplicationEnvironment;
  configuration_ready: boolean;
  missing_credentials: string[];
  issues: string[];
  execution_enabled: false;
}
