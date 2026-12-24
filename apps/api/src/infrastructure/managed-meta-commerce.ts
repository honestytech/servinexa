import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool, PoolClient } from "pg";
import {
  applicationEnvironment, canonicalJson, digest,
  type ChannelBinding, type ControlIdentity, type ManagedMetaCommerceBindingContext,
  type ManagedMetaCommerceBindingView, type ManagedMetaCommerceCatalogDiscovery, type ManagedMetaCommerceHistoryPage,
  type ManagedMetaCommerceProposal, type ManagedMetaCommerceProviderContext,
  type ProviderConnection, type StudioApplication,
} from "@servinexa/contracts";
import { ControlRejected } from "../application/control-policy.js";
import { availabilityOf } from "../application/application-lifecycle.js";
import { managedMetaCommerceChange, managedMetaCommerceHistoryQuery } from "../application/managed-meta-commerce.js";
import type { ManagedMetaScope } from "../application/managed-meta.js";
import type { PostgresManagedMetaRegistry } from "./managed-meta-registry.js";
import { MetaCatalogGraphError } from "./meta-catalog-graph.js";
import { lockProductionWorkspaceSchema } from "./scoped-production-indexes.js";

let migrationSource: string | undefined;
const migration = () => migrationSource ??= readFileSync(
  new URL("../../migrations/managed-meta/0002_commerce_proposals.sql", import.meta.url), "utf8",
);
const digests = (key: Uint8Array) => ({
  schema: createHash("sha256").update(migration()).digest("hex"),
  key: createHash("sha256").update("managed.meta.commerce.v1\0").update(key).digest("hex"),
});
const reject = (status: number, code: string): never => { throw new ControlRejected(status, code); };

export async function verifyManagedMetaCommerceSchema(pool: Pick<Pool, "query">, key: Uint8Array): Promise<boolean> {
  const marker = (await pool.query(`SELECT to_regclass('servinexa_managed_meta_commerce_metadata') metadata,
    to_regclass('servinexa_managed_meta_commerce_heads') heads,
    to_regclass('servinexa_managed_meta_commerce_history') history`)).rows[0];
  if (!marker.metadata && !marker.heads && !marker.history) return false;
  if (!marker.metadata || !marker.heads || !marker.history)
    return reject(503, "MANAGED_META_COMMERCE_SCHEMA_NOT_APPROVED");
  const expected = digests(key);
  const rows = (await pool.query("SELECT digest,key_digest FROM servinexa_managed_meta_commerce_metadata WHERE singleton=true")).rows;
  if (rows.length !== 1 || rows[0].digest !== expected.schema || rows[0].key_digest !== expected.key)
    return reject(503, "MANAGED_META_COMMERCE_SCHEMA_NOT_APPROVED");
  await pool.query(`SELECT h.revision,e.document FROM servinexa_managed_meta_commerce_heads h
    JOIN servinexa_managed_meta_commerce_history e USING(app_slot,tenant_id,application_id,connection_id,revision) LIMIT 0`);
  const guards = (await pool.query(`SELECT t.tgname FROM pg_trigger t
    WHERE (t.tgrelid=to_regclass('servinexa_managed_meta_commerce_metadata') AND t.tgname='managed_meta_commerce_metadata_immutable'
      OR t.tgrelid=to_regclass('servinexa_managed_meta_commerce_history') AND t.tgname='managed_meta_commerce_history_immutable')
      AND NOT t.tgisinternal AND t.tgenabled='O'
      AND t.tgfoid='studio_immutable_record()'::regprocedure AND t.tgtype=27`)).rows;
  if (guards.length !== 2) return reject(503, "MANAGED_META_COMMERCE_SCHEMA_NOT_APPROVED");
  for (const [table, columns] of [
    ["servinexa_managed_meta_commerce_heads", ["app_slot", "tenant_id", "application_id", "connection_id"]],
    ["servinexa_managed_meta_commerce_history", ["app_slot", "tenant_id", "application_id", "connection_id", "revision"]],
  ] as const) {
    const index = (await pool.query(`SELECT i.indisvalid,i.indisready,i.indisunique,am.amname,
      ARRAY(SELECT a.attname::text FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum,ordinal)
        JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum ORDER BY k.ordinal) columns
      FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid JOIN pg_am am ON am.oid=c.relam
      WHERE i.indrelid=to_regclass($1) AND i.indisprimary AND i.indpred IS NULL`, [table])).rows[0];
    if (!index?.indisvalid || !index.indisready || !index.indisunique || index.amname !== "btree" ||
      canonicalJson(index.columns) !== canonicalJson(columns))
      return reject(503, "MANAGED_META_COMMERCE_SCHEMA_NOT_APPROVED");
  }
  return true;
}

export async function provisionManagedMetaCommerceSchema(pool: Pool, key: Uint8Array, approval: string) {
  if (key.length !== 32 || approval !== "managed-meta-commerce-additive-v1")
    throw new Error("Explicit additive managed Meta commerce schema approval required");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='30s'");
    await lockProductionWorkspaceSchema(client);
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('managed.meta.schema',770621))");
    if (!await verifyManagedMetaCommerceSchema(client, key)) {
      await client.query(migration());
      const expected = digests(key);
      await client.query("INSERT INTO servinexa_managed_meta_commerce_metadata VALUES(true,$1,$2)", [expected.schema, expected.key]);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}

export class ManagedMetaCommerceProposals {
  private qualification: ReturnType<typeof digests> | false | undefined;
  constructor(
    private readonly appSlot: string,
    private readonly key: Uint8Array,
  ) {}
  async available(client: Pick<Pool, "query">) {
    try {
      const installed = await verifyManagedMetaCommerceSchema(client, this.key);
      this.qualification = installed ? digests(this.key) : false;
      return installed;
    } catch (error) {
      this.qualification = undefined;
      throw error;
    }
  }
  scope(scope: ManagedMetaScope) {
    return [this.appSlot, scope.tenantId, scope.applicationId, scope.connectionId];
  }
  async current(client: PoolClient, scope: ManagedMetaScope, lock = false): Promise<ManagedMetaCommerceProposal | undefined> {
    const qualified = this.qualification;
    if (qualified === undefined) return reject(503, "MANAGED_META_COMMERCE_SCHEMA_NOT_APPROVED");
    if (qualified === false) {
      const tables = (await client.query(`SELECT to_regclass('servinexa_managed_meta_commerce_metadata') metadata,
        to_regclass('servinexa_managed_meta_commerce_heads') heads,
        to_regclass('servinexa_managed_meta_commerce_history') history`)).rows[0];
      // A process which started without proposals must not silently bypass a newly installed proposal.
      if (tables.metadata || tables.heads || tables.history)
        return reject(503, "MANAGED_META_COMMERCE_SCHEMA_NOT_APPROVED");
      return undefined;
    }
    const rows = (await client.query<{
      digest: string; key_digest: string; document: ManagedMetaCommerceProposal | null;
    }>(
      `SELECT m.digest,m.key_digest,p.document FROM servinexa_managed_meta_commerce_metadata m
       LEFT JOIN LATERAL (
         SELECT e.document FROM servinexa_managed_meta_commerce_heads h
         JOIN servinexa_managed_meta_commerce_history e USING(app_slot,tenant_id,application_id,connection_id,revision)
         WHERE h.app_slot=$1 AND h.tenant_id=$2 AND h.application_id=$3 AND h.connection_id=$4${lock ? " FOR UPDATE OF h" : ""}
       ) p ON true WHERE m.singleton=true`,
      this.scope(scope),
    )).rows;
    if (rows.length !== 1 || rows[0]!.digest !== qualified.schema || rows[0]!.key_digest !== qualified.key) {
      this.qualification = undefined;
      return reject(503, "MANAGED_META_COMMERCE_SCHEMA_NOT_APPROVED");
    }
    return rows[0]!.document ?? undefined;
  }
  async append(client: PoolClient, scope: ManagedMetaScope, proposal: ManagedMetaCommerceProposal) {
    await client.query(`INSERT INTO servinexa_managed_meta_commerce_history VALUES($1,$2,$3,$4,$5,$6::jsonb)`,
      [...this.scope(scope), proposal.revision, JSON.stringify(proposal)]);
    await client.query(`INSERT INTO servinexa_managed_meta_commerce_heads VALUES($1,$2,$3,$4,$5)
      ON CONFLICT(app_slot,tenant_id,application_id,connection_id) DO UPDATE SET revision=EXCLUDED.revision`,
    [...this.scope(scope), proposal.revision]);
  }
  async history(client: PoolClient, scope: ManagedMetaScope, query: Record<string, unknown> = {}): Promise<ManagedMetaCommerceHistoryPage> {
    const {limit, offset, order} = managedMetaCommerceHistoryQuery(query);
    if (!await this.available(client)) return {items: [], total: 0};
    const total = Number((await client.query(`SELECT count(*) total FROM servinexa_managed_meta_commerce_history
      WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4`, this.scope(scope))).rows[0].total);
    const items = (await client.query<{document: ManagedMetaCommerceProposal}>(`SELECT document
      FROM servinexa_managed_meta_commerce_history
      WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4
      ORDER BY revision ${order} LIMIT $5 OFFSET $6`, [...this.scope(scope), limit, offset])).rows.map(row => row.document);
    return {items, total};
  }
}

export function managedCommerceContext(provider: ProviderConnection): ManagedMetaCommerceProviderContext | undefined {
  const {app_id, waba_id, phone_number_id, graph_version} = provider.assets;
  if (!app_id || !waba_id || !phone_number_id || !graph_version) return undefined;
  return {provider_revision: provider.revision, app_id, waba_id, phone_number_id, graph_version};
}

export function managedCommerceMatches(proposal: ManagedMetaCommerceProposal, context: ManagedMetaCommerceBindingContext) {
  return canonicalJson(proposal.context) === canonicalJson(context);
}

export class ManagedMetaCommerceBindings {
  constructor(private readonly options: {
    pool: Pool; proposals: ManagedMetaCommerceProposals; registry: PostgresManagedMetaRegistry;
    appId: string; graphVersion: string; appSlot: string;
    clock(): number;
    revalidate(actor: ControlIdentity, client: PoolClient): Promise<void>;
    staticConnection(scope: ManagedMetaScope): boolean;
    /** Confirmed read-only Graph lookup using this connection's own saved credential. */
    discoverCatalog?(scope: ManagedMetaScope, context: ManagedMetaCommerceProviderContext): Promise<{
      catalogId: string; name: string | null;
    }>;
  }) {}

  private async scoped<T>(
    actor: ControlIdentity, scope: ManagedMetaScope, operator: boolean, write: boolean,
    work: (client: PoolClient, provider: ProviderConnection, app: StudioApplication) => Promise<T>,
  ) {
    if (actor.development || !actor.actor_id || (actor.session_expires_at ?? 0) <= this.options.clock() ||
      (operator ? actor.role !== "operator" : actor.role === "operator" || actor.tenant_id !== scope.tenantId) ||
      (write && actor.role !== "admin"))
      return reject(403, "FORBIDDEN");
    if (!/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$(?![\s\S])/.test(scope.tenantId) ||
      ![scope.applicationId, scope.connectionId].every(id => /^[a-f0-9]{32}$(?![\s\S])/.test(id)))
      return reject(422, "INVALID_REQUEST");
    const client = await this.options.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='5s'");
      await client.query(write
        ? "SELECT pg_advisory_xact_lock(hashtextextended($1,770622))"
        : "SELECT pg_advisory_xact_lock_shared(hashtextextended($1,770622))", [`scoped.production:${scope.tenantId}`]);
      await this.options.revalidate(actor, client);
      const row = (await client.query<{provider: ProviderConnection; app: string}>(`SELECT p.document provider,a.document app
        FROM servinexa_provider_connections p JOIN studio_applications a ON a.id=p.application_id AND a.tenant_id=p.tenant_id
        WHERE p.tenant_id=$1 AND p.application_id=$2 AND p.id=$3 AND p.document->>'provider'='meta_cloud'
        FOR SHARE OF a,p`, [scope.tenantId, scope.applicationId, scope.connectionId])).rows[0];
      if (!row) return reject(404, "NOT_FOUND");
      const result = await work(client, row.provider, JSON.parse(row.app) as StudioApplication);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  }
  /** Provider approval and route only: independent of the viewer's role and of publication. */
  private async connectionReady(client: PoolClient, scope: ManagedMetaScope, provider: ProviderConnection) {
    const context = managedCommerceContext(provider);
    if (!context || this.options.staticConnection(scope) ||
      provider.environment !== "production" || !provider.provider_approved || provider.expires_at <= this.options.clock() ||
      context.app_id !== this.options.appId || context.graph_version !== this.options.graphVersion) return false;
    return (await client.query(`SELECT 1 FROM servinexa_managed_meta_routes
      WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4
        AND app_id=$5 AND waba_id=$6 AND phone_number_id=$7 AND state='active' FOR SHARE`,
    [...this.options.proposals.scope(scope), context.app_id, context.waba_id, context.phone_number_id])).rowCount === 1;
  }
  private async eligible(client: PoolClient, scope: ManagedMetaScope, provider: ProviderConnection, app: StudioApplication) {
    if (app.status !== "active" || app.offboarding ||
      applicationEnvironment(app) !== "production" || availabilityOf(app).state === "unpublished") return false;
    return this.connectionReady(client, scope, provider);
  }
  private async present(client: PoolClient, scope: ManagedMetaScope, provider: ProviderConnection, app: StudioApplication,
    actor: ControlIdentity): Promise<ManagedMetaCommerceBindingView> {
    const configured = !this.options.staticConnection(scope) && await this.options.proposals.available(client);
    const context = managedCommerceContext(provider);
    return {
      configured, can_save: configured && actor.role === "admin" && await this.eligible(client, scope, provider, app),
      ...(configured ? {connection_ready: await this.connectionReady(client, scope, provider)} : {}),
      ...(context ? {context} : {}),
      proposal: configured ? await this.options.proposals.current(client, scope) ?? null : null,
      has_active_binding: !!await this.options.registry.connection(scope, client),
    };
  }
  view(actor: ControlIdentity, scope: ManagedMetaScope, operator = false) {
    return this.scoped(actor, scope, operator, false,
      (client, provider, app) => this.present(client, scope, provider, app, actor));
  }
  /** Caller holds the workspace and revalidated customer/provider scope through commit. */
  async viewInTransaction(client: PoolClient, actor: ControlIdentity, scope: ManagedMetaScope) {
    const row = (await client.query<{provider: ProviderConnection; app: string}>(`SELECT p.document provider,a.document app
      FROM servinexa_provider_connections p JOIN studio_applications a ON a.id=p.application_id AND a.tenant_id=p.tenant_id
      WHERE p.tenant_id=$1 AND p.application_id=$2 AND p.id=$3 FOR SHARE OF a,p`,
    [scope.tenantId, scope.applicationId, scope.connectionId])).rows[0];
    if (!row) return reject(404, "NOT_FOUND");
    return this.present(client, scope, row.provider, JSON.parse(row.app) as StudioApplication, actor);
  }
  history(actor: ControlIdentity, scope: ManagedMetaScope, query: Record<string, unknown> = {}, operator = false) {
    return this.scoped(actor, scope, operator, false, client => this.options.proposals.history(client, scope, query));
  }
  /**
   * Explicitly confirmed, read-only discovery of the catalog Meta reports as
   * linked to this connection's WhatsApp account. It persists nothing and holds
   * no database lock across the provider call; the scope is rechecked after.
   */
  async discoverCatalog(actor: ControlIdentity, scope: ManagedMetaScope, value: unknown):
    Promise<ManagedMetaCommerceCatalogDiscovery> {
    if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).length !== 1 || (value as {confirmProviderCalls?: unknown}).confirmProviderCalls !== true)
      return reject(422, "META_COMMERCE_CONFIRMATION_REQUIRED");
    if (actor.role !== "admin") return reject(403, "FORBIDDEN");
    const discover = this.options.discoverCatalog;
    const ready = async (client: PoolClient, provider: ProviderConnection, app: StudioApplication) => {
      if (this.options.staticConnection(scope)) return reject(403, "MANAGED_META_COMMERCE_READ_ONLY");
      if (!discover || !await this.options.proposals.available(client))
        return reject(503, "MANAGED_META_COMMERCE_DISABLED");
      if (!await this.eligible(client, scope, provider, app)) return reject(409, "MANAGED_META_COMMERCE_NOT_READY");
      return managedCommerceContext(provider)!;
    };
    const context = await this.scoped(actor, scope, false, false, ready);
    // A concurrent provider, route or app change discards the observation,
    // including a provider failure, so stale diagnoses never read as current.
    const unchanged = () => this.scoped(actor, scope, false, false, async (client, provider, app) => {
      if (canonicalJson(await ready(client, provider, app)) !== canonicalJson(context))
        reject(409, "MANAGED_META_COMMERCE_CONTEXT_CHANGED");
    });
    let found: {catalogId: string; name: string | null};
    try {
      found = await discover!(scope, context);
    } catch (error) {
      await unchanged();
      if (error instanceof ControlRejected) throw error;
      const code = error instanceof MetaCatalogGraphError ? error.code : "META_CATALOG_PROVIDER_REJECTED";
      return reject(code === "META_CATALOG_PERMISSION_DENIED" ? 403
        : code === "META_CATALOG_NOT_LINKED" || code === "META_CATALOG_MULTIPLE_LINKED" ? 409 : 502,
      code === "META_CATALOG_REQUEST_REJECTED" || code === "META_CATALOG_CONFIGURATION_REJECTED" ||
        code === "META_CATALOG_ASSET_PROOF_REJECTED" ? "META_CATALOG_PROVIDER_REJECTED" : code);
    }
    await unchanged();
    return {context, catalog: {id: found.catalogId, name: found.name}, observed_at: this.options.clock()};
  }
  save(actor: ControlIdentity, scope: ManagedMetaScope, value: unknown) {
    const input = managedMetaCommerceChange(value);
    return this.scoped(actor, scope, false, true, async (client, provider, app) => {
      if (this.options.staticConnection(scope)) return reject(403, "MANAGED_META_COMMERCE_READ_ONLY");
      if (!await this.options.proposals.available(client)) return reject(503, "MANAGED_META_COMMERCE_DISABLED");
      if (!await this.eligible(client, scope, provider, app) ||
        canonicalJson(managedCommerceContext(provider)) !== canonicalJson({
          provider_revision: input.context.provider_revision, app_id: input.context.app_id,
          waba_id: input.context.waba_id, phone_number_id: input.context.phone_number_id, graph_version: input.context.graph_version,
        })) return reject(409, "MANAGED_META_COMMERCE_CONTEXT_CHANGED");
      const publication = (await client.query<{document: string}>(`SELECT b.document FROM connect_bindings b
        JOIN studio_versions v ON v.application_id=b.application_id AND v.id=b.version_id
        WHERE b.tenant_id=$1 AND b.application_id=$2 AND b.id=$3 AND v.id=$4 FOR SHARE OF b,v`,
      [scope.tenantId, scope.applicationId, input.context.binding_id, input.context.publication_id])).rows[0];
      const binding = publication ? JSON.parse(publication.document) as ChannelBinding : undefined;
      if (!binding || binding.channel !== "whatsapp" || binding.account_id !== scope.connectionId ||
        binding.account_mode !== "business_owned" || binding.sandbox_test_routing ||
        binding.version_id !== input.context.publication_id || availabilityOf(app, input.context.publication_id).state === "unpublished")
        return reject(409, "MANAGED_META_COMMERCE_CONTEXT_CHANGED");
      // Same order as ingress/approval: workspace, provider, projection, proposal, queues.
      await client.query(`SELECT revision FROM servinexa_managed_meta_bindings
        WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4 FOR UPDATE`,
      this.options.proposals.scope(scope));
      const current = await this.options.proposals.current(client, scope, true);
      if ((current?.revision ?? 0) !== input.expected_revision)
        return reject(409, "MANAGED_META_COMMERCE_REVISION_CONFLICT");
      const revision = input.expected_revision + 1;
      const proposal: ManagedMetaCommerceProposal = {
        revision, context: input.context, configuration: input.configuration,
        digest: digest({scope: this.options.proposals.scope(scope), revision, context: input.context, configuration: input.configuration}),
        changed_at: this.options.clock(), changed_by: actor.actor_id,
      };
      await this.options.proposals.append(client, scope, proposal);
      await this.options.registry.revokeConnection(client, scope);
      return this.present(client, scope, provider, app, actor);
    });
  }
}
