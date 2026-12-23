import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { installManagedConnectionReads } from "../control/managed-connection-schema.js";
import type { Pool } from "pg";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { canonicalJson, type CommercialPlan, type ControlIdentity } from "@servinexa/contracts";
import type { CommerceCommand } from "@servinexa/contracts";
import type { CommerceGatewayRequest } from "../../apps/api/src/application/commerce-checkout.js";
import type { CommerceCheckoutAuthority } from "../../apps/api/src/infrastructure/commerce-checkouts.js";
import type { MetaStockAuthority } from "../../apps/api/src/infrastructure/meta-stock.js";
import type { MetaStockPort } from "../../apps/api/src/application/meta-stock.js";
import type { MetaCommerceSettingsAuthority } from "../../apps/api/src/infrastructure/meta-commerce-settings.js";
import type { MetaCommerceSettingsPort } from "../../apps/api/src/application/meta-commerce-settings.js";
import {
  checkoutSnapshotFixture,
  commerceGatewayFixture,
  commerceGatewayReply,
} from "../fixtures/commerce-checkout.js";
import type {
  CanonicalChannels,
  ChannelPublication,
  ChannelSession,
} from "../../apps/api/src/application/channels.js";
import { BillingService } from "../../apps/api/src/application/billing.js";
import { PostgresBillingRepository } from "../../apps/api/src/infrastructure/billing-repository.js";
import { PostgresChannelStore } from "../../apps/api/src/infrastructure/channel-store.js";
import { managedConversationMeter } from "../../apps/api/src/infrastructure/runtime-meter.js";
import {
  ProductionService,
  grantFor,
  type ProductionRepository,
} from "../../apps/api/src/application/production.js";
import type {
  ScopedProductionGrantService,
  ScopedGrantTransaction,
} from "../../apps/api/src/application/scoped-production-grants.js";
import type { CommercialMarketPolicyCatalog } from "../../apps/api/src/application/commercial-market-catalog.js";
import type { ControlPlane } from "../../apps/api/src/application/control-plane.js";
import type { PostgresProductionRepository } from "../../apps/api/src/infrastructure/production-repository.js";
import { scopedProductionAdmission } from "../../apps/api/src/infrastructure/scoped-production-admission.js";
import { ProviderCredentialCipher } from "../../apps/api/src/infrastructure/provider-credential-cipher.js";
import { createMetaWorkflowRuntime } from "../../apps/api/src/infrastructure/meta-workflow-runtime.js";
import type { MetaWorkflowConnection } from "../../apps/api/src/config/meta-workflow.js";
import type { MetaWorkflowRuntime } from "../../apps/api/src/infrastructure/meta-workflow-runtime.js";
import {
  MetaWorkflowWorker,
  type MetaWorkflowSender,
} from "../../apps/api/src/infrastructure/meta-workflow-worker.js";
import { MetaProtection } from "../../apps/api/src/infrastructure/meta-graph.js";
import { MetaCommerce } from "../../apps/api/src/infrastructure/meta-commerce.js";
import { CommerceGateway } from "../../apps/api/src/infrastructure/commerce-gateway.js";
import { ControlRejected } from "../../apps/api/src/application/control-policy.js";
import { MetaCatalogGraphClient,MetaCatalogGraphError } from "../../apps/api/src/infrastructure/meta-catalog-graph.js";
import {
  PostgresMetaWebhookIngress,
  provisionMetaWebhookSchema,
} from "../../apps/api/src/infrastructure/meta-webhook-ingress.js";
import {
  provisionMetaWorkflowSchema,
  verifyMetaCommerceSchema,
  verifyConfiguredMetaWorkflowSchemas,
} from "../../apps/api/src/infrastructure/meta-workflow-schema.js";
import {
  createOwnedRetentionCluster,
  createOwnedRetentionPool,
  type OwnedRetentionCluster,
} from "./owned-retention-cluster.js";
import {
  metaWebhookBody,
  metaWebhookFixture,
  metaWebhookSignature,
} from "../fixtures/meta-webhook.js";

const id = () => randomBytes(16).toString("hex");
describe("owned Meta commerce ingress, outbox and customer reads", () => {
  let pool: Pool, cluster: OwnedRetentionCluster;
  let ownedPool: ReturnType<typeof createOwnedRetentionPool>;
  const key = randomBytes(32),
    clock = () => 1000.25;
  let config: ReturnType<typeof metaWebhookFixture>,
    item: MetaWorkflowConnection;
  let runtime: MetaWorkflowRuntime,
    channels: CanonicalChannels,
    production: ProductionService;
  let worker: MetaWorkflowWorker,
    ingress: PostgresMetaWebhookIngress,
    service: MetaCommerce;
  const sender = vi.fn<MetaWorkflowSender>(async () => ({
    kind: "accepted" as const,
    provider_id: "wamid.synthetic",
  }));
  const verifyCatalog = vi.fn(async () => {});
  const turn = vi.fn();
  const actor = (): ControlIdentity => ({
    actor_id: "owned-developer",
    tenant_id: item.tenant_id,
    role: "admin",
    development: false,
    production_allowed: false,
    session_expires_at: 2000,
  });
  beforeAll(async () => {
    cluster = await createOwnedRetentionCluster();
    ownedPool = createOwnedRetentionPool({
      connectionString: cluster.databaseUrl,
      max: 5,
      connectionTimeoutMillis: 3000,
    });
    pool = ownedPool.pool;
    for (const file of [
      "apps/api/migrations/demo/0000_baseline.sql",
      "apps/api/migrations/0001_control_plane.sql",
      "apps/api/migrations/0002_canonical_ussd.sql",
      "apps/api/migrations/0003_omnichannel.sql",
      "apps/api/migrations/providers/0001_onboarding.sql",
      "apps/api/migrations/billing/0001_invoice_ledger.sql",
      "apps/api/migrations/billing/0002_period_indexes.sql",
      "apps/api/migrations/billing/0003_runtime_usage.sql",
    ])
      await pool.query(readFileSync(file, "utf8"));
    await installManagedConnectionReads(pool);
    await provisionMetaWebhookSchema(
      pool,
      key,
      "meta-webhook-ingress-additive-v1",
    );
    await provisionMetaWorkflowSchema(
      pool,
      key,
      "meta-studio-workflow-additive-v1",
    );
    await verifyMetaCommerceSchema(pool);
  });
  afterAll(async () => {
    await ownedPool?.close();
    cluster?.close();
  });
  beforeEach(async () => {
    sender.mockReset();
    sender.mockResolvedValue({
      kind: "accepted",
      provider_id: "wamid.synthetic",
    });
    verifyCatalog.mockReset();
    verifyCatalog.mockResolvedValue(undefined);
    turn.mockReset();
    config = metaWebhookFixture();
    config.appSlot = "owned-" + id();
    config.accounts = [config.accounts[0]!];
    const account = config.accounts[0]!;
    account.tenantId = "owned-" + id();
    account.applicationId = id();
    account.connectionId = id();
    item = {
      market_id: "owned",
      eligibility: {
        country: "CD",
        sector: "owned",
        channel: "whatsapp",
        provider: "meta_cloud",
        runtime_placement: "managed_gcp",
        processing_region: "owned",
      },
      tenant_id: account.tenantId,
      application_id: account.applicationId,
      provider_connection_id: account.connectionId,
      provider_revision: 1,
      binding_id: id(),
      version_id: id(),
      fingerprint: "a".repeat(64),
      approval_ref: "owned",
      approved_at: 900,
      expires_at: 2000,
      app_id: config.appId,
      waba_id: account.wabaId,
      phone_number_id: account.phoneNumberId,
      graph_version: "v27.0",
      graph_addresses: ["8.8.8.8"],
      locale: "en",
      integrations: [],
      grants: [],
      secrets: [],
      commerce: {
        catalog_id: "12345",
        accept_order_requests: true,
        presentations: { browse: { type: "catalog" } },
      },
    };
    await pool.query(
      "INSERT INTO customers VALUES($1,'Owned synthetic shop')",
      [item.tenant_id],
    );
    await pool.query("INSERT INTO studio_applications VALUES($1,$2,$3)", [
      item.application_id,
      item.tenant_id,
      JSON.stringify({
        id: item.application_id,
        tenant_id: item.tenant_id,
        environment: "production",
        status: "active",
      }),
    ]);
    await pool.query(
      "INSERT INTO servinexa_provider_connections VALUES($1,$2,$3,$4)",
      [
        item.tenant_id,
        item.application_id,
        item.provider_connection_id,
        {
          id: item.provider_connection_id,
          application_id: item.application_id,
          provider: "meta_cloud",
          environment: "production",
          provider_approved: true,
          revision: 1,
          expires_at: 2000,
          assets: {
            app_id: item.app_id,
            waba_id: item.waba_id,
            phone_number_id: item.phone_number_id,
            graph_version: item.graph_version,
          },
        },
      ],
    );
    const publication = {
      tenant_id: item.tenant_id,
      application_id: item.application_id,
      binding: { id: item.binding_id },
      version: { id: item.version_id },
    } as ChannelPublication;
    runtime = {
      connections: [item],
      executionFence: () => undefined,
      requiresInputProof: () => false,
      credential: async () => "synthetic-token",
      publication: async () => publication,
      runTurn: async (
        _item: unknown,
        _key: unknown,
        work: () => Promise<unknown>,
      ) => work(),
      confirmation: () => "CONFIRM synthetic",
      authorizeRequest: async (
        _publication: unknown,
        work: () => Promise<unknown>,
      ) => work(),
      port: {
        authorize: async (
          _publication: unknown,
          work: () => Promise<unknown>,
        ) => work(),
      },
    } as unknown as MetaWorkflowRuntime;
    turn.mockResolvedValue({
      id: id(),
      node_id: "browse",
      binding_id: item.binding_id,
      version_id: item.version_id,
      fingerprint: item.fingerprint,
      sequence: 0,
      interaction: { type: "menu", message: "Browse clothes", locale: "en" },
      invalid: false,
      expires_at: 2000,
      mode: "production",
    });
    channels = {
      options: { identify: () => id(), isCredential: (value: string) => value === "owned-sensitive-secret" },
      publishedNativeTurn: turn,
    } as unknown as CanonicalChannels;
    production = {
      executeApprovedPublication: async (
        _publication: unknown,
        work: () => Promise<unknown>,
      ) => work(),
    } as unknown as ProductionService;
    worker = new MetaWorkflowWorker({
      pool,
      key,
      clock,
      ingress: config,
      runtime,
      channels,
      production,
      sender,
      verifyCatalog,
    });
    ingress = new PostgresMetaWebhookIngress(
      pool,
      config,
      key,
      clock,
      (client, event) => worker.enqueue(client, event),
    );
    service = new MetaCommerce(
      pool,
      { schema_version: 1, connections: [item] },
      key,
      async () => {},
      clock,
    );
  });
  async function receive(
    messageId: string,
    type = "order",
    change: Record<string, unknown> = {},
    rawPrice?: string,
  ) {
    const body = JSON.parse(
      metaWebhookBody(config.accounts, { id: messageId }).toString(),
    );
    const event = body.entry[0].changes[0].value.messages[0];
    Object.assign(event, {
      type,
      timestamp: "1000",
      from_user_id: "CD.synthetic",
      ...(type === "order"
        ? {
            order: {
              catalog_id: "12345",
              text: "Size M please",
              product_items: [
                {
                  product_retailer_id: "dress-red-M",
                  quantity: 2,
                  item_price: "19.9900",
                  currency: "USD",
                },
              ],
            },
          }
        : { text: { body: "hello" } }),
      ...change,
    });
    const json = JSON.stringify(body);
    const bytes = Buffer.from(rawPrice === undefined ? json : json.replace('"19.9900"', rawPrice));
    await ingress.receive(metaWebhookSignature(config, bytes), bytes);
  }
  const receipts = async () =>
    (
      await pool.query(
        "SELECT * FROM servinexa_meta_commerce_requests WHERE connection_id=$1",
        [item.provider_connection_id],
      )
    ).rows;
  async function meteredCartFixture() {
    const draft = id();
    const binding = { id: item.binding_id, channel: "whatsapp", execution_mode: "production",
      enabled: true, version_id: item.version_id };
    await pool.query("INSERT INTO studio_drafts VALUES($1,$2,'{}')", [draft, item.application_id]);
    await pool.query("INSERT INTO studio_versions(id,application_id,document,version,draft_id) VALUES($1,$2,'{}',1,$3)",
      [item.version_id, item.application_id, draft]);
    await pool.query("INSERT INTO connect_bindings(id,application_id,tenant_id,version_id,document) VALUES($1,$2,$3,$4,$5)",
      [item.binding_id, item.application_id, item.tenant_id, item.version_id, JSON.stringify(binding)]);
    const repository = new PostgresBillingRepository(pool);
    const billing = new BillingService(repository, clock, async () => {}, () => false, true);
    const operator: ControlIdentity = { actor_id: "owned-finance", role: "operator", tenant_id: null,
      development: false, production_allowed: false };
    const plan: CommercialPlan = { id: "owned-commerce-v1", version: "1", currency: "CDF",
      minor_unit_exponent: 2, subscription_minor: "20", included_usage_quantity: "1",
      usage_unit_minor: "1", usage_metric: "conversation", overage_enabled: false,
      overage_spend_cap_minor: "0", subscription_owner: "customer", usage_owner: "customer",
      terms: "Synthetic fixture only; not commercial prices", tax_terms: "Synthetic fixture only" };
    await billing.plan(operator, item.tenant_id, plan);
    await billing.entitlement(operator, item.tenant_id, { id: "owned-grant", revision: 0,
      period: { id: "owned-period", plan_id: plan.id, starts_at: 900, ends_at: 2000 },
      state: "active", reason: "Synthetic approved fixture" });
    const meter = managedConversationMeter(repository, clock);
    worker = new MetaWorkflowWorker({ pool, key, clock, ingress: config, runtime, channels,
      production, sender, verifyCatalog, meter });
    return {
      binding,
      channels: new PostgresChannelStore(pool, "production", meter),
      totals: () => repository.read(item.tenant_id, (reader) => reader.usageTotals!("owned-period")),
    };
  }
  it("atomically meters standalone carts once and enforces the remaining managed allowance", async () => {
    const f = await meteredCartFixture();
    await receive("metered-cart");
    expect(await worker.runOnce()).toMatchObject({ accepted: 1 });
    expect(await f.totals()).toMatchObject({ quantity: "1", managed_quantity: "1" });
    await receive("metered-cart");
    await worker.runOnce();
    expect(await f.totals()).toMatchObject({ quantity: "1" });
    await receive("over-limit-cart", "order", { from_user_id: "CD.second" });
    await worker.runOnce();
    expect(await receipts()).toHaveLength(1);
    expect(sender).toHaveBeenCalledOnce();
    expect((await pool.query(
      "SELECT code FROM servinexa_meta_workflow_queue WHERE connection_id=$1 AND state='pending'",
      [item.provider_connection_id],
    )).rows).toEqual([{ code: "BILLING_ALLOWANCE_EXHAUSTED" }]);
  });
  it("does not meter a cart again on an already metered admitted conversation", async () => {
    const f = await meteredCartFixture(), sessionId = id();
    const session = { id: sessionId, tenant_id: item.tenant_id, application_id: item.application_id,
      binding: f.binding, version: { id: item.version_id }, channel: "whatsapp", locale: item.locale,
      expires_at: 2000, outbound: {}, last: { interaction: { type: "menu" } } } as unknown as ChannelSession;
    await f.channels.session(sessionId, async (_current, save) => save(session));
    await receive("admitted-metered-cart");
    const peer = (await pool.query("SELECT peer_hash FROM servinexa_meta_workflow_queue WHERE connection_id=$1",
      [item.provider_connection_id])).rows[0].peer_hash as string;
    await pool.query("INSERT INTO servinexa_meta_workflow_peers(connection_id,peer_hash,conversation_id,session_id) VALUES($1,$2,$3,$4)",
      [item.provider_connection_id, peer, id(), sessionId]);
    expect(await worker.runOnce()).toMatchObject({ accepted: 1 });
    expect(await receipts()).toHaveLength(1);
    expect(await f.totals()).toMatchObject({ quantity: "1", managed_quantity: "1" });
  });
  it("rolls cart usage back with a failed receipt acknowledgement and meters a later retry only once", async () => {
    const f = await meteredCartFixture();
    await receive("rolled-back-meter");
    await pool.query("ALTER TABLE servinexa_meta_workflow_outbox ADD CONSTRAINT owned_meter_rollback CHECK(false) NOT VALID");
    try {
      await worker.runOnce();
      expect(await receipts()).toHaveLength(0);
      expect(await f.totals()).toMatchObject({ quantity: "0" });
      expect(sender).not.toHaveBeenCalled();
    } finally { await pool.query("ALTER TABLE servinexa_meta_workflow_outbox DROP CONSTRAINT owned_meter_rollback"); }
    await pool.query("UPDATE servinexa_meta_workflow_queue SET due_at=$2 WHERE connection_id=$1",
      [item.provider_connection_id, clock()]);
    expect(await worker.runOnce()).toMatchObject({ accepted: 1 });
    expect(await receipts()).toHaveLength(1);
    expect(await f.totals()).toMatchObject({ quantity: "1", managed_quantity: "1" });
  });
  it.each([
    "servinexa_meta_commerce_requests",
    "servinexa_commerce_checkout_metadata",
    "servinexa_meta_stock_heads",
  ])("readiness detects missing enabled %s after startup without requiring disabled commerce", async (table) => {
    const connections = [{ commerce: {
      ...item.commerce!,
      checkout: commerceGatewayFixture,
      manage_availability: true,
    } }];
    const client = await pool.connect();
    try {
      await verifyConfiguredMetaWorkflowSchemas(client, key, connections);
      await client.query("BEGIN");
      await client.query(`ALTER TABLE ${table} RENAME TO owned_unavailable_commerce`);
      await expect(verifyConfiguredMetaWorkflowSchemas(client, key, connections))
        .rejects.toMatchObject({ code: "42P01" });
      await client.query("ROLLBACK");
      await client.query("BEGIN");
      await client.query(`ALTER TABLE ${table} RENAME TO owned_unavailable_commerce`);
      await verifyConfiguredMetaWorkflowSchemas(client, key, []);
    } finally { await client.query("ROLLBACK"); client.release(); }
  });
  it.each([
    ["0.00001", "0.00001"],
    ["1e-5", "0.00001"],
    ["19.9900000000000001", "19.9900000000000001"],
  ])("preserves numeric price %s through signed ingestion and encrypted durable receipts", async (price, expected) => {
    await receive("exact-price", "order", {}, price);
    expect(await worker.runOnce()).toMatchObject({ processed: 1, accepted: 1 });
    const page = await service.requests(actor(), item.application_id, item.provider_connection_id);
    expect(page.items[0]?.items[0]?.submitted_price).toBe(expected);
    await receive("exact-price", "order", {}, price);
    expect(await receipts()).toHaveLength(1);
    if (price === "19.9900000000000001")
      await expect(receive("exact-price", "order", {}, "19.9900000000000002"))
        .rejects.toMatchObject({ code: "META_REPLAY_CONFLICT" });
  });
  it("does not interpret unrelated item_price metadata as cart prices", async () => {
    await receive("unrelated-price", "text", { context: { item_price: -1 } });
    expect(await worker.runOnce()).toMatchObject({ processed: 1, accepted: 1 });
    expect(await receipts()).toHaveLength(0);
  });
  it.each([
    ["note", "Bearer synthetic-secret"],
    ["note", "-----BEGIN PRIVATE KEY-----"],
    ["note", "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJzeW50aGV0aWMifQ.synthetic"],
    ["note", "owned-sensitive-secret"],
    ["retailer", "Bearer synthetic-secret"],
    ["retailer", "owned-sensitive-secret"],
  ])("quarantines credential-like %s content before exposing a cart receipt", async (field, value) => {
    const order = { catalog_id: "12345", text: field === "note" ? value : "Synthetic note",
      product_items: [{ product_retailer_id: field === "retailer" ? value : "dress-red-M",
        quantity: 1, item_price: "19.99", currency: "USD" }] };
    await receive("sensitive-cart", "order", { order });
    await worker.runOnce();
    expect(await receipts()).toHaveLength(0);
    expect(sender).not.toHaveBeenCalled();
    expect((await pool.query("SELECT state,code FROM servinexa_meta_workflow_queue WHERE connection_id=$1",
      [item.provider_connection_id])).rows).toEqual([{ state: "quarantined", code: "INVALID_CHANNEL_INPUT" }]);
  });
  it.each(["-1", "1e-19"])("durably quarantines invalid numeric cart price %s", async (price) => {
    await receive("invalid-price", "order", {}, price);
    await worker.runOnce();
    expect(await receipts()).toHaveLength(0);
    expect((await pool.query(
      "SELECT state,code FROM servinexa_meta_workflow_queue WHERE connection_id=$1",
      [item.provider_connection_id],
    )).rows).toEqual([{ state: "quarantined", code: "META_COMMERCE_INVALID" }]);
  });
  it("reschedules catalog proof failures without starving later peers and stops after the retry budget", async () => {
    await receive("proof-first", "text");
    await receive("proof-second", "text", { from_user_id: "CD.second" });
    verifyCatalog.mockRejectedValueOnce(new MetaCatalogGraphError("META_CATALOG_PROVIDER_REJECTED"));
    expect(await worker.runOnce()).toMatchObject({ processed: 2, accepted: 0 });
    const state = async () => (await pool.query(
      "SELECT event_key,state,attempts,due_at FROM servinexa_meta_workflow_outbox WHERE connection_id=$1 ORDER BY ordinal",
      [item.provider_connection_id],
    )).rows;
    let rows = await state();
    expect(rows[0]).toMatchObject({ state: "queued", attempts: 1 });
    expect(Number(rows[0].due_at)).toBeGreaterThan(clock());
    expect(sender).not.toHaveBeenCalled();
    expect(await worker.runOnce()).toMatchObject({ accepted: 1 });
    expect(sender).toHaveBeenCalledOnce();
    verifyCatalog.mockRejectedValue(new Error("synthetic proof timeout"));
    for (let attempt = 0; attempt < 2; attempt++) {
      await pool.query("UPDATE servinexa_meta_workflow_outbox SET due_at=$2 WHERE event_key=$1",
        [rows[0].event_key, clock()]);
      await worker.runOnce();
    }
    rows = await state();
    expect(rows[0]).toMatchObject({ state: "failed", attempts: 3 });
    expect(sender).toHaveBeenCalledOnce();
  });
  function settingsFixture(database = pool, write = true) {
    item.commerce!.manage_settings = write;
    const port: MetaCommerceSettingsPort = {
      read: vi.fn(async () => ({ is_cart_enabled: true, is_catalog_visible: true })),
      update: vi.fn(async () => "accepted" as const),
    };
    const revalidate = vi.fn(async () => {});
    const authority: MetaCommerceSettingsAuthority = {
      run: async (scope, work, validate) => {
        expect(scope).toEqual([item.tenant_id, item.application_id, item.provider_connection_id]);
        const guarded = async <T>(action: () => Promise<T>) => {
          const client = await database.connect();
          try {
            await client.query("BEGIN");
            await validate({ transaction: client });
            const result = await action();
            await client.query("COMMIT");
            return result;
          } catch (error) {
            await client.query("ROLLBACK");
            throw error;
          } finally { client.release(); }
        };
        return work(item.phone_number_id, {
          read: () => guarded(() => port.read()),
          update: input => guarded(() => port.update(input)),
        });
      },
    };
    const restart = () => {
      service = new MetaCommerce(database, { schema_version: 1, connections: [item] }, key,
        revalidate, clock, undefined, undefined, undefined, authority);
    };
    restart();
    const context = () => ({ phone_number_id: item.phone_number_id, provider_revision: item.provider_revision });
    const input = (expected_revision = 1) => ({
      request_id: id(), expected_revision, context: context(), is_cart_enabled: false, confirmProviderCalls: true,
    });
    const read = (identity = actor(), body: unknown = { confirmProviderCalls: true }) =>
      service.settings(identity, item.application_id, item.provider_connection_id, body, true);
    const execute = (body: unknown, identity = actor()) =>
      service.settings(identity, item.application_id, item.provider_connection_id, body);
    const local = (identity = actor()) => service.status(identity, item.application_id, item.provider_connection_id);
    const history = (query: Record<string, unknown> = {}, identity = actor()) =>
      service.settingsHistory(identity, item.application_id, item.provider_connection_id, query);
    const observations = (query: Record<string, unknown> = {}, identity = actor()) =>
      service.settingsObservations(identity, item.application_id, item.provider_connection_id, query);
    return { port, revalidate, restart, input, read, execute, local, context, history, observations };
  }
  it("persists scoped commerce settings observations and one-use intent before Meta, with local-only reopen and replay", async () => {
    const f = settingsFixture();
    expect(await f.local()).toMatchObject({ settings_configured: true, settings_write_configured: true });
    expect((await f.local()).settings).toBeUndefined();
    expect(f.port.read).not.toHaveBeenCalled();
    const observed = await f.read();
    expect(observed).toEqual({ context: f.context(), revision: 1, observed: { is_cart_enabled: true, is_catalog_visible: true },
      observed_at: clock(), observed_revision: 1, read_required: false });
    const input = f.input(observed.revision);
    vi.mocked(f.port.update).mockImplementationOnce(async () => {
      const rows = (await pool.query("SELECT payload FROM servinexa_meta_settings_heads WHERE connection_id=$1",
        [item.provider_connection_id])).rows;
      expect(rows).toHaveLength(1);
      expect(rows[0].payload).not.toContain("is_cart_enabled");
      expect((await pool.query("SELECT state,actor_id FROM servinexa_meta_settings_operations WHERE connection_id=$1",
        [item.provider_connection_id])).rows).toEqual([{ state: "unknown", actor_id: actor().actor_id }]);
      return "accepted";
    });
    expect(await f.execute(input)).toMatchObject({ revision: 3, read_required: true,
      update: { operation_id: input.request_id, state: "accepted", is_cart_enabled: false } });
    f.restart();
    expect((await f.local()).settings).toMatchObject({ revision: 3, update: { state: "accepted" } });
    expect(await f.execute(input)).toMatchObject({ revision: 3, update: { state: "accepted" } });
    expect(f.port.read).toHaveBeenCalledOnce();
    expect(f.port.update).toHaveBeenCalledOnce();
    await expect(f.execute(f.input(3))).rejects.toMatchObject({ code: "META_SETTINGS_READ_REQUIRED" });
    const next = await f.read();
    expect(next.read_required).toBe(false);
    expect(await f.execute(f.input(next.revision))).toMatchObject({ update: { state: "accepted" } });
    await expect(f.execute(input)).rejects.toMatchObject({ code: "META_SETTINGS_OPERATION_SUPERSEDED" });
    expect(f.port.update).toHaveBeenCalledTimes(2);
    await expect(pool.query("UPDATE servinexa_meta_settings_operations SET state='unknown' WHERE connection_id=$1",
      [item.provider_connection_id])).rejects.toThrow("Meta settings operation is immutable");
    await expect(pool.query("DELETE FROM servinexa_meta_settings_operations WHERE connection_id=$1",
      [item.provider_connection_id])).rejects.toThrow();
  });
  it.each(["unknown", "throw"] as const)("retains %s settings write fences across matching reads, replay and restart", async outcome => {
    const f = settingsFixture();
    await f.read();
    const input = f.input();
    if (outcome === "throw") vi.mocked(f.port.update).mockRejectedValue(new Error("synthetic secret provider payload"));
    else vi.mocked(f.port.update).mockResolvedValue("unknown");
    const view = await f.execute(input);
    expect(view).toMatchObject({ revision: 2, read_required: true, update: { state: "unknown" } });
    expect(JSON.stringify(view)).not.toContain("synthetic secret");
    vi.mocked(f.port.read).mockResolvedValue({ is_cart_enabled: false, is_catalog_visible: true });
    expect(await f.read()).toMatchObject({ revision: 3, observed: { is_cart_enabled: false }, update: { state: "unknown" } });
    f.restart();
    expect((await f.local()).settings).toMatchObject({ revision: 3, update: { state: "unknown" } });
    expect(await f.execute(input)).toMatchObject({ update: { state: "unknown" } });
    await expect(f.execute(f.input(3))).rejects.toMatchObject({ code: "META_SETTINGS_OUTCOME_UNKNOWN" });
    expect(f.port.update).toHaveBeenCalledOnce();
  });
  it("keeps an accepted provider write unknown when durable settings settlement rolls back", async () => {
    const f = settingsFixture();
    await f.read();
    const input = f.input();
    await pool.query(`CREATE FUNCTION owned_meta_settings_reject() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.connection_id='${item.provider_connection_id}' AND NEW.revision>2 THEN RAISE EXCEPTION 'owned settings save failure'; END IF; RETURN NEW; END $$`);
    await pool.query("CREATE TRIGGER owned_meta_settings_reject BEFORE UPDATE ON servinexa_meta_settings_heads FOR EACH ROW EXECUTE FUNCTION owned_meta_settings_reject()");
    try { await expect(f.execute(input)).rejects.toThrow("owned settings save failure"); }
    finally { await pool.query("DROP TRIGGER owned_meta_settings_reject ON servinexa_meta_settings_heads; DROP FUNCTION owned_meta_settings_reject()"); }
    f.restart();
    expect((await f.local()).settings).toMatchObject({ revision: 2, update: { state: "unknown" } });
    expect(await f.execute(input)).toMatchObject({ update: { state: "unknown" } });
    expect(f.port.update).toHaveBeenCalledOnce();
  });
  it("enforces commerce settings role, tenant, app, connection, confirmation, revision and operation identity boundaries", async () => {
    const f = settingsFixture();
    for (const role of ["viewer", "editor", "operator"] as const) {
      await expect(f.read({ ...actor(), role })).rejects.toMatchObject({ status: 403 });
      await expect(f.execute(f.input(), { ...actor(), role })).rejects.toMatchObject({ status: 403 });
    }
    await expect(f.local({ ...actor(), tenant_id: "another-tenant" })).rejects.toMatchObject({ status: 404 });
    await expect(f.read({ ...actor(), tenant_id: "another-tenant" })).rejects.toMatchObject({ status: 404 });
    await expect(service.settings(actor(), id(), item.provider_connection_id, { confirmProviderCalls: true }, true))
      .rejects.toMatchObject({ status: 404 });
    await expect(service.settings(actor(), item.application_id, id(), { confirmProviderCalls: true }, true))
      .rejects.toMatchObject({ status: 404 });
    for (const body of [null, {}, { confirmProviderCalls: false }, { confirmProviderCalls: true, phone_number_id: item.phone_number_id }])
      await expect(f.read(actor(), body)).rejects.toMatchObject({ status: 422 });
    for (const body of [{ ...f.input(), confirmProviderCalls: false }, { ...f.input(), tenant_id: item.tenant_id },
      { ...f.input(), is_cart_enabled: "false" }, { ...f.input(), expected_revision: -1 }, { ...f.input(), request_id: "bad" }])
      await expect(f.execute(body)).rejects.toMatchObject({ status: 422 });
    expect(f.port.read).not.toHaveBeenCalled();
    expect(f.port.update).not.toHaveBeenCalled();
    await expect(f.execute(f.input(0))).rejects.toMatchObject({ code: "META_SETTINGS_READ_REQUIRED" });
    await f.read();
    await expect(f.execute(f.input(0))).rejects.toMatchObject({ code: "META_SETTINGS_REVISION_CONFLICT" });
    const input = f.input();
    const other = f.input();
    const results = await Promise.allSettled([f.execute(input), f.execute(other)]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(f.port.update).toHaveBeenCalledOnce();
    const winner = results[0]!.status === "fulfilled" ? input : other;
    await expect(f.execute({ ...winner, is_catalog_visible: false })).rejects.toMatchObject({ code: "META_SETTINGS_OPERATION_CONFLICT" });
    expect((await f.local({ ...actor(), role: "viewer" })).settings?.update?.state).toBe("accepted");
  });
  it("keeps commerce settings writes opt-in, revalidates current provider assets, and rejects malformed reads without durable changes", async () => {
    const f = settingsFixture(pool, false);
    expect(await f.local()).toMatchObject({ settings_configured: true, settings_write_configured: false });
    await f.read();
    await expect(f.execute(f.input())).rejects.toMatchObject({ code: "META_SETTINGS_DISABLED" });
    expect(f.port.update).not.toHaveBeenCalled();
    vi.mocked(f.port.read).mockResolvedValue({ is_cart_enabled: true } as Awaited<ReturnType<MetaCommerceSettingsPort["read"]>>);
    await expect(f.read()).rejects.toMatchObject({ code: "META_SETTINGS_PROVIDER_REJECTED" });
    expect((await f.local()).settings?.revision).toBe(1);
    await pool.query(`UPDATE servinexa_provider_connections SET document=jsonb_set(document,'{assets,phone_number_id}','"987654"')
      WHERE tenant_id=$1 AND application_id=$2 AND id=$3`, [item.tenant_id, item.application_id, item.provider_connection_id]);
    await expect(f.read()).rejects.toMatchObject({ code: "PROVIDER_RUNTIME_SCOPE_DENIED" });
    expect(f.port.read).toHaveBeenCalledTimes(2);
  });
  it("rechecks current settings actor sessions and production provider revision before provider reads", async () => {
    const f = settingsFixture();
    for (const identity of [{ ...actor(), development: true }, { ...actor(), session_expires_at: clock() }])
      await expect(f.read(identity)).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    f.revalidate.mockRejectedValueOnce(new ControlRejected(403, "FORBIDDEN"));
    await expect(f.read()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await pool.query(`UPDATE servinexa_provider_connections SET document=jsonb_set(document,'{revision}','2')
      WHERE tenant_id=$1 AND application_id=$2 AND id=$3`, [item.tenant_id, item.application_id, item.provider_connection_id]);
    await expect(f.read()).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(f.port.read).not.toHaveBeenCalled();
    expect(f.port.update).not.toHaveBeenCalled();
    expect((await f.local()).settings).toBeUndefined();
  });
  it("keeps settings unavailable without the additive schema and never contacts Meta", async () => {
    const f = settingsFixture();
    await pool.query("ALTER TABLE servinexa_meta_settings_metadata RENAME TO owned_meta_settings_hidden");
    try {
      expect(await f.local()).toMatchObject({ settings_configured: false, settings_write_configured: false });
      await expect(f.read()).rejects.toMatchObject({ status: 503, code: "META_SETTINGS_DISABLED" });
      await expect(f.execute(f.input())).rejects.toMatchObject({ status: 503, code: "META_SETTINGS_DISABLED" });
      expect(f.port.read).not.toHaveBeenCalled();
      expect(f.port.update).not.toHaveBeenCalled();
    } finally {
      await pool.query("ALTER TABLE owned_meta_settings_hidden RENAME TO servinexa_meta_settings_metadata");
    }
  });
  it("does not let a stale concurrent settings read authorize a later write", async () => {
    const f = settingsFixture();
    await f.read();
    let release!: () => void, entered!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const started = new Promise<void>(resolve => { entered = resolve; });
    vi.mocked(f.port.read).mockImplementationOnce(async () => {
      entered(); await gate;
      return { is_cart_enabled: true, is_catalog_visible: true };
    });
    const stale = f.read();
    await started;
    const changed = await f.execute(f.input());
    release();
    await expect(stale).rejects.toMatchObject({ code: "META_SETTINGS_REVISION_CONFLICT" });
    expect((await f.local()).settings).toMatchObject({ revision: changed.revision, read_required: true });
  });
  it("uses the actual phone settings envelope and retains a false-success write as unknown in PostgreSQL", async () => {
    const f = settingsFixture();
    const request = vi.fn(async (_policy: unknown, prepared: { method: string }) => ({
      status: 200, headers: { "content-type": "application/json" },
      payload: Buffer.from(JSON.stringify(prepared.method === "GET"
        ? { data: [{ id: "987654", is_cart_enabled: true, is_catalog_visible: true }] }
        : { success: false })),
    }));
    const graph = new MetaCatalogGraphClient({ graphVersion: item.graph_version,
      graphAddresses: item.graph_addresses, approvalReference: "owned-phone-settings" }, { request });
    vi.mocked(f.port.read).mockImplementation(() =>
      graph.readCommerceSettings(item.waba_id, item.phone_number_id, "synthetic-server-token-123456"));
    vi.mocked(f.port.update).mockImplementation(input =>
      graph.updateCommerceSettings(item.waba_id, item.phone_number_id, input, "synthetic-server-token-123456"));
    const read = await f.read(), input = f.input(read.revision);
    expect(await f.execute(input)).toMatchObject({ update: { state: "unknown" } });
    f.restart();
    await f.execute(input);
    expect(request).toHaveBeenCalledTimes(2);
    expect((await f.local()).settings?.update?.state).toBe("unknown");
  });
  it.each([100, 200])("allows explicit recovery after a proven HTTP 400 settings rejection (%s), never an automatic redispatch", async code => {
    const f = settingsFixture();
    let posts = 0;
    const request = vi.fn(async (_policy: unknown, prepared: { method: string }) => {
      const post = prepared.method === "POST";
      if (post) posts++;
      const rejected = post && posts === 1;
      return {
        status: rejected ? 400 : 200, headers: { "content-type": "application/json" },
        payload: Buffer.from(JSON.stringify(rejected
          ? { error: { message: "Synthetic rejected settings update", type: "OAuthException", code } }
          : post ? { success: true }
          : { data: [{ id: "987654", is_cart_enabled: true, is_catalog_visible: true }] })),
      };
    });
    const graph = new MetaCatalogGraphClient({ graphVersion: item.graph_version,
      graphAddresses: item.graph_addresses, approvalReference: "owned-rejected-phone-settings" }, { request });
    vi.mocked(f.port.read).mockImplementation(() =>
      graph.readCommerceSettings(item.waba_id, item.phone_number_id, "synthetic-server-token-123456"));
    vi.mocked(f.port.update).mockImplementation(input =>
      graph.updateCommerceSettings(item.waba_id, item.phone_number_id, input, "synthetic-server-token-123456"));
    await f.read();
    const input = f.input(), first = await f.execute(input);
    expect(first).toMatchObject({ revision: 3, read_required: true, update: { state: "not_sent" } });
    f.restart();
    expect((await f.local()).settings).toMatchObject({ update: { state: "not_sent" } });
    expect(await f.execute(input)).toMatchObject({ update: { state: "not_sent" } });
    expect(f.port.update).toHaveBeenCalledOnce();
    expect(posts).toBe(1);
    await expect(f.execute(f.input(first.revision))).rejects.toMatchObject({ code: "META_SETTINGS_READ_REQUIRED" });
    const read = await f.read();
    expect(await f.execute(f.input(read.revision))).toMatchObject({ update: { state: "accepted" } });
    expect(f.port.update).toHaveBeenCalledTimes(2);
    expect(posts).toBe(2);
  });
  it("retains local settings outcomes when protected commerce mappings are removed", async () => {
    const f = settingsFixture();
    await f.read();
    vi.mocked(f.port.update).mockResolvedValue("unknown");
    await f.execute(f.input());
    service = new MetaCommerce(pool, { schema_version: 1, connections: [] }, key, async () => {}, clock);
    expect(await f.local({ ...actor(), role: "viewer" })).toMatchObject({
      settings_configured: false, settings_write_configured: false, settings: { update: { state: "unknown" } },
    });
    expect(f.port.read).toHaveBeenCalledOnce();
    expect(f.port.update).toHaveBeenCalledOnce();
  });
  it("binds settings confirmations to the phone even when reassignment creates the same per-phone revision", async () => {
    const f = settingsFixture();
    const first = await f.read(), old = f.input(first.revision);
    item.phone_number_id = "987654321";
    item.provider_revision++;
    await pool.query(`UPDATE servinexa_provider_connections SET document=jsonb_set(
      jsonb_set(document,'{assets,phone_number_id}',to_jsonb($4::text)),'{revision}',to_jsonb($5::integer))
      WHERE tenant_id=$1 AND application_id=$2 AND id=$3`,
    [item.tenant_id, item.application_id, item.provider_connection_id, item.phone_number_id, item.provider_revision]);
    f.restart();
    const current = await f.read();
    expect(current.revision).toBe(first.revision);
    expect(current.context).toEqual(f.context());
    await expect(f.execute(old)).rejects.toMatchObject({ code: "META_SETTINGS_CONTEXT_CONFLICT" });
    await expect(f.execute({ ...old, context: { ...current.context, phone_number_id: old.context.phone_number_id } }))
      .rejects.toMatchObject({ code: "META_SETTINGS_CONTEXT_CONFLICT" });
    expect(f.port.update).not.toHaveBeenCalled();
    await f.execute(f.input(current.revision));
    expect(f.port.update).toHaveBeenCalledExactlyOnceWith({ is_cart_enabled: false });
  });
  it("requires a fresh current-config observation instead of relabeling an old settings read", async () => {
    const f = settingsFixture();
    const first = await f.read(), old = f.input(first.revision);
    item.provider_revision++;
    await pool.query(`UPDATE servinexa_provider_connections SET document=jsonb_set(document,'{revision}',to_jsonb($4::integer))
      WHERE tenant_id=$1 AND application_id=$2 AND id=$3`,
    [item.tenant_id, item.application_id, item.provider_connection_id, item.provider_revision]);
    f.restart();
    const local = await f.local();
    expect(local.settings_context).toEqual(f.context());
    expect(local.settings?.context).toEqual(old.context);
    expect(local.settings?.observed).toBeUndefined();
    expect(local.settings?.read_required).toBe(true);
    await expect(f.execute(old)).rejects.toMatchObject({ code: "META_SETTINGS_CONTEXT_CONFLICT" });
    await expect(f.execute(f.input(first.revision))).rejects.toMatchObject({ code: "META_SETTINGS_READ_REQUIRED" });
    expect(f.port.update).not.toHaveBeenCalled();
    const current = await f.read();
    await f.execute(f.input(current.revision));
    expect(f.port.update).toHaveBeenCalledExactlyOnceWith({ is_cart_enabled: false });
  });
  it("retains settings unknown fences across provider configuration refresh and a matching current read", async () => {
    const f = settingsFixture();
    await f.read();
    vi.mocked(f.port.update).mockResolvedValue("unknown");
    const command = f.input();
    await f.execute(command);
    item.provider_revision++;
    await pool.query(`UPDATE servinexa_provider_connections SET document=jsonb_set(document,'{revision}',to_jsonb($4::integer))
      WHERE tenant_id=$1 AND application_id=$2 AND id=$3`,
    [item.tenant_id, item.application_id, item.provider_connection_id, item.provider_revision]);
    f.restart();
    vi.mocked(f.port.read).mockResolvedValue({ is_cart_enabled: false, is_catalog_visible: true });
    const current = await f.read();
    expect(current.context).toEqual(f.context());
    await expect(f.execute(f.input(current.revision))).rejects.toMatchObject({ code: "META_SETTINGS_OUTCOME_UNKNOWN" });
    expect(f.port.update).toHaveBeenCalledOnce();
    expect((await f.history()).items[0]).toMatchObject({ provider_revision: command.context.provider_revision,
      command, state: "unknown" });
  });
  it("persists immutable encrypted per-operation settings commands and exposes scoped history across phones", async () => {
    const f = settingsFixture();
    let view = await f.read();
    const first = f.input(view.revision);
    await f.execute(first);
    view = await f.read();
    const second = { request_id: id(), expected_revision: view.revision, context: f.context(),
      is_catalog_visible: false, confirmProviderCalls: true };
    await f.execute(second);
    expect(f.port.update).toHaveBeenNthCalledWith(1, { is_cart_enabled: false });
    expect(f.port.update).toHaveBeenNthCalledWith(2, { is_catalog_visible: false });
    const oldPhone = item.phone_number_id;
    item.phone_number_id = "987654321";
    item.provider_revision++;
    await pool.query(`UPDATE servinexa_provider_connections SET document=jsonb_set(
      jsonb_set(document,'{assets,phone_number_id}',to_jsonb($4::text)),'{revision}',to_jsonb($5::integer))
      WHERE tenant_id=$1 AND application_id=$2 AND id=$3`,
    [item.tenant_id, item.application_id, item.provider_connection_id, item.phone_number_id, item.provider_revision]);
    f.restart();
    expect((await f.local()).settings).toBeUndefined();
    const page = await f.history({}, { ...actor(), role: "viewer" });
    expect(page.total).toBe(2);
    expect(page.items.map(row => row.operation_id)).toEqual([first.request_id, second.request_id].sort().reverse());
    expect(page.items.find(row => row.operation_id === first.request_id)).toMatchObject({
      phone_number_id: oldPhone, provider_revision: first.context.provider_revision, command: first, actor_id: actor().actor_id,
    });
    expect(page.items.find(row => row.operation_id === second.request_id)?.command).toEqual(second);
    expect((await f.history({ limit: "10", offset: "1", sort: "created_at", order: "asc" })).items).toHaveLength(1);
    expect(await f.history({ limit: "10", offset: "100" })).toEqual({ items: [], total: 2 });
    await expect(f.history({}, { ...actor(), tenant_id: "another-tenant" })).rejects.toMatchObject({ status: 404 });
    for (const query of [{ limit: "1000" }, { offset: "-1" }, { order: "invalid" }, { sort: "actor_id" }, { phone_number_id: oldPhone }])
      await expect(f.history(query)).rejects.toMatchObject({ status: 422 });
    const audit = (await pool.query("SELECT payload FROM servinexa_meta_settings_commands WHERE connection_id=$1",
      [item.provider_connection_id])).rows;
    expect(audit).toHaveLength(2);
    expect(audit.every(row => !row.payload.includes("is_cart_enabled") && !row.payload.includes(oldPhone))).toBe(true);
    await expect(pool.query("UPDATE servinexa_meta_settings_commands SET payload='tampered' WHERE connection_id=$1",
      [item.provider_connection_id])).rejects.toThrow();
    await expect(pool.query("DELETE FROM servinexa_meta_settings_commands WHERE connection_id=$1",
      [item.provider_connection_id])).rejects.toThrow();
    await expect(pool.query(`INSERT INTO servinexa_meta_settings_commands VALUES($1,$2,$3,$4,$5)`,
      [item.tenant_id, item.application_id, item.provider_connection_id, first.request_id, "x".repeat(32769)]))
      .rejects.toMatchObject({ code: "23514" });
    expect(f.port.read).toHaveBeenCalledTimes(2);
    expect(f.port.update).toHaveBeenCalledTimes(2);
  });
  it("does not fabricate missing legacy settings commands or authorize empty patches", async () => {
    const f = settingsFixture();
    await f.read();
    const empty = Object.fromEntries(Object.entries(f.input()).filter(([key]) => key !== "is_cart_enabled"));
    await expect(f.execute(empty)).rejects.toMatchObject({ code: "META_SETTINGS_CONFIRMATION_REQUIRED" });
    await pool.query(`INSERT INTO servinexa_meta_settings_operations
      (tenant_id,application_id,connection_id,phone_number_id,operation_id,request_digest,state,actor_id,created_at)
      VALUES($1,$2,$3,$4,$5,$6,'accepted',$7,$8)`,
    [item.tenant_id, item.application_id, item.provider_connection_id, item.phone_number_id, id(), "a".repeat(64), actor().actor_id, clock()]);
    expect((await f.history()).items[0]).toMatchObject({ provider_revision: null, command: null, state: "accepted" });
    expect(f.port.update).not.toHaveBeenCalled();
  });
  it("paginates scoped settings history with bounded pages, accurate totals and stable timestamp ties", async () => {
    const f = settingsFixture(), operations: string[] = [];
    for (let index = 0; index < 11; index++) {
      const read = await f.read(), command = f.input(read.revision);
      operations.push(command.request_id);
      await f.execute(command);
    }
    const first = await f.history({ limit: "10", offset: "0", sort: "created_at", order: "desc" });
    const last = await f.history({ limit: "10", offset: "10", sort: "created_at", order: "desc" });
    expect(first.total).toBe(11);
    expect(last.total).toBe(11);
    expect(first.items).toHaveLength(10);
    expect(last.items).toHaveLength(1);
    expect([...first.items, ...last.items].map(row => row.operation_id)).toEqual(operations.sort().reverse());
    const ascending = await f.history({ limit: "25", sort: "created_at", order: "asc" });
    expect(ascending.items.map(row => row.operation_id)).toEqual([...operations].sort());
    expect((await f.local()).settings_history).toEqual({ items: [...first.items, ...last.items], total: 11 });
    expect(f.port.read).toHaveBeenCalledTimes(11);
    expect(f.port.update).toHaveBeenCalledTimes(11);
  });
  it("retains read-only settings observation heads across phones without relabeling or granting old-phone authority", async () => {
    const f = settingsFixture();
    const original = await f.read(), oldContext = f.context();
    const oldIntent = f.input(original.revision);
    item.phone_number_id = "987654321";
    item.provider_revision++;
    await pool.query(`UPDATE servinexa_provider_connections SET document=jsonb_set(
      jsonb_set(document,'{assets,phone_number_id}',to_jsonb($4::text)),'{revision}',to_jsonb($5::integer))
      WHERE tenant_id=$1 AND application_id=$2 AND id=$3`,
    [item.tenant_id, item.application_id, item.provider_connection_id, item.phone_number_id, item.provider_revision]);
    f.restart();
    const reopened = await f.local();
    expect(reopened.settings).toBeUndefined();
    expect(reopened.settings_history).toEqual({ items: [], total: 0 });
    expect(reopened.settings_observations).toEqual({ items: [{
      phone_number_id: oldContext.phone_number_id, provider_revision: oldContext.provider_revision,
      revision: 1, observed_revision: 1, observed: original.observed, observed_at: clock(), read_required: false, update: null,
    }], total: 1 });
    vi.mocked(f.port.read).mockResolvedValue({ is_cart_enabled: false, is_catalog_visible: false });
    const current = await f.read();
    expect(current.revision).toBe(original.revision);
    const heads = await f.observations({ limit: "10", sort: "phone_number_id", order: "asc" }, { ...actor(), role: "viewer" });
    expect(heads.total).toBe(2);
    expect(heads.items.map(row => row.phone_number_id)).toEqual([oldContext.phone_number_id, item.phone_number_id].sort());
    expect(heads.items.find(row => row.phone_number_id === oldContext.phone_number_id)?.observed).toEqual(original.observed);
    expect(heads.items.find(row => row.phone_number_id === item.phone_number_id)).toMatchObject({
      provider_revision: item.provider_revision, observed: { is_cart_enabled: false, is_catalog_visible: false },
    });
    expect((await f.observations({ limit: "10", offset: "1", order: "desc" })).items).toHaveLength(1);
    expect(await f.observations({ limit: "10", offset: "100" })).toEqual({ items: [], total: 2 });
    await expect(f.observations({}, { ...actor(), tenant_id: "another-tenant" })).rejects.toMatchObject({ status: 404 });
    for (const query of [{ sort: "observed_at" }, { limit: "1000" }, { phone_number_id: oldContext.phone_number_id }])
      await expect(f.observations(query)).rejects.toMatchObject({ status: 422 });
    await expect(f.execute(oldIntent)).rejects.toMatchObject({ code: "META_SETTINGS_CONTEXT_CONFLICT" });
    expect(f.port.read).toHaveBeenCalledTimes(2);
    expect(f.port.update).not.toHaveBeenCalled();
  });
  it("keeps embedded observation order aligned with descending Studio pagination across more than ten phones", async () => {
    const f = settingsFixture(), phones: string[] = [];
    for (let index = 0; index < 11; index++) {
      item.phone_number_id = String(100000000 + index);
      item.provider_revision++;
      phones.push(item.phone_number_id);
      await pool.query(`UPDATE servinexa_provider_connections SET document=jsonb_set(
        jsonb_set(document,'{assets,phone_number_id}',to_jsonb($4::text)),'{revision}',to_jsonb($5::integer))
        WHERE tenant_id=$1 AND application_id=$2 AND id=$3`,
      [item.tenant_id, item.application_id, item.provider_connection_id, item.phone_number_id, item.provider_revision]);
      f.restart();
      await f.read();
    }
    const embedded = (await f.local()).settings_observations!;
    const next = await f.observations({ limit: "10", offset: "10", sort: "phone_number_id", order: "desc" });
    const displayed = [...embedded.items.slice(0, 10), ...next.items].map(row => row.phone_number_id);
    expect(embedded.total).toBe(11);
    expect(next.total).toBe(11);
    expect(displayed).toEqual([...phones].sort().reverse());
    expect(new Set(displayed).size).toBe(11);
    expect(f.port.read).toHaveBeenCalledTimes(11);
    expect(f.port.update).not.toHaveBeenCalled();
  });
  it("reports unrecorded legacy observation context and read revision as unknown rather than inventing them", async () => {
    const f = settingsFixture(), scope = [item.tenant_id, item.application_id, item.provider_connection_id, item.phone_number_id];
    await pool.query(`INSERT INTO servinexa_meta_settings_heads
      (tenant_id,application_id,connection_id,phone_number_id,revision,payload) VALUES($1,$2,$3,$4,7,$5)`,
    [...scope, new MetaProtection(key).seal("meta.commerce.settings.v1:" + canonicalJson(scope), {
      revision: 7, observed: { is_cart_enabled: true, is_catalog_visible: false }, observed_at: clock(), read_required: false,
    })]);
    expect((await f.observations()).items).toEqual([{
      phone_number_id: item.phone_number_id, provider_revision: null, revision: 7, observed_revision: null,
      observed: { is_cart_enabled: true, is_catalog_visible: false }, observed_at: clock(), read_required: false, update: null,
    }]);
    expect((await f.local()).settings?.observed).toBeUndefined();
    await expect(f.execute(f.input(7))).rejects.toMatchObject({ code: "META_SETTINGS_READ_REQUIRED" });
    expect(f.port.read).not.toHaveBeenCalled();
    expect(f.port.update).not.toHaveBeenCalled();
  });
  async function stockFixture(database=pool) {
    item.commerce!.manage_availability=true;
    await receive("stock-cart");await worker.runOnce();
    const reference=(await receipts())[0].reference as string,product="67890";
    const port:MetaStockPort={
      update:vi.fn(async()=>({state:"accepted" as const})),
      observe:vi.fn(async()=>"out of stock"),
    };
    const authority:MetaStockAuthority={run:async(scope,work,validate)=>{
      expect(scope).toEqual([item.tenant_id,item.application_id,item.provider_connection_id]);
      async function guarded<T>(action:()=>Promise<T>) {
        const client=await database.connect();
        try {
          await client.query("BEGIN");await validate({transaction:client});
          const result=await action();await client.query("COMMIT");return result;
        }catch(error){await client.query("ROLLBACK");throw error;}
        finally{client.release();}
      }
      return work("12345",{
        update:(product,input)=>guarded(()=>port.update(product,input)),
        observe:(product,retailer)=>guarded(()=>port.observe(product,retailer)),
      });
    }};
    const inspect=vi.fn(async()=>({products:[{id:product,retailerId:"dress-red-M",name:"Red dress",
      price:"19.9900",currency:"USD",availability:"in stock"}],hasMore:false}));
    service=new MetaCommerce(database,{schema_version:1,connections:[item]},key,async()=>{},clock,inspect,undefined,authority);
    const input=()=>({request_id:id(),expected_revision:0,retailer_id:"dress-red-M",
      expected_availability:"in stock",availability:"out of stock",confirmProviderCalls:true});
    const execute=(body:unknown,identity=actor())=>service.availability(identity,item.application_id,item.provider_connection_id,product,body);
    const observe=()=>service.availability(actor(),item.application_id,item.provider_connection_id,product,{confirmProviderCalls:true},true);
    return {reference,product,port,input,execute,observe,inspect};
  }
  it("persists one-use stock intent before Meta and retains scoped encrypted history without any merchant gateway",async()=>{
    const f=await stockFixture(),input=f.input();
    vi.mocked(f.port.update).mockImplementation(async()=>{
      const heads=(await pool.query("SELECT payload FROM servinexa_meta_stock_heads WHERE connection_id=$1",[item.provider_connection_id])).rows;
      expect(heads).toHaveLength(1);expect(heads[0].payload).not.toContain("dress-red-M");
      expect((await pool.query("SELECT state FROM servinexa_meta_stock_operations WHERE connection_id=$1",[item.provider_connection_id])).rows[0].state).toBe("unknown");
      return {state:"accepted"};
    });
    const view=await f.execute(input);
    expect(view).toMatchObject({revision:2,state:"accepted",availability:"out of stock"});
    expect(await f.execute(input)).toMatchObject({revision:2,state:"accepted"});
    expect(f.port.update).toHaveBeenCalledOnce();
    const page=await service.catalog(actor(),item.application_id,item.provider_connection_id,{confirmProviderCalls:true});
    expect(page.products[0]?.stock_update).toMatchObject({operation_id:input.request_id,state:"accepted"});
    expect(await service.status(actor(),item.application_id,item.provider_connection_id)).toMatchObject({
      availability_configured:true,checkout_configured:false,
    });
    await expect(pool.query("UPDATE servinexa_meta_stock_operations SET state='unknown' WHERE connection_id=$1",[item.provider_connection_id]))
      .rejects.toThrow("Meta stock operation is immutable");
  });
  it("allows a separately confirmed write after an explicit Meta authorization rejection",async()=>{
    const f=await stockFixture(),input=f.input();
    let denied=true,posts=0;
    const reply=(value:unknown,status=200)=>({status,headers:{"content-type":"application/json"},
      payload:Buffer.from(JSON.stringify(value))});
    const graph=new MetaCatalogGraphClient({graphVersion:item.graph_version,graphAddresses:item.graph_addresses,
      approvalReference:"owned-authorization-recovery"},{request:async(_policy,prepared)=>{
      if(prepared.method==="POST") {
        posts++;
        return denied ? reply({error:{message:"Synthetic denied write"}},403) : reply({success:true});
      }
      const path=new URL(prepared.url).pathname;
      return path.endsWith("/12345") ? reply({id:"12345"}) : path.endsWith("/product_catalogs")
        ? reply({data:[{id:"12345"}]})
        : reply({id:f.product,retailer_id:input.retailer_id,availability:"in stock",product_catalog:{id:"12345"}});
    }});
    vi.mocked(f.port.update).mockImplementation((product,input)=>
      graph.updateAvailability(item.waba_id,"12345",product,input,"synthetic-server-token-123456"));
    const first=await f.execute(input);
    expect(first).toMatchObject({state:"not_sent",revision:2});
    expect(await f.execute(input)).toMatchObject({state:"not_sent",revision:2});
    expect(posts).toBe(1);
    denied=false;
    expect(await f.execute({...f.input(),expected_revision:first.revision})).toMatchObject({state:"accepted",revision:4});
    expect(posts).toBe(2);
  });
  it("never clears an uncertain Meta write just because a later read matches the requested value",async()=>{
    const f=await stockFixture(),input=f.input();
    vi.mocked(f.port.update).mockResolvedValue({state:"unknown"});
    const view=await f.execute(input);
    expect(view.state).toBe("unknown");
    expect(await f.observe()).toMatchObject({state:"unknown",observed_availability:"out of stock"});
    await expect(f.execute({...f.input(),expected_revision:view.revision})).rejects.toMatchObject({code:"META_STOCK_OUTCOME_UNKNOWN"});
    await f.execute(input);
    expect(f.port.update).toHaveBeenCalledOnce();
  });
  it("enforces roles, tenant scope, confirmation, semantic replay and concurrent stock revision checks",async()=>{
    const f=await stockFixture(),input=f.input();
    await expect(f.execute(input,{...actor(),role:"viewer"})).rejects.toMatchObject({status:403});
    await expect(f.execute(input,{...actor(),tenant_id:"other-tenant"})).rejects.toMatchObject({status:404});
    await expect(f.execute({...input,confirmProviderCalls:false})).rejects.toMatchObject({status:422});
    expect(f.port.update).not.toHaveBeenCalled();
    const results=await Promise.allSettled([f.execute(input),f.execute(f.input())]);
    expect(results.filter(result=>result.status==="fulfilled")).toHaveLength(1);
    expect(f.port.update).toHaveBeenCalledOnce();
    await expect(f.execute({...input,availability:"in stock"})).rejects.toMatchObject({code:"META_STOCK_OPERATION_CONFLICT"});
  });
  it("retains the stock fence if Meta accepts an update but local settlement rolls back",async()=>{
    const f=await stockFixture(),input=f.input();
    await pool.query(`CREATE FUNCTION owned_meta_stock_reject() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.connection_id='${item.provider_connection_id}' AND NEW.revision>1 THEN RAISE EXCEPTION 'owned stock save failure'; END IF; RETURN NEW; END $$`);
    await pool.query("CREATE TRIGGER owned_meta_stock_reject BEFORE UPDATE ON servinexa_meta_stock_heads FOR EACH ROW EXECUTE FUNCTION owned_meta_stock_reject()");
    try {await expect(f.execute(input)).rejects.toThrow("owned stock save failure");}
    finally {await pool.query("DROP TRIGGER owned_meta_stock_reject ON servinexa_meta_stock_heads; DROP FUNCTION owned_meta_stock_reject()");}
    expect(await f.execute(input)).toMatchObject({state:"unknown"});
    expect(f.port.update).toHaveBeenCalledOnce();
    expect((await pool.query("SELECT state FROM servinexa_meta_stock_operations WHERE connection_id=$1",[item.provider_connection_id])).rows[0].state).toBe("unknown");
  });
  it("records idempotent physical-stock attestations without changing Meta, payment, stock reservations or cart receipts",async()=>{
    const f=await stockFixture(),input={request_id:id(),confirmPhysicalAvailability:true};
    const check=()=>service.sellerStockCheck(actor(),item.application_id,item.provider_connection_id,f.reference,input);
    expect(await check()).toEqual({checked_at:clock()});await check();
    expect(f.port.update).not.toHaveBeenCalled();expect(f.port.observe).not.toHaveBeenCalled();
    expect((await pool.query("SELECT 1 FROM servinexa_meta_seller_stock_checks WHERE connection_id=$1",[item.provider_connection_id])).rowCount).toBe(1);
    const page=await service.requests({...actor(),role:"viewer"},item.application_id,item.provider_connection_id);
    expect(page.items[0]?.seller_stock_check).toEqual({checked_at:clock()});
    expect(page.items[0]?.status).toBe("request_received");expect(page.items[0]?.checkout).toBeUndefined();
    await expect(service.sellerStockCheck({...actor(),role:"viewer"},item.application_id,item.provider_connection_id,f.reference,input))
      .rejects.toMatchObject({status:403});
    await expect(pool.query("DELETE FROM servinexa_meta_seller_stock_checks WHERE connection_id=$1",[item.provider_connection_id])).rejects.toThrow();
  });
  it("supports concurrent independently guarded stock operations with a two-connection pool",async()=>{
    const {pool:bounded,close:closeBounded}=createOwnedRetentionPool({connectionString:cluster.databaseUrl,max:2,connectionTimeoutMillis:500});
    try {
      const f=await stockFixture(bounded);
      vi.mocked(f.port.update).mockImplementation(async()=>{
        await new Promise(resolve=>setTimeout(resolve,20));return {state:"accepted"};
      });
      const results=await Promise.all([f.execute(f.input()),
        service.availability(actor(),item.application_id,item.provider_connection_id,"98765",{...f.input(),retailer_id:"other-variant"})]);
      expect(results.map(result=>result.state)).toEqual(["accepted","accepted"]);
      await Promise.all([f.observe(),f.observe()]);
      expect(f.port.observe).toHaveBeenCalledTimes(2);
      expect(bounded.totalCount).toBeLessThanOrEqual(2);
    } finally {await closeBounded();}
  });
  async function checkoutFixture() {
    await receive("checkout-cart");
    await worker.runOnce();
    const reference = (await receipts())[0].reference as string;
    const gateway=structuredClone(commerceGatewayFixture);
    item.commerce!.checkout = gateway;
    const send = vi.fn<(request: CommerceGatewayRequest) => Promise<unknown>>(
      async (request) => commerceGatewayReply(request),
    );
    const authority: CommerceCheckoutAuthority = {
      run: async (scope, work) => {
        expect(scope).toEqual([
          item.tenant_id,
          item.application_id,
          item.provider_connection_id,
        ]);
        return work(gateway, "12345", send);
      },
    };
    service = new MetaCommerce(
      pool,
      { schema_version: 1, connections: [item] },
      key,
      async () => {},
      clock,
      undefined,
      authority,
    );
    const command = (
      operation: CommerceCommand,
      revision: number,
      requestId = id(),
    ) => ({
      command: operation,
      expected_revision: revision,
      request_id: requestId,
      confirmProviderCalls: true,
    });
    const execute = (input: unknown, identity = actor()) =>
      service.checkout(
        identity,
        item.application_id,
        item.provider_connection_id,
        reference,
        input,
      );
    const reconcile = () =>
      service.checkout(
        actor(),
        item.application_id,
        item.provider_connection_id,
        reference,
        { confirmProviderCalls: true },
        true,
      );
    return { reference, send, command, execute, reconcile, gateway };
  }
  it("orchestrates authoritative checkout, verified payment, reserved-stock commit and explicit Meta stock sync once", async () => {
    const f = await checkoutFixture(),
      create = f.command("checkout.create", 0);
    let view = await f.execute(create);
    expect(view.snapshot).toMatchObject({
      amount_minor: "3998",
      payment: "pending",
      stock: "reserved",
    });
    expect(f.send.mock.calls[0]![0].items).toEqual([
      { retailer_id: "dress-red-M", quantity: 2 },
    ]);
    expect(JSON.stringify(f.send.mock.calls[0]![0])).not.toContain("19.9900");
    const paid = { ...checkoutSnapshotFixture(), payment: "paid" as const };
    f.send.mockImplementation(async (request) =>
      commerceGatewayReply(request, paid),
    );
    view = await f.execute(f.command("payment.verify", view.revision));
    expect(view.snapshot?.payment).toBe("paid");
    const committed = {
      ...paid,
      stock: "committed" as const,
      stock_revision: "stock.r1",
      catalog: "pending" as const,
    };
    f.send.mockImplementation(async (request) =>
      commerceGatewayReply(request, committed),
    );
    view = await f.execute(f.command("stock.commit", view.revision));
    expect(view.snapshot).toMatchObject({
      stock: "committed",
      catalog: "pending",
    });
    f.send.mockImplementation(async (request) =>
      commerceGatewayReply(request, { ...committed, catalog: "updated" }),
    );
    view = await f.execute(f.command("stock.sync", view.revision));
    expect(view.snapshot?.catalog).toBe("updated");
    await f.execute(create);
    expect(f.send).toHaveBeenCalledTimes(4);
    await expect(
      f.execute({ ...create, command: "stock.commit" }),
    ).rejects.toMatchObject({ code: "COMMERCE_IDEMPOTENCY_CONFLICT" });
    const history = await service.requests(
      actor(),
      item.application_id,
      item.provider_connection_id,
    );
    expect(history.items[0]?.checkout).toEqual(view);
    const stored = (
      await pool.query(
        "SELECT payload FROM servinexa_commerce_checkouts WHERE connection_id=$1",
        [item.provider_connection_id],
      )
    ).rows[0].payload;
    expect(stored).not.toContain("pay.example");
    await expect(
      pool.query(
        "UPDATE servinexa_commerce_operations SET state='unknown' WHERE connection_id=$1",
        [item.provider_connection_id],
      ),
    ).rejects.toThrow("commerce operation is immutable");
  });
  it("allows checkout revisions past 1000 and reserves both increments at the database integer boundary", async () => {
    const f = await checkoutFixture();
    let view = await f.execute(f.command("checkout.create", 0));
    for (const revision of [1002, 2_147_483_645]) {
      view = { ...view, revision };
      await pool.query(
        "UPDATE servinexa_commerce_checkouts SET revision=$5,payload=$6 WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3 AND reference=$4",
        [item.tenant_id, item.application_id, item.provider_connection_id, f.reference, revision,
          new MetaProtection(key).seal("commerce.checkout.v1:" +
            canonicalJson([item.tenant_id, item.application_id, item.provider_connection_id, f.reference]), view)],
      );
      view = await f.execute(f.command("payment.verify", revision));
      expect(view.revision).toBe(revision + 2);
    }
    await expect(f.execute(f.command("checkout.cancel", view.revision)))
      .rejects.toMatchObject({ code: "COMMERCE_CONFIRMATION_REQUIRED" });
    expect(f.send).toHaveBeenCalledTimes(3);
  });
  it("never repeats unknown payment-provider writes and reconciles only their original operation IDs", async () => {
    const f = await checkoutFixture(),
      input = f.command("checkout.create", 0);
    f.send.mockRejectedValue(new Error("synthetic transport disconnected"));
    let view = await f.execute(input);
    expect(view.operation.state).toBe("unknown");
    await f.execute(input);
    expect(f.send).toHaveBeenCalledOnce();
    await expect(
      f.execute(f.command("checkout.create", view.revision)),
    ).rejects.toMatchObject({ code: "COMMERCE_RECONCILIATION_REQUIRED" });
    f.send.mockImplementation(async (request) => ({
      merchant_id: request.merchant_id,
      schema_version: 1,
      operation_id: request.operation_id,
      command: request.original_command,
      outcome: "pending",
    }));
    view = await f.reconcile();
    expect(view.operation.state).toBe("unknown");
    f.send.mockImplementation(async (request) => commerceGatewayReply(request));
    view = await f.reconcile();
    expect(view.operation.state).toBe("succeeded");
    expect(
      f.send.mock.calls
        .slice(1)
        .every(
          ([request]) =>
            request.command === "operation.lookup" &&
            request.operation_id === input.request_id,
        ),
    ).toBe(true);
  });
  it("does not accept fabricated paid totals or deduct stock before verified payment", async () => {
    const f = await checkoutFixture();
    let view = await f.execute(f.command("checkout.create", 0));
    await expect(
      f.execute(f.command("stock.commit", view.revision)),
    ).rejects.toMatchObject({ code: "COMMERCE_STATE_CONFLICT" });
    expect(f.send).toHaveBeenCalledOnce();
    f.send.mockImplementation(async (request) =>
      commerceGatewayReply(request, {
        ...checkoutSnapshotFixture(),
        payment: "paid",
        amount_minor: "1",
      }),
    );
    view = await f.execute(f.command("payment.verify", view.revision));
    expect(view.operation.state).toBe("unknown");
    expect(view.snapshot?.payment).toBe("pending");
    await expect(
      f.execute(f.command("stock.commit", view.revision)),
    ).rejects.toMatchObject({ code: "COMMERCE_RECONCILIATION_REQUIRED" });
    f.send.mockImplementation(async (request) =>
      commerceGatewayReply(request, {
        ...checkoutSnapshotFixture(),
        payment: "paid",
      }),
    );
    expect((await f.reconcile()).snapshot?.payment).toBe("paid");
  });
  it("serializes concurrent checkout clicks and requires current roles, scope, revision and confirmation", async () => {
    const f = await checkoutFixture();
    await expect(
      f.execute(f.command("checkout.create", 0), {
        ...actor(),
        role: "viewer",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      f.execute(f.command("checkout.create", 0), {
        ...actor(),
        tenant_id: "another",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      f.execute({
        ...f.command("checkout.create", 0),
        confirmProviderCalls: false,
      }),
    ).rejects.toMatchObject({ code: "COMMERCE_CONFIRMATION_REQUIRED" });
    expect(f.send).not.toHaveBeenCalled();
    const results = await Promise.allSettled([
      f.execute(f.command("checkout.create", 0)),
      f.execute(f.command("checkout.create", 0)),
    ]);
    expect(
      results.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    expect(f.send).toHaveBeenCalledOnce();
    await expect(
      f.execute(f.command("payment.verify", 0)),
    ).rejects.toMatchObject({ code: "COMMERCE_REVISION_CONFLICT" });
  });
  it("cancels checkout and releases a reservation without reporting a sale or permitting another stock deduction", async () => {
    const f = await checkoutFixture();
    let view = await f.execute(f.command("checkout.create", 0));
    f.send.mockImplementation(async (request) =>
      commerceGatewayReply(request, {
        ...checkoutSnapshotFixture(),
        stock: "released",
      }),
    );
    view = await f.execute(f.command("checkout.cancel", view.revision));
    expect(view.snapshot).toMatchObject({
      stock: "released",
      payment: "pending",
      catalog: null,
    });
    await expect(
      f.execute(f.command("stock.commit", view.revision)),
    ).rejects.toMatchObject({ code: "COMMERCE_STATE_CONFLICT" });
    await expect(
      f.execute(f.command("checkout.create", view.revision)),
    ).rejects.toMatchObject({ code: "COMMERCE_STATE_CONFLICT" });
  });
  it("keeps an unknown durable fence if provider success cannot be saved locally", async () => {
    const f = await checkoutFixture();
    await pool.query(`CREATE FUNCTION owned_checkout_reject() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.connection_id='${item.provider_connection_id}' THEN RAISE EXCEPTION 'owned local result failure'; END IF; RETURN NEW; END $$`);
    await pool.query(
      "CREATE TRIGGER owned_checkout_reject BEFORE UPDATE ON servinexa_commerce_checkouts FOR EACH ROW EXECUTE FUNCTION owned_checkout_reject()",
    );
    const input = f.command("checkout.create", 0);
    try {
      await expect(f.execute(input)).rejects.toThrow(
        "owned local result failure",
      );
    } finally {
      await pool.query(
        "DROP TRIGGER owned_checkout_reject ON servinexa_commerce_checkouts",
      );
      await pool.query("DROP FUNCTION owned_checkout_reject()");
    }
    const view = await f.execute(input);
    expect(view.operation.state).toBe("unknown");
    expect(f.send).toHaveBeenCalledOnce();
    expect((await f.reconcile()).operation.state).toBe("succeeded");
  });
  it("allows approved pin/secret/path rotation and retains the original checkout origin for uncertain reconciliation",async()=>{
    const f=await checkoutFixture(),input=f.command("checkout.create",0);
    f.send.mockRejectedValue(new Error("synthetic disconnect"));
    await f.execute(input);
    f.gateway.addresses=["1.1.1.1"];f.gateway.secret_revision="rotated-merchant";
    f.gateway.secret_reference="rotated-secret";f.gateway.path="/commerce/v2";
    f.gateway.checkout_origins=["https://new-pay.example"];
    f.send.mockImplementation(async(request)=>commerceGatewayReply(request));
    const view=await f.reconcile();
    expect(view.snapshot?.checkout_url).toBe("https://pay.example/checkout/synthetic");
    f.gateway.merchant_id="different-merchant";
    await expect(f.execute(f.command("payment.verify",view.revision))).rejects.toMatchObject({code:"COMMERCE_GATEWAY_CHANGED"});
  });
  it("rate-limits bursts without permanently stranding paid stock or reservation release",async()=>{
    const f=await checkoutFixture();let view=await f.execute(f.command("checkout.create",0));
    f.send.mockImplementation(async(request)=>commerceGatewayReply(request,{...checkoutSnapshotFixture(),payment:"paid"}));
    view=await f.execute(f.command("payment.verify",view.revision));
    await pool.query(`UPDATE servinexa_commerce_checkouts SET operation_count=128,operation_window=960 WHERE connection_id=$1`,[item.provider_connection_id]);
    await expect(f.execute(f.command("stock.commit",view.revision))).rejects.toMatchObject({code:"COMMERCE_RATE_LIMIT"});
    await pool.query(`UPDATE servinexa_commerce_checkouts SET operation_window=900 WHERE connection_id=$1`,[item.provider_connection_id]);
    f.send.mockImplementation(async(request)=>commerceGatewayReply(request,{
      ...checkoutSnapshotFixture(),payment:"paid",stock:"committed",stock_revision:"stock.r1",catalog:"pending",
    }));
    expect((await f.execute(f.command("stock.commit",view.revision))).snapshot?.stock).toBe("committed");
  });
  it("sends a native catalog message only after catalog association verification", async () => {
    await receive("catalog", "text");
    expect(await worker.runOnce()).toMatchObject({ processed: 1, accepted: 1 });
    expect(verifyCatalog).toHaveBeenCalledOnce();
    expect(sender).toHaveBeenCalledWith(
      item,
      expect.objectContaining({
        type: "interactive",
        interactive: {
          type: "catalog_message",
          body: { text: "Browse clothes" },
          action: { name: "catalog_message" },
        },
      }),
      "synthetic-token",
      expect.any(AbortSignal),
    );
    verifyCatalog.mockRejectedValue(
      new MetaCatalogGraphError("META_CATALOG_ASSET_PROOF_REJECTED"),
    );
    await receive("changed-catalog", "text");
    await worker.runOnce();
    expect(sender).toHaveBeenCalledOnce();
  });
  it("stores an encrypted deduplicated request and honest acknowledgement without executing or advancing a workflow", async () => {
    await receive("cart");
    expect(await worker.runOnce()).toMatchObject({ processed: 1, accepted: 1 });
    await receive("cart");
    await worker.runOnce();
    expect(turn).not.toHaveBeenCalled();
    expect(sender).toHaveBeenCalledOnce();
    const stored = await receipts();
    expect(stored).toHaveLength(1);
    expect(stored[0].payload).not.toContain("dress-red-M");
    const page = await service.requests(
      actor(),
      item.application_id,
      item.provider_connection_id,
    );
    expect(page.items[0]).toMatchObject({
      status: "request_received",
      catalog_id: "12345",
      bsuid: "CD.synthetic",
      items: [
        {
          retailer_id: "dress-red-M",
          quantity: 2,
          submitted_price: "19.9900",
          currency: "USD",
        },
      ],
    });
    expect(sender.mock.calls[0]![1]).toMatchObject({
      type: "text",
      text: { body: expect.stringContaining("not an accepted or paid order") },
    });
    expect(page.next_cursor).toBeNull();
  });
  it("supports phone-less requests, rejects foreign catalogs and never borrows another tenant's read authority", async () => {
    await receive("phone-less", "order", { from: undefined });
    await worker.runOnce();
    expect(sender.mock.calls[0]![1]).toHaveProperty(
      "recipient",
      "CD.synthetic",
    );
    await receive("foreign", "order", {
      order: { catalog_id: "999", product_items: [] },
    });
    await worker.runOnce();
    expect(await receipts()).toHaveLength(1);
    await expect(
      service.requests(
        { ...actor(), tenant_id: "outsider" },
        item.application_id,
        item.provider_connection_id,
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      service.requests(
        { ...actor(), role: "operator", tenant_id: null },
        item.application_id,
        item.provider_connection_id,
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      service.requests(
        { ...actor(), session_expires_at: 1 },
        item.application_id,
        item.provider_connection_id,
      ),
    ).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
  });
  it("rolls receipt and acknowledgement back together and can recover a known local failure", async () => {
    await pool.query(`CREATE FUNCTION owned_commerce_reject() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.connection_id='${item.provider_connection_id}' THEN RAISE EXCEPTION 'owned local failure'; END IF; RETURN NEW; END $$`);
    await pool.query(
      "CREATE TRIGGER owned_commerce_reject BEFORE INSERT ON servinexa_meta_workflow_outbox FOR EACH ROW EXECUTE FUNCTION owned_commerce_reject()",
    );
    try {
      await receive("rollback");
      await worker.runOnce();
      expect(await receipts()).toEqual([]);
      expect(sender).not.toHaveBeenCalled();
    } finally {
      await pool.query(
        "DROP TRIGGER owned_commerce_reject ON servinexa_meta_workflow_outbox",
      );
      await pool.query("DROP FUNCTION owned_commerce_reject()");
    }
    await pool.query(
      "UPDATE servinexa_meta_workflow_queue SET due_at=1000 WHERE connection_id=$1",
      [item.provider_connection_id],
    );
    await worker.runOnce();
    expect(await receipts()).toHaveLength(1);
    expect(sender).toHaveBeenCalledOnce();
  });
  it("requires explicit admin confirmation before catalog reads and validates request pagination", async () => {
    const inspect = vi.fn(async () => ({ products: [], hasMore: false }));
    service = new MetaCommerce(
      pool,
      { schema_version: 1, connections: [item] },
      key,
      async () => {},
      clock,
      inspect,
    );
    await expect(
      service.catalog(
        actor(),
        item.application_id,
        item.provider_connection_id,
        {},
      ),
    ).rejects.toMatchObject({ code: "META_COMMERCE_CONFIRMATION_REQUIRED" });
    expect(inspect).not.toHaveBeenCalled();
    await expect(
      service.catalog(
        { ...actor(), role: "viewer" },
        item.application_id,
        item.provider_connection_id,
        { confirmProviderCalls: true },
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await service.catalog(
      actor(),
      item.application_id,
      item.provider_connection_id,
      { confirmProviderCalls: true },
    );
    expect(inspect).toHaveBeenCalledWith(
      item.tenant_id,
      item.application_id,
      item.provider_connection_id,
      undefined,
      expect.any(Function),
    );
    await expect(
      service.requests(
        actor(),
        item.application_id,
        item.provider_connection_id,
        "invalid",
      ),
    ).rejects.toMatchObject({ code: "INVALID_PAGINATION" });
  });
  it("keeps request payloads bound to their connection and reference", async () => {
    await receive("encrypted");
    await worker.runOnce();
    const row = (await receipts())[0];
    expect(() =>
      new MetaProtection(key).open(
        "meta.commerce.request.v1:" +
          canonicalJson([
            config.appSlot,
            item.tenant_id,
            item.application_id,
            item.provider_connection_id,
            "0".repeat(32),
          ]),
        row.payload,
      ),
    ).toThrow("META_PROTECTED_RECORD_INVALID");
  });
  it("never resends an ambiguous acknowledgement or advances later inputs for that shopper", async () => {
    sender.mockResolvedValue({ kind: "unknown" });
    await receive("unknown");
    await worker.runOnce();
    await receive("later");
    await worker.runOnce();
    await worker.runOnce();
    expect(sender).toHaveBeenCalledOnce();
    expect(await receipts()).toHaveLength(1);
    expect(turn).not.toHaveBeenCalled();
    expect(
      (
        await service.requests(
          actor(),
          item.application_id,
          item.provider_connection_id,
        )
      ).items,
    ).toHaveLength(1);
  });
  it("commits carts using the real scoped pending-input authorization transaction without self-deadlock", async () => {
    item.commerce!.manage_availability=true;
    item.commerce!.manage_settings=true;
    const binding = {
      id: item.binding_id,
      tenant_id: item.tenant_id,
      application_id: item.application_id,
      version_id: item.version_id,
      account_id: item.provider_connection_id,
      channel: "whatsapp",
      execution_mode: "production",
      account_mode: "business_owned",
      enabled: true,
      responses: {},
    };
    const version = {
      id: item.version_id,
      application_id: item.application_id,
      version: 1,
      definition: JSON.stringify({
        schema_version: "1.1",
        id: "owned.shop",
        name: "Synthetic shop",
        entry: "browse",
        default_locale: "en",
        messages: { browse: "Browse products" },
        variables: {},
        capability_refs: {},
        nodes: { browse: { type: "end", message: "browse" } },
      }),
      capabilities: "[]",
    };
    const pinned = {
      tenant_id: item.tenant_id,
      application_id: item.application_id,
      binding,
      version,
    } as unknown as ChannelPublication;
    item.fingerprint = grantFor(pinned).fingerprint;
    const draft = id();
    await pool.query("INSERT INTO studio_drafts VALUES($1,$2,'{}')", [
      draft,
      item.application_id,
    ]);
    await pool.query(
      "INSERT INTO studio_versions(id,application_id,document,version,draft_id) VALUES($1,$2,$3,1,$4)",
      [item.version_id, item.application_id, JSON.stringify(version), draft],
    );
    await pool.query(
      "INSERT INTO connect_bindings(id,application_id,document,tenant_id,version_id) VALUES($1,$2,$3,$4,$5)",
      [
        item.binding_id,
        item.application_id,
        JSON.stringify(binding),
        item.tenant_id,
        item.version_id,
      ],
    );
    await pool.query(
      `UPDATE servinexa_provider_connections SET document=jsonb_set(document,'{credential_slots}','["access_token"]')
      WHERE tenant_id=$1 AND application_id=$2 AND id=$3`,
      [item.tenant_id, item.application_id, item.provider_connection_id],
    );
    await pool.query(
      "INSERT INTO servinexa_provider_credentials VALUES($1,$2,$3,'access_token',$4)",
      [
        item.tenant_id,
        item.application_id,
        item.provider_connection_id,
        new ProviderCredentialCipher(key).seal(
          {
            tenant: item.tenant_id,
            application: item.application_id,
            connection: item.provider_connection_id,
            environment: "production",
            slot: "access_token",
          },
          "owned-synthetic-meta-token",
        ),
      ],
    );
    let guardPool=pool;
    const grants = {
      clock,
      guard: async (
        _target: unknown,
        work: Parameters<ScopedProductionGrantService["guard"]>[1],
      ) => {
        const client = await guardPool.connect();
        try {
          await client.query("BEGIN");
          await client.query("SET LOCAL lock_timeout='500ms'");
          const result = await work("allowed", {
            authority: client,
            grant: async () => ({
              state: "active",
              fingerprint: item.fingerprint,
              expires_at: 2000,
            }),
          } as unknown as ScopedGrantTransaction);
          await client.query("COMMIT");
          return result;
        } catch (error) {
          await client.query("ROLLBACK");
          throw error;
        } finally {
          client.release();
        }
      },
    } as unknown as ScopedProductionGrantService;
    const catalog = {
      assertEligible: () => ({
        approval_identity: "owned-commercial-approval",
      }),
    } as unknown as CommercialMarketPolicyCatalog;
    const admission = scopedProductionAdmission(
      grants,
      {} as PostgresProductionRepository,
      async () => {},
      undefined,
      {
        appSlot: config.appSlot,
        connections: [item],
        catalog,
      },
    );
    production = new ProductionService(
      {} as ProductionRepository,
      clock,
      {},
      async () => {},
      undefined,
      () => false,
      admission,
    );
    runtime = createMetaWorkflowRuntime({
      pool,
      key,
      clock,
      production,
      configuration: { schema_version: 1, connections: [item] },
      marketCatalog: catalog,
      control: {
        lifecycle: { assertServing: async () => {} },
      } as unknown as ControlPlane,
    });
    const oversizedVersion = { ...pinned.version, definition: JSON.stringify({
      ...JSON.parse(version.definition), messages: { browse: "x".repeat(1100) },
    }) };
    const oversizedItem = { ...item, fingerprint: grantFor({ ...pinned, version: oversizedVersion }).fingerprint };
    const publicationQuery = vi.fn(async () => ({ rows: [{
      app: JSON.stringify({ status: "active", environment: "production" }),
      binding: JSON.stringify(binding), version: JSON.stringify(oversizedVersion),
    }] }));
    const serving = vi.fn(async () => {});
    const oversizedRuntime = createMetaWorkflowRuntime({
      pool: { query: publicationQuery } as unknown as Pool, key, clock, production,
      configuration: { schema_version: 1, connections: [oversizedItem] }, marketCatalog: catalog,
      control: { lifecycle: { assertServing: serving } } as unknown as ControlPlane,
    });
    await expect(oversizedRuntime.publication(oversizedItem)).rejects.toMatchObject({ code: "CHANNEL_RENDER_LIMIT" });
    expect(publicationQuery).toHaveBeenCalledOnce();
    expect(serving).not.toHaveBeenCalled();
    await runtime.publication(item);
    await runtime.credential(item);
    worker = new MetaWorkflowWorker({
      pool,
      key,
      clock,
      ingress: config,
      runtime,
      channels,
      production,
      sender,
      verifyCatalog,
    });
    ingress = new PostgresMetaWebhookIngress(
      pool,
      config,
      key,
      clock,
      (client, event) => worker.enqueue(client, event),
    );
    await receive("scoped-cart");
    const outcome = await worker.runOnce();
    expect(
      outcome,
      JSON.stringify(
        (
          await pool.query(
            "SELECT state,code FROM servinexa_meta_workflow_queue WHERE connection_id=$1",
            [item.provider_connection_id],
          )
        ).rows,
      ),
    ).toMatchObject({ processed: 1, accepted: 1 });
    expect(await receipts()).toHaveLength(1);
    expect(sender).toHaveBeenCalledOnce();
    const guard=vi.spyOn(production,"executeApprovedPublication").mockRejectedValueOnce(new Error("owned production denial"));
    const graph=vi.spyOn(MetaCatalogGraphClient.prototype,"observeAvailability").mockRejectedValue(new Error("owned graph must not run"));
    try {
      await expect(runtime.inventoryOperation(item,(_catalog,port)=>port.observe("67890","dress-red-M"))).rejects.toThrow("owned production denial");
      expect(graph).not.toHaveBeenCalled();
      expect(guard).toHaveBeenCalledOnce();
    } finally {guard.mockRestore();graph.mockRestore();}
    item.commerce!.checkout=structuredClone(commerceGatewayFixture);
    const environment="SERVINEXA_OWNED_COMMERCE_TOKEN";
    vi.stubEnv(environment,"owned-synthetic-merchant-token");
    item.secrets.push({revision:commerceGatewayFixture.secret_revision,
      reference:commerceGatewayFixture.secret_reference,environment});
    const {pool:bounded,close:closeBounded}=createOwnedRetentionPool({connectionString:cluster.databaseUrl,max:2,connectionTimeoutMillis:500});
    const update=vi.spyOn(MetaCatalogGraphClient.prototype,"updateAvailability").mockImplementation(async()=>{
      await new Promise(resolve=>setTimeout(resolve,20));return {state:"accepted"};
    });
    const observe=vi.spyOn(MetaCatalogGraphClient.prototype,"observeAvailability").mockResolvedValue("out of stock");
    const settingsRead = vi.spyOn(MetaCatalogGraphClient.prototype, "readCommerceSettings").mockResolvedValue({
      is_cart_enabled: true, is_catalog_visible: true,
    });
    const settingsUpdate = vi.spyOn(MetaCatalogGraphClient.prototype, "updateCommerceSettings").mockImplementation(async () => {
      expect((await bounded.query("SELECT state FROM servinexa_meta_settings_operations WHERE connection_id=$1",
        [item.provider_connection_id])).rows[0].state).toBe("unknown");
      return "accepted";
    });
    const list=vi.spyOn(MetaCatalogGraphClient.prototype,"listProducts").mockResolvedValue({products:[],hasMore:false});
    const gateway=vi.spyOn(CommerceGateway.prototype,"request").mockImplementation(async(request)=>{
      expect((await bounded.query("SELECT state FROM servinexa_commerce_operations WHERE operation_id=$1",[request.operation_id])).rows[0].state).toBe("unknown");
      return commerceGatewayReply(request);
    });
    try {
      guardPool=bounded;
      const limited=createMetaWorkflowRuntime({pool:bounded,key,clock,production,
        configuration:{schema_version:1,connections:[item]},marketCatalog:catalog,
        control:{lifecycle:{assertServing:async()=>{}}} as unknown as ControlPlane});
      let validActor=true;
      const currentActor=actor();
      const revalidate=vi.fn(async()=>{
        if(!validActor)throw new ControlRejected(403,"FORBIDDEN");
      });
      const customer=new MetaCommerce(bounded,{schema_version:1,connections:[item]},key,revalidate,clock,
        (_tenant,_application,_connection,after,validate)=>limited.catalog(item,after,validate),
        {run:(_scope,work,validate)=>limited.commerceOperation(item,work,validate)},{
        run:(_scope,work,validate)=>limited.inventoryOperation(item,work,validate),
      }, {
        run: (_scope, work, validate) => limited.settingsOperation(item, work, validate),
      });
      const readSettings = () => customer.settings(currentActor, item.application_id, item.provider_connection_id,
        { confirmProviderCalls: true }, true);
      let setting = await readSettings();
      const settingInput = { request_id: id(), expected_revision: setting.revision,
        context: setting.context, is_cart_enabled: false, confirmProviderCalls: true };
      setting = await customer.settings(currentActor, item.application_id, item.provider_connection_id, settingInput);
      expect(setting).toMatchObject({ update: { state: "accepted" } });
      expect(settingsRead).toHaveBeenCalledOnce();
      expect(settingsUpdate).toHaveBeenCalledOnce();
      const denySettings = vi.spyOn(production, "executeApprovedPublication")
        .mockRejectedValueOnce(new ControlRejected(403, "PRODUCTION_NOT_ALLOWED"));
      try {
        await expect(readSettings()).rejects.toMatchObject({ code: "PRODUCTION_NOT_ALLOWED" });
        expect(settingsRead).toHaveBeenCalledOnce();
      } finally { denySettings.mockRestore(); }
      setting = await readSettings();
      const denySettingsWrite = vi.spyOn(production, "executeApprovedPublication")
        .mockRejectedValueOnce(new ControlRejected(403, "PRODUCTION_NOT_ALLOWED"));
      try {
        setting = await customer.settings(currentActor, item.application_id, item.provider_connection_id,
          { ...settingInput, request_id: id(), expected_revision: setting.revision });
        expect(setting).toMatchObject({ update: { state: "not_sent" } });
        expect(settingsUpdate).toHaveBeenCalledOnce();
      } finally { denySettingsWrite.mockRestore(); }
      setting = await readSettings();
      revalidate.mockImplementationOnce(async () => { validActor = false; });
      await expect(customer.settings(currentActor, item.application_id, item.provider_connection_id,
        { ...settingInput, request_id: id(), expected_revision: setting.revision }))
        .rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(settingsUpdate).toHaveBeenCalledOnce();
      validActor = true;
      const change=(product:string)=>customer.availability(actor(),item.application_id,item.provider_connection_id,product,{
        request_id:id(),expected_revision:0,retailer_id:"dress-red-M",expected_availability:"in stock",
        availability:"out of stock",confirmProviderCalls:true,
      });
      expect((await Promise.all([change("67890"),change("98765")])).map(result=>result.state)).toEqual(["accepted","accepted"]);
      await Promise.all(["67890","98765"].map(product=>customer.availability(actor(),item.application_id,item.provider_connection_id,product,{confirmProviderCalls:true},true)));
      expect(update).toHaveBeenCalledTimes(2);expect(observe).toHaveBeenCalledTimes(2);
      await customer.catalog(actor(),item.application_id,item.provider_connection_id,{confirmProviderCalls:true});
      expect(list).toHaveBeenCalledOnce();
      const denied=vi.spyOn(production,"executeApprovedPublication").mockRejectedValueOnce(new ControlRejected(403,"PRODUCTION_NOT_ALLOWED"));
      await expect(customer.catalog(actor(),item.application_id,item.provider_connection_id,{confirmProviderCalls:true}))
        .rejects.toMatchObject({code:"PRODUCTION_NOT_ALLOWED"});
      expect(list).toHaveBeenCalledOnce();
      denied.mockRestore();
      const reference=(await receipts())[0].reference as string;
      const checkout=(command:CommerceCommand,revision:number,identity=currentActor)=>customer.checkout(
        identity,item.application_id,item.provider_connection_id,reference,
        {command,expected_revision:revision,request_id:id(),confirmProviderCalls:true});
      let view=await checkout("checkout.create",0);
      expect(view.operation.state).toBe("succeeded");
      gateway.mockRejectedValueOnce(new Error("synthetic disconnected gateway"));
      view=await checkout("payment.verify",view.revision);
      expect(view.operation.state).toBe("unknown");
      view=await customer.checkout(currentActor,item.application_id,item.provider_connection_id,reference,{confirmProviderCalls:true},true);
      expect(view.operation.state).toBe("succeeded");
      const calls=gateway.mock.calls.length;
      revalidate.mockImplementationOnce(async()=>{validActor=false;});
      view=await checkout("payment.verify",view.revision);
      expect(view.operation).toMatchObject({state:"rejected",code:"not_executed"});
      expect(gateway).toHaveBeenCalledTimes(calls);
      validActor=true;
      view=await checkout("payment.verify",view.revision);
      revalidate.mockImplementationOnce(async()=>{currentActor.session_expires_at=clock()-1;});
      view=await checkout("payment.verify",view.revision);
      expect(view.operation).toMatchObject({state:"rejected",code:"not_executed"});
      expect(gateway).toHaveBeenCalledTimes(calls+1);
      currentActor.session_expires_at=2000;
      const denyDispatch=vi.spyOn(production,"executeApprovedPublication")
        .mockRejectedValueOnce(new ControlRejected(403,"PRODUCTION_NOT_ALLOWED"));
      try {
        view=await checkout("payment.verify",view.revision);
        expect(view.operation).toMatchObject({state:"rejected",code:"not_executed"});
        expect(gateway).toHaveBeenCalledTimes(calls+1);
      } finally {denyDispatch.mockRestore();}
      vi.stubEnv(environment,"short");
      const revision=view.revision;
      await expect(checkout("payment.verify",revision))
        .rejects.toMatchObject({code:"COMMERCE_CREDENTIAL_UNAVAILABLE"});
      expect((await bounded.query("SELECT revision FROM servinexa_commerce_checkouts WHERE connection_id=$1",
        [item.provider_connection_id])).rows[0].revision).toBe(revision);
      expect(gateway).toHaveBeenCalledTimes(calls+1);
      expect(bounded.totalCount).toBeLessThanOrEqual(2);
    } finally {guardPool=pool;update.mockRestore();observe.mockRestore();list.mockRestore();gateway.mockRestore();
      settingsRead.mockRestore(); settingsUpdate.mockRestore();
      vi.unstubAllEnvs();await closeBounded();}
  });
  it("retains scoped keyset-paginated history when commerce configuration is removed", async () => {
    for (let n = 0; n < 21; n++) {
      await receive("page-" + n);
      await worker.runOnce();
    }
    service = new MetaCommerce(
      pool,
      { schema_version: 1, connections: [] },
      key,
      async () => {},
      clock,
    );
    expect(
      await service.status(
        actor(),
        item.application_id,
        item.provider_connection_id,
      ),
    ).toMatchObject({
      configured: false,
      has_requests: true,
      catalog_id: null,
      accepts_order_requests: false,
    });
    const first = await service.requests(
      actor(),
      item.application_id,
      item.provider_connection_id,
    );
    const second = await service.requests(
      actor(),
      item.application_id,
      item.provider_connection_id,
      first.next_cursor!,
    );
    expect(first.items).toHaveLength(20);
    expect(second.items).toHaveLength(1);
    expect(
      new Set([...first.items, ...second.items].map((item) => item.reference))
        .size,
    ).toBe(21);
    expect(second.next_cursor).toBeNull();
  });
});
