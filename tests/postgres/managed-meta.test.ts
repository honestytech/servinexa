import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { Pool, type PoolClient } from "pg";
import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { canonicalJson, digest } from "@servinexa/contracts";
import { ControlRejected } from "../../apps/api/src/application/control-policy.js";
import type { CanonicalChannels } from "../../apps/api/src/application/channels.js";
import { ProductionGrantExpired, type ProductionService } from "../../apps/api/src/application/production.js";
import { CommercialMarketCatalog } from "../../apps/api/src/application/commercial-market-catalog.js";
import type { MetaWebhookAccount } from "../../apps/api/src/application/meta-webhook-ingress.js";
import type { MetaWorkflowConnection } from "../../apps/api/src/config/meta-workflow.js";
import {
  PostgresManagedMetaRegistry, provisionManagedMetaSchema, verifyManagedMetaSchema,
} from "../../apps/api/src/infrastructure/managed-meta-registry.js";
import { PostgresMetaWebhookIngress, provisionMetaWebhookSchema } from "../../apps/api/src/infrastructure/meta-webhook-ingress.js";
import { provisionMetaWorkflowSchema } from "../../apps/api/src/infrastructure/meta-workflow-schema.js";
import { MetaProtection } from "../../apps/api/src/infrastructure/meta-graph.js";
import type { MetaWorkflowRuntime } from "../../apps/api/src/infrastructure/meta-workflow-runtime.js";
import { MetaWorkflowWorker } from "../../apps/api/src/infrastructure/meta-workflow-worker.js";
import { metaWebhookBody, metaWebhookFixture, metaWebhookSignature } from "../fixtures/meta-webhook.js";
import { createOwnedRetentionCluster, type OwnedRetentionCluster } from "./owned-retention-cluster.js";
import {
  ManagedMetaCommerceProposals, provisionManagedMetaCommerceSchema, verifyManagedMetaCommerceSchema,
} from "../../apps/api/src/infrastructure/managed-meta-commerce.js";

const id = () => randomBytes(16).toString("hex");
describe("indexed managed Meta registry", () => {
  let pool: Pool, registry: PostgresManagedMetaRegistry;
  let cluster: OwnedRetentionCluster;
  const key = randomBytes(32), clock = () => 1000.25;
  let config: ReturnType<typeof metaWebhookFixture>;
  const eligibility = {
    country: "CD", sector: "owned", channel: "whatsapp", provider: "meta_cloud",
    runtime_placement: "managed_gcp" as const, processing_region: "owned-region",
  };
  const window = {status: "approved" as const, approval_ref: "owned-approval", approved_at: 0, expires_at: 10000};
  const catalog = new CommercialMarketCatalog({
    schema_version: 2, assignments: [], profiles: [{
      id: "owned-market", ...window,
      defaults: {
        seller: null, buyer_jurisdiction: "CD", currency: "CDF", minor_unit_exponent: 2,
        fx: null, tax: null, payment_terms: "Owned fixture only",
        eligibility: [eligibility], retention_profile_ref: "owned-retention",
      },
      invoice: null, commercial: {...window, version: "owned-policy", markets: [{...eligibility, ...window}], qualifications: []},
    }],
  });
  beforeAll(async () => {
    cluster = await createOwnedRetentionCluster();
    pool = new Pool({connectionString: cluster.databaseUrl, max: 4, connectionTimeoutMillis: 3000});
    await pool.query(readFileSync("apps/api/migrations/demo/0000_baseline.sql", "utf8"));
    await pool.query(readFileSync("apps/api/migrations/0001_control_plane.sql", "utf8"));
    await pool.query(readFileSync("apps/api/migrations/providers/0001_onboarding.sql", "utf8"));
    await provisionMetaWebhookSchema(pool, key, "meta-webhook-ingress-additive-v1");
    await provisionMetaWorkflowSchema(pool, key, "meta-studio-workflow-additive-v1");
    await provisionManagedMetaSchema(pool, key, "managed-meta-registry-additive-v1");
    await verifyManagedMetaSchema(pool, key);
  });
  afterAll(async () => { await pool?.end(); cluster?.close(); });
  beforeEach(() => {
    config = metaWebhookFixture();
    config.appSlot = "owned-" + id();
    config.accounts = [];
    registry = new PostgresManagedMetaRegistry(pool, config.appSlot, config.appId, catalog, clock);
  });
  async function transaction<T>(work: (client: PoolClient) => Promise<T>) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const result = await work(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  }
  async function install(): Promise<MetaWebhookAccount> {
    const account = {
      tenantId: "owned-" + id(), applicationId: id(), connectionId: id(), revision: 1,
      wabaId: String(BigInt("0x" + randomBytes(8).toString("hex")) + 1n),
      phoneNumberId: String(BigInt("0x" + randomBytes(8).toString("hex")) + 1n),
    };
    await pool.query("INSERT INTO customers(id,name) VALUES($1,'Owned synthetic workspace')", [account.tenantId]);
    await pool.query("INSERT INTO studio_applications VALUES($1,$2,$3)", [account.applicationId, account.tenantId, JSON.stringify({
      id: account.applicationId, tenant_id: account.tenantId, name: "Owned app", description: "",
      environment: "production", status: "active", version: 1, created_at: clock(),
    })]);
    await pool.query("INSERT INTO servinexa_provider_connections VALUES($1,$2,$3,$4)", [
      account.tenantId, account.applicationId, account.connectionId, {
        id: account.connectionId, application_id: account.applicationId, provider: "meta_cloud",
        environment: "production", revision: 1, provider_approved: true, execution_enabled: false, expires_at: 10000,
        assets: {app_id: config.appId, waba_id: account.wabaId, phone_number_id: account.phoneNumberId, graph_version: "v27.0"},
      },
    ]);
    return account;
  }
  function connection(account: MetaWebhookAccount): MetaWorkflowConnection {
    return {
      market_id: "owned-market", eligibility,
      tenant_id: account.tenantId, application_id: account.applicationId, provider_connection_id: account.connectionId,
      provider_revision: 1, binding_id: id(), version_id: id(), fingerprint: "a".repeat(64),
      approval_ref: "owned-approval", approved_at: 900, expires_at: 5000,
      app_id: config.appId, waba_id: account.wabaId, phone_number_id: account.phoneNumberId,
      graph_version: "v27.0", graph_addresses: ["8.8.8.8"], locale: "en",
      integrations: [], grants: [], secrets: [],
    };
  }
  const scope = (item: MetaWorkflowConnection) => ({
    tenantId: item.tenant_id, applicationId: item.application_id, connectionId: item.provider_connection_id,
  });
  it("independently provisions optional commerce metadata and bounds immutable scoped proposal history", async () => {
    expect(await verifyManagedMetaCommerceSchema(pool, key)).toBe(false);
    const cold = new ManagedMetaCommerceProposals(config.appSlot, key);
    const unbound = {tenantId: "owned-unbound", applicationId: id(), connectionId: id()};
    await expect(transaction(client => cold.current(client, unbound)))
      .rejects.toMatchObject({code: "MANAGED_META_COMMERCE_SCHEMA_NOT_APPROVED"});
    expect(await cold.available(pool)).toBe(false);
    await expect(transaction(client => cold.current(client, unbound))).resolves.toBeUndefined();
    await expect(provisionManagedMetaCommerceSchema(pool, key, "unapproved")).rejects.toThrow();
    await provisionManagedMetaCommerceSchema(pool, key, "managed-meta-commerce-additive-v1");
    await provisionManagedMetaCommerceSchema(pool, key, "managed-meta-commerce-additive-v1");
    await expect(transaction(client => cold.current(client, unbound)))
      .rejects.toMatchObject({code: "MANAGED_META_COMMERCE_SCHEMA_NOT_APPROVED"});
    expect(await cold.available(pool)).toBe(true);
    await expect(transaction(client => cold.current(client, unbound))).resolves.toBeUndefined();
    expect(await verifyManagedMetaCommerceSchema(pool, key)).toBe(true);
    await expect(verifyManagedMetaCommerceSchema(pool, randomBytes(32)))
      .rejects.toMatchObject({code: "MANAGED_META_COMMERCE_SCHEMA_NOT_APPROVED"});
    const account = await install(), other = await install(), item = connection(account);
    const proposals = new ManagedMetaCommerceProposals(config.appSlot, key);
    expect(await proposals.available(pool)).toBe(true);
    await transaction(async client => {
      for (let revision = 1; revision <= 12; revision++) await proposals.append(client, account, {
        revision, digest: digest({revision}), configuration: revision === 12 ? null : {catalog_id: "12345", accept_order_requests: true},
        context: {provider_revision: 1, app_id: config.appId, waba_id: account.wabaId, phone_number_id: account.phoneNumberId,
          graph_version: "v27.0", binding_id: item.binding_id, publication_id: item.version_id},
        changed_at: clock(), changed_by: "owned-developer",
      });
      expect(await proposals.current(client, account)).toMatchObject({revision: 12, configuration: null});
      expect(await proposals.history(client, account, {limit: "10", offset: "2", sort: "revision", order: "asc"}))
        .toMatchObject({total: 12, items: Array.from({length: 10}, (_, index) => ({revision: index + 3}))});
      expect(await proposals.history(client, other)).toEqual({items: [], total: 0});
      await expect(proposals.history(client, account, {limit: "1000"})).rejects.toMatchObject({code: "INVALID_PAGINATION"});
    });
    await transaction(async client => {
      const queries = vi.spyOn(client, "query");
      const qualify = vi.spyOn(proposals, "available");
      try {
        expect(await proposals.current(client, account)).toMatchObject({revision: 12});
        expect(await proposals.current(client, other)).toBeUndefined();
        expect(queries).toHaveBeenCalledTimes(2);
        expect(qualify).not.toHaveBeenCalled();
        for (const [sql] of queries.mock.calls)
          expect(sql).not.toMatch(/pg_(?:trigger|index|class|attribute)|to_regclass/i);
      } finally { queries.mockRestore(); qualify.mockRestore(); }
    });
    await expect(pool.query("DELETE FROM servinexa_managed_meta_commerce_history")).rejects.toThrow();
    await expect(pool.query("UPDATE servinexa_managed_meta_commerce_metadata SET digest=repeat('a',64)")).rejects.toThrow();
    await pool.query("ALTER TABLE servinexa_managed_meta_commerce_history DISABLE TRIGGER managed_meta_commerce_history_immutable");
    try {
      await expect(verifyManagedMetaCommerceSchema(pool, key)).rejects.toMatchObject({code: "MANAGED_META_COMMERCE_SCHEMA_NOT_APPROVED"});
    } finally {
      await pool.query("ALTER TABLE servinexa_managed_meta_commerce_history ENABLE TRIGGER managed_meta_commerce_history_immutable");
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("ALTER TABLE servinexa_managed_meta_commerce_metadata DISABLE TRIGGER managed_meta_commerce_metadata_immutable");
      await client.query("UPDATE servinexa_managed_meta_commerce_metadata SET digest=repeat('0',64)");
      await expect(proposals.current(client, account)).rejects.toMatchObject({code: "MANAGED_META_COMMERCE_SCHEMA_NOT_APPROVED"});
    } finally { await client.query("ROLLBACK"); client.release(); }
    await expect(transaction(client => proposals.current(client, account)))
      .rejects.toMatchObject({code: "MANAGED_META_COMMERCE_SCHEMA_NOT_APPROVED"});
    expect(await proposals.available(pool)).toBe(true);
    await expect(transaction(client => proposals.current(client, account))).resolves.toMatchObject({revision: 12});
  });
  it("keeps ownership fences and resolves rotated provider revisions without a static customer mapping", async () => {
    const account = await install();
    await transaction((client) => registry.registerRoute(client, account));
    expect(await registry.route(account.wabaId, account.phoneNumberId)).toEqual(account);
    expect(await registry.route("999", account.phoneNumberId)).toBeUndefined();
    await expect(transaction((client) => registry.registerRoute(client, {...account, tenantId: "outsider"}))).rejects.toMatchObject({
      code: "META_ACCOUNT_OWNERSHIP_CONFLICT",
    });
    await pool.query("UPDATE servinexa_provider_connections SET document=document || '{\"revision\":2}'::jsonb WHERE id=$1", [account.connectionId]);
    expect((await registry.route(account.wabaId, account.phoneNumberId))?.revision).toBe(2);
    const accepted = vi.fn(async () => {});
    const ingress = new PostgresMetaWebhookIngress(pool, config, key, clock, accepted, registry);
    const bytes = metaWebhookBody([account]);
    await expect(ingress.receive(metaWebhookSignature(config, bytes), bytes)).resolves.toBeUndefined();
    await pool.query("UPDATE servinexa_provider_connections SET document=document || '{\"provider_approved\":false}'::jsonb WHERE id=$1", [account.connectionId]);
    const fresh = metaWebhookBody([account], {id: "owned-provider-receive-only"});
    await expect(ingress.receive(metaWebhookSignature(config, fresh), fresh)).resolves.toBeUndefined();
    expect(accepted).toHaveBeenCalledTimes(1);
    expect((await pool.query(
      "SELECT event_key FROM servinexa_meta_webhook_inbox WHERE app_slot=$1 AND connection_id=$2",
      [config.appSlot, account.connectionId],
    )).rows).toHaveLength(2);
  });
  it("keeps receive-only intake fenced to an exact active managed route and never relaxes static approval", async () => {
    const account = await install();
    await transaction((client) => registry.registerRoute(client, account));
    await pool.query("UPDATE servinexa_provider_connections SET document=document || '{\"provider_approved\":false}'::jsonb WHERE id=$1", [account.connectionId]);
    const bytes = metaWebhookBody([account]);
    const staticIngress = new PostgresMetaWebhookIngress(pool, {...config, accounts: [account]}, key, clock, undefined, registry);
    await expect(staticIngress.receive(metaWebhookSignature(config, bytes), bytes)).rejects.toMatchObject({code: "META_ACCOUNT_DENIED"});
    const accepted = vi.fn(async () => {});
    const managedIngress = new PostgresMetaWebhookIngress(pool, config, key, clock, accepted, registry);
    await managedIngress.receive(metaWebhookSignature(config, bytes), bytes);
    expect(accepted).not.toHaveBeenCalled();
    await pool.query("UPDATE servinexa_provider_connections SET document=jsonb_set(document,'{assets,phone_number_id}','\"999999\"') WHERE id=$1", [account.connectionId]);
    const mismatched = metaWebhookBody([account], {id:"owned-mismatched-provider"});
    await expect(managedIngress.receive(metaWebhookSignature(config, mismatched), mismatched)).rejects.toMatchObject({code:"META_ACCOUNT_DENIED"});
    await pool.query("UPDATE servinexa_provider_connections SET document=jsonb_set(document,'{assets,phone_number_id}',to_jsonb($2::text)) WHERE id=$1", [account.connectionId, account.phoneNumberId]);
    await pool.query("UPDATE servinexa_managed_meta_routes SET state='disabled' WHERE app_slot=$1 AND phone_number_id=$2", [config.appSlot, account.phoneNumberId]);
    const disabled = metaWebhookBody([account], {id:"owned-disabled-route"});
    await expect(managedIngress.receive(metaWebhookSignature(config, disabled), disabled)).rejects.toMatchObject({code:"META_ACCOUNT_DENIED"});
    expect(accepted).not.toHaveBeenCalled();
    expect((await pool.query("SELECT event_key FROM servinexa_meta_webhook_inbox WHERE app_slot=$1", [config.appSlot])).rows).toHaveLength(1);
  });
  it("schedules only signalled connections and advances bounded ready batches fairly", async () => {
    const items: MetaWorkflowConnection[] = [];
    for (let index = 0; index < 6; index++) {
      const item = connection(await install());
      await transaction((client) => registry.bind(client, item, 0));
      items.push(item);
    }
    expect(await registry.ready(2)).toEqual([]);
    for (const item of items.slice(0, 4))
      await transaction((client) => registry.wake(client, scope(item), clock()));
    const first = await registry.ready(2), second = await registry.ready(2);
    expect(first).toHaveLength(2);
    expect(second).toHaveLength(2);
    expect(new Set([...first, ...second].map((item) => item.provider_connection_id)).size).toBe(4);
    expect(await registry.ready(2)).toEqual([]);
    await registry.settle(scope(first[0]!));
    await transaction((client) => registry.wake(client, scope(first[0]!), clock()));
    expect((await registry.ready(2)).map((item) => item.provider_connection_id)).toEqual([first[0]!.provider_connection_id]);
  });
  it("uses explicit assignment and CAS while rejecting stale, paused and cross-workspace configuration", async () => {
    const item = connection(await install());
    await transaction((client) => registry.bind(client, item, 0));
    const assigned = await registry.market(item);
    expect(assigned.assertEligible({
      tenant_id: item.tenant_id, application_id: item.application_id, environment: "production",
    }, item.market_id, item.eligibility, clock()).profile_id).toBe("owned-market");
    expect(await registry.connection({...scope(item), tenantId: "outsider"})).toBeUndefined();
    await expect(transaction((client) => registry.bind(client, item, 0))).rejects.toMatchObject({code: "MANAGED_META_BINDING_CONFLICT"});
    const changed = {...item, expires_at: item.expires_at + 1};
    await transaction((client) => registry.bind(client, changed, 1));
    await expect(registry.market(item)).rejects.toMatchObject({code: "MANAGED_META_SCOPE_CHANGED"});
    await pool.query("UPDATE servinexa_managed_meta_bindings SET state='revoked' WHERE app_slot=$1 AND binding_id=$2", [config.appSlot, item.binding_id]);
    expect(await registry.connection(scope(item))).toBeUndefined();
    await expect(registry.market(changed)).rejects.toMatchObject({code: "MANAGED_META_SCOPE_CHANGED"});
  });
  it("quarantines stale pending work on revocation without modifying ambiguous sends", async () => {
    const account = await install(), item = connection(account);
    await transaction(async (client) => {
      await registry.registerRoute(client, account);
      await registry.bind(client, item, 0);
    });
    const ingress = new PostgresMetaWebhookIngress(pool, config, key, clock, undefined, registry);
    for (const id of ["owned-queued", "owned-unknown"]) {
      const body = metaWebhookBody([account], {id});
      await ingress.receive(metaWebhookSignature(config, body), body);
    }
    const keys = (await pool.query(
      "SELECT event_key FROM servinexa_meta_webhook_inbox WHERE app_slot=$1 ORDER BY event_key", [config.appSlot],
    )).rows.map((row) => row.event_key as string);
    expect(keys).toHaveLength(2);
    const prefix = [config.appSlot, account.tenantId, account.applicationId, account.connectionId];
    for (const [index, eventKey] of keys.entries()) {
      await pool.query(
        `INSERT INTO servinexa_meta_workflow_queue
         (app_slot,tenant_id,application_id,connection_id,event_key,peer_hash,state,due_at)
         VALUES($1,$2,$3,$4,$5,$6,'pending',$7)`, [...prefix, eventKey, "b".repeat(64), clock()],
      );
      await pool.query(
        `INSERT INTO servinexa_meta_workflow_outbox
         (app_slot,tenant_id,application_id,connection_id,event_key,peer_hash,scope_digest,payload,state,received_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,'owned-encrypted-fixture',$8,$9)`,
        [...prefix, eventKey, "b".repeat(64), "c".repeat(64), index === 0 ? "queued" : "unknown", clock()],
      );
    }
    await transaction((client) => registry.wake(client, scope(item), clock()));
    await registry.settle(scope(item));
    expect((await pool.query(
      "SELECT poll_at FROM servinexa_managed_meta_work WHERE app_slot=$1", [config.appSlot],
    )).rows[0].poll_at).toBe(clock() + 1);
    const unknownBefore = (await pool.query(
      "SELECT * FROM servinexa_meta_workflow_outbox WHERE app_slot=$1 AND event_key=$2", [config.appSlot, keys[1]],
    )).rows[0];
    await transaction((client) => registry.revoke(client, {
      tenant_id: item.tenant_id, application_id: item.application_id,
      binding_id: item.binding_id, publication_id: item.version_id,
    }));
    expect((await pool.query(
      "SELECT state FROM servinexa_meta_workflow_queue WHERE app_slot=$1", [config.appSlot],
    )).rows.map((row) => row.state)).toEqual(["quarantined", "quarantined"]);
    expect((await pool.query(
      "SELECT state FROM servinexa_meta_workflow_outbox WHERE app_slot=$1 AND event_key=$2", [config.appSlot, keys[0]],
    )).rows[0].state).toBe("failed");
    expect((await pool.query(
      "SELECT * FROM servinexa_meta_workflow_outbox WHERE app_slot=$1 AND event_key=$2", [config.appSlot, keys[1]],
    )).rows[0]).toEqual(unknownBefore);
    expect(await registry.ready(2)).toEqual([]);
  });
  async function deniedWork(mode: "static" | "managed", code: string, pending = false) {
    let now = 6000;
    const account = await install(), item = connection(account);
    if (code !== "META_WORKFLOW_APPROVAL_EXPIRED") item.expires_at = 9000;
    const ingressConfig = {...config, accounts: mode === "static" ? [account] : []};
    registry = new PostgresManagedMetaRegistry(pool, config.appSlot, config.appId, catalog, () => now);
    if (mode === "managed") await transaction(async (client) => {
      await registry.registerRoute(client, account);
      await registry.bind(client, item, 0);
    });
    const ingress = new PostgresMetaWebhookIngress(
      pool, ingressConfig, key, () => now, undefined, mode === "managed" ? registry : undefined,
    );
    for (const id of ["owned-expired-work", "owned-ambiguous-work"]) {
      const body = metaWebhookBody([account], {id});
      await ingress.receive(metaWebhookSignature(config, body), body);
    }
    const keys = (await pool.query(
      "SELECT event_key FROM servinexa_meta_webhook_inbox WHERE app_slot=$1 ORDER BY event_key", [config.appSlot],
    )).rows.map((row) => row.event_key as string);
    expect(keys).toHaveLength(2);
    const protection = new MetaProtection(key);
    const prefix = [config.appSlot, account.tenantId, account.applicationId, account.connectionId];
    for (const [index, event] of keys.entries()) {
      if (pending && index === 0) await pool.query(
        `INSERT INTO servinexa_meta_workflow_queue
         (app_slot,tenant_id,application_id,connection_id,event_key,peer_hash,state,due_at)
         VALUES($1,$2,$3,$4,$5,$6,'pending',1000)`, [...prefix, event, "b".repeat(64)],
      );
      else await pool.query(
        `INSERT INTO servinexa_meta_workflow_outbox
         (app_slot,tenant_id,application_id,connection_id,event_key,peer_hash,scope_digest,payload,state,received_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,1000)`,
        [...prefix, event, "b".repeat(64), digest(item),
          protection.seal("meta.workflow.outbox.v1:" + canonicalJson([...prefix, event]), {text: {body: "Owned reply"}}),
          index === 0 ? "queued" : "unknown"],
      );
    }
    if (mode === "managed")
      await transaction((client) => registry.wake(client, scope(item), 1000));
    const publication = vi.fn(async () => {
      if (code === "META_WORKFLOW_APPROVAL_EXPIRED") throw new ControlRejected(403, code);
      return {};
    });
    const runtime = {
      connections: mode === "static" ? [item] : [],
      publication, credential: async () => "owned-synthetic-token",
      requiresInputProof: () => mode === "static",
      executionFence: () => ({
        ...(mode === "static" ? {source: "static" as const} : {}),
        provider_connection_id: item.provider_connection_id, provider_revision: item.provider_revision,
        configuration_digest: digest(item),
      }),
    } as unknown as MetaWorkflowRuntime;
    const sender = vi.fn();
    const worker = new MetaWorkflowWorker({
      pool, key, clock: () => now, ingress: ingressConfig, runtime, channels: {} as CanonicalChannels,
      production: {executeApprovedPublication: async () => {
        if (code === "PRODUCTION_GRANT_EXPIRED") throw new ProductionGrantExpired();
        throw new ControlRejected(code === "SCOPED_PRODUCTION_RETRY_REQUIRED" ? 409 : 403, code);
      }} as unknown as ProductionService,
      sender, ...(mode === "managed" ? {managed: registry} : {}),
    });
    const outbox = async () => (await pool.query(
      "SELECT * FROM servinexa_meta_workflow_outbox WHERE app_slot=$1 ORDER BY event_key", [config.appSlot],
    )).rows;
    const unknown = (await outbox()).find((row) => row.state === "unknown");
    return {worker, publication, sender, outbox, unknown, advance: () => { now += 60; }};
  }
  it.each([
    ["static", "META_WORKFLOW_APPROVAL_EXPIRED"],
    ["managed", "META_WORKFLOW_APPROVAL_EXPIRED"],
    ["static", "PRODUCTION_GRANT_EXPIRED"],
    ["managed", "PRODUCTION_GRANT_EXPIRED"],
  ] as const)("retires %s queued replies after %s instead of rescheduling expired authority", async (mode, code) => {
    const fixture = await deniedWork(mode, code);
    await fixture.worker.runOnce();
    const rows = await fixture.outbox();
    expect(rows[0]).toMatchObject({
      state: "failed", code: code === "PRODUCTION_GRANT_EXPIRED" ? "PRODUCTION_NOT_ALLOWED" : code, attempts: 0,
    });
    expect(rows[1]).toEqual(fixture.unknown);
    expect((await pool.query(
      "SELECT 1 FROM servinexa_managed_meta_work WHERE app_slot=$1", [config.appSlot],
    )).rows).toEqual([]);
    fixture.advance();
    await fixture.worker.runOnce();
    expect(fixture.publication).toHaveBeenCalledTimes(1);
    expect(fixture.sender).not.toHaveBeenCalled();
  });
  it.each(["static", "managed"] as const)("quarantines expired %s pending inputs instead of rescheduling them", async (mode) => {
    const fixture = await deniedWork(mode, "META_WORKFLOW_APPROVAL_EXPIRED", true);
    await fixture.worker.runOnce();
    expect((await pool.query(
      "SELECT state,code FROM servinexa_meta_workflow_queue WHERE app_slot=$1", [config.appSlot],
    )).rows).toEqual([{state: "quarantined", code: "META_WORKFLOW_APPROVAL_EXPIRED"}]);
    expect(await fixture.outbox()).toEqual([fixture.unknown]);
    expect((await pool.query(
      "SELECT 1 FROM servinexa_managed_meta_work WHERE app_slot=$1", [config.appSlot],
    )).rows).toEqual([]);
    fixture.advance();
    await fixture.worker.runOnce();
    expect(fixture.publication).toHaveBeenCalledTimes(1);
    expect(fixture.sender).not.toHaveBeenCalled();
  });
  it.each(["PRODUCTION_NOT_ALLOWED", "SCOPED_PRODUCTION_RETRY_REQUIRED"])(
    "keeps non-expiry %s queued without dispatching or rewriting unknown sends", async (code) => {
    const fixture = await deniedWork("managed", code);
    await fixture.worker.runOnce();
    expect((await fixture.outbox())[0]).toMatchObject({state: "queued", attempts: 0});
    expect((await fixture.outbox())[1]).toEqual(fixture.unknown);
    fixture.advance();
    await fixture.worker.runOnce();
    expect(fixture.publication).toHaveBeenCalledTimes(2);
    expect(fixture.sender).not.toHaveBeenCalled();
  });
  it("switches an owned route to another publication with CAS and leaves it active when the old publication is revoked", async () => {
    const item = connection(await install()), replacement = {...item, binding_id: id()};
    await transaction((client) => registry.bind(client, item, 0));
    await expect(transaction((client) => registry.bind(client, replacement, 0))).rejects.toMatchObject({
      code: "MANAGED_META_BINDING_CONFLICT",
    });
    await transaction((client) => registry.bind(client, replacement, 1));
    expect(await registry.connection(scope(replacement))).toEqual(replacement);
    await transaction((client) => registry.revoke(client, {
      tenant_id: item.tenant_id, application_id: item.application_id,
      binding_id: item.binding_id, publication_id: item.version_id,
    }));
    expect(await registry.connection(scope(replacement))).toEqual(replacement);
  });
});
