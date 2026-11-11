import { createHmac, randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  chmodSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StudioVersion } from "@servinexa/contracts";
import { controlFor, controlSystem } from "../control/support.js";
import { CONTROL_TOKENS } from "../control/fixture-data.js";
import { legacy4308Template } from "../../apps/api/src/infrastructure/legacy-studio.js";
import {
  PostgresMetaStore,
  provisionMetaSchema,
  verifyMetaSchema,
} from "../../apps/api/src/infrastructure/meta-whatsapp-store.js";
import {
  FileMetaSecrets,
  MetaGraphClient,
} from "../../apps/api/src/infrastructure/meta-graph.js";
import {
  EgressPolicy,
  PinnedTransport,
} from "../../apps/api/src/infrastructure/http-egress.js";
import { MetaWorker } from "../../apps/api/src/infrastructure/meta-whatsapp-worker.js";
import { registerNativeMeta } from "../../apps/api/src/http/meta-whatsapp.js";
import {
  metaConnection,
  metaInput,
  type MetaConnection,
} from "../../apps/api/src/application/meta-whatsapp.js";
import type { ChannelConversation } from "@servinexa/contracts";

const appSecret = "synthetic-app-secret-as-original-string";
const verifyToken = "synthetic-independent-verification-token";
const accessToken = "synthetic-access-token-never-valid-at-meta";
const phone = "15550000123";
const uid = () => randomBytes(16).toString("hex");
const mapping = JSON.parse(
  readFileSync("ops/jobalert-whatsapp.mapping.json", "utf8"),
) as {
  fingerprint: string;
  application_id: string;
  version_id: string;
};

describe("restricted native Meta pilot on owned PostgreSQL", () => {
  let system: Awaited<ReturnType<typeof controlSystem>>,
    store: PostgresMetaStore;
  let config: MetaConnection,
    worker: MetaWorker,
    secrets: FileMetaSecrets,
    server: Server;
  let version: StudioVersion, directory: string, now: number;
  let graph: MetaGraphClient;
  let calls: {
    url: string;
    body: Record<string, unknown>;
    authorization: string | undefined;
  }[];
  let replyStatus: number,
    replyBody: Record<string, unknown>,
    disconnect: boolean;
  const path = "/webhooks/meta/whatsapp/honestytech-test";
  beforeEach(async () => {
    now = Math.floor(Date.now() / 1000);
    system = await controlSystem();
    const actor = await system.identity.verify(CONTROL_TOKENS.admin);
    const app = await system.control.createApplication(
      actor,
      "JobAlert fixture",
      "",
      "production",
    );
    const draft = await system.control.saveDraft(actor, app.id, {
      ...legacy4308Template(),
      title: "Existing restored 4308 publication",
      base_version: 0,
    });
    version = await system.control.publish(
      actor,
      app.id,
      draft.id,
      draft.revision,
    );
    expect(version.fingerprint).toBe(mapping.fingerprint);
    config = metaConnection({
      id: uid(),
      binding_id: uid(),
      tenant_id: "default",
      application_id: app.id,
      version_id: version.id,
      fingerprint: version.fingerprint,
      ownership: "business_owned",
      app_slot: "honestytech-test",
      app_id: "100000001",
      waba_id: "100000002",
      phone_number_id: "100000003",
      graph_version: "v27.0",
      graph_addresses: ["8.8.8.8"],
      locale: "fr",
      enabled: true,
      approved_test_sender: true,
      capabilities: "mock",
      expires_at: now + 3600,
      max_turns: 2,
      recipients: [{ id: uid(), phone, consent: true }],
      secrets: {
        app_secret: "app-secret",
        verify_token: "verify-token",
        access_token: "access-token",
      },
    });
    directory = mkdtempSync(join(tmpdir(), "servinexa-meta-secrets-"));
    secrets = new FileMetaSecrets(directory);
    prepareSecrets(config);
    await provisionMetaSchema(system.pool, "meta-pilot-additive-v1");
    store = new PostgresMetaStore(system.pool, system.key, () => now);
    await store.install(config, config.id);
    await store.enable(config.id, true, "activate:" + config.id);
    calls = [];
    replyStatus = 200;
    disconnect = false;
    replyBody = {
      messaging_product: "whatsapp",
      messages: [{ id: "wamid.synthetic.outbound=" }],
    };
    server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        calls.push({
          url: request.url!,
          body: JSON.parse(Buffer.concat(chunks).toString()) as Record<
            string,
            unknown
          >,
          authorization: request.headers.authorization,
        });
        if (disconnect) {
          request.socket.destroy();
          return;
        }
        response.writeHead(replyStatus, {
          "content-type": "application/json",
          "retry-after": "1",
        });
        response.end(JSON.stringify(replyBody));
      });
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Owned Graph fixture unavailable");
    graph = new MetaGraphClient(
      secrets,
      new PinnedTransport(),
      new EgressPolicy({
        origin: `http://127.0.0.1:${address.port}`,
        addresses: ["127.0.0.1"],
        local_fixture: true,
      }),
    );
    worker = new MetaWorker(store, system.channels, graph);
    registerNativeMeta(system.app, store, secrets);
    await system.app.ready();
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await system?.app.close();
    await system?.pool.end();
    if (server) {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    if (directory) rmSync(directory, { recursive: true, force: true });
  });
  function prepareSecrets(connection: MetaConnection) {
    const target = join(directory, connection.tenant_id, connection.id);
    mkdirSync(target, { recursive: true, mode: 0o700 });
    for (const [reference, value] of [
      ["app-secret", appSecret],
      ["verify-token", verifyToken],
      ["access-token", accessToken],
    ])
      writeFileSync(join(target, reference!), value!, { mode: 0o600 });
  }
  function envelope(
    messages: unknown[],
    statuses: unknown[] = [],
    changes: Record<string, unknown> = {},
  ) {
    return {
      object: "whatsapp_business_account",
      entry: [
        {
          id: config.waba_id,
          changes: [
            {
              field: "messages",
              value: {
                messaging_product: "whatsapp",
                metadata: { phone_number_id: config.phone_number_id },
                messages,
                statuses,
                ...changes,
              },
            },
          ],
        },
      ],
    };
  }
  function message(
    id = "wamid.synthetic.inbound=",
    text = "Bonjour",
    changes: Record<string, unknown> = {},
  ) {
    return {
      id,
      from: phone,
      timestamp: String(now),
      type: "text",
      text: { body: text },
      ...changes,
    };
  }
  async function post(payload: unknown, key = appSecret, url = path) {
    const bytes =
      typeof payload === "string" ? payload : JSON.stringify(payload);
    return system.app.inject({
      method: "POST",
      url,
      headers: {
        "content-type": "application/json",
        "x-hub-signature-256":
          "sha256=" + createHmac("sha256", key).update(bytes).digest("hex"),
      },
      payload: bytes,
    });
  }
  const outbox = async () =>
    (await system.pool.query("SELECT * FROM meta_outbox ORDER BY sequence"))
      .rows;
  const inbox = async () =>
    (await system.pool.query("SELECT * FROM meta_inbox ORDER BY ordinal")).rows;
  async function start() {
    expect((await post(envelope([message()]))).statusCode).toBe(200);
    await worker.runOnce();
    expect(calls).toHaveLength(1);
    return (await outbox())[0]!;
  }
  it.each(["STOP", " arrêt ", "unsubscribe"])(
    "durably honors %s at the receipt limit, suppresses queued sends and never implicitly re-enrolls",
    async (command) => {
      replyStatus = 429;
      replyBody = { error: { code: 130429 } };
      const outbound = await start();
      expect(outbound.status).toBe("queued");
      await system.pool.query(
        `INSERT INTO meta_webhooks
       SELECT md5('full:'||n),$1,$2,'synthetic-retention-fixture'
       FROM generate_series(1,255) n`,
        [config.app_slot, now],
      );
      expect(
        (await post(envelope([message("wamid.opt-out=", command)]))).statusCode,
      ).toBe(200);
      expect(await store.optedOut(config.id, config.recipients[0]!.id)).toBe(
        true,
      );
      expect((await outbox())[0]!.status).toBe("blocked");
      const client = await system.pool.connect();
      try {
        const session = await store.session(outbound.session_id, client);
        expect(session?.outbound[outbound.id]?.status).toBe("failed");
      } finally {
        client.release();
      }
      now += 10;
      await worker.runOnce();
      expect(calls).toHaveLength(1);
      expect(
        (await post(envelope([message("wamid.opt-out-retry=", command)])))
          .statusCode,
      ).toBe(200);
      expect(
        (await post(envelope([message("wamid.not-re-enrolled=", "START")])))
          .statusCode,
      ).toBe(200);
      await worker.runOnce();
      expect(calls).toHaveLength(1);
      expect(
        (await inbox()).filter(
          (row) => row.code === "META_RECIPIENT_OPTED_OUT",
        ),
      ).toHaveLength(1);
    },
  );
  it("blocks paused new conversations and withdrawn queued sends before contacting Meta", async () => {
    const actor = await system.identity.verify(CONTROL_TOKENS.admin);
    const change = async (state: "active" | "paused" | "unpublished") => {
      const current = await system.control.lifecycle.get(
        actor,
        config.application_id,
      );
      await system.control.lifecycle.change(actor, config.application_id, {
        state,
        revision: current.availability.revision,
        reason: "Synthetic Meta availability review",
      });
    };
    await change("paused");
    await post(envelope([message("wamid.paused=")]));
    await worker.runOnce();
    expect(calls).toHaveLength(0);
    expect(await outbox()).toHaveLength(0);
    expect((await inbox())[0]!.code).toBe("APP_PAUSED");
    await change("active");
    replyStatus = 429;
    replyBody = { error: { code: 130429 } };
    await start();
    expect((await outbox())[0]!.status).toBe("queued");
    await change("unpublished");
    now += 2;
    await worker.runOnce();
    expect(calls).toHaveLength(1);
    expect((await outbox())[0]!.status).toBe("queued");
    await change("active");
    replyStatus = 200;
    replyBody = {
      messaging_product: "whatsapp",
      messages: [{ id: "wamid.resumed=" }],
    };
    await worker.runOnce();
    expect(calls).toHaveLength(2);
    expect((await outbox())[0]!.status).toBe("accepted");
  });
  it("verifies GET challenge and raw-body POST independently of demo bearer authentication", async () => {
    const query =
      "?hub.mode=subscribe&hub.verify_token=" +
      verifyToken +
      "&hub.challenge=12345";
    const accepted = await system.app.inject({ url: path + query });
    expect([accepted.statusCode, accepted.body]).toEqual([200, "12345"]);
    expect(
      (
        await system.app.inject({
          url: path + query.replace(verifyToken, "wrong"),
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await system.app.inject({
          method: "POST",
          url: path,
          headers: {
            authorization: "Bearer " + CONTROL_TOKENS.admin,
          },
          payload: envelope([message()]),
        })
      ).statusCode,
    ).toBe(401);
    expect((await post(envelope([message()]), verifyToken)).statusCode).toBe(
      401,
    );
    expect(
      (await post('{ "object": "whatsapp_business_account", "entry": [] }\n'))
        .statusCode,
    ).toBe(200);
    expect(await inbox()).toHaveLength(0);
    const raw = JSON.stringify(envelope([message()]));
    const tampered = await system.app.inject({
      method: "POST",
      url: path,
      headers: {
        "content-type": "application/json",
        "x-hub-signature-256":
          "sha256=" + createHmac("sha256", appSecret).update(raw).digest("hex"),
      },
      payload: raw + " ",
    });
    expect(tampered.statusCode).toBe(401);
    expect((await post("not json")).statusCode).toBe(422);
  });
  it("executes Bonjour and a selection through the existing JobAlert publication, preserving USSD", async () => {
    const actor = await system.identity.verify(CONTROL_TOKENS.admin);
    const binding = await system.ussd.bind(actor, config.application_id, {
      name: "Unchanged canonical 4308",
      service_key: "4308",
      version_id: version.id,
    });
    const before = (
      await system.pool.query(
        "SELECT document FROM connect_bindings WHERE id=$1",
        [binding.id],
      )
    ).rows[0];
    await start();
    expect(JSON.stringify(calls[0]!.body)).toContain(
      "Choisir la devise de paiement :",
    );
    expect(calls[0]!.url).toBe("/v27.0/100000003/messages");
    expect(calls[0]!.authorization).toBe("Bearer " + accessToken);
    expect((await outbox())[0]!.status).toBe("accepted");
    const restarted = controlFor(
      system.pool,
      Buffer.from(system.key),
      () => now,
    );
    await restarted.app.close();
    worker = new MetaWorker(
      new PostgresMetaStore(system.pool, system.key, () => now),
      restarted.channels,
      graph,
    );
    expect(
      (await post(envelope([message("wamid.selection=", "1")]))).statusCode,
    ).toBe(200);
    replyBody = {
      messaging_product: "whatsapp",
      messages: [{ id: "wamid.second=" }],
    };
    await worker.runOnce();
    expect(calls).toHaveLength(2);
    expect(JSON.stringify(calls[1]!.body)).toContain("Bienvenue sur JobAlert");
    const saved = (
      await system.pool.query("SELECT document FROM connect_channel_sessions")
    ).rows;
    expect(JSON.parse(saved[0]!.document as string)).toMatchObject({
      last_sequence: 1,
      version: { id: version.id, fingerprint: mapping.fingerprint },
    });
    const last = JSON.parse(saved[0]!.document as string)
      .last as ChannelConversation;
    const latest = (await outbox())[1]!;
    const interaction = {
      kind: "message" as const,
      id: "wamid.reply=",
      at: now,
      sender: { phone },
      input: { type: "reply" as const, value: latest.id + ":0" },
      context: latest.provider_id as string,
    };
    expect(metaInput(interaction, last, latest)).toEqual({
      input: { type: "selection", choice_id: "0" },
      reply_to: latest.id,
    });
    expect(() =>
      metaInput({ ...interaction, context: "wamid.old=" }, last, latest),
    ).toThrow("META_STALE_INTERACTION");
    const buttons = (
      calls[1]!.body.interactive as {
        action: { buttons: { reply: { id: string } }[] };
      }
    ).action.buttons;
    expect(buttons.some((button) => button.reply.id === latest.id + ":0")).toBe(
      true,
    );
    const ussd = await system.ussd.process("default", {
      SEQUENCE: "0",
      END_OF_SESSION: "FALSE",
      LANGUAGE: "ENG",
      SESSION_ID: "preserved-4308",
      SERVICE_KEY: "4308",
      USSD_BODY: "",
      MOBILE_NUMBER: phone,
    });
    expect(ussd.response.USSD_BODY).toContain(
      "Choisir la devise de paiement :",
    );
    expect(
      (
        await system.pool.query(
          "SELECT document FROM connect_bindings WHERE id=$1",
          [binding.id],
        )
      ).rows[0],
    ).toEqual(before);
    expect(
      (await system.pool.query("SELECT count(*) n FROM runtime_invocations"))
        .rows[0]!.n,
    ).toBe("0");
    await post(envelope([message("wamid.budget=", "1")]));
    await worker.runOnce();
    expect((await inbox()).at(-1)).toMatchObject({
      state: "blocked",
      code: "META_PILOT_TURN_LIMIT",
    });
    expect(calls).toHaveLength(2);
  });
  it("deduplicates signed native IDs, rejects changed replay, and atomically rejects mixed unauthorized batches", async () => {
    const payload = envelope([message()]);
    expect((await post(payload)).statusCode).toBe(200);
    expect((await post(payload)).statusCode).toBe(200);
    expect(
      (await post(envelope([message(undefined, "changed")]))).statusCode,
    ).toBe(409);
    expect(
      (
        await post(
          envelope([
            message("fresh-before-conflict="),
            message(undefined, "changed"),
          ]),
        )
      ).statusCode,
    ).toBe(409);
    expect(
      (
        await post(
          envelope([
            message("second="),
            message("third=", "Bonjour", { from: "15559999999" }),
          ]),
        )
      ).statusCode,
    ).toBe(403);
    expect(await inbox()).toHaveLength(1);
    await Promise.all([
      worker.runOnce(),
      new MetaWorker(store, system.channels, graph).runOnce(),
    ]);
    expect(calls).toHaveLength(1);
    expect(await outbox()).toHaveLength(1);
  });
  it("rejects mismatched WABA and sender assets without queueing", async () => {
    const wrongWaba = envelope([message()]);
    wrongWaba.entry[0]!.id = "999999";
    expect((await post(wrongWaba)).statusCode).toBe(403);
    expect(
      (
        await post(
          envelope([message()], [], {
            metadata: { phone_number_id: "999999" },
          }),
        )
      ).statusCode,
    ).toBe(403);
    expect(await inbox()).toHaveLength(0);
    expect(
      (await system.pool.query("SELECT count(*) n FROM meta_webhooks")).rows[0]!
        .n,
    ).toBe("0");
  });
  it("recovers a committed canonical turn after interruption without advancing twice", async () => {
    const original = system.channels.publishedMockTurn.bind(system.channels);
    const once = vi
      .spyOn(system.channels, "publishedMockTurn")
      .mockImplementationOnce(async (...args) => {
        await original(...args);
        throw new Error("Synthetic crash after canonical commit");
      });
    await post(envelope([message()]));
    await worker.runOnce();
    expect(await outbox()).toHaveLength(0);
    expect((await inbox())[0]).toMatchObject({ state: "pending", attempts: 1 });
    once.mockRestore();
    now += 3;
    await new MetaWorker(store, system.channels, graph).runOnce();
    expect(calls).toHaveLength(1);
    expect(
      (
        await system.pool.query("SELECT document FROM connect_channel_sessions")
      ).rows.map((row) => JSON.parse(row.document as string).last_sequence),
    ).toEqual([0]);
  });
  it("never resends an ambiguous Graph outcome and reconciles a signed delivery callback", async () => {
    disconnect = true;
    const first = await start();
    expect(first.status).toBe("unknown");
    now += 10;
    await worker.runOnce();
    expect(calls).toHaveLength(1);
    const callback = calls[0]!.body.biz_opaque_callback_data;
    expect(
      (
        await post(
          envelope(
            [],
            [
              {
                id: "wamid.recovered=",
                timestamp: String(now),
                recipient_id: phone,
                status: "delivered",
                biz_opaque_callback_data: callback,
              },
            ],
          ),
        )
      ).statusCode,
    ).toBe(200);
    await worker.runOnce();
    expect((await outbox())[0]).toMatchObject({
      status: "delivered",
      provider_id: "wamid.recovered=",
    });
    const document = JSON.parse(
      (await system.pool.query("SELECT document FROM connect_channel_sessions"))
        .rows[0]!.document as string,
    );
    expect(document.outbound[first.id].status).toBe("delivered");
    expect(calls).toHaveLength(1);
  });
  it("bounds known non-acceptance retries and does not retry server errors", async () => {
    replyStatus = 429;
    replyBody = { error: { code: 130429 } };
    await start();
    expect((await outbox())[0]!.status).toBe("queued");
    now += 1;
    await worker.runOnce();
    now += 1;
    await worker.runOnce();
    expect(calls).toHaveLength(3);
    expect((await outbox())[0]).toMatchObject({
      status: "failed",
      attempts: 3,
    });
    await worker.runOnce();
    expect(calls).toHaveLength(3);
  });
  it.each([500, 503])(
    "fences an ambiguous Graph %i without automatic retry",
    async (code) => {
      replyStatus = code;
      replyBody = { error: { code: 1 } };
      await start();
      expect((await outbox())[0]!.status).toBe("unknown");
      now += 100;
      await worker.runOnce();
      expect(calls).toHaveLength(1);
    },
  );
  it("makes delivery monotonic and rejects forged callback correlation", async () => {
    const first = await start();
    const status = (state: string, extra = {}) =>
      envelope(
        [],
        [
          {
            id: first.provider_id,
            timestamp: String(now),
            recipient_id: phone,
            status: state,
            ...extra,
          },
        ],
      );
    await post(status("read"));
    await worker.runOnce();
    await post(status("sent"));
    await worker.runOnce();
    await post(status("failed"));
    await worker.runOnce();
    expect((await outbox())[0]!.status).toBe("read");
    await post(
      envelope(
        [],
        [
          {
            id: "wamid.foreign=",
            timestamp: String(now),
            recipient_id: phone,
            status: "delivered",
            biz_opaque_callback_data: first.id + "." + "a".repeat(64),
          },
        ],
      ),
    );
    await worker.runOnce();
    expect((await inbox()).at(-1)).toMatchObject({
      state: "pending",
      code: "META_STATUS_NOT_CORRELATED",
    });
    for (let attempt = 0; attempt < 4; attempt++) {
      now += 64;
      await worker.runOnce();
    }
    expect((await inbox()).at(-1)).toMatchObject({
      state: "blocked",
      attempts: 5,
    });
    expect((await outbox())[0]!.provider_id).toBe(first.provider_id);
  });
  it("stores protected envelopes, event data, recipient configuration and outbound payloads encrypted", async () => {
    await start();
    const rows = await Promise.all(
      ["meta_connections", "meta_webhooks", "meta_inbox", "meta_outbox"].map(
        async (table) =>
          (await system.pool.query("SELECT * FROM " + table)).rows,
      ),
    );
    const serialized = JSON.stringify(rows);
    for (const forbidden of [
      phone,
      appSecret,
      accessToken,
      verifyToken,
      "Bonjour",
      "Choisir la devise",
    ])
      expect(serialized).not.toContain(forbidden);
    const raw = (await system.pool.query("SELECT * FROM meta_webhooks"))
      .rows[0]!;
    expect(
      store.protection.open<string>(
        "webhook:" + config.app_slot + ":" + String(raw.id),
        raw.payload as string,
      ),
    ).toContain("Bonjour");
    expect(() =>
      store.protection.open("wrong-scope", raw.payload as string),
    ).toThrow("META_PROTECTED_RECORD_INVALID");
  });
  it("fails closed for disabled, expired, wrong-tenant or changed-publication connections", async () => {
    await expect(
      store.install(
        { ...config, id: uid(), binding_id: uid(), tenant_id: "foreign" },
        config.id,
      ),
    ).rejects.toThrow();
    const foreign = {
      ...config,
      id: uid(),
      binding_id: uid(),
      tenant_id: "foreign",
    };
    await expect(store.install(foreign, foreign.id)).rejects.toThrow(
      "META_PUBLICATION_DENIED",
    );
    await expect(
      store.install({ ...config, fingerprint: "a".repeat(64) }, config.id),
    ).rejects.toThrow("META_PUBLICATION_MISMATCH");
    await store.enable(config.id, false, "disable:" + config.id);
    expect((await post(envelope([message()]))).statusCode).toBe(403);
    await store.enable(config.id, true, "activate:" + config.id);
    await post(envelope([message()]));
    now = config.expires_at;
    await worker.runOnce();
    expect(calls).toHaveLength(0);
    expect((await inbox())[0]!.state).toBe("blocked");
  });
  it("supports an explicitly approved BSUID-only recipient and preserves native context", async () => {
    await store.enable(config.id, false, "disable:" + config.id);
    const second = metaConnection({
      ...config,
      id: uid(),
      binding_id: uid(),
      app_slot: "bsuid-test",
      phone_number_id: "100000004",
      recipients: [{ id: uid(), bsuid: "US.syntheticBSUID123", consent: true }],
    });
    prepareSecrets(second);
    await store.install(second, second.id);
    await store.enable(second.id, true, "activate:" + second.id);
    expect(
      (
        await post(
          envelope(
            [
              message("wamid.bsuid=", "Bonjour", {
                from: undefined,
                from_user_id: "US.syntheticBSUID123",
              }),
            ],
            [],
            { metadata: { phone_number_id: second.phone_number_id } },
          ),
          appSecret,
          "/webhooks/meta/whatsapp/bsuid-test",
        )
      ).statusCode,
    ).toBe(200);
    await worker.runOnce();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.body).toMatchObject({ recipient: "US.syntheticBSUID123" });
    expect(calls[0]!.body).not.toHaveProperty("to");
  });
  it("requires explicit schema approval, immutable configuration and protected secret files", async () => {
    await expect(provisionMetaSchema(system.pool, "")).rejects.toThrow(
      "approval",
    );
    await provisionMetaSchema(system.pool, "meta-pilot-additive-v1");
    await verifyMetaSchema(system.pool);
    await expect(
      store.install({ ...config, max_turns: 3 }, config.id),
    ).rejects.toThrow("META_CONNECTION_IMMUTABLE");
    const target = join(directory, config.tenant_id, config.id, "app-secret");
    chmodSync(target, 0o644);
    expect((await post(envelope([message()]))).statusCode).toBe(503);
    expect(await inbox()).toHaveLength(0);
  });
  it("blocks unsupported input and sends outside the customer service window", async () => {
    await post(
      envelope([
        message("wamid.image=", "", {
          type: "image",
          image: { id: "synthetic" },
        }),
      ]),
    );
    await worker.runOnce();
    expect((await inbox())[0]).toMatchObject({
      state: "blocked",
      code: "META_UNSUPPORTED_MESSAGE",
    });
    await post(
      envelope([
        message("wamid.old=", "Bonjour", { timestamp: String(now - 86401) }),
      ]),
    );
    await worker.runOnce();
    expect(calls).toHaveLength(0);
    expect((await outbox())[0]).toMatchObject({
      status: "blocked",
      code: "META_SEND_POLICY_BLOCKED",
      attempts: 0,
    });
  });
  it("bounds body and durable receipt growth before acknowledging additional payloads", async () => {
    expect((await post(" ".repeat(256 * 1024 + 1))).statusCode).toBe(413);
    const raw = store.protection.seal("synthetic-capacity-test", {});
    await system.pool.query(
      `INSERT INTO meta_webhooks(id,app_slot,received_at,payload)
       SELECT lpad(to_hex(n),64,'0'),$1,$2,$3 FROM generate_series(1,256) n`,
      [config.app_slot, now, raw],
    );
    expect((await post(envelope([message()]))).statusCode).toBe(503);
    expect(await inbox()).toHaveLength(0);
  });
  it("rechecks the explicit kill switch after Runtime execution and before Graph dispatch", async () => {
    const original = system.channels.publishedMockTurn.bind(system.channels);
    vi.spyOn(system.channels, "publishedMockTurn").mockImplementationOnce(
      async (...args) => {
        const view = await original(...args);
        await store.enable(config.id, false, "disable:" + config.id);
        return view;
      },
    );
    await post(envelope([message()]));
    await worker.runOnce();
    expect(calls).toHaveLength(0);
    expect((await outbox())[0]).toMatchObject({
      status: "blocked",
      code: "META_PILOT_DISABLED",
      attempts: 0,
    });
  });
});
