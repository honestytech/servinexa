import { createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { installManagedConnectionReads } from "../control/managed-connection-schema.js";
import type { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { canonicalJson, parseJson } from "@servinexa/contracts";
import type { CanonicalChannels, ChannelPublication } from "../../apps/api/src/application/channels.js";
import type { ProductionService } from "../../apps/api/src/application/production.js";
import type { MetaWorkflowConnection } from "../../apps/api/src/config/meta-workflow.js";
import { PostgresNativeWhatsAppStore, provisionNativeWhatsAppSchema } from "../../apps/api/src/infrastructure/native-whatsapp-store.js";
import { PostgresMetaWebhookIngress, provisionMetaWebhookSchema } from "../../apps/api/src/infrastructure/meta-webhook-ingress.js";
import { provisionMetaWorkflowSchema } from "../../apps/api/src/infrastructure/meta-workflow-schema.js";
import { MetaWorkflowWorker } from "../../apps/api/src/infrastructure/meta-workflow-worker.js";
import type { MetaWorkflowRuntime } from "../../apps/api/src/infrastructure/meta-workflow-runtime.js";
import { MetaProtection } from "../../apps/api/src/infrastructure/meta-graph.js";
import { TransientInputProtection, type TransientInputEnvelope } from "../../apps/api/src/infrastructure/transient-input-protection.js";
import { metaWebhookBody, metaWebhookFixture, metaWebhookSignature } from "../fixtures/meta-webhook.js";
import { createOwnedRetentionCluster, createOwnedRetentionPool, type OwnedRetentionCluster } from "./owned-retention-cluster.js";

const id = () => randomBytes(16).toString("hex");
const identify = (purpose: string, value: string) => createHash("sha256").update(purpose + value).digest("hex").slice(0, 32);
const invitation = "owned-synthetic-invitation-never-retained";
const key = randomBytes(32);
function outerNative(purpose: string, payload: string, protocol: "twilio" | "meta" = "twilio") {
  const bytes = Buffer.from(payload, "base64");
  const context = protocol === "meta" ? "servinexa.meta-workflow.v1" : "servinexa.native-whatsapp.v1";
  const cipher = createDecipheriv("aes-256-gcm", Buffer.from(hkdfSync("sha256", key, "", context, 32)), bytes.subarray(0, 12));
  cipher.setAAD(Buffer.from(purpose + ":payload"));
  cipher.setAuthTag(bytes.subarray(12, 28));
  return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString()) as TransientInputEnvelope;
}

describe("owned PostgreSQL non-retaining native transport snapshots", () => {
  let cluster: OwnedRetentionCluster, owned: ReturnType<typeof createOwnedRetentionPool>, pool: Pool;
  let time: number, transient: TransientInputProtection;
  let source: Parameters<PostgresNativeWhatsAppStore["claim"]>[0];
  beforeAll(async () => {
    cluster = await createOwnedRetentionCluster();
    owned = createOwnedRetentionPool({ connectionString: cluster.databaseUrl, max: 5 });
    pool = owned.pool;
    for (const file of [
      "demo/0000_baseline.sql", "0001_control_plane.sql", "0002_canonical_ussd.sql",
      "0003_omnichannel.sql", "providers/0001_onboarding.sql",
    ]) await pool.query(readFileSync("apps/api/migrations/" + file, "utf8"));
    await installManagedConnectionReads(pool);
    await provisionNativeWhatsAppSchema(pool, "native-twilio-whatsapp-additive-v1");
    await provisionMetaWebhookSchema(pool, key, "meta-webhook-ingress-additive-v1");
    await provisionMetaWorkflowSchema(pool, key, "meta-studio-workflow-additive-v1");
  });
  afterAll(async () => {
    await owned?.close();
    cluster?.close();
  });
  beforeEach(() => {
    time = 1000.25;
    transient = new TransientInputProtection();
    const message = "SM" + id();
    source = {
      tenant: id(), protectedInputs: true, connection: id(), peer: randomBytes(32).toString("hex"),
      message, scope: "a".repeat(64), request: "b".repeat(64), binding: id(), version: id(),
      identify, prepare: () => ({
        message, phone: "+15550000123", locale: "en", sequence: 0, sent_at: time,
        input: { type: "text", text: invitation },
      }),
    };
  });
  afterEach(() => {
    transient.retire(source.connection + ":" + source.message);
    vi.restoreAllMocks();
  });
  const store = () => new PostgresNativeWhatsAppStore(pool, key, () => time, "twilio", transient);
  const snapshot = async () => (await pool.query<{ payload: string }>(
    "SELECT payload FROM native_whatsapp_events WHERE connection_id=$1 AND message_id=$2",
    [source.connection, source.message],
  )).rows[0]!.payload;
  it("retires completed input generations even in old encrypted snapshots while preserving response replay", async () => {
    const service = store(), pending = await service.claim(source);
    if ("response" in pending) throw new Error("Claim expected");
    const old = await snapshot(), purpose = source.connection + ":" + source.message;
    const inner = outerNative(purpose, old);
    expect(JSON.stringify(inner)).not.toContain(invitation);
    expect(transient.open(purpose, inner)).toContain(invitation);
    await service.complete(source.connection, source.message, pending.claim, "<Response/>");
    expect(await service.claim(source)).toEqual({ response: "<Response/>" });
    expect(() => transient.open(purpose, inner)).toThrow("TRANSIENT_INPUT_UNAVAILABLE");
    await pool.query(
      "UPDATE native_whatsapp_events SET response=NULL,payload=$3,lease_until=0 WHERE connection_id=$1 AND message_id=$2",
      [source.connection, source.message, old],
    );
    await expect(service.claim(source)).rejects.toMatchObject({ code: "TRANSIENT_INPUT_UNAVAILABLE" });
  });
  it.each(["release", "rejection", "uncertain release"] as const)("retires snapshots on %s without removing durable claim fences", async (failure) => {
    const service = store(), pending = await service.claim(source);
    if ("response" in pending) throw new Error("Claim expected");
    const purpose = source.connection + ":" + source.message, inner = outerNative(purpose, await snapshot());
    if (failure === "rejection")
      await expect(service.complete(source.connection, source.message, pending.claim, "safe", async () => {
        throw new Error("synthetic execution rejection");
      })).rejects.toThrow("synthetic execution rejection");
    else {
      if (failure === "uncertain release")
        vi.spyOn(pool, "connect").mockRejectedValueOnce(new Error("synthetic unknown database outcome"));
      const release = service.release(source.connection, source.message, pending.claim);
      if (failure === "uncertain release") await expect(release).rejects.toThrow("synthetic unknown database outcome");
      else await release;
    }
    expect(() => transient.open(purpose, inner)).toThrow("TRANSIENT_INPUT_UNAVAILABLE");
    time += 121;
    await expect(service.claim(source)).rejects.toMatchObject({
      code: failure === "release" ? "NATIVE_WHATSAPP_REPLAY_CONFLICT" : "TRANSIENT_INPUT_UNAVAILABLE",
    });
    const row = (await pool.query(
      "SELECT claim,response FROM native_whatsapp_events WHERE connection_id=$1 AND message_id=$2",
      [source.connection, source.message],
    )).rows[0];
    expect(row.claim).not.toBe(pending.claim);
    expect(row.response).toEqual(expect.any(String));
  });
  it("abandons a protected Twilio failure atomically so a fresh MessageSid can proceed without redispatching an uncertain write", async () => {
    const service = store(), pending = await service.claim(source);
    if ("response" in pending) throw new Error("Claim expected");
    const write = vi.fn(async () => { throw new Error("synthetic unknown business outcome"); });
    await expect(write()).rejects.toThrow("synthetic unknown business outcome");
    await service.release(source.connection, source.message, pending.claim);
    const peer = (await pool.query(
      "SELECT pending_message FROM native_whatsapp_peers WHERE connection_id=$1 AND peer_hash=$2",
      [source.connection, source.peer],
    )).rows[0];
    expect(peer.pending_message).toBeNull();
    await expect(service.claim(source)).rejects.toMatchObject({ code: "NATIVE_WHATSAPP_REPLAY_CONFLICT" });
    const message = "SM" + id();
    const next = await service.claim({
      ...source, message, prepare: (session) => ({ ...source.prepare(session), message }),
    });
    if ("response" in next) throw new Error("Fresh claim expected");
    expect(next.payload.message).toBe(message);
    expect(write).toHaveBeenCalledOnce();
    await service.complete(source.connection, message, next.claim, "<Response/>");
    await expect(service.claim(source)).rejects.toMatchObject({ code: "NATIVE_WHATSAPP_REPLAY_CONFLICT" });
  });
  it("fails closed on protected restart but recovers ordinary preparation unchanged", async () => {
    const service = store(), first = await service.claim(source);
    if ("response" in first) throw new Error("Claim expected");
    await expect(service.claim({ ...source, request: "c".repeat(64) }))
      .rejects.toMatchObject({ code: "NATIVE_WHATSAPP_REPLAY_CONFLICT" });
    time += 121;
    const rebuilt = new PostgresNativeWhatsAppStore(pool, key, () => time);
    await expect(rebuilt.claim(source)).rejects.toMatchObject({ code: "TRANSIENT_INPUT_UNAVAILABLE" });
    transient.retire(source.connection + ":" + source.message);
    source = { ...source, connection: id(), message: "SM" + id(), protectedInputs: false };
    const ordinary = await service.claim(source);
    if ("response" in ordinary) throw new Error("Claim expected");
    time += 121;
    const recovered = await rebuilt.claim({ ...source, prepare: () => { throw new Error("Must replay original input"); } });
    expect(recovered).toHaveProperty("payload", ordinary.payload);
  });
  it.each([
    ["unstarted", "redelivery"], ["unstarted", "fresh SID"],
    ["claimed", "redelivery"], ["claimed", "fresh SID"],
    ["unknown", "redelivery"], ["unknown", "fresh SID"],
  ] as const)("reconciles a lost protected claim after restart without consuming input (%s, %s)", async (status, arrival) => {
    const fixture = await metaFixture();
    source = {
      ...source, tenant: fixture.item.tenant_id, connection: fixture.item.provider_connection_id,
      binding: fixture.item.binding_id, version: fixture.item.version_id,
    };
    const pending = await store().claim(source);
    if ("response" in pending) throw new Error("Claim expected");
    const originalPeer = (await pool.query(
      "SELECT session_id,conversation_id FROM native_whatsapp_peers WHERE connection_id=$1 AND peer_hash=$2",
      [source.connection, source.peer],
    )).rows[0];
    const runtimeId = "native.whatsapp." + originalPeer.session_id;
    if (status !== "unstarted") {
      await pool.query("INSERT INTO connect_bindings VALUES($1,$2,$3)", [
        source.binding, fixture.item.application_id, JSON.stringify({ id: source.binding, account_id: source.connection }),
      ]);
      await pool.query("INSERT INTO connect_channel_sessions VALUES($1,$2,$3,$4,$5)", [
        originalPeer.session_id, source.binding, fixture.item.application_id, source.tenant,
        JSON.stringify({
          id: originalPeer.session_id, tenant_id: source.tenant, application_id: fixture.item.application_id,
          channel: "whatsapp", owner: pending.payload.owner, binding: { id: source.binding, account_id: source.connection },
          version: { id: source.version }, simulation: { id: originalPeer.session_id }, last_sequence: -1,
          prepared: { revision: 0, message_id: source.message, digest: source.request, sequence: 0, private_input: true },
        }),
      ]);
      await pool.query(
        `INSERT INTO runtime_conversations
         (id,tenant_id,actor_id,execution_id,definition,definition_digest,capabilities,state,revision,created_at,updated_at)
         VALUES($1,$2,'owned-fixture',$3,'{}',$4,'[]','{}',0,$5,$5)`,
        [runtimeId, source.tenant, id(), "d".repeat(64), time],
      );
      await pool.query(
        `INSERT INTO runtime_invocations
         (id,tenant_id,conversation_id,idempotency_key,request,request_digest,status,attempts,receipts,created_at,updated_at,dispatch_started_at)
         VALUES($1,$2,$3,$4,'{}',$5,$6,1,'[]',$7,$7,$7)`,
        [id(), source.tenant, runtimeId, id(), "e".repeat(64), status, time],
      );
    }
    const invocations = (await pool.query(
      "SELECT * FROM runtime_invocations WHERE conversation_id=$1", [runtimeId],
    )).rows;
    transient.retire(source.connection + ":" + source.message);
    const rebuilt = new PostgresNativeWhatsAppStore(pool, key, () => time);
    const message = arrival === "redelivery" ? source.message : "SM" + id();
    const prepare = vi.fn(source.prepare);
    const incoming = {
      ...source, message, prepare, request: arrival === "redelivery" ? source.request : "c".repeat(64),
    };
    await expect(rebuilt.claim(incoming)).rejects.toMatchObject({ code: "NATIVE_WHATSAPP_BUSY" });
    expect((await pool.query(
      "SELECT claim,response FROM native_whatsapp_events WHERE connection_id=$1 AND message_id=$2",
      [source.connection, source.message],
    )).rows[0]).toMatchObject({ claim: pending.claim, response: null });
    time += 121;
    await expect(rebuilt.claim(incoming)).rejects.toMatchObject({
      code: status === "unstarted" ? "TRANSIENT_INPUT_UNAVAILABLE" : "NATIVE_WHATSAPP_RECOVERY_REQUIRED",
    });
    expect(prepare).not.toHaveBeenCalled();
    if (arrival === "fresh SID") expect((await pool.query(
      "SELECT 1 FROM native_whatsapp_events WHERE connection_id=$1 AND message_id=$2",
      [source.connection, message],
    )).rowCount).toBe(0);
    const peer = (await pool.query(
      "SELECT pending_message,conversation_id FROM native_whatsapp_peers WHERE connection_id=$1 AND peer_hash=$2",
      [source.connection, source.peer],
    )).rows[0];
    if (status === "unstarted") {
      expect(peer.pending_message).toBeNull();
      expect(peer.conversation_id).not.toBe(originalPeer.conversation_id);
      const next = "SM" + id();
      const fresh = await rebuilt.claim({
        ...source, message: next,
        prepare: (session) => {
          expect(session).toBeUndefined();
          return { ...source.prepare(session), message: next };
        },
      });
      if ("response" in fresh) throw new Error("Fresh claim expected");
      expect(fresh.payload.conversation).not.toBe(pending.payload.conversation);
      await rebuilt.complete(source.connection, next, fresh.claim, "<Response/>");
      await expect(rebuilt.claim(source)).rejects.toMatchObject({ code: "NATIVE_WHATSAPP_REPLAY_CONFLICT" });
    } else {
      expect(peer).toMatchObject({ pending_message: source.message, conversation_id: originalPeer.conversation_id });
      await expect(rebuilt.claim({ ...incoming, message: "SM" + id() }))
        .rejects.toMatchObject({ code: "NATIVE_WHATSAPP_RECOVERY_REQUIRED" });
    }
    expect((await pool.query(
      "SELECT * FROM runtime_invocations WHERE conversation_id=$1", [runtimeId],
    )).rows).toEqual(invocations);
  });
  it("does not let stale claims retire the current protected generation", async () => {
    const service = store(), first = await service.claim(source);
    if ("response" in first) throw new Error("Claim expected");
    time += 121;
    const next = await service.claim(source);
    if ("response" in next) throw new Error("Claim expected");
    await expect(service.complete(source.connection, source.message, first.claim, "stale"))
      .rejects.toMatchObject({ code: "NATIVE_WHATSAPP_LEASE_LOST" });
    await service.release(source.connection, source.message, first.claim);
    expect(transient.open(source.connection + ":" + source.message,
      outerNative(source.connection + ":" + source.message, await snapshot()))).toContain(invitation);
    await service.release(source.connection, source.message, next.claim);
  });
  it("retires an old Meta preparation snapshot on cancellation while retaining its durable replay fence", async () => {
    const message = randomBytes(32).toString("hex");
    const input = {
      ...source, message,
      prepare: () => ({
        message, phone: "+15550000123", locale: "en" as const, sequence: 0, sent_at: time,
        input: { type: "text" as const, text: invitation },
      }),
    };
    const service = new PostgresNativeWhatsAppStore(pool, key, () => time, "meta", transient);
    const pending = await service.claim(input);
    if ("response" in pending) throw new Error("Claim expected");
    const old = (await pool.query<{ payload: string }>(
      "SELECT payload FROM servinexa_meta_workflow_events WHERE connection_id=$1 AND message_id=$2",
      [input.connection, message],
    )).rows[0]!;
    const purpose = input.connection + ":" + message, inner = outerNative(purpose, old.payload, "meta");
    expect(transient.open(purpose, inner)).toContain(invitation);
    time += 121;
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      expect(await service.abandon(client, input.connection, message, {
        appSlot: "owned-cancellation", tenant: input.tenant!, application: id(),
      })).toEqual({ state: "abandoned" });
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
    expect(() => transient.open(purpose, inner)).toThrow("TRANSIENT_INPUT_UNAVAILABLE");
    const retained = (await pool.query(
      `SELECT e.payload,e.abandoned,e.claim,e.response,e.lease_until,p.pending_message
       FROM servinexa_meta_workflow_events e JOIN servinexa_meta_workflow_peers p USING(connection_id,peer_hash)
       WHERE e.connection_id=$1 AND e.message_id=$2`, [input.connection, message],
    )).rows[0];
    expect(retained).toMatchObject({
      payload: old.payload, abandoned: true, response: null, lease_until: 0, pending_message: null,
    });
    expect(retained.claim).not.toBe(pending.claim);
    await expect(service.claim(input)).rejects.toMatchObject({ code: "NATIVE_WHATSAPP_REPLAY_CONFLICT" });
  });

  async function metaFixture(protectedInputs = true, configuration?: ReturnType<typeof metaWebhookFixture>) {
    const config = configuration ?? metaWebhookFixture();
    config.accounts = [config.accounts[0]!];
    const account = config.accounts[0]!;
    const item = {
      tenant_id: account.tenantId, application_id: account.applicationId,
      provider_connection_id: account.connectionId, provider_revision: 1,
      binding_id: id(), version_id: id(), fingerprint: "a".repeat(64),
      approved_at: 900, expires_at: 2000, app_id: config.appId,
      waba_id: account.wabaId, phone_number_id: account.phoneNumberId, locale: "en",
      integrations: protectedInputs ? [{ tenant_id: account.tenantId, sensitive_inputs: ["invitation"] }] : [],
      grants: [], secrets: [],
    } as unknown as MetaWorkflowConnection;
    await pool.query("INSERT INTO customers VALUES($1,'Owned synthetic workspace')", [item.tenant_id]);
    await pool.query("INSERT INTO studio_applications VALUES($1,$2,$3)", [
      item.application_id, item.tenant_id,
      JSON.stringify({ id: item.application_id, tenant_id: item.tenant_id, environment: "production", status: "active" }),
    ]);
    await pool.query("INSERT INTO servinexa_provider_connections VALUES($1,$2,$3,$4)", [
      item.tenant_id, item.application_id, item.provider_connection_id,
      { id: item.provider_connection_id, application_id: item.application_id, provider: "meta_cloud",
        environment: "production", provider_approved: true, revision: 1, expires_at: 2000,
        assets: { app_id: item.app_id, waba_id: item.waba_id, phone_number_id: item.phone_number_id, graph_version: "v27.0" } },
    ]);
    const publication = {
      tenant_id: item.tenant_id, application_id: item.application_id,
      binding: { id: item.binding_id }, version: { id: item.version_id },
    } as ChannelPublication;
    const runtime = {
      connections: [item], executionFence: () => undefined, requiresInputProof: () => false,
      credential: async () => "synthetic-token", publication: async () => publication,
      runTurn: async (_item: unknown, _event: string, work: () => Promise<unknown>) => work(),
      confirmation: () => "CONFIRM synthetic",
    } as unknown as MetaWorkflowRuntime;
    const turn = vi.fn(async () => ({
      id: id(), node_id: "safe", binding_id: item.binding_id, version_id: item.version_id,
      fingerprint: item.fingerprint, sequence: 0,
      interaction: { type: "end", message: "Safe synthetic reply", locale: "en" },
      invalid: false, expires_at: 2000, mode: "production",
    }));
    const channels = { options: { identify, isCredential: () => false }, publishedNativeTurn: turn } as unknown as CanonicalChannels;
    const makeWorker = () => new MetaWorkflowWorker({
      pool, key, clock: () => time, ingress: config, runtime, channels,
      production: {
        executeApprovedPublication: async (_publication: unknown, work: () => Promise<unknown>) => work(),
      } as ProductionService, transientInputs: transient,
      sender: async () => ({ kind: "accepted", provider_id: "wamid.synthetic.reply" }),
    });
    const worker = makeWorker();
    let beforeCommit = "", insertedKey = "", rejectIngress = false;
    const ingress = new PostgresMetaWebhookIngress(pool, config, key, () => time, async (client, accepted) => {
      beforeCommit = (await client.query(
        "SELECT payload FROM servinexa_meta_webhook_inbox WHERE connection_id=$1 AND event_key=$2",
        [item.provider_connection_id, accepted.eventKey],
      )).rows[0].payload;
      insertedKey = accepted.eventKey;
      if (rejectIngress) throw new Error("synthetic precommit rejection");
      await worker.enqueue(client, accepted);
    }, undefined, (client, accepted, payload) => worker.protectIngress(client, accepted, payload));
    const protection = new MetaProtection(key);
    const read = async () => (await pool.query<{ event_key: string; payload: string }>(
      "SELECT event_key,payload FROM servinexa_meta_webhook_inbox WHERE connection_id=$1",
      [item.provider_connection_id],
    )).rows[0]!;
    const unpack = (row: { event_key: string; payload: string }) => {
      const purpose = "webhook-ingress.payload.v1:" + canonicalJson([
        config.appSlot, item.tenant_id, item.application_id, item.provider_connection_id, row.event_key,
      ]);
      return JSON.parse(protection.open<string>(purpose, row.payload)) as { protected_input: TransientInputEnvelope };
    };
    const inputPurpose = (eventKey: string) => "meta.workflow.input.v1:" + canonicalJson([
      config.appSlot, item.tenant_id, item.application_id, item.provider_connection_id, eventKey,
    ]);
    return { config, item, runtime, channels, turn, worker, ingress, read, unpack, inputPurpose,
      beforeCommit: () => beforeCommit, insertedKey: () => insertedKey,
      rejectIngress: () => { rejectIngress = true; }, makeWorker };
  }
  it.each(["completion", "failed processing", "restart"] as const)("protects the first Meta INSERT and retires old inbox snapshots after %s", async (terminal) => {
    const fixture = await metaFixture();
    const body = metaWebhookBody(fixture.config.accounts, { text: invitation });
    await fixture.ingress.receive(metaWebhookSignature(fixture.config, body), body);
    const row = await fixture.read(), stored = fixture.unpack(row);
    expect(fixture.beforeCommit()).toBe(row.payload);
    expect(JSON.stringify(stored)).not.toContain(invitation);
    expect(transient.open(fixture.inputPurpose(row.event_key), stored.protected_input)).toContain(invitation);
    if (terminal === "failed processing") fixture.turn.mockRejectedValueOnce(new Error("synthetic uncertain turn"));
    if (terminal === "restart") {
      const previous = transient;
      transient = new TransientInputProtection();
      await fixture.makeWorker().runOnce();
      previous.retire(fixture.inputPurpose(row.event_key));
    } else await fixture.worker.runOnce();
    expect(() => transient.open(fixture.inputPurpose(row.event_key), stored.protected_input))
      .toThrow("TRANSIENT_INPUT_UNAVAILABLE");
    if (terminal === "restart") expect(fixture.turn).not.toHaveBeenCalled();
    else expect(fixture.turn).toHaveBeenCalledOnce();
    await fixture.ingress.receive(metaWebhookSignature(fixture.config, body), body);
    await fixture.worker.runOnce();
    expect(fixture.turn).toHaveBeenCalledTimes(terminal === "restart" ? 0 : 1);
    expect(await fixture.read()).toEqual(row);
  });
  it("preserves ordinary Meta inbox recovery after worker reconstruction", async () => {
    const fixture = await metaFixture(false);
    const body = metaWebhookBody(fixture.config.accounts, { text: invitation });
    await fixture.ingress.receive(metaWebhookSignature(fixture.config, body), body);
    const row = await fixture.read();
    expect(JSON.stringify(fixture.unpack(row))).toContain(invitation);
    transient = new TransientInputProtection();
    await fixture.makeWorker().runOnce();
    expect(fixture.turn).toHaveBeenCalledOnce();
    expect(parseJson(canonicalJson(fixture.unpack(row)))).not.toHaveProperty("protected_input");
  });
  it("protects projected privacy policy after its unused executor integration is removed", async () => {
    const fixture = await metaFixture(false);
    fixture.item.privacy_inputs = [{capability_digest: "a".repeat(64), fields: ["invitation"]}];
    expect(fixture.item.integrations).toEqual([]);
    const body = metaWebhookBody(fixture.config.accounts, {text: invitation});
    await fixture.ingress.receive(metaWebhookSignature(fixture.config, body), body);
    const row = await fixture.read(), stored = fixture.unpack(row);
    expect(JSON.stringify(stored)).not.toContain(invitation);
    expect(stored).toHaveProperty("protected_input");
    expect(transient.open(fixture.inputPurpose(row.event_key), stored.protected_input)).toContain(invitation);
    await fixture.worker.runOnce();
    expect(fixture.turn).toHaveBeenCalledOnce();
    expect(() => transient.open(fixture.inputPurpose(row.event_key), stored.protected_input))
      .toThrow("TRANSIENT_INPUT_UNAVAILABLE");
    expect(await fixture.read()).toEqual(row);
  });
  it("retires keys on ingress rollback, including the ciphertext already submitted to PostgreSQL", async () => {
    const fixture = await metaFixture();
    fixture.rejectIngress();
    const body = metaWebhookBody(fixture.config.accounts, { text: invitation });
    await expect(fixture.ingress.receive(metaWebhookSignature(fixture.config, body), body))
      .rejects.toThrow("synthetic precommit rejection");
    const precommit = fixture.unpack({ event_key: fixture.insertedKey(), payload: fixture.beforeCommit() });
    expect(JSON.stringify(precommit)).not.toContain(invitation);
    expect(() => transient.open(fixture.inputPurpose(fixture.insertedKey()), precommit.protected_input))
      .toThrow("TRANSIENT_INPUT_UNAVAILABLE");
    expect(await fixture.read()).toBeUndefined();
  });
  it("keeps only safe price digests outside ephemeral Meta input and preserves duplicate-price conflicts after retirement", async () => {
    const fixture = await metaFixture();
    const event = JSON.parse(metaWebhookBody(fixture.config.accounts).toString());
    const message = event.entry[0].changes[0].value.messages[0];
    delete message.text;
    message.type = "order";
    message.order = {
      catalog_id: "12345", text: invitation,
      product_items: [{ product_retailer_id: "synthetic-item", quantity: 1, item_price: 19.99, currency: "USD" }],
    };
    const encoded = JSON.stringify(event);
    const body = Buffer.from(encoded.replace("19.99", "19.9900000000000001"));
    await fixture.ingress.receive(metaWebhookSignature(fixture.config, body), body);
    const row = await fixture.read(), stored = fixture.unpack(row);
    expect(stored).not.toHaveProperty("submitted_prices");
    expect(stored).toHaveProperty("submitted_prices_digest");
    transient.retire(fixture.inputPurpose(row.event_key));
    await fixture.ingress.receive(metaWebhookSignature(fixture.config, body), body);
    const conflict = Buffer.from(encoded.replace("19.99", "19.9900000000000002"));
    await expect(fixture.ingress.receive(metaWebhookSignature(fixture.config, conflict), conflict))
      .rejects.toMatchObject({ code: "META_REPLAY_CONFLICT" });
    expect(await fixture.read()).toEqual(row);
  });
  it("drops the original body without allocating a RAM key when a fixed protected connection's revision has changed", async () => {
    const fixture = await metaFixture();
    fixture.config.accounts[0]!.revision = 2;
    await pool.query(
      "UPDATE servinexa_provider_connections SET document=document || '{\"revision\":2}'::jsonb WHERE id=$1",
      [fixture.item.provider_connection_id],
    );
    const service = new PostgresMetaWebhookIngress(pool, fixture.config, key, () => time,
      undefined, undefined, (client, accepted, payload) => fixture.worker.protectIngress(client, accepted, payload));
    const body = metaWebhookBody(fixture.config.accounts, { text: invitation });
    await service.receive(metaWebhookSignature(fixture.config, body), body);
    const row = await fixture.read(), stored = fixture.unpack(row);
    expect(JSON.stringify(stored)).not.toContain(invitation);
    expect(stored).toMatchObject({ protected_input_dropped: "META_WORKFLOW_INPUT_NOT_QUEUEABLE" });
    expect(stored).not.toHaveProperty("protected_input");
  });
  it.each(["unknown connection", "managed lookup miss"])("never persists durable-key-only plaintext for an %s", async (lookup) => {
    const fixture = await metaFixture(false);
    const connection = vi.fn(async () => undefined);
    const worker = new MetaWorkflowWorker({
      pool, key, clock: () => time, ingress: fixture.config,
      runtime: { ...fixture.runtime, connections: [] }, channels: fixture.channels,
      production: {} as ProductionService, transientInputs: transient,
      ...(lookup === "managed lookup miss"
        ? { managed: { connection } as unknown as NonNullable<ConstructorParameters<typeof MetaWorkflowWorker>[0]["managed"]> }
        : {}),
    });
    const service = new PostgresMetaWebhookIngress(pool, fixture.config, key, () => time,
      undefined, undefined, (client, accepted, payload) => worker.protectIngress(client, accepted, payload));
    const body = metaWebhookBody(fixture.config.accounts, { text: invitation });
    await service.receive(metaWebhookSignature(fixture.config, body), body);
    const row = await fixture.read(), stored = fixture.unpack(row);
    expect(JSON.stringify(stored)).not.toContain(invitation);
    expect(stored).toMatchObject({ protected_input_dropped: "META_WORKFLOW_INPUT_NOT_QUEUEABLE" });
    expect(stored).not.toHaveProperty("protected_input");
    if (lookup === "managed lookup miss") expect(connection).toHaveBeenCalledOnce();
    transient.retire(fixture.inputPurpose(row.event_key));
  });
  it("quarantines only a capacity-exhausted tenant's event while accepting another tenant in the same Meta batch", async () => {
    transient = new TransientInputProtection({ tenantEntries: 2 });
    const saturated = await metaFixture();
    const otherConfig = metaWebhookFixture();
    otherConfig.appId = saturated.config.appId;
    otherConfig.appSecret = saturated.config.appSecret;
    otherConfig.appSlot = saturated.config.appSlot;
    const other = await metaFixture(true, otherConfig);
    const config = { ...saturated.config, accounts: [...saturated.config.accounts, ...other.config.accounts] };
    const workerFor = (connection: string) =>
      connection === saturated.item.provider_connection_id ? saturated.worker : other.worker;
    const service = new PostgresMetaWebhookIngress(pool, config, key, () => time,
      (client, accepted) => workerFor(accepted.event.account.connectionId).enqueue(client, accepted),
      undefined,
      (client, accepted, payload) => workerFor(accepted.event.account.connectionId).protectIngress(client, accepted, payload));
    const occupied = "owned-capacity-prefill";
    transient.seal(saturated.item.tenant_id, occupied, invitation);
    transient.seal(saturated.item.tenant_id, occupied, invitation);
    try {
      const body = metaWebhookBody(config.accounts, { text: invitation });
      await service.receive(metaWebhookSignature(config, body), body);
      const dropped = await saturated.read(), admitted = await other.read();
      const safe = saturated.unpack(dropped);
      expect(JSON.stringify(safe)).not.toContain(invitation);
      expect(safe).toMatchObject({ protected_input_dropped: "TRANSIENT_INPUT_CAPACITY" });
      expect(safe).not.toHaveProperty("protected_input");
      const rows = (await pool.query(
        "SELECT connection_id,state,event_key,content_digest FROM servinexa_meta_webhook_inbox WHERE connection_id=ANY($1)",
        [[saturated.item.provider_connection_id, other.item.provider_connection_id]],
      )).rows;
      expect(rows.find((row) => row.connection_id === saturated.item.provider_connection_id))
        .toMatchObject({ state: "quarantined", event_key: expect.stringMatching(/^[a-f0-9]{64}$/), content_digest: expect.stringMatching(/^[a-f0-9]{64}$/) });
      expect(rows.find((row) => row.connection_id === other.item.provider_connection_id))
        .toMatchObject({ state: "pending" });
      expect(transient.open(other.inputPurpose(admitted.event_key), other.unpack(admitted).protected_input)).toContain(invitation);
      await saturated.worker.runOnce();
      expect(await other.worker.runOnce()).toMatchObject({ processed: 1, accepted: 1 });
      expect(saturated.turn).not.toHaveBeenCalled();
      expect(other.turn).toHaveBeenCalledOnce();
      transient.retire(occupied);
      await service.receive(metaWebhookSignature(config, body), body);
      await saturated.worker.runOnce();
      expect(saturated.turn).not.toHaveBeenCalled();
      expect(await saturated.read()).toEqual(dropped);
    } finally { transient.retire(occupied); }
  });
  it("does not reserve transient slots for status, unsupported or unknown-connection events ahead of a legitimate private message", async () => {
    transient = new TransientInputProtection({ tenantEntries: 2 });
    const fixture = await metaFixture();
    const receive = (body: Buffer) => fixture.ingress.receive(metaWebhookSignature(fixture.config, body), body);
    await receive(metaWebhookBody(fixture.config.accounts, { id: "wamid.synthetic.status", status: "sent" }));
    const unsupported = JSON.parse(metaWebhookBody(fixture.config.accounts).toString());
    const value = unsupported.entry[0].changes[0].value;
    delete value.messages;
    value.errors = [{ code: 123, message: invitation }];
    await receive(Buffer.from(JSON.stringify(unsupported)));
    const image = JSON.parse(metaWebhookBody(fixture.config.accounts, { id: "wamid.synthetic.image" }).toString());
    const imageMessage = image.entry[0].changes[0].value.messages[0];
    delete imageMessage.text;
    imageMessage.type = "image";
    imageMessage.image = { caption: invitation, id: "synthetic-image" };
    await receive(Buffer.from(JSON.stringify(image)));
    fixture.runtime.connections.splice(0);
    await receive(metaWebhookBody(fixture.config.accounts, { id: "wamid.synthetic.unknown", text: invitation }));
    fixture.runtime.connections.push(fixture.item);
    await receive(metaWebhookBody(fixture.config.accounts, { id: "wamid.synthetic.legitimate", text: invitation }));
    const rows = (await pool.query<{event_key: string; payload: string; kind: string; state: string}>(
      "SELECT event_key,payload,kind,state FROM servinexa_meta_webhook_inbox WHERE connection_id=$1",
      [fixture.item.provider_connection_id],
    )).rows;
    expect(rows).toHaveLength(5);
    expect(rows.filter((row) => "protected_input" in fixture.unpack(row))).toHaveLength(1);
    expect(rows.filter((row) => row.state === "quarantined")).toHaveLength(3);
    for (const row of rows.filter((row) => row.state === "quarantined")) {
      expect(JSON.stringify(fixture.unpack(row))).not.toContain(invitation);
      expect(fixture.unpack(row)).not.toHaveProperty("protected_input");
    }
    expect(fixture.turn).not.toHaveBeenCalled();
    expect(await fixture.worker.runOnce()).toMatchObject({ processed: 1, accepted: 1 });
    expect(fixture.turn).toHaveBeenCalledOnce();
  });
});
