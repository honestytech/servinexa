import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool, PoolClient } from "pg";
import { canonicalJson, digest, type ScopedProductionTarget } from "@servinexa/contracts";
import type { ProductionExecutionFence } from "../application/production.js";
import type { ManagedMetaRegistry, ManagedMetaScope } from "../application/managed-meta.js";
import type { MetaWebhookAccount } from "../application/meta-webhook-ingress.js";
import type { CommercialMarketPolicyCatalog } from "../application/commercial-market-catalog.js";
import { ControlRejected } from "../application/control-policy.js";
import { metaWorkflowConfiguration, type MetaWorkflowConnection } from "../config/meta-workflow.js";
import { lockProductionWorkspaceSchema, provisionProductionWorkspaceIndexes } from "./scoped-production-indexes.js";
import { provisionMetaWorkflowInputAuthority } from "./meta-workflow-schema.js";
import { effectiveMetaWebhookOwner, type PostgresMetaNumberTransfers } from "./meta-number-transfer.js";

const migration = () => readFileSync(new URL("../../migrations/managed-meta/0001_registry.sql", import.meta.url), "utf8");
const digests = (key: Uint8Array) => ({
  schema: createHash("sha256").update(migration()).digest("hex"),
  key: createHash("sha256").update("managed.meta.registry.v1\0").update(key).digest("hex"),
});
const fail = (code: string): never => { throw new ControlRejected(409, code); };

export async function verifyManagedMetaSchema(pool: Pick<Pool, "query">, key: Uint8Array) {
  const expected = digests(key);
  const { rows } = await pool.query("SELECT digest,key_digest FROM servinexa_managed_meta_metadata WHERE singleton=true");
  if (rows.length !== 1 || rows[0].digest !== expected.schema || rows[0].key_digest !== expected.key)
    throw new ControlRejected(503, "MANAGED_META_SCHEMA_NOT_APPROVED");
  await pool.query("SELECT configuration,revision,state FROM servinexa_managed_meta_bindings LIMIT 0");
  await pool.query("SELECT app_id,waba_id,phone_number_id,connection_id FROM servinexa_managed_meta_routes LIMIT 0");
  await pool.query("SELECT poll_at FROM servinexa_managed_meta_work LIMIT 0");
}

export async function provisionManagedMetaSchema(pool: Pool, key: Uint8Array, approval: string) {
  if (key.length !== 32 || approval !== "managed-meta-registry-additive-v1")
    throw new Error("Explicit additive managed Meta schema approval required");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='30s'");
    await lockProductionWorkspaceSchema(client);
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('managed.meta.schema',770621))");
    const marker = (await client.query("SELECT to_regclass('servinexa_managed_meta_metadata') marker")).rows[0].marker;
    if (marker) await verifyManagedMetaSchema(client, key);
    else {
      await client.query(migration());
      const expected = digests(key);
      await client.query("INSERT INTO servinexa_managed_meta_metadata VALUES(true,$1,$2)", [expected.schema, expected.key]);
    }
    await provisionProductionWorkspaceIndexes(client);
    await provisionMetaWorkflowInputAuthority(client);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}

export class PostgresManagedMetaRegistry implements ManagedMetaRegistry<PoolClient, MetaWorkflowConnection> {
  constructor(
    private readonly pool: Pool,
    private readonly appSlot: string,
    private readonly appId: string,
    private readonly catalog: CommercialMarketPolicyCatalog,
    private readonly clock: () => number,
    private readonly staticAccounts: readonly MetaWebhookAccount[] = [],
    private readonly numberTransfers?: Pick<PostgresMetaNumberTransfers, "route">,
  ) {}

  private scope(item: ManagedMetaScope) {
    return [this.appSlot, item.tenantId, item.applicationId, item.connectionId];
  }

  async route(wabaId: string, phoneNumberId: string): Promise<MetaWebhookAccount | undefined> {
    return (await this.routes([{wabaId, phoneNumberId}]))[0];
  }

  async routes(keys: { wabaId: string; phoneNumberId: string }[]): Promise<MetaWebhookAccount[]> {
    if (keys.length > 1000) throw new Error("Bounded managed Meta route batch required");
    if (!keys.length) return [];
    const rows = (await this.pool.query(
      `SELECT r.tenant_id,r.application_id,r.connection_id,(p.document->>'revision')::integer revision
         ,r.waba_id,r.phone_number_id
       FROM servinexa_managed_meta_routes r
       JOIN servinexa_provider_connections p ON p.tenant_id=r.tenant_id
         AND p.application_id=r.application_id AND p.id=r.connection_id
       WHERE r.app_slot=$1 AND r.app_id=$2 AND r.phone_number_id=ANY($3::text[]) AND r.state='active'`,
      [this.appSlot, this.appId, keys.map((key) => key.phoneNumberId)],
    )).rows;
    const requested = new Set(keys.map((key) => key.wabaId + ":" + key.phoneNumberId));
    return rows.filter((row) => requested.has(row.waba_id + ":" + row.phone_number_id)).map((row) => ({
      tenantId: row.tenant_id, applicationId: row.application_id,
      connectionId: row.connection_id, revision: row.revision,
      wabaId: row.waba_id, phoneNumberId: row.phone_number_id,
    }));
  }

  async assertRoute(client: PoolClient, account: MetaWebhookAccount) {
    const row = (await client.query(
      `SELECT tenant_id,application_id,connection_id FROM servinexa_managed_meta_routes
       WHERE app_slot=$1 AND app_id=$2 AND waba_id=$3 AND phone_number_id=$4 AND state='active' FOR SHARE`,
      [this.appSlot, this.appId, account.wabaId, account.phoneNumberId],
    )).rows[0];
    if (row?.tenant_id !== account.tenantId || row.application_id !== account.applicationId ||
      row.connection_id !== account.connectionId) return fail("META_ROUTE_OWNERSHIP_CONFLICT");
  }

  async connection(scope: ManagedMetaScope, client?: PoolClient): Promise<MetaWorkflowConnection | undefined> {
    const row = (await (client ?? this.pool).query(
      `SELECT configuration FROM servinexa_managed_meta_bindings
       WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4 AND state='active'${client ? " FOR SHARE" : ""}`,
      this.scope(scope),
    )).rows[0];
    if (!row) return undefined;
    const item = metaWorkflowConfiguration({schema_version: 1, connections: [row.configuration]}).connections[0]!;
    if (item.tenant_id !== scope.tenantId || item.application_id !== scope.applicationId ||
      item.provider_connection_id !== scope.connectionId || item.app_id !== this.appId)
      return fail("MANAGED_META_SCOPE_CHANGED");
    return item;
  }
  async hasBinding(scope: ManagedMetaScope, client?: PoolClient): Promise<boolean> {
    return (await (client ?? this.pool).query(
      `SELECT 1 FROM servinexa_managed_meta_bindings
       WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4${client ? " FOR SHARE" : ""}`,
      this.scope(scope),
    )).rowCount === 1;
  }
  async assertExecutionScope(client: PoolClient, scope: ManagedMetaScope, fence: ProductionExecutionFence, target: ScopedProductionTarget) {
    const row = (await client.query(
      `SELECT configuration FROM servinexa_managed_meta_bindings
       WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4 AND state='active' FOR SHARE`,
      this.scope(scope),
    )).rows[0];
    if (!row || row.configuration.provider_revision !== fence.provider_revision ||
      row.configuration.binding_id !== target.binding_id || row.configuration.version_id !== target.publication_id ||
      digest(row.configuration) !== fence.configuration_digest)
      return fail("META_WORKFLOW_EXECUTION_CHANGED");
    if (fence.pending_event_key) {
      const pending = await client.query(
        `SELECT 1 FROM servinexa_meta_workflow_queue
         WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4
           AND event_key=$5 AND state='pending' FOR SHARE`,
        [...this.scope(scope), fence.pending_event_key],
      );
      if (pending.rowCount !== 1) return fail("META_WORKFLOW_EXECUTION_CHANGED");
    }
  }

  async market(item: MetaWorkflowConnection): Promise<CommercialMarketPolicyCatalog> {
    const current = await this.connection({
      tenantId: item.tenant_id, applicationId: item.application_id, connectionId: item.provider_connection_id,
    });
    if (!current || canonicalJson(current) !== canonicalJson(item))
      return fail("MANAGED_META_SCOPE_CHANGED");
    if (!this.catalog.forAssignment)
      throw new ControlRejected(503, "COMMERCIAL_POLICY_UNCONFIGURED");
    return this.catalog.forAssignment({
      tenant_id: item.tenant_id, application_id: item.application_id, environment: "production",
    }, item.market_id);
  }

  async ready(limit: number): Promise<MetaWorkflowConnection[]> {
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error("Bounded managed Meta scan required");
    const rows = (await this.pool.query(
      `WITH selected AS (
         SELECT app_slot,tenant_id,application_id,connection_id FROM servinexa_managed_meta_work
         WHERE app_slot=$1 AND poll_at <= $2 ORDER BY poll_at,tenant_id,application_id,connection_id
         FOR UPDATE SKIP LOCKED LIMIT $3
       ) UPDATE servinexa_managed_meta_work w SET poll_at=$2+5 FROM selected s
       WHERE w.app_slot=s.app_slot AND w.tenant_id=s.tenant_id
         AND w.application_id=s.application_id AND w.connection_id=s.connection_id
       RETURNING w.tenant_id,w.application_id,w.connection_id`,
      [this.appSlot, this.clock(), limit],
    )).rows;
    const result: MetaWorkflowConnection[] = [];
    for (const row of rows) {
      const scope = {tenantId: row.tenant_id, applicationId: row.application_id, connectionId: row.connection_id};
      const item = await this.connection(scope);
      if (item) result.push(item);
      else await this.settle(scope);
    }
    return result;
  }

  async wake(client: PoolClient, scope: ManagedMetaScope, dueAt: number) {
    if (!Number.isFinite(dueAt) || dueAt < 0) throw new Error("Finite managed Meta wake time required");
    await client.query(
      `INSERT INTO servinexa_managed_meta_work VALUES($1,$2,$3,$4,$5)
       ON CONFLICT(app_slot,tenant_id,application_id,connection_id)
       DO UPDATE SET poll_at=LEAST(servinexa_managed_meta_work.poll_at,EXCLUDED.poll_at)`,
      [...this.scope(scope), dueAt],
    );
  }

  async settle(scope: ManagedMetaScope) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL lock_timeout='2s'");
      await client.query(
        `INSERT INTO servinexa_managed_meta_work VALUES($1,$2,$3,$4,$5)
         ON CONFLICT(app_slot,tenant_id,application_id,connection_id) DO NOTHING`,
        [...this.scope(scope), this.clock()],
      );
      await client.query(
        `SELECT connection_id FROM servinexa_managed_meta_work
         WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4 FOR UPDATE`,
        this.scope(scope),
      );
      // Do not acquire a binding lock after the scheduler row: ingress locks them in the reverse order.
      const active = (await client.query(
        `SELECT 1 FROM servinexa_managed_meta_bindings
         WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4 AND state='active'`,
        this.scope(scope),
      )).rowCount === 1;
      const due = active ? (await client.query(
        `SELECT min(due_at) due_at FROM (
           SELECT min(due_at) due_at FROM servinexa_meta_workflow_queue
           WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4 AND state='pending'
           UNION ALL
           SELECT min(due_at) due_at FROM servinexa_meta_workflow_outbox
           WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4 AND state='queued'
         ) due`,
        this.scope(scope),
      )).rows[0].due_at : null;
      if (due === null) await client.query(
        "DELETE FROM servinexa_managed_meta_work WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4",
        this.scope(scope),
      );
      else await client.query(
        `UPDATE servinexa_managed_meta_work SET poll_at=GREATEST($5::double precision,$6::double precision)
         WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4`,
        [...this.scope(scope), Number(due), this.clock() + 1],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  }

  async registerRoute(client: PoolClient, account: MetaWebhookAccount) {
    if (this.staticAccounts.some((item) => item.wabaId === account.wabaId && item.tenantId !== account.tenantId))
      return fail("META_ACCOUNT_OWNERSHIP_CONFLICT");
    if (this.staticAccounts.some((item) => (item.phoneNumberId === account.phoneNumberId ||
      (item.tenantId === account.tenantId && item.applicationId === account.applicationId && item.connectionId === account.connectionId)) &&
      (item.tenantId !== account.tenantId || item.applicationId !== account.applicationId ||
        item.connectionId !== account.connectionId || item.wabaId !== account.wabaId ||
        item.phoneNumberId !== account.phoneNumberId)))
      return fail("META_STATIC_ACCOUNT_MIGRATION_REQUIRED");
    const effective = await effectiveMetaWebhookOwner(client, {
      appSlot: this.appSlot, appId: this.appId, wabaId: account.wabaId, phoneNumberId: account.phoneNumberId,
    }, this.numberTransfers);
    if (effective && effective.tenant_id !== account.tenantId) return fail("META_ACCOUNT_OWNERSHIP_CONFLICT");
    if (effective && (effective.application_id !== account.applicationId || effective.connection_id !== account.connectionId))
      return fail("META_ROUTE_OWNERSHIP_CONFLICT");
    if (!effective) {
      await client.query(
        "INSERT INTO servinexa_meta_webhook_accounts(app_id,waba_id,tenant_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
        [this.appId, account.wabaId, account.tenantId],
      );
      const owner = (await client.query(
        "SELECT tenant_id FROM servinexa_meta_webhook_accounts WHERE app_id=$1 AND waba_id=$2 FOR SHARE",
        [this.appId, account.wabaId],
      )).rows[0];
      if (owner?.tenant_id !== account.tenantId) return fail("META_ACCOUNT_OWNERSHIP_CONFLICT");
      await client.query(
        `INSERT INTO servinexa_meta_webhook_routes VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
        [this.appId, account.wabaId, account.phoneNumberId, account.tenantId, account.applicationId, account.connectionId],
      );
      const route = (await client.query(
        "SELECT tenant_id,application_id,connection_id FROM servinexa_meta_webhook_routes WHERE app_id=$1 AND waba_id=$2 AND phone_number_id=$3 FOR SHARE",
        [this.appId, account.wabaId, account.phoneNumberId],
      )).rows[0];
      if (route?.tenant_id !== account.tenantId || route.application_id !== account.applicationId ||
        route.connection_id !== account.connectionId) return fail("META_ROUTE_OWNERSHIP_CONFLICT");
    }
    await client.query(
      `INSERT INTO servinexa_managed_meta_routes
       VALUES($1,$2,$3,$4,$5,$6,$7,'active',1,$8)
       ON CONFLICT(app_slot,phone_number_id) DO NOTHING`,
      [this.appSlot, this.appId, account.wabaId, account.phoneNumberId,
        account.tenantId, account.applicationId, account.connectionId, this.clock()],
    );
    const pending = (await client.query(
      "SELECT app_id,waba_id,tenant_id,application_id,connection_id,state FROM servinexa_managed_meta_routes WHERE app_slot=$1 AND phone_number_id=$2 FOR SHARE",
      [this.appSlot, account.phoneNumberId],
    )).rows[0];
    if (pending?.tenant_id !== account.tenantId || pending.application_id !== account.applicationId ||
      pending.connection_id !== account.connectionId || pending.state !== "active" ||
      pending.app_id !== this.appId || pending.waba_id !== account.wabaId)
      return fail("META_ROUTE_OWNERSHIP_CONFLICT");
  }

  async bind(client: PoolClient, item: MetaWorkflowConnection, revision: number) {
    metaWorkflowConfiguration({schema_version: 1, connections: [item]});
    const scope = {tenantId: item.tenant_id, applicationId: item.application_id, connectionId: item.provider_connection_id};
    const previous = (await client.query(
      `SELECT revision,binding_id,state FROM servinexa_managed_meta_bindings
       WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4 FOR UPDATE`,
      this.scope(scope),
    )).rows[0];
    if ((previous?.revision ?? 0) !== revision) return fail("MANAGED_META_BINDING_CONFLICT");
    if (previous) await this.invalidate(client, scope);
    await client.query(
      `INSERT INTO servinexa_managed_meta_bindings VALUES($1,$2,$3,$4,$5,1,'active',$6::jsonb,$7)
       ON CONFLICT(app_slot,tenant_id,application_id,connection_id)
       DO UPDATE SET revision=servinexa_managed_meta_bindings.revision+1,
         binding_id=EXCLUDED.binding_id,state='active',configuration=EXCLUDED.configuration,changed_at=EXCLUDED.changed_at`,
      [...this.scope(scope), item.binding_id, JSON.stringify(item), this.clock()],
    );
  }

  async revoke(client: PoolClient, target: ScopedProductionTarget) {
    const rows = (await client.query(
      `UPDATE servinexa_managed_meta_bindings SET state='revoked',revision=revision+1,changed_at=$5
       WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND binding_id=$4
         AND configuration->>'version_id'=$6 RETURNING tenant_id,application_id,connection_id`,
      [this.appSlot, target.tenant_id, target.application_id, target.binding_id, this.clock(), target.publication_id],
    )).rows;
    for (const row of rows) await this.invalidate(client, {
      tenantId: row.tenant_id, applicationId: row.application_id, connectionId: row.connection_id,
    });
  }

  async revokeConnection(client: PoolClient, scope: ManagedMetaScope) {
    await client.query(
      `UPDATE servinexa_managed_meta_bindings SET state='revoked',revision=revision+1,changed_at=$5
       WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4`,
      [...this.scope(scope), this.clock()],
    );
    await this.invalidate(client, scope);
  }

  async invalidateWorkspace(client: PoolClient, tenant: string) {
    await client.query(
      `SELECT connection_id FROM servinexa_managed_meta_bindings
       WHERE app_slot=$1 AND tenant_id=$2 ORDER BY application_id,connection_id FOR UPDATE`,
      [this.appSlot, tenant],
    );
    await client.query(
      `UPDATE servinexa_meta_workflow_queue SET state='quarantined',code='META_WORKFLOW_EXECUTION_CHANGED'
       WHERE app_slot=$1 AND tenant_id=$2 AND state='pending'`,
      [this.appSlot, tenant],
    );
    await client.query(
      `UPDATE servinexa_meta_workflow_outbox SET state='failed',code='META_WORKFLOW_EXECUTION_CHANGED'
       WHERE app_slot=$1 AND tenant_id=$2 AND state='queued'`,
      [this.appSlot, tenant],
    );
    await client.query(
      "DELETE FROM servinexa_managed_meta_work WHERE app_slot=$1 AND tenant_id=$2", [this.appSlot, tenant],
    );
  }

  private async invalidate(client: PoolClient, scope: ManagedMetaScope) {
    await client.query(
      `UPDATE servinexa_meta_workflow_queue SET state='quarantined',code='META_WORKFLOW_EXECUTION_CHANGED'
       WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4 AND state='pending'`,
      this.scope(scope),
    );
    await client.query(
      `UPDATE servinexa_meta_workflow_outbox SET state='failed',code='META_WORKFLOW_EXECUTION_CHANGED'
       WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4 AND state='queued'`,
      this.scope(scope),
    );
    await client.query(
      `DELETE FROM servinexa_managed_meta_work
       WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4`,
      this.scope(scope),
    );
  }
}
