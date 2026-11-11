import type {
  BillingKind,
  BillingPage,
  BillingRecord,
  BillingStatus,
  BillingUsage,
  CommercialPlan,
  EntitlementChange,
  InvoiceAdjustment,
  InvoiceRequest,
  InvoiceBasis,
  InvoiceSnapshot,
  InvoiceSnapshotRequest,
  WorkspaceEntitlement,
  WorkspaceInvoice,
} from "@servinexa/contracts";
import type { JsonApi } from "./api.js";

// Supply the same authenticated /control/api transport as ControlApi.
export class BillingApi {
  constructor(private readonly api: JsonApi) {}
  configuration() {
    return this.api.request<{ configured: boolean; collection_enabled: false; metering_enabled: boolean }>(
      "/billing/config",
    );
  }
  #root(tenant: string) {
    return `/billing/tenants/${encodeURIComponent(tenant)}`;
  }
  status(tenant: string) {
    return this.api.request<BillingStatus>(this.#root(tenant));
  }
  list(tenant: string, kind: BillingKind, offset = 0, limit = 50) {
    return this.api.request<BillingPage>(
      `${this.#root(tenant)}/records/${kind}?offset=${offset}&limit=${limit}`,
    );
  }
  get(tenant: string, kind: BillingKind, id: string) {
    return this.api.request<BillingRecord>(
      `${this.#root(tenant)}/records/${kind}/${encodeURIComponent(id)}`,
    );
  }
  plan(tenant: string, source: CommercialPlan) {
    return this.api.request<BillingRecord<CommercialPlan>>(
      this.#root(tenant) + "/plans",
      source,
    );
  }
  entitlement(tenant: string, source: EntitlementChange) {
    return this.api.request<BillingRecord<WorkspaceEntitlement>>(
      this.#root(tenant) + "/entitlements",
      source,
    );
  }
  usage(tenant: string, source: BillingUsage) {
    return this.api.request<BillingRecord<BillingUsage>>(
      this.#root(tenant) + "/usage",
      source,
    );
  }
  invoice(tenant: string, source: InvoiceRequest) {
    return this.api.request<BillingRecord<WorkspaceInvoice>>(
      this.#root(tenant) + "/invoices",
      source,
    );
  }
  adjustment(tenant: string, source: InvoiceAdjustment) {
    return this.api.request<BillingRecord<InvoiceAdjustment>>(
      this.#root(tenant) + "/adjustments",
      source,
    );
  }
  invoiceBasis(tenant: string, source: InvoiceBasis) {
    return this.api.request<BillingRecord<InvoiceBasis>>(
      this.#root(tenant) + "/invoice-bases",
      source,
    );
  }
  invoiceSnapshot(tenant: string, source: InvoiceSnapshotRequest) {
    return this.api.request<BillingRecord<InvoiceSnapshot>>(
      this.#root(tenant) + "/invoice-snapshots",
      source,
    );
  }
}
