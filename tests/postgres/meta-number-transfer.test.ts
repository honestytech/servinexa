import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  canonicalJson, digest,
  type ChannelBinding, type ExperienceDefinition, type ProviderConnection, type StudioApplication, type StudioVersion,
} from "@servinexa/contracts";
import { grantFor } from "../../apps/api/src/application/production.js";
import { ControlRejected } from "../../apps/api/src/application/control-policy.js";
import { provisionDeploymentSchema } from "../../apps/api/src/bootstrap/schema.js";
import {
  assertMetaNumberTransfersDisabled, metaNumberTransferManifest, metaNumberTransferRejectionReason,
  PostgresMetaNumberTransfers, provisionMetaNumberTransferSchema, verifyMetaNumberTransferSchema,
  type MetaNumberTransferAdmission, type MetaNumberTransferManifest,
} from "../../apps/api/src/infrastructure/meta-number-transfer.js";
import { PostgresMetaWebhookIngress, provisionMetaWebhookSchema } from "../../apps/api/src/infrastructure/meta-webhook-ingress.js";
import { provisionMetaWorkflowSchema } from "../../apps/api/src/infrastructure/meta-workflow-schema.js";
import {
  PostgresScopedProductionGrantRepository, provisionScopedProductionGrantSchema,
} from "../../apps/api/src/infrastructure/scoped-production-grants.js";
import { MetaProtection } from "../../apps/api/src/infrastructure/meta-graph.js";
import { ProviderCredentialCipher } from "../../apps/api/src/infrastructure/provider-credential-cipher.js";
import { advisoryLockId } from "../../apps/api/src/infrastructure/postgres-journal.js";
import { createOwnedRetentionCluster, type OwnedRetentionCluster } from "./owned-retention-cluster.js";
import { metaWebhookBody, metaWebhookFixture, metaWebhookSignature } from "../fixtures/meta-webhook.js";
import { contextCapability, contextExperience } from "../fixtures/channel-context.js";
import { MetaCommerce } from "../../apps/api/src/infrastructure/meta-commerce.js";
import { PostgresProviderSecrets } from "../../apps/api/src/infrastructure/provider-secrets.js";
import type { MetaWorkflowConfiguration } from "../../apps/api/src/config/meta-workflow.js";
import type { MetaStockPort } from "../../apps/api/src/application/meta-stock.js";
import {
  PostgresManagedMetaRegistry, provisionManagedMetaSchema,
} from "../../apps/api/src/infrastructure/managed-meta-registry.js";
import { CommercialMarketCatalog } from "../../apps/api/src/application/commercial-market-catalog.js";

const id = () => randomBytes(16).toString("hex");
const eventKey = "a".repeat(64), peer = "b".repeat(64);
const deployment = "servinexa-demo-transfer-fixture";
describe("deployment-only static Meta number transfer", () => {
  let cluster: OwnedRetentionCluster, pool: Pool, service: PostgresMetaNumberTransfers;
  const key = randomBytes(32);
  let now = 1000, sequence = 0, m: MetaNumberTransferManifest;
  let sourceProvider: ProviderConnection, destinationProvider: ProviderConnection;
  let sourceBinding: ChannelBinding, destinationBinding: ChannelBinding;
  let sourceSession: string;
  const accountScope = () => [m.source.tenantId, m.source.applicationId, m.source.connectionId];
  const sourceOwner = () => ({
    tenant_id: m.source.tenantId, application_id: m.source.applicationId, connection_id: m.source.connectionId,
  });
  const destinationOwner = () => ({
    tenant_id: m.destination.tenantId, application_id: m.destination.applicationId, connection_id: m.destination.connectionId,
  });
  const asset = () => ({
    appSlot: m.appSlot, appId: m.appId, wabaId: m.source.wabaId, phoneNumberId: m.source.phoneNumberId,
  });
  const provider = async () => (await pool.query(
    "SELECT document FROM servinexa_provider_connections WHERE tenant_id=$1 AND application_id=$2 AND id=$3",
    accountScope(),
  )).rows[0].document as ProviderConnection;
  const immutable = async () => {
    const result: Record<string, unknown> = {};
    for (const table of [
      "servinexa_demo_metadata", "servinexa_meta_webhook_metadata", "servinexa_meta_workflow_metadata",
      "servinexa_meta_number_transfer_metadata", "servinexa_meta_number_transfer_guard_metadata",
      "servinexa_meta_webhook_accounts", "servinexa_meta_webhook_routes",
      "servinexa_meta_webhook_inbox", "studio_versions", "connect_bindings", "connect_channel_sessions",
      "servinexa_meta_workflow_peers", "servinexa_meta_workflow_events", "runtime_conversations", "runtime_turns", "runtime_invocations",
      "servinexa_provider_credentials", "servinexa_production_scoped_grants",
      "servinexa_meta_commerce_requests", "servinexa_commerce_checkouts", "servinexa_commerce_operations",
      "servinexa_meta_stock_heads", "servinexa_meta_stock_operations",
    ]) result[table] = (await pool.query(`SELECT * FROM ${table} ORDER BY 1,2`)).rows;
    return result;
  };
  const mutable = async () => ({
    provider: await provider(),
    transfers: (await pool.query("SELECT * FROM servinexa_meta_number_transfers ORDER BY phone_number_id")).rows,
    budgets: (await pool.query("SELECT * FROM servinexa_meta_webhook_budgets ORDER BY 1,2,3,4")).rows,
    queue: (await pool.query("SELECT * FROM servinexa_meta_workflow_queue ORDER BY ordinal")).rows,
    outbox: (await pool.query("SELECT * FROM servinexa_meta_workflow_outbox ORDER BY ordinal")).rows,
    events: (await pool.query("SELECT * FROM servinexa_provider_events ORDER BY id")).rows,
    audits: (await pool.query("SELECT * FROM studio_audit ORDER BY id")).rows,
  });
  const admission = async (): Promise<MetaNumberTransferAdmission> => {
    const retained = (await pool.query<{manifest: MetaNumberTransferManifest}>(
      "SELECT manifest FROM servinexa_meta_number_transfers WHERE phone_number_id<>$1 ORDER BY phone_number_id",
      [m.source.phoneNumberId],
    )).rows.map(row => row.manifest.destination);
    return {
      destinationIngress: {appSlot: m.appSlot, appId: m.appId, appSecret: "f".repeat(32), accounts: [...retained, m.destination]},
      sourceIngress: {appSlot: m.appSlot, appId: m.appId, appSecret: "f".repeat(32), accounts: [m.source]},
    };
  };
  const atomicDenial = async (code: string, value = m, context?: MetaNumberTransferAdmission) => {
    const before = await mutable(), history = await immutable();
    await expect(service.transfer(value, context ?? await admission())).rejects.toMatchObject({ code });
    expect(await mutable()).toEqual(before);
    expect(await immutable()).toEqual(history);
  };
  const stockConfiguration = (): MetaWorkflowConfiguration => ({schema_version: 1, connections: [{
    tenant_id: m.source.tenantId, application_id: m.source.applicationId,
    provider_connection_id: m.source.connectionId, provider_revision: m.source.revision,
    app_id: m.appId, waba_id: m.source.wabaId, phone_number_id: m.source.phoneNumberId,
    binding_id: sourceBinding.id, version_id: sourceBinding.version_id!, fingerprint: "a".repeat(64),
    approval_ref: "owned-static-approval", approved_at: 900, expires_at: 2000,
    market_id: "owned", eligibility: {country: "CD", sector: "owned", channel: "whatsapp",
      provider: "meta_cloud", runtime_placement: "managed_gcp", processing_region: "owned"},
    graph_version: "v27.0", graph_addresses: ["8.8.8.8"], locale: "en", integrations: [], grants: [], secrets: [],
    commerce: {catalog_id: "12345", accept_order_requests: true, manage_availability: true, presentations: {browse: {type: "catalog"}}},
  }]});
  const destinationAvailability = async (scope: "app" | "version", state: "paused" | "unpublished", client: Pick<Pool, "query"> = pool) => {
    const app = JSON.parse((await client.query("SELECT document FROM studio_applications WHERE id=$1",
      [m.destination.applicationId])).rows[0].document) as StudioApplication;
    const availability = {state, revision: 1, changed_at: now, changed_by: "owned-developer", reason: "Owned availability fixture"};
    if (scope === "app") app.availability = availability;
    else app.version_availability = {[m.destinationBinding.versionId]: availability};
    await client.query("UPDATE studio_applications SET document=$2 WHERE id=$1",
      [app.id, canonicalJson(app)]);
  };
  const publishDestinationRead = async (confirmation: boolean) => {
    const previous = JSON.parse((await pool.query("SELECT document FROM studio_versions WHERE id=$1",
      [m.destinationBinding.versionId])).rows[0].document) as StudioVersion;
    const definition = structuredClone(contextExperience);
    const action = definition.nodes.call!;
    if (action.type !== "action") throw new Error("Owned action fixture required");
    action.confirmation_required = confirmation;
    const version: StudioVersion = {
      ...previous, id: id(), draft_id: id(), version: previous.version + 1,
      definition: canonicalJson(definition), capabilities: canonicalJson([contextCapability]),
    };
    await pool.query("INSERT INTO studio_drafts VALUES($1,$2,'{}')", [version.draft_id, m.destination.applicationId]);
    await pool.query("INSERT INTO studio_versions VALUES($1,$2,$3,$4,$5)",
      [version.id, m.destination.applicationId, canonicalJson(version), version.version, version.draft_id]);
    const app = JSON.parse((await pool.query("SELECT document FROM studio_applications WHERE id=$1",
      [m.destination.applicationId])).rows[0].document) as StudioApplication;
    await pool.query("UPDATE studio_applications SET document=$2 WHERE id=$1",
      [app.id, canonicalJson({...app, version: version.version})]);
    await pool.query("DELETE FROM connect_bindings WHERE id=$1", [destinationBinding.id]);
    destinationBinding = {...destinationBinding, id: id(), version_id: version.id};
    await pool.query("INSERT INTO connect_bindings(id,application_id,document,tenant_id,version_id) VALUES($1,$2,$3,$4,$5)",
      [destinationBinding.id, m.destination.applicationId, canonicalJson(destinationBinding), m.destination.tenantId, version.id]);
    m.destinationBinding = {
      bindingId: destinationBinding.id, versionId: version.id,
      fingerprint: grantFor({
        tenant_id: m.destination.tenantId, application_id: m.destination.applicationId,
        binding: destinationBinding, version,
      }).fingerprint,
    };
  };
  const seedStock = async (client: Pick<Pool, "query">, state: "unknown" | "accepted" = "unknown") => {
    const operation = id();
    await client.query("INSERT INTO servinexa_meta_stock_heads VALUES($1,$2,$3,'111','222',1,$4)",
      [...accountScope(), new MetaProtection(key).seal(
        "meta.stock.v1:" + canonicalJson([...accountScope(), "111", "222"]),
        {revision: 1, operation_id: operation, state},
      )]);
    await client.query(`INSERT INTO servinexa_meta_stock_operations VALUES
      ($1,$2,$3,'111','222',$4,$5,'owned-sealed-operation',$6,'owned-developer',1000)`,
    [...accountScope(), operation, "a".repeat(64), state]);
  };
  const seedCheckout = async (state: "unknown" | "reserved" | "cart") => {
    const reference = id(), operation = id();
    await pool.query(`INSERT INTO servinexa_meta_commerce_requests
      VALUES($1,$2,$3,$4,$5,$6,'owned-sealed-cart',900)`,
    [m.appSlot, ...accountScope(), eventKey, reference]);
    if (state === "cart") return;
    const payload = new MetaProtection(key).seal(
      "commerce.checkout.v1:" + canonicalJson([...accountScope(), reference]), {
        revision: 1, operation: {id: operation, command: "checkout.create", state: state === "unknown" ? "unknown" : "succeeded"},
        snapshot: state === "unknown" ? null : {
          checkout_id: "owned-checkout", order_id: "owned-order", reservation_id: "owned-reservation",
          amount_minor: "100", currency: "CDF", minor_unit_exponent: 2,
          checkout_url: "https://owned.invalid/checkout", expires_at: 3000,
          payment: "pending", stock: "reserved", stock_revision: null, catalog: null,
        },
      },
    );
    await pool.query(`INSERT INTO servinexa_commerce_checkouts VALUES($1,$2,$3,$4,1,$5,$6,1,960)`,
      [...accountScope(), reference, "a".repeat(64), payload]);
    await pool.query(`INSERT INTO servinexa_commerce_operations VALUES
      ($1,$2,$3,$4,$5,$6,'owned-sealed-operation',$7,NULL,'owned-developer',1000)`,
    [...accountScope(), operation, reference, "a".repeat(64), state === "unknown" ? "unknown" : "succeeded"]);
  };
  const zeroHistorySource = async () => {
    const physical = {wabaId: String(800000 + sequence), phoneNumberId: String(900000 + sequence)};
    m.source = {...m.source, ...physical, connectionId: id()};
    m.destination = {...m.destination, ...physical, connectionId: id()};
    const assets = {...sourceProvider.assets, waba_id: physical.wabaId, phone_number_id: physical.phoneNumberId};
    sourceProvider = {...sourceProvider, id: m.source.connectionId, assets};
    destinationProvider = {...destinationProvider, id: m.destination.connectionId, assets};
    const cipher = new ProviderCredentialCipher(key);
    for (const [index, account] of [m.source, m.destination].entries()) {
      await pool.query("INSERT INTO servinexa_provider_connections VALUES($1,$2,$3,$4)",
        [account.tenantId, account.applicationId, account.connectionId, [sourceProvider, destinationProvider][index]]);
      await pool.query("INSERT INTO servinexa_provider_credentials VALUES($1,$2,$3,'access_token',$4)", [
        account.tenantId, account.applicationId, account.connectionId, cipher.seal({
          tenant: account.tenantId, application: account.applicationId, connection: account.connectionId,
          environment: "production", slot: "access_token",
        }, "owned-zero-history-token"),
      ]);
    }
    destinationBinding = {...destinationBinding, id: id(), account_id: m.destination.connectionId};
    await pool.query("INSERT INTO connect_bindings(id,application_id,document,tenant_id,version_id) VALUES($1,$2,$3,$4,$5)",
      [destinationBinding.id, m.destination.applicationId, canonicalJson(destinationBinding), m.destination.tenantId, destinationBinding.version_id]);
    const version = JSON.parse((await pool.query("SELECT document FROM studio_versions WHERE id=$1",
      [m.destinationBinding.versionId])).rows[0].document) as StudioVersion;
    m.sourceProviderDigest = digest(sourceProvider);
    m.destinationProviderDigest = digest(destinationProvider);
    m.destinationBinding.bindingId = destinationBinding.id;
    m.destinationBinding.fingerprint = grantFor({
      tenant_id: m.destination.tenantId, application_id: m.destination.applicationId, binding: destinationBinding, version,
    }).fingerprint;
  };
  const waitForLock = async (query: string) => {
    const deadline = Date.now() + 1000;
    while (Date.now() < deadline) {
      if ((await pool.query(`SELECT 1 FROM pg_stat_activity
        WHERE datname=current_database() AND pid<>pg_backend_pid() AND wait_event_type='Lock'
          AND query LIKE $1 LIMIT 1`, ["%" + query + "%"])).rows.length) return;
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    throw new Error("Owned transfer did not reach the expected lock");
  };
  beforeAll(async () => {
    cluster = await createOwnedRetentionCluster();
    pool = new Pool({ connectionString: cluster.schemaDatabaseUrl, max: 4, connectionTimeoutMillis: 3000 });
    await provisionDeploymentSchema(pool, deployment, "a".repeat(64));
    await pool.query(readFileSync("apps/api/migrations/providers/0001_onboarding.sql", "utf8"));
    await provisionMetaWebhookSchema(pool, key, "meta-webhook-ingress-additive-v1");
    await provisionMetaWorkflowSchema(pool, key, "meta-studio-workflow-additive-v1");
    await provisionScopedProductionGrantSchema(pool, "scoped-production-grants-additive-v1");
    await assertMetaNumberTransfersDisabled(pool);
    await provisionMetaNumberTransferSchema(pool, key, "meta-number-transfer-additive-v1");
    await assertMetaNumberTransfersDisabled(pool);
    service = new PostgresMetaNumberTransfers(pool, key, () => now);
  });
  afterAll(async () => { await pool?.end(); cluster?.close(); });
  beforeEach(async () => {
    now = 1000;
    const tenant = "owned-" + id(), phone = String(155500000 + ++sequence), waba = String(456 + sequence);
    const source = { tenantId: tenant, applicationId: id(), connectionId: id(), revision: 1, wabaId: waba, phoneNumberId: phone };
    const destination = { ...source, applicationId: id(), connectionId: id(), revision: 2 };
    await pool.query("INSERT INTO customers VALUES($1,'Owned synthetic workspace')", [tenant]);
    const publications: {binding: ChannelBinding; version: StudioVersion}[] = [];
    for (const account of [source, destination]) {
      await pool.query("INSERT INTO studio_applications VALUES($1,$2,$3)", [account.applicationId, tenant, canonicalJson({
        id: account.applicationId, tenant_id: tenant, environment: "production", status: "active",
        name: "Synthetic app", description: "", version: 1, created_at: 900,
      })]);
      const draft = id(), versionId = id();
      const definition: ExperienceDefinition = {
        ...contextExperience, entry: "end", messages: {end: "Owned response."},
        variables: {}, capability_refs: {}, nodes: {end: {type: "end", message: "end"}},
      };
      const version: StudioVersion = {
        id: versionId, draft_id: draft, version: 1, fingerprint: "c".repeat(64),
        published_by: "owned-developer", published_at: 900, definition: canonicalJson(definition),
        capabilities: "[]", canvas: {positions: {}, names: {}},
      };
      const binding: ChannelBinding = {
        id: id(), name: "Owned candidate", channel: "whatsapp", enabled: true, execution_mode: "production",
        account_mode: "business_owned", account_id: account.connectionId, version_id: versionId,
      };
      publications.push({ binding, version });
      await pool.query("INSERT INTO studio_drafts VALUES($1,$2,'{}')", [draft, account.applicationId]);
      await pool.query("INSERT INTO studio_versions VALUES($1,$2,$3,1,$4)", [versionId, account.applicationId, canonicalJson(version), draft]);
      await pool.query("INSERT INTO connect_bindings(id,application_id,document,tenant_id,version_id) VALUES($1,$2,$3,$4,$5)",
        [binding.id, account.applicationId, canonicalJson(binding), tenant, versionId]);
    }
    sourceBinding = publications[0]!.binding;
    destinationBinding = publications[1]!.binding;
    const makeProvider = (account: typeof source): ProviderConnection => ({
      id: account.connectionId, application_id: account.applicationId, environment: "production", provider: "meta_cloud",
      revision: account.revision, name: "Owned provider", provider_reference: "owned-provider-approval",
      provider_approved: true, execution_enabled: false, credential_slots: ["access_token"],
      changed_at: 900, changed_by: "owned-developer", expires_at: 10000,
      assets: { app_id: "123", waba_id: waba, phone_number_id: phone, graph_version: "v27.0" },
    });
    sourceProvider = makeProvider(source);
    destinationProvider = makeProvider(destination);
    const cipher = new ProviderCredentialCipher(key);
    for (const [index, account] of [source, destination].entries()) {
      await pool.query("INSERT INTO servinexa_provider_connections VALUES($1,$2,$3,$4)",
        [tenant, account.applicationId, account.connectionId, [sourceProvider, destinationProvider][index]]);
      await pool.query("INSERT INTO servinexa_provider_credentials VALUES($1,$2,$3,'access_token',$4)", [
        tenant, account.applicationId, account.connectionId, cipher.seal({
          tenant, application: account.applicationId, connection: account.connectionId, environment: "production", slot: "access_token",
        }, "owned-synthetic-shared-token"),
      ]);
    }
    m = {
      schema_version: 1, purpose: "meta-number-transfer", deployment, appSlot: "owned-static-transfer", appId: "123",
      source, destination, sourceProviderDigest: digest(sourceProvider), destinationProviderDigest: digest(destinationProvider),
      destinationBinding: {
        bindingId: destinationBinding.id, versionId: publications[1]!.version.id,
        fingerprint: grantFor({tenant_id: tenant, application_id: destination.applicationId, ...publications[1]!}).fingerprint,
      },
      approval: { reference: "owned-explicit-transfer-approval", approvedAt: 900, expiresAt: 2000 },
      minimumHeadroom: { events: 100, bytes: 10000 },
    };
    await pool.query("INSERT INTO servinexa_meta_webhook_accounts VALUES($1,$2,$3)", [m.appId, source.wabaId, tenant]);
    await pool.query("INSERT INTO servinexa_meta_webhook_routes VALUES($1,$2,$3,$4,$5,$6)",
      [m.appId, source.wabaId, phone, tenant, source.applicationId, source.connectionId]);
    await pool.query("INSERT INTO servinexa_meta_webhook_budgets VALUES($1,$2,$3,$4,7,1000)",
      [m.appSlot, ...accountScope()]);
    await pool.query(`INSERT INTO servinexa_meta_webhook_inbox VALUES($1,$2,$3,$4,$5,$6,$7,'message','pending',900,'owned-sealed-history')`,
      [m.appSlot, ...accountScope(), eventKey, "d".repeat(64), "e".repeat(64)]);
    await pool.query(`INSERT INTO servinexa_meta_workflow_queue(app_slot,tenant_id,application_id,connection_id,event_key,peer_hash,state,due_at)
      VALUES($1,$2,$3,$4,$5,$6,'pending',900)`, [m.appSlot, ...accountScope(), eventKey, peer]);
    await pool.query(`INSERT INTO servinexa_meta_workflow_outbox(app_slot,tenant_id,application_id,connection_id,event_key,peer_hash,scope_digest,payload,state,received_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,'owned-sealed-unsent','queued',900)`,
      [m.appSlot, ...accountScope(), eventKey, peer, "f".repeat(64)]);
    sourceSession = id();
    const simulation = id();
    await pool.query("INSERT INTO connect_channel_sessions VALUES($1,$2,$3,$4,$5)", [
      sourceSession, sourceBinding.id, source.applicationId, tenant,
      canonicalJson({ id: sourceSession, simulation: { id: simulation }, last: { interaction: { type: "menu" } } }),
    ]);
    await pool.query("INSERT INTO servinexa_meta_workflow_peers VALUES($1,$2,$3,$4,NULL)",
      [source.connectionId, peer, simulation, sourceSession]);
    await pool.query(`INSERT INTO servinexa_meta_workflow_events
      (connection_id,message_id,peer_hash,scope_digest,request_digest,payload,response,claim,lease_until)
      VALUES($1,$2,$3,$4,$4,'owned-history','owned-completed',$5,0)`,
      [source.connectionId, eventKey, peer, "f".repeat(64), id()]);
    await pool.query("INSERT INTO runtime_conversations VALUES($1,$2,'owned-actor',$3,'{}',$4,'[]','{}',0,900,900)",
      ["native.whatsapp." + simulation, tenant, id(), "f".repeat(64)]);
    await pool.query("INSERT INTO runtime_turns VALUES($1,$2,'owned-actor',$3,'{}',1,900)",
      ["native.whatsapp." + simulation, id(), "f".repeat(64)]);
    await pool.query(`INSERT INTO servinexa_production_scoped_grants
      VALUES($1,$2,$3,$4,1,'active',5000,$5)`, [
      tenant, source.applicationId, sourceBinding.id, sourceBinding.version_id,
      {tenant_id: tenant, application_id: source.applicationId, binding_id: sourceBinding.id, publication_id: sourceBinding.version_id},
    ]);
  });
  it("preserves immutable ownership, accounts, inbox, publications and execution history without granting production", async () => {
    const before = await immutable();
    const result = await service.transfer(m, await admission());
    expect(result).toMatchObject({ idempotent: false, transferredAt: 1000, headroom: { events: 9993, bytes: 67107864 } });
    expect(await immutable()).toEqual(before);
    expect(await provider()).toMatchObject({
      revision: 2, provider_approved: false, execution_enabled: false, expires_at: 1000,
      changed_by: "operator.deployment",
    });
    expect((await pool.query("SELECT actor_id,action FROM servinexa_provider_events WHERE connection_id=$1", [m.source.connectionId])).rows)
      .toEqual([{actor_id: "operator.deployment", action: "meta_number_transferred"}]);
    expect((await pool.query("SELECT state,code FROM servinexa_meta_workflow_queue WHERE connection_id=$1", [m.source.connectionId])).rows)
      .toEqual([{state: "quarantined", code: "META_NUMBER_TRANSFERRED"}]);
    expect((await pool.query("SELECT state,code,attempts FROM servinexa_meta_workflow_outbox WHERE connection_id=$1", [m.source.connectionId])).rows)
      .toEqual([{state: "failed", code: "META_NUMBER_TRANSFERRED", attempts: 0}]);
    expect((await pool.query("SELECT application_id FROM studio_audit WHERE document::jsonb->>'resource_id'=$1 ORDER BY application_id",
      [result.manifestDigest])).rows.map(r => r.application_id)).toEqual([m.source.applicationId, m.destination.applicationId].sort());
    const client = await pool.connect();
    try { expect(await service.route(client, asset(), sourceOwner())).toEqual({owner: destinationOwner(), previous: m.source}); }
    finally { client.release(); }
  });
  it("carries cumulative budgets, reports headroom and remains idempotent without refencing", async () => {
    await service.transfer(m, await admission());
    const before = await mutable();
    expect(await service.transfer(m, await admission())).toMatchObject({ idempotent: true, headroom: { events: 9993, bytes: 67107864 } });
    expect(await mutable()).toEqual(before);
    expect((await pool.query("SELECT events,bytes FROM servinexa_meta_webhook_budgets WHERE connection_id=$1",
      [m.destination.connectionId])).rows).toEqual([{events: 7, bytes: "1000"}]);
    await atomicDenial("META_NUMBER_TRANSFER_ALREADY_TRANSFERRED", {
      ...m, approval: {...m.approval, reference: "different-approval"},
    });
    now = 2000;
    await atomicDenial("META_NUMBER_TRANSFER_APPROVAL_EXPIRED");
    now = 99999;
    const client = await pool.connect();
    try { expect((await service.route(client, asset(), sourceOwner())).owner).toEqual(destinationOwner()); }
    finally { client.release(); }
  });
  it("keeps a completed transfer idempotent after the destination selects a managed menu", async () => {
    await service.transfer(m, await admission());
    await provisionManagedMetaSchema(pool, key, "managed-meta-registry-additive-v1");
    const registry = new PostgresManagedMetaRegistry(pool, m.appSlot, m.appId,
      new CommercialMarketCatalog({schema_version: 2, profiles: [], assignments: []}),
      () => now, [m.destination], service);
    const previous = JSON.parse((await pool.query("SELECT document FROM studio_versions WHERE id=$1",
      [m.destinationBinding.versionId])).rows[0].document) as StudioVersion;
    const version = {...previous, id: id(), draft_id: id(), version: previous.version + 1};
    await pool.query("INSERT INTO studio_drafts VALUES($1,$2,'{}')", [version.draft_id, m.destination.applicationId]);
    await pool.query("INSERT INTO studio_versions VALUES($1,$2,$3,$4,$5)",
      [version.id, m.destination.applicationId, canonicalJson(version), version.version, version.draft_id]);
    const next = {...destinationBinding, id: id(), version_id: version.id};
    await pool.query("INSERT INTO connect_bindings(id,application_id,document,tenant_id,version_id) VALUES($1,$2,$3,$4,$5)",
      [next.id, m.destination.applicationId, canonicalJson(next), m.destination.tenantId, next.version_id]);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await registry.registerRoute(client, m.destination);
      await registry.bind(client, {...stockConfiguration().connections[0]!,
        application_id: m.destination.applicationId, provider_connection_id: m.destination.connectionId,
        provider_revision: m.destination.revision, binding_id: next.id, version_id: next.version_id}, 0);
      await client.query("COMMIT");
    } finally { client.release(); }
    const before = await mutable(), history = await immutable();
    const selected = await registry.connection(m.destination);
    expect(selected).toMatchObject({binding_id: next.id});
    expect(await service.transfer(m, await admission())).toMatchObject({idempotent: true});
    expect(await registry.connection(m.destination)).toEqual(selected);
    expect(await mutable()).toEqual(before);
    expect(await immutable()).toEqual(history);
    await pool.query("UPDATE servinexa_managed_meta_routes SET app_id='999999' WHERE phone_number_id=$1",
      [m.destination.phoneNumberId]);
    await atomicDenial("META_NUMBER_TRANSFER_STATIC_ONLY");
  });
  it("still rejects a new transfer when even an exact destination managed route already exists", async () => {
    await provisionManagedMetaSchema(pool, key, "managed-meta-registry-additive-v1");
    await pool.query(`INSERT INTO servinexa_managed_meta_routes
      (app_slot,app_id,waba_id,phone_number_id,tenant_id,application_id,connection_id,state,revision,changed_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,'active',1,$8)`,
    [m.appSlot, m.appId, m.destination.wabaId, m.destination.phoneNumberId,
      m.destination.tenantId, m.destination.applicationId, m.destination.connectionId, now]);
    await atomicDenial("META_NUMBER_TRANSFER_STATIC_ONLY");
  });
  it("requires the original metadata key, schema approval and dedicated database identity", async () => {
    await expect(verifyMetaNumberTransferSchema(pool, randomBytes(32))).rejects.toMatchObject({code: "META_NUMBER_TRANSFER_SCHEMA_NOT_APPROVED"});
    await expect(provisionMetaNumberTransferSchema(pool, key, "unapproved")).rejects.toThrow("Explicit");
    const wrong = new Pool({connectionString: cluster.databaseUrl, max: 1});
    try { await expect(provisionMetaNumberTransferSchema(wrong, key, "meta-number-transfer-additive-v1")).rejects.toThrow("dedicated"); }
    finally { await wrong.end(); }
    await provisionMetaNumberTransferSchema(pool, key, "meta-number-transfer-additive-v1");
    await verifyMetaNumberTransferSchema(pool, key);
  });
  it("additively upgrades a retained v1 fence and prevents truncating its journal or metadata", async () => {
    await service.transfer(m, await admission());
    const isolated = await createOwnedRetentionCluster();
    const legacy = new Pool({connectionString: isolated.schemaDatabaseUrl, max: 2});
    try {
      await provisionDeploymentSchema(legacy, deployment, "a".repeat(64));
      await legacy.query(readFileSync("apps/api/migrations/providers/0001_onboarding.sql", "utf8"));
      await provisionMetaWebhookSchema(legacy, key, "meta-webhook-ingress-additive-v1");
      await provisionMetaWorkflowSchema(legacy, key, "meta-studio-workflow-additive-v1");
      await legacy.query(readFileSync("apps/api/migrations/meta-number-transfer/0001_transfer.sql", "utf8"));
      const metadata = (await pool.query("SELECT * FROM servinexa_meta_number_transfer_metadata")).rows[0];
      await legacy.query("INSERT INTO servinexa_meta_number_transfer_metadata VALUES(true,$1,$2)", [metadata.digest, metadata.key_digest]);
      await legacy.query("INSERT INTO customers VALUES($1,'Owned retained v1 fixture')", [m.source.tenantId]);
      for (const [table, predicate, parameters] of [
        ["studio_applications", "id=ANY($1::text[])", [[m.source.applicationId, m.destination.applicationId]]],
        ["servinexa_provider_connections", "application_id=ANY($1::text[])", [[m.source.applicationId, m.destination.applicationId]]],
        ["servinexa_meta_number_transfers", "phone_number_id=$1", [m.source.phoneNumberId]],
      ] as const) {
        const rows = (await pool.query(`SELECT * FROM ${table} WHERE ${predicate}`, [...parameters])).rows;
        for (const row of rows)
          await legacy.query(`INSERT INTO ${table} SELECT * FROM jsonb_populate_record(NULL::${table},$1::jsonb)`, [canonicalJson(row)]);
      }
      const before = (await legacy.query("SELECT * FROM servinexa_meta_number_transfers")).rows;
      const providersBefore = (await legacy.query("SELECT * FROM servinexa_provider_connections ORDER BY id")).rows;
      await expect(verifyMetaNumberTransferSchema(legacy, key)).rejects.toMatchObject({code: "META_NUMBER_TRANSFER_SCHEMA_NOT_APPROVED"});
      await provisionMetaNumberTransferSchema(legacy, key, "meta-number-transfer-additive-v1");
      await provisionMetaNumberTransferSchema(legacy, key, "meta-number-transfer-additive-v1");
      for (const target of ["servinexa_meta_number_transfers", "servinexa_meta_number_transfer_metadata",
        "servinexa_meta_number_transfer_guard_metadata",
        "servinexa_provider_connections CASCADE",
        "servinexa_meta_number_transfers,servinexa_meta_number_transfer_metadata,servinexa_meta_number_transfer_guard_metadata CASCADE"])
        await expect(legacy.query("TRUNCATE " + target)).rejects.toThrow("cannot be truncated");
      expect((await legacy.query("SELECT * FROM servinexa_meta_number_transfers")).rows).toEqual(before);
      expect((await legacy.query("SELECT * FROM servinexa_provider_connections ORDER BY id")).rows).toEqual(providersBefore);
      expect((await legacy.query("SELECT * FROM servinexa_meta_number_transfer_metadata")).rows).toEqual([metadata]);
      await expect(assertMetaNumberTransfersDisabled(legacy)).rejects.toMatchObject({code: "META_NUMBER_TRANSFERS_REQUIRED"});
      const client = await legacy.connect();
      try {
        expect((await new PostgresMetaNumberTransfers(legacy, key, () => now).route(client, asset(), sourceOwner())).owner).toEqual(destinationOwner());
        await client.query("BEGIN");
        await client.query("ALTER TABLE servinexa_meta_number_transfers DISABLE TRIGGER servinexa_meta_number_transfers_no_truncate");
        await expect(verifyMetaNumberTransferSchema(client, key)).rejects.toMatchObject({code: "META_NUMBER_TRANSFER_SCHEMA_NOT_APPROVED"});
      } finally { await client.query("ROLLBACK"); client.release(); }
      await verifyMetaNumberTransferSchema(legacy, key);
    } finally { await legacy.end(); isolated.close(); }
  });
  it.each(["history", "zero-history"] as const)("requires unchanged independently approved ingress signing secrets for %s", async kind => {
    if (kind === "zero-history") await zeroHistorySource();
    const context = await admission();
    context.destinationIngress!.appSecret = "e".repeat(32);
    await atomicDenial("META_NUMBER_TRANSFER_INGRESS_SECRET_CHANGED", m, context);
  });
  it("requires original source ingress even with accepted history and never journals its signing secret", async () => {
    const context = await admission();
    await atomicDenial("META_NUMBER_TRANSFER_SOURCE_NOT_CONFIGURED", m, {...context, sourceIngress: undefined});
    await service.transfer(m, context);
    expect(JSON.stringify((await pool.query("SELECT * FROM servinexa_meta_number_transfers WHERE phone_number_id=$1",
      [m.source.phoneNumberId])).rows)).not.toContain(context.sourceIngress!.appSecret);
  });
  it.each(["unknown", "attempted", "provider-result", "blocked", "pending-peer", "lease", "unresolved", "prepared"] as const)(
    "atomically refuses %s work", async state => {
      if (state === "unknown") await pool.query("UPDATE servinexa_meta_workflow_outbox SET state='unknown' WHERE connection_id=$1", [m.source.connectionId]);
      if (state === "attempted") await pool.query("UPDATE servinexa_meta_workflow_outbox SET attempts=1 WHERE connection_id=$1", [m.source.connectionId]);
      if (state === "provider-result") await pool.query("UPDATE servinexa_meta_workflow_outbox SET provider_id='owned-result' WHERE connection_id=$1", [m.source.connectionId]);
      if (state === "blocked") await pool.query("UPDATE servinexa_meta_workflow_queue SET state='blocked' WHERE connection_id=$1", [m.source.connectionId]);
      if (state === "pending-peer") await pool.query("UPDATE servinexa_meta_workflow_peers SET pending_message=$2 WHERE connection_id=$1", [m.source.connectionId, eventKey]);
      if (state === "lease") await pool.query("UPDATE servinexa_meta_workflow_events SET lease_until=1001 WHERE connection_id=$1", [m.source.connectionId]);
      if (state === "unresolved") await pool.query("UPDATE servinexa_meta_workflow_events SET response=NULL WHERE connection_id=$1", [m.source.connectionId]);
      if (state === "prepared") await pool.query("UPDATE connect_channel_sessions SET document=$2 WHERE id=$1", [sourceSession, '{"prepared":{"message_id":"owned"}}']);
      await atomicDenial("META_NUMBER_TRANSFER_UNRESOLVED_WORK");
    },
  );
  it("refuses a concurrent worker before changing source state", async () => {
    const client = await pool.connect();
    const lock = advisoryLockId("meta.workflow.connection:" + m.source.connectionId).toString();
    try {
      await client.query("SELECT pg_advisory_lock($1::bigint)", [lock]);
      await atomicDenial("META_NUMBER_TRANSFER_WORKER_BUSY");
    } finally { await client.query("SELECT pg_advisory_unlock($1::bigint)", [lock]); client.release(); }
  });
  it("takes the deployment lock before worker locks and source changes", async () => {
    const client = await pool.connect();
    const worker = advisoryLockId("meta.workflow.connection:" + m.source.connectionId).toString();
    const before = await provider();
    await client.query("SELECT pg_advisory_lock(hashtextextended('meta.number-transfer.deployment',770621))");
    await client.query("SELECT pg_advisory_lock($1::bigint)", [worker]);
    const pending = service.transfer(m, await admission()).then(result => ({result, error: undefined}), error => ({result: undefined, error}));
    try {
      await waitForLock("meta.number-transfer.deployment");
      expect(await provider()).toEqual(before);
      await client.query("SELECT pg_advisory_unlock(hashtextextended('meta.number-transfer.deployment',770621))");
      expect((await pending).error).toMatchObject({code: "META_NUMBER_TRANSFER_WORKER_BUSY"});
      expect(await provider()).toEqual(before);
    } finally {
      await client.query("SELECT pg_advisory_unlock(hashtextextended('meta.number-transfer.deployment',770621))");
      await client.query("SELECT pg_advisory_unlock($1::bigint)", [worker]);
      client.release();
      await pending;
    }
  });
  it("serializes existing scoped admission/provider locks before inspecting optional unknown writes", async () => {
    const entered = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>();
    const before = await provider();
    const active = new PostgresScopedProductionGrantRepository(pool).guard(m.source.tenantId, async tx => {
      const client = tx.authority as PoolClient;
      await client.query(`SELECT id FROM servinexa_provider_connections
        WHERE tenant_id=$1 AND application_id=$2 AND id=$3 FOR SHARE`, accountScope());
      await seedStock(client);
      entered.resolve();
      await finish.promise;
    });
    active.catch(entered.reject);
    await entered.promise;
    const pending = service.transfer(m, await admission()).then(result => ({result, error: undefined}), error => ({result: undefined, error}));
    try {
      await waitForLock("770622");
      expect(await provider()).toEqual(before);
      finish.resolve();
      await active;
      expect((await pending).error).toMatchObject({code: "META_NUMBER_TRANSFER_UNRESOLVED_WORK"});
      expect(await provider()).toEqual(before);
      expect((await pool.query("SELECT state FROM servinexa_meta_stock_operations WHERE connection_id=$1",
        [m.source.connectionId])).rows).toEqual([{state: "unknown"}]);
      expect((await pool.query("SELECT 1 FROM servinexa_meta_number_transfers WHERE phone_number_id=$1",
        [m.source.phoneNumberId])).rows).toEqual([]);
    } finally { finish.resolve(); await active; await pending; }
  });
  it("serializes stock's pre-dispatch reservation lock and sees an unknown reservation committed ahead of transfer", async () => {
    const client = await pool.connect();
    const before = await provider();
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,770630))", [canonicalJson(accountScope())]);
    await seedStock(client);
    const pending = service.transfer(m, await admission()).then(result => ({result, error: undefined}), error => ({result: undefined, error}));
    try {
      await waitForLock("770630");
      expect(await provider()).toEqual(before);
      await client.query("COMMIT");
      expect((await pending).error).toMatchObject({code: "META_NUMBER_TRANSFER_UNRESOLVED_WORK"});
      expect(await provider()).toEqual(before);
    } finally { await client.query("ROLLBACK"); client.release(); await pending; }
  });
  it.each(["unknown-commerce", "unknown-stock", "reserved-checkout", "cart-history", "accepted-stock"] as const)(
    "atomically refuses unsupported optional state: %s", async state => {
      if (state === "unknown-stock" || state === "accepted-stock")
        await seedStock(pool, state === "unknown-stock" ? "unknown" : "accepted");
      else await seedCheckout(state === "unknown-commerce" ? "unknown" : state === "cart-history" ? "cart" : "reserved");
      await atomicDenial(state.startsWith("unknown") ? "META_NUMBER_TRANSFER_UNRESOLVED_WORK" :
        "META_NUMBER_TRANSFER_OPTIONAL_STATE_UNSUPPORTED");
    },
  );
  it.each(["approval", "source-provider", "destination-provider"] as const)(
    "rechecks %s expiry with a fresh clock after a blocking provider lock", async expiry => {
      if (expiry === "approval") m.approval.expiresAt = 1001;
      else {
        const account = expiry === "source-provider" ? m.source : m.destination;
        const document = {...(expiry === "source-provider" ? sourceProvider : destinationProvider), expires_at: 1001};
        await pool.query("UPDATE servinexa_provider_connections SET document=$4 WHERE tenant_id=$1 AND application_id=$2 AND id=$3",
          [account.tenantId, account.applicationId, account.connectionId, document]);
        if (expiry === "source-provider") m.sourceProviderDigest = digest(document);
        else m.destinationProviderDigest = digest(document);
      }
      const before = await mutable(), history = await immutable();
      const client = await pool.connect();
      await client.query("BEGIN");
      await client.query(`SELECT id FROM servinexa_provider_connections
        WHERE tenant_id=$1 AND application_id=$2 AND id=$3 FOR SHARE`, accountScope());
      const pending = service.transfer(m, await admission()).then(result => ({result, error: undefined}), error => ({result: undefined, error}));
      try {
        await waitForLock("FOR UPDATE OF p,a");
        now = 1001;
        await client.query("COMMIT");
        expect((await pending).error).toMatchObject({
          code: expiry === "approval" ? "META_NUMBER_TRANSFER_APPROVAL_EXPIRED" : "META_NUMBER_TRANSFER_PROVIDER_CHANGED",
        });
        expect(await mutable()).toEqual(before);
        expect(await immutable()).toEqual(history);
      } finally { await client.query("ROLLBACK"); client.release(); await pending; }
    },
  );
  it("uses the fresh cutover time for fencing, journal, provider events and app audits", async () => {
    let reads = 0;
    const result = await new PostgresMetaNumberTransfers(pool, key, () => reads++ === 0 ? 1000 : 1000.5)
      .transfer(m, await admission());
    expect(result.transferredAt).toBe(1000.5);
    expect(await provider()).toMatchObject({expires_at: 1000.5, changed_at: 1000.5});
    expect((await pool.query("SELECT changed_at FROM servinexa_provider_events WHERE connection_id=$1",
      [m.source.connectionId])).rows).toEqual([{changed_at: 1000.5}]);
    expect((await pool.query("SELECT document FROM studio_audit WHERE document::jsonb->>'resource_id'=$1",
      [result.manifestDigest])).rows.map(row => JSON.parse(row.document).created_at)).toEqual([1000.5, 1000.5]);
  });
  it.each(["prepared", "runtime-work"] as const)(
    "does not inspect unrelated application sessions carrying historical source binding references: %s", async state => {
      const application = id(), session = id(), simulation = id(), runtime = "native.whatsapp." + simulation;
      await pool.query("INSERT INTO studio_applications VALUES($1,$2,$3)", [application, m.source.tenantId, canonicalJson({
        id: application, tenant_id: m.source.tenantId, environment: "production", status: "active",
        name: "Unrelated synthetic app", description: "", version: 1, created_at: 900,
      })]);
      await pool.query("INSERT INTO connect_channel_sessions VALUES($1,$2,$3,$4,$5)", [
        session, sourceBinding.id, application, m.source.tenantId, canonicalJson({
          id: session, simulation: {id: simulation}, ...(state === "prepared" ? {prepared: {message_id: "owned-unrelated"}} : {}),
        }),
      ]);
      if (state === "runtime-work") {
        await pool.query("INSERT INTO runtime_conversations VALUES($1,$2,'owned-actor',$3,'{}',$4,'[]','{}',0,900,900)",
          [runtime, m.source.tenantId, id(), "f".repeat(64)]);
        await pool.query(`INSERT INTO runtime_invocations
          (id,tenant_id,conversation_id,idempotency_key,request,request_digest,status,attempts,receipts,created_at,updated_at)
          VALUES($1,$2,$3,$4,'{}',$5,'unknown',1,'[]',900,900)`,
        [id(), m.source.tenantId, runtime, id(), "f".repeat(64)]);
      }
      const before = await immutable();
      await service.transfer(m, await admission());
      expect(await immutable()).toEqual(before);
    },
  );
  it.each([false, true])("rejects destination tester routing even when enabled=%s and the publication fingerprint matches", async enabled => {
    const binding: ChannelBinding = {...destinationBinding, sandbox_test_routing: {
      revision: 1, enabled, application_id: m.destination.applicationId, version_id: m.destinationBinding.versionId,
      fingerprint: m.destinationBinding.fingerprint, expires_at: 3000, testers: [],
    }};
    const version = JSON.parse((await pool.query("SELECT document FROM studio_versions WHERE id=$1",
      [m.destinationBinding.versionId])).rows[0].document) as StudioVersion;
    expect(grantFor({tenant_id: m.destination.tenantId, application_id: m.destination.applicationId, binding, version}).fingerprint)
      .toBe(m.destinationBinding.fingerprint);
    await pool.query("UPDATE connect_bindings SET document=$2 WHERE id=$1", [binding.id, canonicalJson(binding)]);
    await atomicDenial("META_NUMBER_TRANSFER_PUBLICATION_CHANGED");
  });
  it("rejects an HTTP read without confirmation despite an exact approved publication fingerprint", async () => {
    await publishDestinationRead(false);
    await atomicDenial("META_NUMBER_TRANSFER_PUBLICATION_UNSUPPORTED");
  });
  it("admits a supported confirmed HTTP read without granting execution or changing publications", async () => {
    await publishDestinationRead(true);
    const history = await immutable();
    expect((await service.transfer(m, await admission())).idempotent).toBe(false);
    expect(await immutable()).toEqual(history);
  });
  it.each(["app", "version"] as const)("rejects an active destination with unpublished %s availability", async scope => {
    await destinationAvailability(scope, "unpublished");
    await atomicDenial("META_NUMBER_TRANSFER_APPLICATION_UNAVAILABLE");
  });
  it("reads destination availability under the application lock before fencing the source", async () => {
    const client = await pool.connect(), context = await admission();
    const before = await mutable(), history = await immutable();
    await client.query("BEGIN");
    await destinationAvailability("version", "unpublished", client);
    const pending = service.transfer(m, context).then(result => ({result, error: undefined}), error => ({result: undefined, error}));
    try {
      await waitForLock("FOR UPDATE OF p,a");
      await client.query("COMMIT");
      expect((await pending).error).toMatchObject({code: "META_NUMBER_TRANSFER_APPLICATION_UNAVAILABLE"});
      expect(await mutable()).toEqual(before);
      expect(await immutable()).toEqual(history);
    } finally { await client.query("ROLLBACK"); client.release(); await pending; }
  });
  it("preserves paused availability rather than treating it as unpublication or production approval", async () => {
    await destinationAvailability("app", "paused");
    await destinationAvailability("version", "paused");
    const history = await immutable();
    const before = (await pool.query("SELECT document FROM studio_applications WHERE id=$1", [m.destination.applicationId])).rows;
    await service.transfer(m, await admission());
    expect((await pool.query("SELECT document FROM studio_applications WHERE id=$1", [m.destination.applicationId])).rows).toEqual(before);
    expect(await immutable()).toEqual(history);
  });
  it.each(["appSlot", "appId"] as const)("rejects a new %s mapping incompatible with retained transfers", async field => {
    const context = await admission(), value = {...m, [field]: field === "appSlot" ? "another-approved-slot" : "999"};
    context.destinationIngress![field] = value[field];
    await atomicDenial("META_NUMBER_TRANSFER_CONFIGURATION_CONFLICT", value, context);
  });
  it.each(["missing-current", "source-account", "changed-revision", "omitted-retained"] as const)(
    "rejects a prepared destination ingress that cannot retain every route: %s", async change => {
      const context = await admission(), destination = context.destinationIngress!;
      if (change === "missing-current") destination.accounts = destination.accounts.filter(account => account.phoneNumberId !== m.destination.phoneNumberId);
      if (change === "source-account") destination.accounts[destination.accounts.length - 1] = m.source;
      if (change === "changed-revision") destination.accounts[destination.accounts.length - 1] = {...m.destination, revision: m.destination.revision + 1};
      if (change === "omitted-retained") destination.accounts.shift();
      await atomicDenial("META_NUMBER_TRANSFER_CONFIGURATION_CONFLICT", m, context);
    },
  );
  it.each(["dropped", "changed", "preserved"] as const)(
    "preserves the unrelated approved static source number before fencing: %s", async change => {
      const selected = structuredClone(m);
      await zeroHistorySource();
      const unrelated = structuredClone(m.source);
      m = selected;
      const context = await admission();
      context.sourceIngress!.accounts.push(unrelated);
      if (change !== "dropped")
        context.destinationIngress!.accounts.push(change === "changed" ? {...unrelated, connectionId: id()} : unrelated);
      expect(context.sourceIngress!.accounts).toHaveLength(2);
      if (change !== "preserved") {
        await atomicDenial("META_NUMBER_TRANSFER_CONFIGURATION_CONFLICT", m, context);
      } else {
        const before = await immutable();
        await service.transfer(m, context);
        expect(await immutable()).toEqual(before);
        expect(context.destinationIngress!.accounts.find(account => account.phoneNumberId === unrelated.phoneNumberId)).toEqual(unrelated);
      }
    },
  );
  it("applies current and retained transfer replacements without changing the original approved source mappings", async () => {
    const retained = structuredClone(m);
    await service.transfer(m, await admission());
    const before = (await pool.query("SELECT * FROM servinexa_meta_number_transfers WHERE phone_number_id=$1",
      [retained.source.phoneNumberId])).rows;
    await zeroHistorySource();
    const context = await admission();
    context.sourceIngress!.accounts.push(retained.source);
    const original = structuredClone(context.sourceIngress);
    expect(context.destinationIngress!.accounts).toContainEqual(retained.destination);
    await service.transfer(m, context);
    expect(context.sourceIngress).toEqual(original);
    expect((await pool.query("SELECT * FROM servinexa_meta_number_transfers WHERE phone_number_id=$1",
      [retained.source.phoneNumberId])).rows).toEqual(before);
  });
  it.each(["missing", "destination-as-source", "duplicate-phone", "connection", "revision", "slot", "app-id", "application", "tenant"] as const)(
    "rejects zero-history establishment without the exact independent source ingress proof: %s", async change => {
      await zeroHistorySource();
      const context = await admission(), source = context.sourceIngress!;
      if (change === "missing") delete context.sourceIngress;
      if (change === "destination-as-source") source.accounts = [m.destination];
      if (change === "duplicate-phone") source.accounts = [m.source, m.destination];
      if (change === "connection") source.accounts = [{...m.source, connectionId: id()}];
      if (change === "revision") source.accounts = [{...m.source, revision: m.source.revision + 1}];
      if (change === "slot") source.appSlot = "another-approved-slot";
      if (change === "app-id") source.appId = "999";
      if (change === "application") source.accounts = [{...m.source, applicationId: id()}];
      if (change === "tenant") source.accounts = [{...m.source, tenantId: "another-owned-tenant"}];
      await atomicDenial("META_NUMBER_TRANSFER_SOURCE_NOT_CONFIGURED", m, context);
    },
  );
  it("establishes zero-history source ownership and zero budgets atomically without inventing inbox history", async () => {
    await zeroHistorySource();
    const before = await immutable();
    expect((await pool.query("SELECT 1 FROM servinexa_meta_webhook_budgets WHERE connection_id=$1",
      [m.source.connectionId])).rows).toEqual([]);
    await expect(pool.query(`INSERT INTO servinexa_meta_webhook_inbox
      VALUES($1,$2,$3,$4,$5,$6,$6,'message','pending',900,'owned-not-admitted')`,
    [m.appSlot, ...accountScope(), eventKey, "d".repeat(64)])).rejects.toThrow("foreign key");
    const result = await service.transfer(m, await admission());
    expect(result.headroom).toEqual({events: 10000, bytes: 67108864});
    expect((await pool.query(`SELECT connection_id,events,bytes FROM servinexa_meta_webhook_budgets
      WHERE connection_id=ANY($1::text[]) ORDER BY connection_id`,
    [[m.source.connectionId, m.destination.connectionId]])).rows).toEqual(
      [m.source.connectionId, m.destination.connectionId].sort().map(connection_id => ({connection_id, events: 0, bytes: "0"})),
    );
    expect((await pool.query(`SELECT tenant_id,application_id,connection_id FROM servinexa_meta_webhook_routes
      WHERE app_id=$1 AND waba_id=$2 AND phone_number_id=$3`,
    [m.appId, m.source.wabaId, m.source.phoneNumberId])).rows).toEqual([sourceOwner()]);
    const after = await immutable();
    for (const table of Object.keys(before).filter(table =>
      !["servinexa_meta_webhook_accounts", "servinexa_meta_webhook_routes"].includes(table)))
      expect(after[table]).toEqual(before[table]);
    expect((after.servinexa_meta_webhook_accounts as {waba_id: string}[]).filter(row => row.waba_id !== m.source.wabaId))
      .toEqual(before.servinexa_meta_webhook_accounts);
    expect((after.servinexa_meta_webhook_routes as {phone_number_id: string}[]).filter(row => row.phone_number_id !== m.source.phoneNumberId))
      .toEqual(before.servinexa_meta_webhook_routes);
    expect((await service.transfer(m, await admission())).idempotent).toBe(true);
  });
  it("rolls back zero-history account, route and source budget establishment when destination admission fails", async () => {
    await zeroHistorySource();
    await pool.query("INSERT INTO servinexa_meta_webhook_budgets VALUES($1,$2,$3,$4,0,0)",
      [m.appSlot, m.destination.tenantId, m.destination.applicationId, m.destination.connectionId]);
    await atomicDenial("META_NUMBER_TRANSFER_BUDGET_CONFLICT");
  });
  it("does not invent a missing source route when nonzero cumulative history already exists", async () => {
    await zeroHistorySource();
    await pool.query("INSERT INTO servinexa_meta_webhook_budgets VALUES($1,$2,$3,$4,7,1000)", [m.appSlot, ...accountScope()]);
    await atomicDenial("META_NUMBER_TRANSFER_ROUTE_CONFLICT");
  });
  it("rolls back fencing, cancellation, budget and journal writes if the final audit cannot commit", async () => {
    const before = await mutable(), history = await immutable();
    await pool.query(`CREATE FUNCTION owned_meta_transfer_audit_denial() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'owned transaction interruption'; END; $$;
      CREATE TRIGGER owned_meta_transfer_audit_denial BEFORE INSERT ON studio_audit
      FOR EACH ROW EXECUTE FUNCTION owned_meta_transfer_audit_denial()`);
    try {
      await expect(service.transfer(m, await admission())).rejects.toThrow("owned transaction interruption");
      expect(await mutable()).toEqual(before);
      expect(await immutable()).toEqual(history);
    } finally {
      await pool.query(`DROP TRIGGER owned_meta_transfer_audit_denial ON studio_audit;
        DROP FUNCTION owned_meta_transfer_audit_denial()`);
    }
  });
  it("refuses ambiguous provider identities rather than touching another app's work", async () => {
    await pool.query("INSERT INTO servinexa_provider_connections VALUES($1,$2,$3,$4)", [
      m.source.tenantId, m.destination.applicationId, m.source.connectionId,
      {...sourceProvider, application_id: m.destination.applicationId},
    ]);
    await atomicDenial("META_NUMBER_TRANSFER_PROVIDER_SCOPE_CONFLICT");
  });
  it.each(["event-budget", "byte-budget", "destination-budget", "credential", "provider", "publication", "deployment"] as const)(
    "atomically refuses changed %s proofs", async changed => {
      if (changed === "event-budget") m.minimumHeadroom.events = 9994;
      if (changed === "byte-budget") m.minimumHeadroom.bytes = 67107865;
      if (changed === "destination-budget") await pool.query("INSERT INTO servinexa_meta_webhook_budgets VALUES($1,$2,$3,$4,0,0)",
        [m.appSlot, m.destination.tenantId, m.destination.applicationId, m.destination.connectionId]);
      if (changed === "credential") await pool.query("UPDATE servinexa_provider_credentials SET ciphertext=$4 WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3", [
        m.destination.tenantId, m.destination.applicationId, m.destination.connectionId, new ProviderCredentialCipher(key).seal({
          tenant: m.destination.tenantId, application: m.destination.applicationId, connection: m.destination.connectionId,
          environment: "production", slot: "access_token",
        }, "owned-different-token"),
      ]);
      if (changed === "provider") await pool.query("UPDATE servinexa_provider_connections SET document=$4 WHERE tenant_id=$1 AND application_id=$2 AND id=$3",
        [...accountScope(), {...sourceProvider, revision: 3}]);
      if (changed === "publication") m.destinationBinding.fingerprint = "0".repeat(64);
      if (changed === "deployment") m.deployment = "servinexa-demo-another";
      await atomicDenial(
        changed.endsWith("budget") && changed !== "destination-budget" ? "META_NUMBER_TRANSFER_BUDGET_HEADROOM" :
          changed === "destination-budget" ? "META_NUMBER_TRANSFER_BUDGET_CONFLICT" :
          changed === "credential" ? "META_NUMBER_TRANSFER_CREDENTIAL_CHANGED" :
          changed === "provider" ? "META_NUMBER_TRANSFER_PROVIDER_CHANGED" :
          changed === "publication" ? "META_NUMBER_TRANSFER_PUBLICATION_CHANGED" : "META_NUMBER_TRANSFER_DEPLOYMENT_CHANGED",
      );
    },
  );
  it("rejects malformed, cross-tenant, oversized-window and missing-headroom manifests", () => {
    for (const invalid of [
      {...m, extra: true}, {...m, destination: {...m.destination, tenantId: "different"}},
      {...m, destination: {...m.destination, applicationId: m.source.applicationId}},
      {...m, approval: {...m.approval, expiresAt: m.approval.approvedAt + 86401}},
      {...m, minimumHeadroom: {events: 0, bytes: 1}}, {...m, minimumHeadroom: undefined},
    ]) expect(() => metaNumberTransferManifest(invalid)).toThrow();
    expect(metaNumberTransferManifest(m)).toEqual(m);
  });
  it("reports only safe transfer rejection reasons and never unexpected error messages or forged database codes", () => {
    expect(metaNumberTransferRejectionReason(new ControlRejected(409, "META_NUMBER_TRANSFER_WORKER_BUSY")))
      .toBe("META_NUMBER_TRANSFER_WORKER_BUSY");
    for (const error of [
      new Error("owned-sensitive-provider-value"), {code: "META_NUMBER_TRANSFER_WORKER_BUSY"},
      Object.assign(new Error("owned-sensitive-database-value"), {code: "META_NUMBER_TRANSFER_WORKER_BUSY"}),
      new ControlRejected(409, "META_NUMBER_TRANSFER_WORKER_BUSY\nowned-sensitive"),
      new ControlRejected(409, "PROVIDER_owned-sensitive"), null,
    ]) expect(metaNumberTransferRejectionReason(error)).toBe("META_NUMBER_TRANSFER_REJECTED");
  });
  it("rejects stale approvals and changed destination proofs on idempotent retries", async () => {
    await atomicDenial("META_NUMBER_TRANSFER_APPROVAL_EXPIRED", {...m, approval: {...m.approval, approvedAt: 1001}});
    await service.transfer(m, await admission());
    await pool.query("UPDATE servinexa_provider_connections SET document=$4 WHERE tenant_id=$1 AND application_id=$2 AND id=$3",
      [m.destination.tenantId, m.destination.applicationId, m.destination.connectionId, {...destinationProvider, revision: 3}]);
    await atomicDenial("META_NUMBER_TRANSFER_PROVIDER_CHANGED");
  });
  it("keeps ownership permanent, requires the feature and exact destination configuration, and forbids journal mutations", async () => {
    await service.transfer(m, await admission());
    await expect(assertMetaNumberTransfersDisabled(pool)).rejects.toMatchObject({code: "META_NUMBER_TRANSFERS_REQUIRED"});
    const previous = (await pool.query<{manifest: MetaNumberTransferManifest}>(
      "SELECT manifest FROM servinexa_meta_number_transfers WHERE phone_number_id<>$1", [m.source.phoneNumberId],
    )).rows.map(row => row.manifest.destination);
    const config = {...metaWebhookFixture(), appSlot: m.appSlot, appId: m.appId, accounts: [...previous, m.destination]};
    now = 50000;
    await service.verifyConfiguration(config);
    await expect(service.verifyConfiguration({...config, accounts: [...previous, m.source]})).rejects.toMatchObject({code: "META_NUMBER_TRANSFER_CONFIGURATION_CONFLICT"});
    await expect(service.verifyConfiguration({...config, appSlot: "wrong"})).rejects.toMatchObject({code: "META_NUMBER_TRANSFER_CONFIGURATION_CONFLICT"});
    await expect(service.verifyConfiguration({...config, accounts: [...previous, {...m.destination, revision: 1}]})).rejects.toMatchObject({code: "META_NUMBER_TRANSFER_CONFIGURATION_CONFLICT"});
    await expect(pool.query("UPDATE servinexa_meta_number_transfers SET app_slot='changed' WHERE phone_number_id=$1", [m.source.phoneNumberId])).rejects.toThrow("immutable");
    await expect(pool.query("DELETE FROM servinexa_meta_number_transfer_metadata")).rejects.toThrow("immutable");
    const client = await pool.connect();
    try {
      await expect(service.route(client, asset(), destinationOwner())).rejects.toMatchObject({code: "META_NUMBER_TRANSFER_ROUTE_CONFLICT"});
      expect(await service.route(client, {...asset(), phoneNumberId: "999999"}, sourceOwner())).toEqual({owner: sourceOwner()});
    } finally { client.release(); }
  });
  it("refuses startup when a transferred destination is omitted, even with an unrelated configured account", async () => {
    await service.transfer(m, await admission());
    const previous = (await pool.query<{manifest: MetaNumberTransferManifest}>(
      "SELECT manifest FROM servinexa_meta_number_transfers WHERE phone_number_id<>$1", [m.source.phoneNumberId],
    )).rows.map(row => row.manifest.destination);
    const config = {...metaWebhookFixture(), appSlot: m.appSlot, appId: m.appId};
    await expect(service.verifyConfiguration({...config, accounts: previous}))
      .rejects.toMatchObject({code: "META_NUMBER_TRANSFER_CONFIGURATION_CONFLICT"});
    await expect(service.verifyConfiguration({
      ...config, accounts: [...previous, {...m.destination, phoneNumberId: "999999"}],
    })).rejects.toMatchObject({code: "META_NUMBER_TRANSFER_CONFIGURATION_CONFLICT"});
  });
  it("refuses startup with an empty static account list when the journal contains a transfer", async () => {
    await service.transfer(m, await admission());
    await expect(service.verifyConfiguration({
      ...metaWebhookFixture(), appSlot: m.appSlot, appId: m.appId, accounts: [],
    })).rejects.toMatchObject({code: "META_NUMBER_TRANSFER_CONFIGURATION_CONFLICT"});
  });
  it("allows normal destination renewal and credential rotation while ingress rejects stale live revisions", async () => {
    await service.transfer(m, await admission());
    const journal = (await pool.query(
      "SELECT * FROM servinexa_meta_number_transfers WHERE phone_number_id=$1", [m.source.phoneNumberId],
    )).rows;
    const fenced = await provider();
    now = 1100;
    const renewed = {...m.destination, revision: m.destination.revision + 1};
    await pool.query("UPDATE servinexa_provider_connections SET document=$4 WHERE tenant_id=$1 AND application_id=$2 AND id=$3", [
      renewed.tenantId, renewed.applicationId, renewed.connectionId,
      {...destinationProvider, revision: renewed.revision, provider_reference: "owned-renewed-approval",
        expires_at: 20000, changed_at: now, changed_by: "owned-developer"},
    ]);
    await pool.query("UPDATE servinexa_provider_credentials SET ciphertext=$4 WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3", [
      renewed.tenantId, renewed.applicationId, renewed.connectionId, new ProviderCredentialCipher(key).seal({
        tenant: renewed.tenantId, application: renewed.applicationId, connection: renewed.connectionId,
        environment: "production", slot: "access_token",
      }, "owned-legitimately-rotated-token"),
    ]);
    const previous = (await pool.query<{manifest: MetaNumberTransferManifest}>(
      "SELECT manifest FROM servinexa_meta_number_transfers WHERE phone_number_id<>$1", [m.source.phoneNumberId],
    )).rows.map(row => row.manifest.destination);
    const config = {...metaWebhookFixture(), appSlot: m.appSlot, appId: m.appId, accounts: [...previous, renewed]};
    await service.verifyConfiguration(config);
    const body = metaWebhookBody([renewed], {id: "wamid.owned-after-renewal"});
    await new PostgresMetaWebhookIngress(pool, config, key, () => now, undefined, undefined, undefined, service)
      .receive(metaWebhookSignature(config, body), body);
    expect((await pool.query(
      "SELECT count(*)::int count FROM servinexa_meta_webhook_inbox WHERE connection_id=$1", [renewed.connectionId],
    )).rows[0].count).toBe(1);
    const stale = {...config, accounts: [...previous, m.destination]};
    await expect(new PostgresMetaWebhookIngress(pool, stale, key, () => now, undefined, undefined, undefined, service)
      .receive(metaWebhookSignature(stale, body), body)).rejects.toMatchObject({code: "META_ACCOUNT_DENIED"});
    await atomicDenial("META_NUMBER_TRANSFER_PROVIDER_CHANGED");
    expect(await provider()).toEqual(fenced);
    expect((await pool.query(
      "SELECT * FROM servinexa_meta_number_transfers WHERE phone_number_id=$1", [m.source.phoneNumberId],
    )).rows).toEqual(journal);
  });
  it("denies cached stock authority after transfer wins the reservation lock without leaving unknown source work", async () => {
    const entered = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>();
    const port: MetaStockPort = {
      update: vi.fn(async () => ({state: "unknown" as const})),
      observe: vi.fn(async () => "in stock"),
    };
    const configuration = stockConfiguration();
    const commerce = new MetaCommerce(pool, configuration, key, async () => {}, () => now, undefined, undefined, {
      run: async (_scope, work) => {
        await new PostgresProviderSecrets(pool, key, () => now).resolve({
          tenant: m.source.tenantId, application: m.source.applicationId, connection: m.source.connectionId,
          environment: "production", revision: m.source.revision,
        }, "access_token", {provider: "meta_cloud", assets: sourceProvider.assets, requiredSlots: ["access_token"]});
        entered.resolve();
        await resume.promise;
        return work("12345", port);
      },
    });
    const stock = commerce.availability({
      actor_id: "owned-developer", tenant_id: m.source.tenantId, role: "admin",
      development: false, production_allowed: false, session_expires_at: 2000,
    }, m.source.applicationId, m.source.connectionId, "67890", {
      request_id: id(), expected_revision: 0, retailer_id: "owned-product",
      expected_availability: "in stock", availability: "out of stock", confirmProviderCalls: true,
    }).then(result => ({result, error: undefined}), error => ({result: undefined, error}));
    await Promise.race([entered.promise, stock.then(outcome => {
      throw outcome.error ?? new Error("Owned stock reservation completed before its credential checkpoint");
    })]);
    const blocker = await pool.connect();
    await blocker.query("BEGIN");
    await blocker.query(`SELECT 1 FROM servinexa_provider_connections
      WHERE tenant_id=$1 AND application_id=$2 AND id=$3 FOR SHARE`, accountScope());
    const cutover = service.transfer(m, await admission())
      .then(result => ({result, error: undefined}), error => ({result: undefined, error}));
    try {
      await waitForLock("FOR UPDATE OF p,a");
      resume.resolve();
      await waitForLock("hashtextextended($1,770630)");
      await blocker.query("COMMIT");
      expect((await cutover).error).toBeUndefined();
      const after = await mutable(), history = await immutable();
      expect((await stock).error).toMatchObject({code: "NOT_FOUND"});
      expect(port.update).not.toHaveBeenCalled();
      expect(await mutable()).toEqual(after);
      expect(await immutable()).toEqual(history);
      expect((await pool.query("SELECT 1 FROM servinexa_meta_stock_operations WHERE connection_id=$1",
        [m.source.connectionId])).rows).toEqual([]);
    } finally {
      resume.resolve();
      await blocker.query("ROLLBACK"); blocker.release();
      await Promise.all([stock, cutover]);
    }
  });
  it("blocks cutover on unknown settings work committed under the settings reservation lock", async () => {
    const reservation = await pool.connect();
    const operation = id(), phone = m.source.phoneNumberId;
    await reservation.query("BEGIN");
    await reservation.query("SELECT pg_advisory_xact_lock(hashtextextended($1,770631))",
      [canonicalJson(accountScope())]);
    await reservation.query(`INSERT INTO servinexa_meta_settings_heads
      (tenant_id,application_id,connection_id,phone_number_id,revision,payload) VALUES($1,$2,$3,$4,1,$5)`,
    [...accountScope(), phone, new MetaProtection(key).seal("meta.commerce.settings.v1:" +
      canonicalJson([...accountScope(), phone]), {
      revision: 1, context: {phone_number_id: phone, provider_revision: m.source.revision},
      read_required: true, update: {operation_id: operation, state: "unknown", is_cart_enabled: false},
    })]);
    await reservation.query(`INSERT INTO servinexa_meta_settings_operations
      (tenant_id,application_id,connection_id,phone_number_id,operation_id,request_digest,state,actor_id,created_at)
      VALUES($1,$2,$3,$4,$5,$6,'unknown','owned-developer',$7)`,
    [...accountScope(), phone, operation, "a".repeat(64), now]);
    const cutover = service.transfer(m, await admission())
      .then(result => ({result, error: undefined}), error => ({result: undefined, error}));
    try {
      await waitForLock("hashtextextended($1,770631)");
      await reservation.query("COMMIT");
      expect((await cutover).error).toMatchObject({code: "META_NUMBER_TRANSFER_UNRESOLVED_WORK"});
      expect((await pool.query("SELECT state FROM servinexa_meta_settings_operations WHERE operation_id=$1",
        [operation])).rows).toEqual([{state: "unknown"}]);
      expect((await pool.query("SELECT 1 FROM servinexa_meta_number_transfers WHERE phone_number_id=$1", [phone])).rows).toEqual([]);
    } finally {
      await reservation.query("ROLLBACK"); reservation.release();
      await cutover;
    }
  });
  it("refuses unsupported retained settings observations and incomplete settings schemas at cutover", async () => {
    const configuration = stockConfiguration(), configured = configuration.connections[0]!;
    const commerce = new MetaCommerce(pool, configuration, key, async () => {}, () => now,
      undefined, undefined, undefined, {
        run: (_scope, work) => work(configured.phone_number_id, {
          read: async () => ({is_cart_enabled: true, is_catalog_visible: true}),
          update: async () => "accepted",
        }),
      });
    await pool.query("ALTER TABLE servinexa_meta_settings_commands RENAME TO owned_hidden_settings_commands");
    try { await atomicDenial("META_NUMBER_TRANSFER_OPTIONAL_STATE_UNSUPPORTED"); }
    finally { await pool.query("ALTER TABLE owned_hidden_settings_commands RENAME TO servinexa_meta_settings_commands"); }
    await commerce.settings({
      actor_id: "owned-developer", tenant_id: m.source.tenantId, role: "admin",
      development: false, production_allowed: false, session_expires_at: 2000,
    }, m.source.applicationId, m.source.connectionId, {confirmProviderCalls: true}, true);
    await atomicDenial("META_NUMBER_TRANSFER_OPTIONAL_STATE_UNSUPPORTED");
  });
  it.each(["transferred", "different"] as const)("scopes retired-source stock and settings fencing to the transferred phone: %s", async kind => {
    await service.transfer(m, await admission());
    const configuration = stockConfiguration(), configured = configuration.connections[0]!;
    const approved: ProviderConnection = {
      ...await provider(), provider_approved: true, expires_at: 10000, revision: m.source.revision + 2,
      assets: {...sourceProvider.assets, phone_number_id: kind === "transferred" ? m.source.phoneNumberId : "999999999"},
    };
    await pool.query("UPDATE servinexa_provider_connections SET document=$4 WHERE tenant_id=$1 AND application_id=$2 AND id=$3",
      [...accountScope(), approved]);
    configured.provider_revision = approved.revision;
    configured.phone_number_id = approved.assets.phone_number_id!;
    const update = vi.fn(async () => ({state: "accepted" as const}));
    const commerce = new MetaCommerce(pool, configuration, key, async () => {}, () => now, undefined, undefined, {
      run: (_scope, work) => work("12345", {update, observe: async () => "in stock"}),
    });
    const journal = (await pool.query("SELECT * FROM servinexa_meta_number_transfers ORDER BY phone_number_id")).rows;
    const result = commerce.availability({
      actor_id: "owned-developer", tenant_id: m.source.tenantId, role: "admin",
      development: false, production_allowed: false, session_expires_at: 2000,
    }, m.source.applicationId, m.source.connectionId, "67890", {
      request_id: id(), expected_revision: 0, retailer_id: "owned-product",
      expected_availability: "in stock", availability: "out of stock", confirmProviderCalls: true,
    });
    if (kind === "transferred") {
      await expect(result).rejects.toMatchObject({code: "PROVIDER_RUNTIME_SCOPE_DENIED"});
      expect(update).not.toHaveBeenCalled();
      expect((await pool.query("SELECT 1 FROM servinexa_meta_stock_operations WHERE connection_id=$1",
        [m.source.connectionId])).rows).toEqual([]);
    } else {
      expect(await result).toMatchObject({state: "accepted"});
      expect(update).toHaveBeenCalledOnce();
    }
    configured.commerce!.manage_settings = true;
    const readSettings = vi.fn(async () => ({is_cart_enabled: true, is_catalog_visible: true}));
    const updateSettings = vi.fn(async () => "accepted" as const);
    const settings = new MetaCommerce(pool, configuration, key, async () => {}, () => now,
      undefined, undefined, undefined, {
        run: (_scope, work) => work(configured.phone_number_id, {read: readSettings, update: updateSettings}),
      });
    const identity = {
      actor_id: "owned-developer", tenant_id: m.source.tenantId, role: "admin" as const,
      development: false, production_allowed: false, session_expires_at: 2000,
    };
    const read = () => settings.settings(identity, m.source.applicationId, m.source.connectionId,
      {confirmProviderCalls: true}, true);
    const change = (revision: number) => settings.settings(identity, m.source.applicationId, m.source.connectionId,
      {request_id: id(), expected_revision: revision,
        context: {phone_number_id: configured.phone_number_id, provider_revision: configured.provider_revision},
        is_cart_enabled: false, confirmProviderCalls: true});
    if (kind === "transferred") {
      await expect(read()).rejects.toMatchObject({code: "PROVIDER_RUNTIME_SCOPE_DENIED"});
      await expect(change(0)).rejects.toMatchObject({code: "PROVIDER_RUNTIME_SCOPE_DENIED"});
      expect(readSettings).not.toHaveBeenCalled();
      expect(updateSettings).not.toHaveBeenCalled();
    } else {
      const observed = await read();
      expect(await change(observed.revision)).toMatchObject({update: {state: "accepted"}});
      expect(readSettings).toHaveBeenCalledOnce();
      expect(updateSettings).toHaveBeenCalledOnce();
    }
    expect((await pool.query("SELECT * FROM servinexa_meta_number_transfers ORDER BY phone_number_id")).rows).toEqual(journal);
  });
  it("admits the hundredth retained route but atomically refuses a hundred-and-first phone", async () => {
    let count = (await pool.query("SELECT count(*)::integer count FROM servinexa_meta_number_transfers")).rows[0].count as number;
    while (count < 100) {
      sequence++;
      await zeroHistorySource();
      await service.transfer(m, await admission());
      count++;
    }
    expect((await pool.query("SELECT count(*)::integer count FROM servinexa_meta_number_transfers")).rows[0].count).toBe(100);
    const context = await admission();
    expect(context.destinationIngress!.accounts).toHaveLength(100);
    await service.verifyConfiguration({...metaWebhookFixture(), ...context.destinationIngress!});
    sequence++;
    await zeroHistorySource();
    const overflow = await admission();
    overflow.destinationIngress!.accounts.shift();
    expect(overflow.destinationIngress!.accounts).toHaveLength(100);
    await atomicDenial("META_NUMBER_TRANSFER_ACCOUNT_LIMIT", m, overflow);
  });
});
