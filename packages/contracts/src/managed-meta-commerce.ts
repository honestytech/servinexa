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
  /**
   * Provider approval, expiry and active managed route, independent of the
   * viewer's role and of publication. Not activation or execution authority.
   * Absent from older servers; treat absence as unknown.
   */
  connection_ready?: boolean;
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

/** Explicitly confirmed, read-only discovery of the catalog Meta reports as linked. */
export interface ManagedMetaCommerceCatalogDiscoveryRequest {
  confirmProviderCalls: true;
}

/**
 * The single catalog Meta reported as connected to the saved WhatsApp account
 * at `observed_at`. Nothing is persisted; saving a proposal remains separate,
 * and later activation still re-proves access. `name` is provider-authored.
 */
export interface ManagedMetaCommerceCatalogDiscovery {
  context: ManagedMetaCommerceProviderContext;
  catalog: { id: string; name: string | null };
  observed_at: number;
}
