import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool } from "pg";
import {
  canonicalJson,
  parseJson,
  type StudioApplication,
} from "@servinexa/contracts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../apps/api/src/app.js";
import type { MetaWebhookAccount } from "../../apps/api/src/application/meta-webhook-ingress.js";
import type { MetaWebhookIngressConfiguration } from "../../apps/api/src/config/meta-webhook.js";
import {
  PostgresMetaWebhookIngress,
  provisionMetaWebhookSchema,
  verifyMetaWebhookSchema,
} from "../../apps/api/src/infrastructure/meta-webhook-ingress.js";
import { MetaProtection } from "../../apps/api/src/infrastructure/meta-graph.js";
import {
  metaWebhookBody,
  metaWebhookFixture,
  metaWebhookSignature,
} from "../fixtures/meta-webhook.js";
import { poolFor, prepare } from "./support.js";

describe("owned PostgreSQL shared Meta webhook ingress", () => {
  let pool: Pool;
  let config: MetaWebhookIngressConfiguration;
  let ingress: PostgresMetaWebhookIngress;
  const key = randomBytes(32);
  const clock = () => 1000.25;
  const apps: ReturnType<typeof createApp>[] = [];
  beforeAll(async () => {
    pool = poolFor(await prepare());
    await pool.query(
      readFileSync("apps/api/migrations/0001_control_plane.sql", "utf8"),
    );
    await pool.query(
      readFileSync("apps/api/migrations/providers/0001_onboarding.sql", "utf8"),
    );
    await provisionMetaWebhookSchema(
      pool,
      key,
      "meta-webhook-ingress-additive-v1",
    );
    await verifyMetaWebhookSchema(pool, key);
  });
  afterAll(async () => {
    await Promise.all(apps.map((app) => app.close()));
    await pool?.end();
  });
  async function install(account: MetaWebhookAccount) {
    const app: StudioApplication = {
      id: account.applicationId,
      tenant_id: account.tenantId,
      name: "Synthetic own/partner account",
      description: "",
      environment: "production",
      status: "active",
      version: 1,
      created_at: clock(),
    };
    await pool.query(
      "INSERT INTO customers(id,name) VALUES($1,$2) ON CONFLICT DO NOTHING",
      [account.tenantId, "Synthetic workspace"],
    );
    await pool.query("INSERT INTO studio_applications VALUES($1,$2,$3)", [
      account.applicationId,
      account.tenantId,
      JSON.stringify(app),
    ]);
    await pool.query(
      "INSERT INTO servinexa_provider_connections VALUES($1,$2,$3,$4)",
      [
        account.tenantId,
        account.applicationId,
        account.connectionId,
        {
          id: account.connectionId,
          application_id: account.applicationId,
          provider: "meta_cloud",
          environment: "production",
          revision: 1,
          provider_approved: true,
          expires_at: 2000,
          assets: {
            app_id: config.appId,
            waba_id: account.wabaId,
            phone_number_id: account.phoneNumberId,
            graph_version: "v27.0",
          },
        },
      ],
    );
  }
  beforeEach(async () => {
    config = metaWebhookFixture();
    for (const account of config.accounts) await install(account);
    ingress = new PostgresMetaWebhookIngress(pool, config, key, clock);
  });
  function appFor(service = ingress) {
    const app = createApp(undefined, { metaWebhookIngress: service });
    apps.push(app);
    return app;
  }
  async function post(
    bytes: Buffer,
    options: {
      service?: PostgresMetaWebhookIngress;
      signature?: string;
      encoding?: string;
    } = {},
  ) {
    return appFor(options.service).inject({
      method: "POST",
      url: "/api/v1/webhooks/meta/whatsapp/" + config.appSlot,
      headers: {
        "content-type": "application/json",
        "x-hub-signature-256":
          options.signature ?? metaWebhookSignature(config, bytes),
        ...(options.encoding ? { "content-encoding": options.encoding } : {}),
      },
      payload: bytes,
    });
  }
  async function rows() {
    return (
      await pool.query<{
        tenant_id: string;
        application_id: string;
        connection_id: string;
        event_key: string;
        payload: string;
        state: string;
        kind: string;
        received_at: number;
      }>(
        "SELECT * FROM servinexa_meta_webhook_inbox WHERE application_id=ANY($1::text[]) ORDER BY tenant_id,event_key",
        [config.accounts.map((account) => account.applicationId)],
      )
    ).rows;
  }
  async function changeProvider(
    account: MetaWebhookAccount,
    change: Record<string, unknown>,
  ) {
    await pool.query(
      "UPDATE servinexa_provider_connections SET document=document || $4::jsonb WHERE tenant_id=$1 AND application_id=$2 AND id=$3",
      [
        account.tenantId,
        account.applicationId,
        account.connectionId,
        JSON.stringify(change),
      ],
    );
  }
  async function transferredIngress(source: MetaWebhookAccount) {
    const target = {
      ...source,
      applicationId: randomBytes(16).toString("hex"),
      connectionId: randomBytes(16).toString("hex"),
    };
    await install(target);
    await changeProvider(source, {
      revision: source.revision + 1,
      provider_approved: false,
      execution_enabled: false,
      expires_at: clock(),
    });
    const accepted: string[] = [];
    const service = new PostgresMetaWebhookIngress(
      pool, { ...config, accounts: [target] }, key, clock,
      async (_client, input) => { accepted.push(input.event.kind); },
      undefined, undefined,
      {
        async route(_client, asset, owner) {
          expect(asset.phoneNumberId).toBe(source.phoneNumberId);
          expect(owner).toEqual({
            tenant_id: source.tenantId,
            application_id: source.applicationId,
            connection_id: source.connectionId,
          });
          return {
            owner: {
              tenant_id: target.tenantId,
              application_id: target.applicationId,
              connection_id: target.connectionId,
            },
            previous: source,
          };
        },
      },
    );
    return { target, service, accepted };
  }
  it.each(["pending", "quarantined"])(
    "acknowledges a %s source replay after transfer without enqueuing or copying it",
    async (state) => {
      const source = config.accounts[0]!;
      const bytes = metaWebhookBody([source]);
      expect((await post(bytes)).statusCode).toBe(200);
      await pool.query(
        "UPDATE servinexa_meta_webhook_inbox SET state=$2 WHERE connection_id=$1",
        [source.connectionId, state],
      );
      const original = await rows();
      const { target, service, accepted } = await transferredIngress(source);
      expect((await post(bytes, { service })).statusCode).toBe(200);
      expect((await post(bytes, { service })).statusCode).toBe(200);
      expect(accepted).toEqual([]);
      expect(await rows()).toEqual(original);
      expect((await pool.query(
        "SELECT 1 FROM servinexa_meta_webhook_inbox WHERE connection_id=$1",
        [target.connectionId],
      )).rows).toHaveLength(0);
    },
  );
  it("accepts a fresh message with a late source delivery status without redispatching the original message", async () => {
    const source = config.accounts[0]!;
    expect((await post(metaWebhookBody([source]))).statusCode).toBe(200);
    const { target, service, accepted } = await transferredIngress(source);
    const batch = JSON.parse(metaWebhookBody([target], { id: "wamid.after-transfer" }).toString());
    batch.entry.push(...JSON.parse(metaWebhookBody([source], { status: "delivered" }).toString()).entry);
    expect((await post(Buffer.from(JSON.stringify(batch)), { service })).statusCode).toBe(200);
    expect(accepted.sort()).toEqual(["message", "status"]);
    expect((await post(metaWebhookBody([source]), { service })).statusCode).toBe(200);
    expect(accepted).toHaveLength(2);
    expect((await pool.query(
      "SELECT kind FROM servinexa_meta_webhook_inbox WHERE connection_id=$1",
      [target.connectionId],
    )).rows.map(row => row.kind).sort()).toEqual(["message", "status"]);
    expect((await post(metaWebhookBody([source]))).statusCode).toBe(403);
  });
  it("preserves source replay conflict checks and rolls back a mixed destination batch", async () => {
    const source = config.accounts[0]!;
    expect((await post(metaWebhookBody([source]))).statusCode).toBe(200);
    const { target, service, accepted } = await transferredIngress(source);
    const batch = JSON.parse(metaWebhookBody([target], { id: "wamid.new-before-conflict" }).toString());
    batch.entry.push(...JSON.parse(metaWebhookBody([target], { text: "Conflicting source replay" }).toString()).entry);
    expect((await post(Buffer.from(JSON.stringify(batch)), { service })).statusCode).toBe(409);
    expect(accepted).toEqual(["message"]);
    expect((await pool.query(
      "SELECT 1 FROM servinexa_meta_webhook_inbox WHERE connection_id=$1",
      [target.connectionId],
    )).rows).toHaveLength(0);
    expect(await rows()).toHaveLength(1);
  });
  it("routes multiple own numbers and partner accounts without merging identical sender/message IDs or trusting body tenants", async () => {
    const additional: MetaWebhookAccount = {
      ...config.accounts[0]!,
      applicationId: randomBytes(16).toString("hex"),
      connectionId: randomBytes(16).toString("hex"),
      phoneNumberId:
        "123" + BigInt("0x" + randomBytes(8).toString("hex")).toString(),
    };
    config.accounts.push(additional);
    await install(additional);
    ingress = new PostgresMetaWebhookIngress(pool, config, key, clock);
    const body = JSON.parse(metaWebhookBody(config.accounts).toString());
    body.tenant_id = "forged-workspace";
    body.application_id = "forged-application";
    const bytes = Buffer.from(JSON.stringify(body));
    const response = await post(bytes);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ received: true });
    const stored = await rows();
    expect(stored).toHaveLength(3);
    for (const account of config.accounts) {
      const row = stored.find(
        (item) => item.connection_id === account.connectionId,
      )!;
      expect(row.tenant_id).toBe(account.tenantId);
      expect(row.application_id).toBe(account.applicationId);
      expect(row.connection_id).toBe(account.connectionId);
      expect(row.received_at).toBe(clock());
      expect(row.payload).not.toContain("Synthetic private message");
      const scope = [
        config.appSlot,
        account.tenantId,
        account.applicationId,
        account.connectionId,
        row.event_key,
      ];
      const protection = new MetaProtection(key);
      const clear = protection.open<string>(
        "webhook-ingress.payload.v1:" + canonicalJson(scope),
        row.payload,
      );
      expect(clear).toContain(account.wabaId);
      expect(clear).toContain(account.phoneNumberId);
      expect(clear).toContain("Synthetic private message");
      expect(() =>
        protection.open(
          "webhook-ingress.payload.v1:" +
            canonicalJson(["another-tenant", ...scope]),
          row.payload,
        ),
      ).toThrow();
    }
  });
  it("authenticates exact bytes with the app secret, never the verify token, before accepting payloads", async () => {
    const bytes = metaWebhookBody(config.accounts);
    const otherSecret = { ...config, appSecret: config.verifyToken };
    for (const options of [
      { signature: "sha256=" + "0".repeat(64) },
      { signature: metaWebhookSignature(otherSecret, bytes) },
      {
        signature: metaWebhookSignature(
          config,
          Buffer.concat([bytes, Buffer.from(" ")]),
        ),
      },
      { encoding: "gzip" },
    ]) {
      expect((await post(bytes, options)).statusCode).toBe(401);
    }
    expect(await rows()).toHaveLength(0);
    const malformed = Buffer.from('{"object":"first","object":"second"}');
    expect((await post(malformed)).statusCode).toBe(422);
    expect(await rows()).toHaveLength(0);
  });
  it("is restart-safe and atomically deduplicates concurrent retries without charging storage twice", async () => {
    const bytes = metaWebhookBody(config.accounts);
    await Promise.all(
      Array.from({ length: 4 }, async () => {
        expect((await post(bytes)).statusCode).toBe(200);
      }),
    );
    const restarted = new PostgresMetaWebhookIngress(pool, config, key, clock);
    expect((await post(bytes, { service: restarted })).statusCode).toBe(200);
    expect(await rows()).toHaveLength(2);
    const budgets = (
      await pool.query(
        "SELECT events FROM servinexa_meta_webhook_budgets WHERE application_id=ANY($1::text[])",
        [config.accounts.map((account) => account.applicationId)],
      )
    ).rows;
    expect(budgets.map((row) => row.events)).toEqual([1, 1]);
  });
  it("rejects unknown assets and rolls back an entire mixed batch on a replay conflict", async () => {
    const bytes = metaWebhookBody(config.accounts);
    const unknown = {
      ...config.accounts[1]!,
      phoneNumberId: "99999999999999999999999999999999",
    };
    expect(
      (await post(metaWebhookBody([config.accounts[0]!, unknown]))).statusCode,
    ).toBe(403);
    expect(await rows()).toHaveLength(0);
    expect((await post(bytes)).statusCode).toBe(200);
    const batch = JSON.parse(
      metaWebhookBody(config.accounts, { id: "wamid.new-message" }).toString(),
    );
    const conflict = JSON.parse(
      metaWebhookBody([config.accounts[0]!], {
        text: "Conflicting replay",
      }).toString(),
    );
    batch.entry.push(...conflict.entry);
    expect((await post(Buffer.from(JSON.stringify(batch)))).statusCode).toBe(
      409,
    );
    expect(await rows()).toHaveLength(2);
  });
  it("rechecks tenant, app, provider revision, approval and expiry instead of trusting a signed body", async () => {
    const own = config.accounts[0]!;
    const bytes = metaWebhookBody([own]);
    for (const change of [
      { revision: 2 },
      { provider_approved: false },
      { expires_at: clock() },
      { environment: "sandbox" },
      { provider: "whatsapp_bsp" },
      {
        assets: {
          app_id: "999",
          waba_id: own.wabaId,
          phone_number_id: own.phoneNumberId,
        },
      },
    ]) {
      const previous = (
        await pool.query(
          "SELECT document FROM servinexa_provider_connections WHERE id=$1",
          [own.connectionId],
        )
      ).rows[0].document;
      try {
        await changeProvider(own, change);
        expect((await post(bytes)).statusCode).toBe(403);
      } finally {
        await pool.query(
          "UPDATE servinexa_provider_connections SET document=$2 WHERE id=$1",
          [own.connectionId, previous],
        );
      }
    }
    const forged = {
      ...config,
      accounts: [{ ...own, tenantId: config.accounts[1]!.tenantId }],
    };
    const service = new PostgresMetaWebhookIngress(pool, forged, key, clock);
    expect((await post(bytes, { service })).statusCode).toBe(403);
    expect(await rows()).toHaveLength(0);
    await pool.query(
      "UPDATE studio_applications SET document=jsonb_set(document::jsonb,'{status}','\"archived\"')::text WHERE id=$1",
      [own.applicationId],
    );
    expect((await post(bytes)).statusCode).toBe(403);
  });
  it("fences an account from being silently reassigned to a different tenant after configuration changes", async () => {
    const own = config.accounts[0]!;
    expect((await post(metaWebhookBody([own]))).statusCode).toBe(200);
    const rebound: MetaWebhookAccount = {
      ...own,
      tenantId: "other-" + randomBytes(8).toString("hex"),
      applicationId: randomBytes(16).toString("hex"),
      connectionId: randomBytes(16).toString("hex"),
    };
    await install(rebound);
    const replacement = new PostgresMetaWebhookIngress(
      pool,
      { ...config, accounts: [rebound] },
      key,
      clock,
    );
    expect(
      (await post(metaWebhookBody([rebound]), { service: replacement }))
        .statusCode,
    ).toBe(409);
    const moved = (
      await pool.query(
        "SELECT 1 FROM servinexa_meta_webhook_inbox WHERE tenant_id=$1",
        [rebound.tenantId],
      )
    ).rows;
    expect(moved).toHaveLength(0);
  });
  it("bounds each account inbox independently, still acknowledges duplicates and does not lose storage failures", async () => {
    const own = config.accounts[0]!;
    const bytes = metaWebhookBody([own]);
    expect((await post(bytes)).statusCode).toBe(200);
    await pool.query(
      "UPDATE servinexa_meta_webhook_budgets SET events=10000 WHERE connection_id=$1",
      [own.connectionId],
    );
    expect((await post(bytes)).statusCode).toBe(200);
    expect(
      (await post(metaWebhookBody([own], { id: "wamid.over-budget" })))
        .statusCode,
    ).toBe(503);
    expect(
      (await post(metaWebhookBody([config.accounts[1]!]))).statusCode,
    ).toBe(200);
    expect(await rows()).toHaveLength(2);
  });
  it("preserves lossless provider fields and records status/error events without sending or executing anything", async () => {
    const own = config.accounts[0]!;
    const text = metaWebhookBody([own])
      .toString()
      .replace(
        '"timestamp":"1000"',
        '"provider_counter":9007199254740993,"timestamp":"1000"',
      );
    expect((await post(Buffer.from(text))).statusCode).toBe(200);
    expect(
      (await post(metaWebhookBody([own], { status: "delivered" }))).statusCode,
    ).toBe(200);
    const envelope = JSON.parse(metaWebhookBody([own]).toString());
    const value = envelope.entry[0].changes[0].value;
    delete value.messages;
    value.errors = [
      { code: 123, title: "Synthetic unsupported provider event" },
    ];
    expect((await post(Buffer.from(JSON.stringify(envelope)))).statusCode).toBe(
      200,
    );
    const stored = await rows();
    expect(stored).toHaveLength(3);
    expect(stored.find((row) => row.kind === "unsupported")?.state).toBe(
      "quarantined",
    );
    const row = stored.find((item) => item.kind === "message")!;
    const purpose =
      "webhook-ingress.payload.v1:" +
      canonicalJson([
        config.appSlot,
        own.tenantId,
        own.applicationId,
        own.connectionId,
        row.event_key,
      ]);
    const clear = new MetaProtection(key).open<string>(purpose, row.payload);
    expect(clear).toContain("9007199254740993");
    expect(canonicalJson(parseJson(clear))).toBe(clear);
  });
  it("rolls back account fences and budget reservations when a durable inbox write fails", async () => {
    const own = config.accounts[0]!;
    const bytes = metaWebhookBody([own]);
    await pool.query(
      `ALTER TABLE servinexa_meta_webhook_inbox ADD CONSTRAINT fixture_storage_failure CHECK(connection_id <> '${own.connectionId}')`,
    );
    try {
      expect((await post(bytes)).statusCode).toBe(503);
      expect(await rows()).toHaveLength(0);
      expect(
        (
          await pool.query(
            "SELECT 1 FROM servinexa_meta_webhook_budgets WHERE connection_id=$1",
            [own.connectionId],
          )
        ).rows,
      ).toHaveLength(0);
    } finally {
      await pool.query(
        "ALTER TABLE servinexa_meta_webhook_inbox DROP CONSTRAINT fixture_storage_failure",
      );
    }
    expect((await post(bytes)).statusCode).toBe(200);
  });
  it("requires the original encryption key and separate additive schema approval", async () => {
    await expect(
      verifyMetaWebhookSchema(pool, randomBytes(32)),
    ).rejects.toMatchObject({ code: "META_WEBHOOK_SCHEMA_NOT_APPROVED" });
    await expect(
      provisionMetaWebhookSchema(pool, key, "implicit"),
    ).rejects.toThrow("approval");
    await provisionMetaWebhookSchema(
      pool,
      key,
      "meta-webhook-ingress-additive-v1",
    );
    await verifyMetaWebhookSchema(pool, key);
  });
});
