import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  sign,
  verify,
} from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { canonicalJson, digest } from "@servinexa/contracts";
import { controlSystem } from "../control/support.js";
import { CONTROL_TOKENS } from "../control/fixture-data.js";
import { fixtureUrl, poolFor } from "./support.js";
import { createProductionPlatform } from "../../apps/api/src/bootstrap/production.js";
import {
  provisionHybridUsageSchema,
  verifyHybridUsageSchema,
} from "../../apps/api/src/bootstrap/hybrid-usage-schema.js";
import { parseHybridUsageConfiguration } from "../../apps/api/src/config/hybrid-usage.js";
import {
  googleIssuer,
  PostgresGoogleAuthStore,
} from "../../apps/api/src/infrastructure/google-auth-store.js";
import type { HybridUsageExport } from "../../apps/api/src/application/hybrid-usage.js";
import type { ProductionConfig } from "../../apps/api/src/config/production.js";

describe("canonical nonbillable hybrid ingestion on owned PostgreSQL", () => {
  let fixture: Awaited<ReturnType<typeof controlSystem>>;
  let system: ReturnType<typeof createProductionPlatform>;
  let config: ProductionConfig;
  const now = Math.floor(Date.now() / 1000);
  const machine = generateKeyPairSync("ed25519");
  const root = generateKeyPairSync("ed25519");
  const keyId = (key: typeof machine.publicKey) =>
    createHash("sha256")
      .update(key.export({ type: "spki", format: "der" }))
      .digest("hex");
  const directory = resolve("test-results", `hybrid-usage-${randomUUID()}`);
  const token = "svx_session_" + randomBytes(32).toString("base64url");
  const colleagueToken = "svx_session_" + randomBytes(32).toString("base64url");
  let scope: HybridUsageExport["scope"];
  let alternateBindingId: string;
  const report = (
    events: HybridUsageExport["events"],
    changes: object = {},
    key = machine.privateKey,
  ) => {
    const payload = {
      kind: "servinexa.hybrid-usage/1",
      scope,
      enrollmentId: "synthetic-enrollment",
      metric: "conversation",
      purpose: "nonbillable-telemetry",
      events,
      ...changes,
    };
    return {
      keyId: keyId(
        key === machine.privateKey ? machine.publicKey : root.publicKey,
      ),
      payload,
      signature: sign(null, Buffer.from(canonicalJson(payload)), key).toString(
        "base64url",
      ),
    };
  };
  const event = (id: string) => ({
    eventId: "event-" + id,
    executionId: "execution-" + id,
    releaseId: "synthetic-release",
    startedAt: now,
  });
  const send = (payload: unknown, credential: string | undefined = token) =>
    system.app.inject({
      method: "POST",
      url: "/control/api/hybrid/usage",
      headers: {
        "content-type": "application/json",
        ...(credential ? { authorization: "Bearer " + credential } : {}),
      },
      payload: typeof payload === "string" ? payload : canonicalJson(payload),
    });
  const counts = async () =>
    (
      await fixture.pool.query(
        `SELECT (SELECT count(*)::int FROM servinexa_hybrid_usage_events) AS events,
      (SELECT count(*)::int FROM servinexa_hybrid_usage_receipts) AS receipts`,
      )
    ).rows[0];
  beforeAll(async () => {
    fixture = await controlSystem();
    for (const migration of [
      "auth/0001_google_sessions",
      "production/0001_activation",
      "documents/0001_private_payloads",
    ])
      await fixture.pool.query(
        readFileSync(`apps/api/migrations/${migration}.sql`, "utf8"),
      );
    await expect(provisionHybridUsageSchema(fixture.pool)).rejects.toThrow(
      "Existing dedicated Servinexa database and role required",
    );
    await expect(verifyHybridUsageSchema(fixture.pool)).rejects.toThrow();
    const migration = readFileSync(
      "apps/api/migrations/hybrid-usage/0001_nonbillable_receipts.sql",
      "utf8",
    );
    await fixture.pool.query(migration);
    await fixture.pool.query(
      "CREATE TABLE servinexa_hybrid_usage_metadata(singleton boolean PRIMARY KEY,digest text NOT NULL)",
    );
    await fixture.pool.query(
      "INSERT INTO servinexa_hybrid_usage_metadata VALUES(true,$1)",
      [createHash("sha256").update(migration).digest("hex")],
    );
    const actor = await fixture.identity.verify(CONTROL_TOKENS.admin);
    const app = await fixture.control.createApplication(
      actor,
      "Synthetic hybrid telemetry",
      "",
      "production",
    );
    const draft = await fixture.control.saveDraft(actor, app.id, {
      definition: canonicalJson({
        schema_version: "1.1",
        id: "synthetic-telemetry",
        name: "Synthetic telemetry",
        entry: "done",
        default_locale: "en",
        messages: { done: "Complete" },
        nodes: { done: { type: "end", message: "done" } },
      }),
      capabilities: "[]",
      canvas: { positions: {}, names: {} },
      title: "Synthetic hybrid release",
      base_version: 0,
    });
    const publication = await fixture.control.publish(
      actor,
      app.id,
      draft.id,
      draft.revision,
    );
    const binding = await fixture.channels.bind(actor, app.id, {
      channel: "web_chat",
      version_id: publication.id,
      name: "Synthetic hybrid binding",
    });
    alternateBindingId = (
      await fixture.channels.bind(actor, app.id, {
        channel: "web_chat",
        version_id: publication.id,
        name: "Synthetic alternate binding",
      })
    ).id;
    scope = {
      tenantId: "default",
      applicationId: app.id,
      runtimeId: "synthetic-runtime",
      environment: "production",
    };
    const store = new PostgresGoogleAuthStore(fixture.pool);
    for (const [index, credential] of [token, colleagueToken].entries()) {
      const member = String(index + 7).repeat(32);
      const subject = String(92001 + index);
      await fixture.pool.query(
        "INSERT INTO customer_members(id,customer_id,email,role,identity,created_at) VALUES($1,'default',$2,'admin',$3,$4)",
        [
          member,
          `hybrid-${index}@example.test`,
          googleIssuer + "|" + subject,
          now,
        ],
      );
      await store.issue({
        token_hash: createHash("sha256").update(credential).digest("hex"),
        member_id: member,
        subject,
        operator_domain: null,
        created_at: now,
        expires_at: now + 3600,
      });
    }
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const keyPath = resolve(directory, "ack-key.pem");
    writeFileSync(
      keyPath,
      root.privateKey.export({ type: "pkcs8", format: "pem" }),
      { mode: 0o600 },
    );
    config = {
      deployment: "servinexa-demo-hybrid-fixture",
      executionKey: randomBytes(32),
      whatsappKey: randomBytes(32),
      google: {
        clientId: "hybrid-fixture.apps.googleusercontent.com",
        clientSecret: "synthetic-not-a-google-secret",
        redirects: {
          customer: "https://servinexa.example.test/studio",
          operator: "https://servinexa.example.test/admin",
        },
        operatorSubjects: ["90001"],
        operatorDomains: ["honestytech.cd"],
        sessionSeconds: 300,
      },
      database: {
        host: "database",
        port: 5432,
        database: "servinexa_demo",
        user: "servinexa_demo",
        password: "synthetic-unused-password",
      },
      hybridUsage: parseHybridUsageConfiguration(
        canonicalJson({
          schemaVersion: 1,
          deployment: "servinexa-demo-hybrid-fixture",
          acknowledgementKey: { path: keyPath, keyId: keyId(root.publicKey) },
          pins: [
            {
              scope,
              enrollmentId: "synthetic-enrollment",
              bindingId: binding.id,
              keyId: keyId(machine.publicKey),
              publicKey: machine.publicKey
                .export({ type: "spki", format: "pem" })
                .toString(),
              releaseIds: ["synthetic-release"],
              collectors: [
                { actorId: "member." + "7".repeat(32), role: "admin" },
              ],
              approval: {
                reference: "synthetic-telemetry-approval",
                approvedBy: "synthetic-operator",
                approvedAt: now - 60,
                expiresAt: now + 600,
              },
            },
          ],
        }),
        "servinexa-demo-hybrid-fixture",
      ),
    };
    vi.stubEnv("NODE_ENV", "production");
    system = createProductionPlatform(fixture.pool, config);
    await system.app.ready();
  });
  afterAll(async () => {
    await system?.app.close();
    await fixture?.app.close();
    await fixture?.pool.end();
    rmSync(directory, { recursive: true, force: true });
    vi.unstubAllEnvs();
  });
  it("durably signs accepted receipts, deduplicates concurrent and overlapping exports, and survives full reconstruction", async () => {
    const payload = report([event("first")]);
    const replies = await Promise.all([send(payload), send(payload)]);
    expect(replies.map((reply) => reply.statusCode)).toEqual([200, 200]);
    expect(replies[0]!.body).toBe(replies[1]!.body);
    const ack = replies[0]!.json();
    expect(ack.payload).toMatchObject({
      kind: "servinexa.hybrid-usage-ack/1",
      purpose: "nonbillable-telemetry",
      exportDigest: digest(payload),
      acceptedEventIds: ["event-first"],
    });
    expect(
      verify(
        null,
        Buffer.from(canonicalJson(ack.payload)),
        root.publicKey,
        Buffer.from(ack.signature, "base64url"),
      ),
    ).toBe(true);
    expect(await counts()).toEqual({ events: 1, receipts: 1 });
    expect(
      (await send(report([event("first"), event("second")]))).statusCode,
    ).toBe(200);
    expect(await counts()).toEqual({ events: 2, receipts: 2 });
    await system.app.close();
    const replacementPool = poolFor(fixture.schema);
    try {
      system = createProductionPlatform(replacementPool, config);
      expect((await send(payload)).body).toBe(replies[0]!.body);
      expect(await counts()).toEqual({ events: 2, receipts: 2 });
      expect(
        (
          await system.app.inject({
            url: "/control/api/hybrid/usage/config",
            headers: { authorization: "Bearer " + token },
          })
        ).json(),
      ).toEqual({
        configured: true,
        purpose: "nonbillable-telemetry",
        billing_enabled: false,
      });
      expect(
        (
          await replacementPool.query(
            "SELECT to_regclass('servinexa_billing_records') AS billing",
          )
        ).rows[0].billing,
      ).toBeNull();
    } finally {
      await system.app.close();
      await replacementPool.end();
      system = createProductionPlatform(fixture.pool, config);
    }
  });
  it("rolls back the entire export on conflicting event IDs or execution identities", async () => {
    const before = await counts();
    for (const conflicting of [
      { ...event("first"), startedAt: now - 1 },
      { ...event("first"), eventId: "event-renamed" },
    ]) {
      expect(
        (await send(report([conflicting, event("must-rollback")]))).statusCode,
      ).toBe(409);
      expect(await counts()).toEqual(before);
    }
  });
  it("binds admission and durable replay to the existing exact binding and enrollment", async () => {
    const before = await counts();
    for (const [changes, payloadChanges, status] of [
      [{ bindingId: "nonexistent-binding" }, {}, 403],
      [{ bindingId: alternateBindingId }, {}, 409],
      [
        { enrollmentId: "another-approved-enrollment" },
        { enrollmentId: "another-approved-enrollment" },
        409,
      ],
    ] as const) {
      const changed = createProductionPlatform(fixture.pool, {
        ...config,
        hybridUsage: {
          ...config.hybridUsage!,
          pins: config.hybridUsage!.pins.map((pin) => ({ ...pin, ...changes })),
        },
      });
      try {
        expect(
          (
            await changed.app.inject({
              method: "POST",
              url: "/control/api/hybrid/usage",
              headers: { authorization: "Bearer " + token },
              payload: report([event("first")], payloadChanges),
            })
          ).statusCode,
        ).toBe(status);
      } finally {
        await changed.app.close();
      }
    }
    expect(await counts()).toEqual(before);
  });
  it("refuses unauthenticated, unapproved, cross-scope, expired and signature-tampered exports without writes", async () => {
    const before = await counts();
    expect(
      (await send(report([event("unauthenticated")]), "")).statusCode,
    ).toBe(401);
    expect(
      (await send(report([event("colleague")]), colleagueToken)).statusCode,
    ).toBe(403);
    for (const changes of [
      { scope: { ...scope, tenantId: "other" } },
      { scope: { ...scope, applicationId: "other-app" } },
      { scope: { ...scope, environment: "sandbox" } },
      { scope: { ...scope, runtimeId: "other-runtime" } },
      { enrollmentId: "other-enrollment" },
    ])
      expect((await send(report([event("denied")], changes))).statusCode).toBe(
        403,
      );
    for (const changed of [
      { ...event("bad-release"), releaseId: "unapproved-release" },
      { ...event("too-old"), startedAt: now - 61 },
      { ...event("future"), startedAt: now + 3600 },
    ])
      expect((await send(report([changed]))).statusCode).toBe(403);
    expect(
      (await send(report([event("wrong-key")], {}, root.privateKey)))
        .statusCode,
    ).toBe(403);
    const forged = report([event("signature")]);
    forged.payload.events[0]!.executionId = "tampered";
    expect((await send(forged)).statusCode).toBe(403);
    const expired = createProductionPlatform(fixture.pool, {
      ...config,
      hybridUsage: {
        ...config.hybridUsage!,
        pins: config.hybridUsage!.pins.map((pin) => ({
          ...pin,
          approval: { ...pin.approval, expiresAt: now },
        })),
      },
    });
    try {
      expect(
        (
          await expired.app.inject({
            method: "POST",
            url: "/control/api/hybrid/usage",
            headers: { authorization: "Bearer " + token },
            payload: report([event("expired")]),
          })
        ).statusCode,
      ).toBe(403);
    } finally {
      await expired.app.close();
    }
    expect(await counts()).toEqual(before);
  });
  it("rejects duplicate JSON keys, malformed exports, unbounded batches and self-supplied public keys", async () => {
    const before = await counts();
    const signed = report([event("malformed")]);
    const duplicate = canonicalJson(signed).replace(
      '"metric":"conversation"',
      '"metric":"conversation","metric":"conversation"',
    );
    expect((await send(duplicate)).statusCode).toBe(422);
    for (const input of [
      { ...signed, publicKey: config.hybridUsage!.pins[0]!.publicKey },
      report([event("duplicate"), event("duplicate")]),
      report(Array.from({ length: 257 }, (_, i) => event(String(i)))),
      report([{ ...event("bad-time"), startedAt: -1 }]),
      report([event("billing")], { purpose: "billing" }),
      { exports: [signed] },
    ])
      expect((await send(input)).statusCode).toBe(422);
    expect(
      (await send('{"oversized":"' + "x".repeat(65536) + '"}')).statusCode,
    ).toBe(413);
    expect(await counts()).toEqual(before);
  });
  it("explicitly provisions and re-verifies the optional immutable schema on an owned matching database identity", async () => {
    const url = new URL(fixtureUrl());
    url.username = "servinexa_demo";
    url.pathname = "/servinexa_demo";
    const schema = "hybrid_usage_" + randomUUID().replaceAll("-", "");
    const owned = new Pool({
      connectionString: url.toString(),
      options: "-csearch_path=" + schema,
    });
    try {
      await owned.query(`CREATE SCHEMA "${schema}"`);
      await owned.query(`CREATE FUNCTION studio_immutable_record() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'immutable fixture record'; END; $$`);
      await provisionHybridUsageSchema(owned);
      await verifyHybridUsageSchema(owned);
      await provisionHybridUsageSchema(owned);
      expect(
        (
          await owned.query(
            "SELECT count(*)::int AS count FROM servinexa_hybrid_usage_metadata",
          )
        ).rows[0].count,
      ).toBe(1);
      await expect(
        owned.query(
          "UPDATE servinexa_hybrid_usage_metadata SET digest='changed'",
        ),
      ).rejects.toThrow("immutable fixture record");
      await expect(
        owned.query("DELETE FROM servinexa_hybrid_usage_metadata"),
      ).rejects.toThrow("immutable fixture record");
    } finally {
      await owned.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await owned.end();
    }
  });
});
