import { randomUUID } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { Pool } from "pg";
import { describe, expect, it } from "vitest";
import { parseExperience } from "@servinexa/contracts";
import { parseRuntimeRetentionCatalog, loadRuntimeRetentionCatalog } from "../../apps/api/src/config/runtime-retention.js";
import { PostgresRuntimeRetention } from "../../apps/api/src/infrastructure/runtime-retention.js";
import { createRuntimeRetention } from "../../apps/api/src/bootstrap/runtime-retention.js";
import { provisionRuntimeRetentionSchema, verifyRuntimeRetentionSchema } from "../../apps/api/src/bootstrap/runtime-retention-schema.js";
import { fixtureUrl, poolFor, start, system, TOKENS } from "./support.js";
import { controlFor } from "../control/support.js";
import { installManagedConnectionReads } from "../control/managed-connection-schema.js";
import { CONTROL_TOKENS } from "../control/fixture-data.js";
import { advisoryLockId } from "../../apps/api/src/infrastructure/postgres-journal.js";
import { AuthorPreviewRuntime } from "../../apps/api/src/infrastructure/studio-runtime.js";
import { setTimeout as delay } from "node:timers/promises";
import { MockCapabilityExecutor } from "../../apps/api/src/infrastructure/mock-executor.js";

const now = 10000;
function policy(overrides: Record<string, unknown> = {}) {
  return {
    enabled: true, batchSize: 10, rowBudget: 100, tombstoneCapacity: 1000,
    markets: [{
      marketId: "synthetic-market", retentionSeconds: 100, legalHold: false,
      approval: { reference: "fixture-only", approvedBy: "fixture-operator",
        approvedAt: 1, expiresAt: 20000 },
      assignments: [{ tenantId: "default", applicationId: "app",
        environment: "sandbox", legalHold: false }],
    }],
    ...overrides,
  };
}
const catalog = (value = policy()) => parseRuntimeRetentionCatalog(JSON.stringify(value), now)!;
const migrations = ["demo/0000_baseline", "0001_control_plane", "0002_canonical_ussd", "0003_omnichannel"];

async function fixture(work: (s: ReturnType<typeof system>, schema: string) => Promise<void>) {
  const schema = "test_phase2_" + randomUUID().replaceAll("-", "");
  const administration = new Pool({ connectionString: fixtureUrl(), ssl: false });
  await administration.query(`CREATE SCHEMA ${schema}`);
  const pool = poolFor(schema);
  try {
    for (const migration of [...migrations, "runtime/0002_journal_retention"])
      await pool.query(readFileSync(`apps/api/migrations/${migration}.sql`, "utf8"));
    await installManagedConnectionReads(pool);
    await pool.query("INSERT INTO customers VALUES('default','Synthetic'),('other','Synthetic other')");
    await pool.query(`INSERT INTO studio_applications VALUES
      ('app','default','{"environment":"sandbox"}'),
      ('otherapp','default','{"environment":"sandbox"}'),
      ('production','default','{"environment":"production"}'),
      ('tenantapp','other','{"environment":"sandbox"}')`);
    const s = system(schema);
    try { await work(s, schema); } finally { await s.pool.end(); }
  } finally {
    await pool.end();
    await administration.query(`DROP SCHEMA ${schema} CASCADE`);
    await administration.end();
  }
}
async function terminal(s: ReturnType<typeof system>, id: string, app = "app") {
  const view = await start(s, "status-inquiry", id);
  const iid = view.outcome.state.pending!.request.invocation_id;
  const done = await s.service.executeMock(TOKENS.worker, id, iid, s.executor);
  expect(done.outcome.state.completed).toBe(true);
  await s.pool.query("INSERT INTO studio_simulations VALUES($1,$2,$3)", [
    id, app, JSON.stringify({ id, actor_id: "customer" }),
  ]);
  return iid;
}

describe("protected market retention configuration", () => {
  it("rejects duplicate hold, approval and scope keys instead of silently authorizing deletion", () => {
    const approved = JSON.stringify(policy());
    for (const ambiguous of [
      approved.replace('"legalHold":false', '"legalHold":true,"legalHold":false'),
      approved.replace('"approval":{', '"approval":null,"approval":{'),
      approved.replace('"tenantId":"default"', '"tenantId":"other","tenantId":"default"'),
    ]) expect(() => parseRuntimeRetentionCatalog(ambiguous, now)).toThrow();
  });
  it("defaults disabled and rejects unapproved, expired, ambiguous or oversized catalogs", () => {
    expect(parseRuntimeRetentionCatalog(undefined, now)).toBeUndefined();
    expect(parseRuntimeRetentionCatalog('{"enabled":false}', now)).toBeUndefined();
    for (const value of [
      { ...policy(), enabled: false },
      policy({ batchSize: 101 }),
      policy({ markets: [] }),
      policy({ markets: [{ ...policy().markets[0], retentionSeconds: 0 }] }),
      policy({ markets: [{ ...policy().markets[0], approval: null }] }),
      policy({ markets: [{ ...policy().markets[0], approval: {
        reference: "fixture", approvedBy: "fixture", approvedAt: 1, expiresAt: now,
      } }] }),
      policy({ markets: [{ ...policy().markets[0], assignments: [
        ...policy().markets[0]!.assignments, ...policy().markets[0]!.assignments,
      ] }] }),
    ]) expect(() => catalog(value)).toThrow();
    expect(() => parseRuntimeRetentionCatalog(" ".repeat(65537), now)).toThrow();
    expect(Object.isFrozen(catalog().markets[0]!.assignments[0])).toBe(true);
  });
  it("loads only an owner-private bounded regular non-symlink file", () => {
    const directory = `test-results/runtime-retention-config-${randomUUID()}`;
    mkdirSync(directory, { recursive: true });
    const file = `${process.cwd()}/${directory}/catalog.json`;
    const link = `${process.cwd()}/${directory}/link.json`;
    try {
      writeFileSync(file, JSON.stringify(policy()), { mode: 0o600 });
      expect(loadRuntimeRetentionCatalog({ SERVINEXA_RUNTIME_RETENTION_CATALOG_FILE: file }, now))
        .toEqual(catalog());
      chmodSync(file, 0o644);
      expect(() => loadRuntimeRetentionCatalog({ SERVINEXA_RUNTIME_RETENTION_CATALOG_FILE: file }, now)).toThrow();
      chmodSync(file, 0o600);
      symlinkSync(file, link);
      expect(() => loadRuntimeRetentionCatalog({ SERVINEXA_RUNTIME_RETENTION_CATALOG_FILE: link }, now)).toThrow();
    } finally { rmSync(directory, { recursive: true, force: true }); }
  });
});

it("purges real terminal execution/turn/confirmation rows and fences service and raw replay across restart", async () => {
  await fixture(async (s) => {
    const iid = await terminal(s, "old");
    await s.pool.query(readFileSync("apps/api/migrations/billing/0001_invoice_ledger.sql", "utf8"));
    await s.pool.query(`INSERT INTO servinexa_billing_records(customer_id,kind,id,document)
      VALUES('default','usage','old','{"tenant_id":"default","kind":"usage","id":"old","conversation_id":"old"}')`);
    const billing = (await s.pool.query("SELECT * FROM servinexa_billing_records")).rows;
    const conversation = (await s.pool.query("SELECT * FROM runtime_conversations WHERE id='old'")).rows[0];
    const invocation = (await s.pool.query("SELECT * FROM runtime_invocations WHERE id=$1", [iid])).rows[0];
    await s.pool.query(`INSERT INTO runtime_confirmations
      (id,invocation_id,tenant_id,actor_id,request_digest,created_at,expires_at,consumed_at)
      VALUES('confirmation',$1,'default','customer',$2,1000,1100,1050)`, [iid, "a".repeat(64)]);
    const before = (await s.pool.query("SELECT count(*)::int count FROM runtime_turns")).rows[0].count;
    expect(before).toBeGreaterThan(0);
    const maintainer = new PostgresRuntimeRetention(s.pool, catalog(), () => now);
    expect(await maintainer.purge()).toMatchObject({
      purged: 1, deletedRows: before + 3, replayFences: 4, capacityReached: false,
    });
    for (const table of ["runtime_conversations", "runtime_invocations", "runtime_turns", "runtime_confirmations"])
      expect((await s.pool.query(`SELECT count(*)::int count FROM ${table}`)).rows[0].count).toBe(0);
    expect((await s.pool.query("SELECT * FROM servinexa_billing_records")).rows).toEqual(billing);
    expect((await s.pool.query("SELECT count(*)::int count FROM studio_simulations")).rows[0].count).toBe(1);
    await expect(s.service.create(TOKENS.customer, "old", parseExperience(s.bundles["status-inquiry"]!.experience)))
      .rejects.toThrow();
    await expect(s.service.submitResult(TOKENS.worker, "old", iid, "old-claim", JSON.parse(invocation.result)))
      .rejects.toThrow();
    await expect(s.pool.query(`INSERT INTO runtime_conversations
      SELECT * FROM json_populate_record(NULL::runtime_conversations,$1::json)`,
    [JSON.stringify({ ...conversation, id: "different-conversation" })])).rejects.toThrow("replay refused");
    await terminal(s, "fresh-parent");
    for (const patch of [
      { id: iid, idempotency_key: "new-key" },
      { id: "new-invocation", idempotency_key: invocation.idempotency_key },
    ]) await expect(s.pool.query(`INSERT INTO runtime_invocations
      SELECT * FROM json_populate_record(NULL::runtime_invocations,$1::json)`,
    [JSON.stringify({ ...invocation, conversation_id: "fresh-parent", ...patch })]))
      .rejects.toThrow("replay refused");
    await expect(s.pool.query("DELETE FROM servinexa_runtime_replay_fences")).rejects.toThrow("immutable");
    await expect(s.pool.query("TRUNCATE servinexa_runtime_replay_fences")).rejects.toThrow("immutable");
    const restarted = new PostgresRuntimeRetention(s.pool, catalog(), () => now);
    expect((await restarted.purge()).purged).toBe(1);
    expect((await restarted.purge()).purged).toBe(0);
  });
});

it("purges authenticated author-preview namespaces without conflating the persisted simulation ID", async () => {
  await fixture(async (s) => {
    const simulation = {
      id: "0123456789abcdef0123456789abcdef", actor_id: "author",
      definition: JSON.stringify({
        schema_version: "1.1", id: "retention.preview", name: "Synthetic end",
        entry: "done", default_locale: "en", messages: { done: "Done" },
        variables: {}, capability_refs: {}, nodes: { done: { type: "end", message: "done" } },
      }),
      capabilities: "[]", canvas: { positions: {}, names: {} }, responses: {},
    };
    const runtime = new AuthorPreviewRuntime(s.journal, s.options.resultKey, () => 1000, async () => {});
    await runtime.run({
      actor_id: "author", tenant_id: "default", role: "admin", development: false,
      production_allowed: false, session_expires_at: 20000,
    }, simulation, "create");
    await s.pool.query("INSERT INTO studio_simulations VALUES($1,'app',$2)",
      [simulation.id, JSON.stringify(simulation)]);
    expect((await s.pool.query("SELECT id FROM runtime_conversations")).rows)
      .toEqual([{ id: "preview." + simulation.id }]);
    expect(await new PostgresRuntimeRetention(s.pool, catalog(), () => now).purge())
      .toMatchObject({ purged: 1, deletedRows: 1, replayFences: 2 });
    await expect(runtime.run({
      actor_id: "author", tenant_id: "default", role: "admin", development: false,
      production_allowed: false, session_expires_at: 20000,
    }, simulation, "create")).rejects.toThrow();
  });
});

it("purges known failed results and undispatched declines, not ambiguous claimed evidence", async () => {
  await fixture(async (s) => {
    const failed = await start(s, "status-inquiry", "failed-result");
    const executor = new MockCapabilityExecutor(s.capabilities, new Map([
      ["demo.lookup:1.0", { status: "failed" as const, outputs: {}, error_code: "VALIDATION_FAILED" }],
    ]), ["status.read"], s.options.resultKey);
    await s.service.executeMock(TOKENS.worker, "failed-result",
      failed.outcome.state.pending!.request.invocation_id, executor);
    const decline = await start(s, "service-request", "declined");
    await s.service.advance(TOKENS.customer, "declined", { type: "confirmation", confirmed: false },
      { revision: decline.revision, turn_id: "decline" });
    for (const id of ["failed-result", "declined"])
      await s.pool.query("INSERT INTO studio_simulations VALUES($1,'app',$2)",
        [id, JSON.stringify({ id, actor_id: "customer" })]);
    expect(await new PostgresRuntimeRetention(s.pool, catalog(), () => now).purge())
      .toMatchObject({ purged: 2, replayFences: 8 });
    expect((await s.pool.query("SELECT id FROM runtime_conversations")).rows).toEqual([]);
  });
});

it("preserves live, pending, unknown, ambiguous, young and cross-tenant/app/environment histories", async () => {
  await fixture(async (s) => {
    for (const id of ["target", "unknown", "ambiguous", "live", "pending", "young", "other-app", "prod", "other-tenant"])
      await terminal(s, id, id === "other-app" ? "otherapp" : id === "prod" ? "production" : id === "other-tenant" ? "tenantapp" : "app");
    await s.pool.query("UPDATE runtime_invocations SET status='unknown' WHERE conversation_id='unknown'");
    await s.pool.query("UPDATE runtime_invocations SET result_digest=NULL WHERE conversation_id='ambiguous'");
    await s.pool.query("UPDATE runtime_invocations SET status='claimed' WHERE conversation_id='pending'");
    await s.pool.query(`UPDATE runtime_conversations SET state=
      (state::jsonb||'{"completed":false,"expected_input":"menu"}')::text WHERE id='live'`);
    await s.pool.query("UPDATE runtime_conversations SET updated_at=$1 WHERE id='young'", [now]);
    await s.pool.query("DELETE FROM runtime_invocations WHERE conversation_id='other-tenant'");
    await s.pool.query("UPDATE runtime_conversations SET tenant_id='other' WHERE id='other-tenant'");
    const maintainer = new PostgresRuntimeRetention(s.pool, catalog(), () => now);
    expect((await maintainer.purge()).purged).toBe(1);
    expect((await s.pool.query("SELECT id FROM runtime_conversations ORDER BY id")).rows.map(({ id }) => id))
      .toEqual(["ambiguous", "live", "other-app", "other-tenant", "pending", "prod", "unknown", "young"]);
    const held = policy();
    await terminal(s, "held");
    held.markets[0]!.legalHold = true;
    expect((await new PostgresRuntimeRetention(s.pool, catalog(held), () => now).purge()).purged).toBe(0);
    held.markets[0]!.legalHold = false;
    held.markets[0]!.assignments[0]!.legalHold = true;
    expect((await new PostgresRuntimeRetention(s.pool, catalog(held), () => now).purge()).purged).toBe(0);
    expect((await new PostgresRuntimeRetention(s.pool, catalog(), () => 20000).purge()).purged).toBe(0);
  });
});

it("applies different operator-selected ages to exact market assignments", async () => {
  await fixture(async (s) => {
    await terminal(s, "short-market", "app");
    await terminal(s, "long-market", "otherapp");
    const configuration = policy();
    configuration.markets.push({
      ...configuration.markets[0]!, marketId: "synthetic-other-market",
      retentionSeconds: 20000,
      assignments: [{ tenantId: "default", applicationId: "otherapp",
        environment: "sandbox", legalHold: false }],
    });
    const maintainer = new PostgresRuntimeRetention(s.pool, catalog(configuration), () => now);
    expect((await maintainer.purge()).purged).toBe(1);
    expect((await maintainer.purge()).purged).toBe(0);
    expect((await s.pool.query("SELECT id FROM runtime_conversations")).rows)
      .toEqual([{ id: "long-market" }]);
    configuration.markets[1]!.retentionSeconds = 1;
    const changed = new PostgresRuntimeRetention(s.pool, catalog(configuration), () => now);
    expect((await changed.purge()).purged).toBe(0);
    expect((await changed.purge()).purged).toBe(1);
  });
});

it("preserves all channel-bound histories, active bindings and unexpired confirmation evidence", async () => {
  await fixture(async (s) => {
    const iid = await terminal(s, "session");
    await s.pool.query(`INSERT INTO runtime_confirmations
      (id,invocation_id,tenant_id,actor_id,request_digest,created_at,expires_at)
      VALUES('live-confirmation',$1,'default','customer',$2,1000,20000)`, [iid, "a".repeat(64)]);
    expect((await new PostgresRuntimeRetention(s.pool, catalog(), () => now).purge()).purged).toBe(0);
    await s.pool.query("UPDATE runtime_confirmations SET expires_at=1001");
    await s.pool.query(`INSERT INTO connect_bindings(id,application_id,document)
      VALUES('binding','app','{"local_active":true}')`);
    await s.pool.query(`INSERT INTO connect_channel_sessions VALUES
      ('channel-session','binding','app','default','{"expires_at":20000}')`);
    expect((await new PostgresRuntimeRetention(s.pool, catalog(), () => now).purge()).purged).toBe(0);
    expect((await s.pool.query("SELECT count(*)::int count FROM connect_bindings")).rows[0].count).toBe(1);
    expect((await s.pool.query("SELECT count(*)::int count FROM connect_channel_sessions")).rows[0].count).toBe(1);
  });
});

it("bounds batches and row budgets, survives restart and stops rather than evicting replay fences", async () => {
  await fixture(async (s) => {
    for (const id of ["a", "b", "c"]) await terminal(s, id);
    const limited = catalog(policy({ batchSize: 1, rowBudget: 4, tombstoneCapacity: 8 }));
    let maintainer = new PostgresRuntimeRetention(s.pool, limited, () => now);
    expect(await maintainer.purge()).toMatchObject({ examined: 1, purged: 1, replayFences: 4 });
    maintainer = new PostgresRuntimeRetention(s.pool, limited, () => now);
    expect(await maintainer.purge()).toMatchObject({ examined: 1, purged: 1 });
    expect(await maintainer.purge()).toMatchObject({ examined: 1, purged: 0, capacityReached: true });
    expect((await s.pool.query("SELECT count(*)::int count FROM servinexa_runtime_replay_fences")).rows[0].count).toBe(8);
    expect((await s.pool.query("SELECT id FROM runtime_conversations")).rows).toEqual([{ id: "c" }]);
    expect((await new PostgresRuntimeRetention(s.pool, catalog(policy({ rowBudget: 4 })), () => now).purge()).purged).toBe(1);
  });
});

it("keeps every nonterminal status and skips concurrent journal/identity work without starving later batches", async () => {
  await fixture(async (s) => {
    const statuses = ["awaiting_authorization", "awaiting_confirmation", "ready", "claimed", "unknown"];
    for (const [index, status] of statuses.entries()) {
      const id = `a-inflight-${index}`;
      await terminal(s, id);
      await s.pool.query("UPDATE runtime_invocations SET status=$1 WHERE conversation_id=$2", [status, id]);
    }
    await terminal(s, "z-terminal");
    const maintainer = new PostgresRuntimeRetention(s.pool, catalog(policy({ batchSize: 1 })), () => now);
    for (let index = 0; index < statuses.length; index++) {
      expect(await maintainer.purge()).toMatchObject({ examined: 1, purged: 0 });
    }
    const active = await s.pool.connect();
    try {
      await active.query("BEGIN");
      await active.query("SELECT pg_advisory_xact_lock($1::bigint)", [
        advisoryLockId("canonical:z-terminal").toString(),
      ]);
      expect(await maintainer.purge()).toMatchObject({ examined: 1, purged: 0 });
      await active.query("ROLLBACK");
      const resumed = new PostgresRuntimeRetention(s.pool, catalog(), () => now);
      await active.query("BEGIN");
      await active.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
        ["servinexa.retention:c:z-terminal"]);
      expect((await resumed.purge()).purged).toBe(0);
      await active.query("ROLLBACK");
      expect((await resumed.purge()).purged).toBe(1);
      expect((await s.pool.query("SELECT count(*)::int count FROM runtime_conversations")).rows[0].count)
        .toBe(statuses.length);
    } finally { await active.query("ROLLBACK"); active.release(); }
  });
});

it("uses the indexed age keyset and refuses oversized histories rather than partly deleting them", async () => {
  await fixture(async (s) => {
    await terminal(s, "bounded");
    await s.pool.query(`INSERT INTO runtime_turns
      SELECT 'bounded','extra-'||n,'customer',repeat('a',64),'{}',1,1000
      FROM generate_series(1,10)n`);
    const capacity = (await s.pool.query("SELECT used FROM servinexa_runtime_retention_capacity")).rows;
    expect(await new PostgresRuntimeRetention(s.pool, catalog(policy({ rowBudget: 4 })), () => now).purge())
      .toMatchObject({ purged: 0, deletedRows: 0, replayFences: 0 });
    expect((await s.pool.query("SELECT count(*)::int count FROM runtime_turns")).rows[0].count).toBe(11);
    expect((await s.pool.query("SELECT used FROM servinexa_runtime_retention_capacity")).rows).toEqual(capacity);
    await s.pool.query(`INSERT INTO runtime_conversations
      (id,tenant_id,actor_id,execution_id,definition,definition_digest,capabilities,state,revision,created_at,updated_at)
      SELECT 'unrelated-'||n,'other','outsider','unrelated-execution-'||n,
      '{}',repeat('a',64),'[]','{}',0,1,1 FROM generate_series(1,2000)n`);
    await s.pool.query("ANALYZE runtime_conversations");
    const plan = await s.pool.query(`EXPLAIN(ANALYZE,FORMAT JSON)
      SELECT * FROM runtime_conversations WHERE tenant_id=$1 AND updated_at<$2
      AND (updated_at,id)>($3,$4) ORDER BY updated_at,id LIMIT $5`,
    ["default", 9900, 0, "", 1]);
    expect(JSON.stringify(plan.rows)).toContain("servinexa_runtime_retention_age");
    expect(await new PostgresRuntimeRetention(s.pool, catalog(), () => now).purge())
      .toMatchObject({ purged: 1, deletedRows: 13 });
  });
});

it("fences stale concurrent retries that were already waiting when the purge committed", async () => {
  await fixture(async (s) => {
    await terminal(s, "concurrent");
    const row = (await s.pool.query("SELECT * FROM runtime_conversations WHERE id='concurrent'")).rows[0];
    await s.pool.query(`CREATE FUNCTION fixture_retention_pause() RETURNS trigger
      LANGUAGE plpgsql AS $$ BEGIN
        PERFORM pg_advisory_xact_lock(770624); RETURN NULL;
      END $$;
      CREATE TRIGGER fixture_retention_pause AFTER INSERT ON servinexa_runtime_replay_fences
      FOR EACH STATEMENT EXECUTE FUNCTION fixture_retention_pause()`);
    const pause = await s.pool.connect();
    await pause.query("BEGIN");
    await pause.query("SELECT pg_advisory_xact_lock(770624)");
    const purging = new PostgresRuntimeRetention(s.pool, catalog(), () => now).purge()
      .catch((error: unknown) => error);
    try {
      let blocked = false;
      for (let attempt = 0; attempt < 200; attempt++) {
        blocked = (await pause.query(`SELECT EXISTS(
          SELECT 1 FROM pg_locks WHERE locktype='advisory'
          AND objid=770624 AND NOT granted) blocked`)).rows[0].blocked;
        if (blocked) break;
        await delay(10);
      }
      expect(blocked).toBe(true);
      const replay = s.pool.query(`INSERT INTO runtime_conversations
        SELECT * FROM json_populate_record(NULL::runtime_conversations,$1::json)`,
      [JSON.stringify({ ...row, id: "concurrent-new-id" })])
        .then(() => null, (error: unknown) => error);
      const serviceReplay = s.service.create(TOKENS.customer, "concurrent",
        parseExperience(s.bundles["status-inquiry"]!.experience))
        .then(() => null, (error: unknown) => error);
      await delay(20);
      await pause.query("COMMIT");
      expect(await purging).toMatchObject({ purged: 1 });
      expect(await replay).toMatchObject({ message: expect.stringContaining("replay refused") });
      expect(await serviceReplay).toBeInstanceOf(Error);
      expect((await s.pool.query("SELECT id FROM runtime_conversations")).rows).toEqual([]);
    } finally {
      await pause.query("ROLLBACK");
      pause.release();
      await purging;
    }
  });
});

it("requires explicit guarded provisioning, verifies startup, and keeps metadata immutable", async () => {
  const connectionString = process.env.SERVINEXA_RETENTION_SCHEMA_DATABASE_URL;
  if (!connectionString || !/^postgresql:\/\/servinexa_demo@127\.0\.0\.1:\d+\/servinexa_demo$/.test(connectionString))
    throw new Error("Owned dedicated bootstrap fixture required");
  const pool = new Pool({ connectionString, ssl: false });
  try {
    expect(await createRuntimeRetention(pool, undefined, () => now)).toBeUndefined();
    await expect(createRuntimeRetention(pool, catalog(), () => now)).rejects.toThrow();
    for (const migration of migrations)
      await pool.query(readFileSync(`apps/api/migrations/${migration}.sql`, "utf8"));
    await provisionRuntimeRetentionSchema(pool);
    await provisionRuntimeRetentionSchema(pool);
    await expect(verifyRuntimeRetentionSchema(pool)).resolves.toBeUndefined();
    expect(await createRuntimeRetention(pool, catalog(), () => now)).toBeInstanceOf(PostgresRuntimeRetention);
    await expect(pool.query("UPDATE servinexa_runtime_retention_metadata SET digest='changed'"))
      .rejects.toThrow("immutable");
    await pool.query("ALTER TABLE runtime_conversations DISABLE TRIGGER servinexa_runtime_conversation_replay_guard");
    await expect(verifyRuntimeRetentionSchema(pool)).rejects.toThrow("replay guards");
  } finally { await pool.end(); }
  await fixture(async (s) => {
    await expect(provisionRuntimeRetentionSchema(s.pool)).rejects.toThrow("dedicated");
  });
});

it("integrates authenticated preview purge and published-session retention refusal through real HTTP", async () => {
    await fixture(async (s) => {
      let time = 1000;
      const control = controlFor(s.pool, undefined, () => time);
      await control.app.listen({ host: "127.0.0.1", port: 0 });
      const address = control.app.server.address();
      if (!address || typeof address === "string") throw new Error("Owned HTTP fixture required");
      const base = `http://127.0.0.1:${address.port}/control/api`;
      const request = async (path: string, payload?: object, token = CONTROL_TOKENS.admin) =>
        fetch(base + path, { method: payload ? "POST" : "GET",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          ...(payload ? { body: JSON.stringify(payload) } : {}),
        });

        async function verifyPublishedSessionPreservation() {
          await fixture(async (s) => {
            await s.pool.query(readFileSync("apps/api/migrations/sandbox/0001_usage.sql", "utf8"));
            let time = 1000;
            const control = controlFor(s.pool, undefined, () => time);
            await control.app.listen({ host: "127.0.0.1", port: 0 });
            const address = control.app.server.address();
            if (!address || typeof address === "string") throw new Error("Owned HTTP fixture required");
            const base = `http://127.0.0.1:${address.port}/control/api/channels/web-chat/conversations`;
            const request = (path: string, payload?: object) => fetch(base + path, {
              method: payload ? "POST" : "GET",
              headers: { authorization: `Bearer ${CONTROL_TOKENS.admin}`, "content-type": "application/json" },
              ...(payload ? { body: JSON.stringify(payload) } : {}),
            });
            try {
              const actor = await control.identity.verify(CONTROL_TOKENS.admin);
              const app = await control.control.createApplication(actor, "Synthetic published retention", "");
              const draft = await control.control.saveDraft(actor, app.id, {
                definition: JSON.stringify({
                  schema_version: "1.1", id: "retention.published", name: "Synthetic end",
                  entry: "done", default_locale: "en", messages: { done: "Done" },
                  variables: {}, capability_refs: {}, nodes: { done: { type: "end", message: "done" } },
                }),
                capabilities: "[]", canvas: { positions: {}, names: {} },
                title: "Synthetic published session", base_version: 0,
              });
              const version = await control.control.publish(actor, app.id, draft.id, draft.revision);
              const binding = await control.channels.bind(actor, app.id, {
                channel: "web_chat", version_id: version.id, name: "Synthetic published binding",
              });
              const response = await request("", {
                binding_id: binding.id, client_id: "published-retention", locale: "en",
              });
              expect(response.status, await response.clone().text()).toBe(200);
              const conversation = await response.json() as { id: string; expires_at: number };
              expect((await s.pool.query("SELECT state::jsonb->>'completed' completed FROM runtime_conversations"))
                .rows[0].completed).toBe("true");
              const tables = [
                "runtime_conversations", "runtime_invocations", "runtime_turns", "runtime_confirmations",
                "connect_channel_sessions", "connect_channel_receipts", "connect_bindings",
                "studio_versions", "studio_audit",
              ];
              const snapshot = () => Promise.all(tables.map(async (table) =>
                (await s.pool.query(`SELECT * FROM ${table} ORDER BY 1`)).rows));
              const before = await snapshot();
              const configuration = policy();
              configuration.markets[0]!.approval.expiresAt = 200000;
              configuration.markets[0]!.assignments[0]!.applicationId = app.id;
              time = now;
              const retention = new PostgresRuntimeRetention(s.pool, catalog(configuration), () => time);
              expect(await retention.purge()).toMatchObject({ purged: 0, deletedRows: 0, replayFences: 0 });
              expect((await request("/" + conversation.id)).status).toBe(200);
              expect(await snapshot()).toEqual(before);
              time = conversation.expires_at;
              expect(await retention.purge()).toMatchObject({ purged: 0, deletedRows: 0, replayFences: 0 });
              const expired = await request("/" + conversation.id);
              expect(expired.status).toBe(410);
              expect(await expired.json()).toEqual({ error: "CONVERSATION_EXPIRED" });
              expect(await snapshot()).toEqual(before);
              const input = await request("/" + conversation.id + "/messages", {
                message_id: "stale-after-expiry", sequence: 1, input: { type: "text", text: "synthetic" },
              });
              expect(input.status).toBe(410);
              const after = await snapshot();
              const receiptIndex = tables.indexOf("connect_channel_receipts");
              expect(after.filter((_, index) => index !== receiptIndex))
                .toEqual(before.filter((_, index) => index !== receiptIndex));
              expect(after[receiptIndex]).toEqual(expect.arrayContaining(before[receiptIndex]!));
              expect(after[receiptIndex]).toHaveLength(before[receiptIndex]!.length + 1);
              expect(after[receiptIndex]!.find((receipt) => receipt.message_id === "stale-after-expiry"))
                .toMatchObject({ response: null, session_id: conversation.id });
            } finally { await control.app.close(); }
          });
        }
      try {
        const created = await request("/studio/apps", { name: "Synthetic retention HTTP", description: "" });
        expect(created.status).toBe(201);
        const app = await created.json() as { id: string };
        const document = {
          definition: JSON.stringify({
            schema_version: "1.1", id: "retention.http", name: "Synthetic end",
            entry: "done", default_locale: "en", messages: { done: "Done" },
            variables: {}, capability_refs: {}, nodes: { done: { type: "end", message: "done" } },
          }),
          capabilities: "[]", canvas: { positions: {}, names: {} },
        };
        const saved = await request(`/studio/apps/${app.id}/drafts`, {
          ...document, title: "Synthetic retained publication", base_version: 0,
        });
        expect(saved.status, await saved.clone().text()).toBe(201);
        const draft = await saved.json() as { id: string; revision: number };
        expect((await request(`/studio/apps/${app.id}/drafts/${draft.id}/publish`, {
          revision: draft.revision,
        })).status).toBe(200);
        const preview = await request(`/studio/apps/${app.id}/simulations`, document);
        expect(preview.status, await preview.clone().text()).toBe(201);
        const simulation = await preview.json() as { id: string };
        const path = `/studio/apps/${app.id}/simulations/${simulation.id}`;
        expect((await request(path)).status).toBe(200);
        expect((await request(path, undefined, CONTROL_TOKENS.outsider)).status).toBe(404);
        const before = (await s.pool.query(`SELECT
          (SELECT count(*) FROM studio_versions)::int versions,
          (SELECT count(*) FROM studio_audit)::int audit,
          (SELECT count(*) FROM studio_drafts)::int drafts`)).rows[0];
        time = now;
        const configuration = policy();
        configuration.markets[0]!.assignments[0]!.applicationId = app.id;
        const retention = new PostgresRuntimeRetention(s.pool, catalog(configuration), () => time);
        expect(await retention.purge()).toMatchObject({ purged: 1, deletedRows: 1, replayFences: 2 });
        const expired = await request(path);
        expect(expired.status).toBe(409);
        expect((await expired.json() as { error: string }).error).toBe("INTERNAL_ERROR");
        expect((await s.pool.query("SELECT id FROM runtime_conversations WHERE id=$1", [simulation.id])).rows)
          .toEqual([]);
        expect((await s.pool.query(`SELECT
          (SELECT count(*) FROM studio_versions)::int versions,
          (SELECT count(*) FROM studio_audit)::int audit,
          (SELECT count(*) FROM studio_drafts)::int drafts`)).rows[0]).toEqual(before);
        expect((await request(`/studio/apps/${app.id}/simulations`, document)).status).toBe(201);
        expect((await request("/runtime/retention")).status).toBe(404);
        await verifyPublishedSessionPreservation();
      } finally { await control.app.close(); }
  });
});
