import type {
  ManagedMetaCommerceBindingChange,
  ManagedMetaCommerceBindingView,
  ManagedMetaCommerceCatalogDiscovery,
  ManagedMetaCommerceHistoryPage,
} from "@servinexa/contracts";
import type { JsonApi } from "./api.js";

export function managedMetaCommerceBindingPath(
  application: string,
  connection: string,
  operatorTenant?: string,
) {
  const app = encodeURIComponent(application);
  const provider = encodeURIComponent(connection);
  return operatorTenant === undefined
    ? `/connect/apps/${app}/providers/${provider}/commerce/binding`
    : `/operator/workspaces/${encodeURIComponent(operatorTenant)}/apps/${app}/providers/${provider}/commerce/binding`;
}

export class ManagedMetaCommerceClient {
  constructor(private readonly api: JsonApi) {}

  get(application: string, connection: string, operatorTenant?: string) {
    return this.api.request<ManagedMetaCommerceBindingView>(
      managedMetaCommerceBindingPath(application, connection, operatorTenant),
    );
  }

  save(
    application: string,
    connection: string,
    change: ManagedMetaCommerceBindingChange,
  ) {
    return this.api.request<ManagedMetaCommerceBindingView>(
      managedMetaCommerceBindingPath(application, connection),
      change,
      "PUT",
    );
  }

  /** Calls Meta once, read-only, after the Developer's explicit confirmation. */
  discoverCatalog(application: string, connection: string) {
    return this.api.request<ManagedMetaCommerceCatalogDiscovery>(
      managedMetaCommerceBindingPath(application, connection) +
        "/catalog/discover",
      { confirmProviderCalls: true },
      "POST",
    );
  }

  history(application: string, connection: string, operatorTenant?: string) {
    return this.api.request<ManagedMetaCommerceHistoryPage>(
      managedMetaCommerceBindingPath(application, connection, operatorTenant) +
        "/history?limit=10&offset=0&sort=revision&order=desc",
    );
  }
}
