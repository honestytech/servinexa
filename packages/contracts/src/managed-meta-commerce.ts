export interface ManagedMetaCommerceConfiguration {
  catalog_id: string;
  accept_order_requests: boolean;
}

export interface ManagedMetaCommerceProviderContext {
  provider_revision: number;
  app_id: string;
  waba_id: string;
  phone_number_id: string;
  graph_version: string;
}

export interface ManagedMetaCommerceBindingContext extends ManagedMetaCommerceProviderContext {
  binding_id: string;
  publication_id: string;
}

export interface ManagedMetaCommerceProposal {
  revision: number;
  context: ManagedMetaCommerceBindingContext;
  configuration: ManagedMetaCommerceConfiguration | null;
  digest: string;
  changed_at: number;
  changed_by: string;
}

export interface ManagedMetaCommerceBindingView {
  configured: boolean;
  can_save: boolean;
  context?: ManagedMetaCommerceProviderContext;
  proposal: ManagedMetaCommerceProposal | null;
  has_active_binding: boolean;
}

export interface ManagedMetaCommerceBindingChange {
  expected_revision: number;
  context: ManagedMetaCommerceBindingContext;
  configuration: ManagedMetaCommerceConfiguration | null;
  acknowledge_pause: true;
}

export interface ManagedMetaCommerceHistoryPage {
  items: ManagedMetaCommerceProposal[];
  total: number;
}
