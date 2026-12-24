import type { MetaWebhookAccount } from "./meta-webhook-ingress.js";
import type { CommercialMarketPolicyCatalog } from "./commercial-market-catalog.js";

export interface ManagedMetaScope {
  tenantId: string;
  applicationId: string;
  connectionId: string;
}

export interface ManagedMetaRegistry<Transaction = never, Connection = unknown> {
  route(
    wabaId: string,
    phoneNumberId: string,
  ): Promise<MetaWebhookAccount | undefined>;
  routes(keys: { wabaId: string; phoneNumberId: string }[]): Promise<MetaWebhookAccount[]>;
  assertRoute(client: Transaction, account: MetaWebhookAccount): Promise<void>;
  connection(
    scope: ManagedMetaScope,
    client?: Transaction,
  ): Promise<Connection | undefined>;
  hasBinding?(scope: ManagedMetaScope, client?: Transaction): Promise<boolean>;
  market(
    connection: Connection,
  ): Promise<CommercialMarketPolicyCatalog>;
  ready(limit: number): Promise<Connection[]>;
  wake(
    client: Transaction,
    scope: ManagedMetaScope,
    dueAt: number,
  ): Promise<void>;
  settle(scope: ManagedMetaScope): Promise<void>;
}
