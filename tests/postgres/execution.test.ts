import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { describe, expect, test } from "vitest";
import { getTableConfig } from "drizzle-orm/pg-core";
import { canonicalJson, cloneJson, parseExperience, parseInvocationRequest, parseJson, signResult, unsignedResult, type InvocationRequest } from "@servinexa/contracts";
import { createApp } from "../../apps/api/src/app.js";
import { DevelopmentAuthenticator } from "../../apps/api/src/infrastructure/development-auth.js";
import { TrustedExecutionService } from "../../apps/api/src/application/execution.js";
import type { InvocationJournal, JournalTransaction } from "../../apps/api/src/application/journal.js";
import { advisoryLockId } from "../../apps/api/src/infrastructure/postgres-journal.js";
import * as schema from "../../apps/api/src/infrastructure/schema.js";
import { runScenario, type Scenario } from "./parity.js";
import { KEY, TOKENS, fixtureUrl, prepare, python, snapshot, start, system, type System } from "./support.js";

const scenarios = JSON.parse(readFileSync("tests/postgres/scenarios.json", "utf8")) as Scenario[];
describe("frozen Python/TypeScript PostgreSQL equivalence", () => {
  for (const scenario of scenarios) test(scenario.name, async () => {
    const tsSchema = await prepare(), pySchema = await prepare();
    const reference = python("run", pySchema, scenario.steps);
    expect(await runScenario(tsSchema, scenario.steps)).toEqual(reference);
  });
});
async function withSystem(work: (s: System, schema: string) => Promise<void>) {
  const schema = await prepare(), s = system(schema);
  try { await work(s, schema); } finally { await s.pool.end(); }
}
async function invocation(s: System, id: string): Promise<Record<string, unknown>> {
  return (await s.pool.query<Record<string, unknown>>("SELECT * FROM runtime_invocations WHERE id=$1", [id])).rows[0]!;
}
function faulting(journal: InvocationJournal, operation: keyof JournalTransaction): InvocationJournal {
  return {
    transaction: (key, work) => journal.transaction(key, tx => work(new Proxy(tx, {
      get(target, name, receiver) {
        const value: unknown = Reflect.get(target, name, receiver);
        if (name === operation && typeof value === "function") return async (...args: unknown[]) => {
          await Reflect.apply(value, target, args);
          throw new Error("private-customer-payload-provider-credential");
        };
        return typeof value === "function" ? value.bind(target) as unknown : value;
      },
    }))),
  };
}
async function authorizeWrite(s: System, cid = "conversation") {
  const view = await start(s, "service-request", cid), request = view.outcome.state.pending!.request;
  const evidence = await s.service.issueConfirmation(TOKENS.customer, cid, request.invocation_id, { input_digest: request.input_digest });
  const ready = await s.service.authorize(TOKENS.customer, cid, request.invocation_id, evidence);
  return { ready, evidence, request: ready.outcome.state.pending!.request };
}
test("signed 64-bit advisory identifiers match Python without Number narrowing", async () => {
  const keys = Array.from({ length: 32 }, (_, i) => `canonical:lock-${i}`);
  keys.push("canonical:unicode-é");
  const actual = keys.map(key => advisoryLockId(key).toString());
  expect(actual).toEqual(python("locks", "unused", keys));
  expect(actual.some(value => BigInt(value) < 0n)).toBe(true);
  expect(actual.some(value => BigInt(value) > BigInt(Number.MAX_SAFE_INTEGER))).toBe(true);
});
test("Alembic head retains exact column types, epoch timestamps, constraints and dispatch indexes", async () => withSystem(async s => {
  expect((await s.pool.query("SELECT version_num FROM alembic_version")).rows[0].version_num).toBe("0005");
  const columns = (await s.pool.query("SELECT table_name,column_name,data_type,is_nullable,character_maximum_length,column_default FROM information_schema.columns WHERE table_schema=current_schema() AND table_name LIKE 'runtime_%'")).rows;
  for (const table of [schema.conversations, schema.invocations, schema.confirmations, schema.turns]) {
    const definition = getTableConfig(table), actual = columns.filter(row => row.table_name === definition.name);
    expect(actual).toHaveLength(definition.columns.length);
    for (const column of definition.columns) {
      const row = actual.find(row => row.column_name === column.name);
      expect(row, column.name).toBeDefined();
      const type = row.data_type === "character varying" ? `varchar(${row.character_maximum_length})` : row.data_type;
      expect(type, column.name).toBe(column.getSQLType());
      expect(row.is_nullable, column.name).toBe(column.notNull ? "NO" : "YES");
      expect(row.column_default, column.name).toBeNull();
      expect(column.hasDefault, column.name).toBe(false);
    }
  }
  expect(columns.filter(row => /_at$|lease_until$/.test(row.column_name)).every(row => row.data_type === "double precision" && row.column_default === null)).toBe(true);
  expect(columns.filter(row => ["definition", "capabilities", "state", "request", "result", "receipts", "outcome"].includes(row.column_name)).every(row => row.data_type === "text")).toBe(true);
  const constraints = (await s.pool.query("SELECT conname,contype FROM pg_constraint WHERE connamespace=current_schema()::regnamespace AND conrelid::regclass::text LIKE 'runtime_%'")).rows;
  for (const name of ["runtime_conversations_execution_id_key", "runtime_conversations_id_tenant_id_key", "runtime_invocations_idempotency_key_key", "runtime_invocations_conversation_id_tenant_id_fkey", "runtime_confirmations_invocation_id_tenant_id_fkey", "runtime_turns_pkey"]) expect(constraints.some(row => row.conname === name)).toBe(true);
  expect(constraints.filter(row => row.contype === "c")).toHaveLength(3);
  for (const table of [schema.conversations, schema.invocations, schema.confirmations, schema.turns]) {
    const declared = getTableConfig(table);
    for (const constraint of [...declared.foreignKeys, ...declared.uniqueConstraints]) expect(constraints.some(row => row.conname === constraint.getName())).toBe(true);
    for (const check of declared.checks) expect(constraints.some(row => row.conname === check.name && row.contype === "c")).toBe(true);
  }
  const indexes = (await s.pool.query("SELECT indexname FROM pg_indexes WHERE schemaname=current_schema()")).rows.map(row => row.indexname);
  expect(indexes).toContain("runtime_conversation_tenant");
  expect(indexes).toContain("runtime_invocation_dispatch");
  const view = await start(s), iid = view.outcome.state.pending!.request.invocation_id;
  for (const query of [
    "UPDATE runtime_invocations SET attempts=2 WHERE id=$1",
    "UPDATE runtime_invocations SET status='invalid' WHERE id=$1",
    "UPDATE runtime_invocations SET tenant_id='other' WHERE id=$1",
  ]) await expect(s.pool.query(query, [iid])).rejects.toMatchObject({ code: expect.stringMatching(/^235(14|03)$/) });
  expect((await invocation(s, iid)).status).toBe("ready");
  await expect(s.pool.query("INSERT INTO runtime_invocations (id,tenant_id,conversation_id,idempotency_key,request,request_digest,status,attempts,receipts,created_at,updated_at) SELECT $1,tenant_id,conversation_id,idempotency_key,request,request_digest,status,attempts,receipts,created_at,updated_at FROM runtime_invocations WHERE id=$2", ["f".repeat(64), iid])).rejects.toMatchObject({ code: "23505" });
}));
test("rollback removes state changes and dispatch intent and redacts driver failures", async () => withSystem(async s => {
  const first = await s.service.create(TOKENS.customer, "conversation", parseExperience(s.bundles["status-inquiry"]!.experience));
  const before = await snapshot(s.pool);
  const failing = new TrustedExecutionService({ ...s.options, journal: faulting(s.journal, "insertInvocation") });
  await expect(failing.advance(TOKENS.customer, "conversation", { type: "value", value: "synthetic" }, { revision: first.revision, turn_id: "first" })).rejects.toThrow("INTERNAL_ERROR");
  expect(await snapshot(s.pool)).toBe(before);
  expect(JSON.stringify(s.logs)).not.toContain("private-customer-payload");
}));
test("confirmation consumption and result commitment are transactionally atomic", async () => withSystem(async s => {
  const waiting = await start(s, "service-request"), request = waiting.outcome.state.pending!.request;
  const evidence = await s.service.issueConfirmation(TOKENS.customer, "conversation", request.invocation_id, { input_digest: request.input_digest });
  const before = await snapshot(s.pool);
  const failing = new TrustedExecutionService({ ...s.options, journal: faulting(s.journal, "saveConversation") });
  await expect(failing.authorize(TOKENS.customer, "conversation", request.invocation_id, evidence)).rejects.toThrow("INTERNAL_ERROR");
  expect(await snapshot(s.pool)).toBe(before);
  await s.service.authorize(TOKENS.customer, "conversation", request.invocation_id, evidence);
  const claim = await s.service.claim(TOKENS.worker, "conversation", request.invocation_id), receipt = s.executor.execute(claim.request);
  const claimed = await snapshot(s.pool);
  await expect(failing.submitResult(TOKENS.worker, "conversation", claim.invocation_id, claim.token, receipt)).rejects.toThrow("INTERNAL_ERROR");
  expect(await snapshot(s.pool)).toBe(claimed);
  await s.service.submitResult(TOKENS.worker, "conversation", claim.invocation_id, claim.token, receipt);
}));
test("dispatch fence persists exactly once locally and rolls back on failed commitment", async () => withSystem(async s => {
  const view = await start(s), iid = view.outcome.state.pending!.request.invocation_id;
  const claim = await s.service.claim(TOKENS.worker, "conversation", iid, 300);
  const failing = new TrustedExecutionService({ ...s.options, journal: faulting(s.journal, "updateInvocation") });
  await expect(failing.authorizeDispatch(TOKENS.worker, "conversation", iid, claim.token, claim.request, "a".repeat(64))).rejects.toThrow("INTERNAL_ERROR");
  expect((await invocation(s, iid)).dispatch_started_at).toBeNull();
  await s.service.authorizeDispatch(TOKENS.worker, "conversation", iid, claim.token, claim.request, "a".repeat(64));
  expect((await invocation(s, iid)).dispatch_started_at).toBe(1000);
  await expect(s.service.authorizeDispatch(TOKENS.worker, "conversation", iid, claim.token, claim.request, "a".repeat(64))).rejects.toThrow("DISPATCH_CONFLICT");
}));
test("payload mutation invalidates evidence without consuming it", async () => withSystem(async s => {
  const waiting = await start(s, "service-request"), request = waiting.outcome.state.pending!.request;
  const evidence = await s.service.issueConfirmation(TOKENS.customer, "conversation", request.invocation_id, { input_digest: request.input_digest });
  const modified = cloneJson(request);
  modified.inputs.description = "Modified description";
  await s.pool.query("UPDATE runtime_invocations SET request=$1 WHERE id=$2", [canonicalJson(modified), request.invocation_id]);
  await expect(s.service.authorize(TOKENS.customer, "conversation", request.invocation_id, evidence)).rejects.toThrow("REQUEST_CHANGED");
  expect((await s.pool.query("SELECT consumed_at FROM runtime_confirmations WHERE id=$1", [evidence])).rows[0].consumed_at).toBeNull();
}));
test("authority, risk and exact capability are rechecked at claim and dispatch", async () => withSystem(async s => {
  const { request } = await authorizeWrite(s), iid = request.invocation_id;
  const modified = s.capabilities.map(cap => cloneJson(cap)); modified[1]!.description = "Changed registration";
  const changed = new TrustedExecutionService({ ...s.options, capabilities: modified });
  await expect(changed.claim(TOKENS.worker, "conversation", iid)).rejects.toThrow("CAPABILITY_CHANGED");
  const claim = await s.service.claim(TOKENS.worker, "conversation", iid, 300);
  s.clock.now += 121;
  await expect(s.service.authorizeDispatch(TOKENS.worker, "conversation", iid, claim.token, claim.request, "a".repeat(64))).rejects.toThrow("CONFIRMATION_EXPIRED");
  s.clock.now = 1000;
  s.auth.revoke(TOKENS.customer);
  await expect(s.service.authorizeDispatch(TOKENS.worker, "conversation", iid, claim.token, claim.request, "a".repeat(64))).rejects.toThrow("AUTH_REQUIRED");
  expect((await invocation(s, iid)).dispatch_started_at).toBeNull();
}));
test("secret-bearing schema names, known credentials and provider exceptions are redacted", async () => withSystem(async s => {
  const first = await s.service.create(TOKENS.customer, "conversation", parseExperience(s.bundles["status-inquiry"]!.experience));
  for (const value of [TOKENS.customer, "Bearer synthetic-private-value", "-----BEGIN PRIVATE KEY-----"]) {
    await expect(s.service.advance(TOKENS.customer, "conversation", { type: "value", value }, { revision: first.revision, turn_id: "secret" })).rejects.toThrow("SECRET_PAYLOAD");
  }
  const before = await snapshot(s.pool);
  const definition = parseExperience(s.bundles["service-request"]!.experience);
  definition.variables.password = definition.variables.description!;
  delete definition.variables.description;
  const node = definition.nodes.description!;
  if (node.type !== "collect") throw new Error("Invalid fixture");
  node.variable = "password";
  const action = definition.nodes.submit!;
  if (action.type !== "action") throw new Error("Invalid fixture");
  action.inputs.description = "password";
  await expect(s.service.create(TOKENS.customer, "secret-schema", definition)).rejects.toThrow("SECRET_PAYLOAD");
  expect(await snapshot(s.pool)).toBe(before);
  const view = await s.service.advance(TOKENS.customer, "conversation", { type: "value", value: "synthetic" }, { revision: first.revision, turn_id: "first" });
  const iid = view.outcome.state.pending!.request.invocation_id;
  const unknown = await s.service.executeMock(TOKENS.worker, "conversation", iid, { kind: "deterministic_mock", execute: () => { throw new Error("provider-private-secret-text"); } });
  expect(unknown.invocation_status).toBe("unknown");
  expect(JSON.stringify(s.logs)).not.toContain("provider-private");
  expect((await invocation(s, iid)).result).not.toContain("provider-private");
  await expect(s.service.claim(TOKENS.worker, "conversation", iid)).rejects.toThrow("INVOCATION_CONFLICT");
}));
test("cross-session results, symbolic error allowlist and receipt bound cannot partially commit", async () => withSystem(async s => {
  const first = await start(s, "status-inquiry", "first"), second = await start(s, "status-inquiry", "second");
  const a = await s.service.claim(TOKENS.worker, "first", first.outcome.state.pending!.request.invocation_id);
  const b = await s.service.claim(TOKENS.worker, "second", second.outcome.state.pending!.request.invocation_id);
  const result = s.executor.execute(a.request), before = await snapshot(s.pool);
  await expect(s.service.submitResult(TOKENS.worker, "second", b.invocation_id, b.token, result)).rejects.toThrow("STALE_RESULT");
  const invalid = signResult({ ...unsignedResult(result), status: "failed", outputs: {}, error_code: "private-provider-error" }, KEY);
  await expect(s.service.submitResult(TOKENS.worker, "first", a.invocation_id, a.token, invalid)).rejects.toThrow("INVALID_ERROR_CODE");
  expect(await snapshot(s.pool)).toBe(before);
  await s.pool.query("UPDATE runtime_invocations SET receipts=$1 WHERE id=$2", [canonicalJson(Object.fromEntries(Array.from({ length: 32 }, (_, i) => [i.toString(16).padStart(64, "0"), {}]))), a.invocation_id]);
  await expect(s.service.submitResult(TOKENS.worker, "first", a.invocation_id, a.token, result)).rejects.toThrow("RECEIPT_LIMIT");
  expect((await invocation(s, a.invocation_id)).result).toBeNull();
}));
test("expired authentication, wrong executor identity and mismatched grant risks cannot use a valid receipt", async () => withSystem(async s => {
  const view = await start(s), iid = view.outcome.state.pending!.request.invocation_id;
  const claim = await s.service.claim(TOKENS.worker, "conversation", iid), result = s.executor.execute(claim.request);
  const owner = s.auth.verify(TOKENS.customer, "customer", 1000), principal = s.auth.verify(TOKENS.worker, "executor", 1000);
  for (const [replacement, code] of [
    [{ ...principal, expires_at: 1000 }, "AUTH_REQUIRED"],
    [{ ...principal, actor_id: "different_worker" }, "CLAIM_INVALID"],
    [{ ...principal, grants: principal.grants.map(grant => ({ ...grant, risks: ["R3"] })) }, "FORBIDDEN"],
    [{ ...principal, grants: principal.grants.map(grant => ({ ...grant, version: "2.0" })) }, "FORBIDDEN"],
  ] as const) {
    const auth = new DevelopmentAuthenticator(new Map([[TOKENS.customer, owner], [TOKENS.worker, replacement]]));
    const changed = new TrustedExecutionService({ ...s.options, authenticator: auth });
    await expect(changed.submitResult(TOKENS.worker, "conversation", iid, claim.token, result)).rejects.toThrow(code);
  }
  expect((await invocation(s, iid)).result).toBeNull();
}));
test("result-commit failure after a mock operation becomes unknown rather than an automatic retry", async () => withSystem(async s => {
  const view = await start(s), iid = view.outcome.state.pending!.request.invocation_id;
  const journal: InvocationJournal = {
    transaction: (key, work) => s.journal.transaction(key, tx => work(new Proxy(tx, {
      get(target, name, receiver) {
        if (name === "updateInvocation") return async (id: string, patch: Parameters<typeof tx.updateInvocation>[1]) => {
          await target.updateInvocation(id, patch);
          if (patch.status === "succeeded") throw new Error("private-commit-failure");
        };
        const value: unknown = Reflect.get(target, name, receiver);
        return typeof value === "function" ? value.bind(target) as unknown : value;
      },
    }))),
  };
  const changed = new TrustedExecutionService({ ...s.options, journal });
  const unknown = await changed.executeMock(TOKENS.worker, "conversation", iid, s.executor);
  expect(unknown.invocation_status).toBe("unknown");
  expect(s.executor.executions).toBe(1);
  expect(unknown.outcome.state.values.status).toBeUndefined();
  await expect(changed.executeMock(TOKENS.worker, "conversation", iid, s.executor)).rejects.toThrow("INVOCATION_CONFLICT");
  expect(JSON.stringify(s.logs)).not.toContain("private-commit-failure");
  const definitive = s.executor.execute(unknown.outcome.state.pending!.request);
  expect((await s.service.reconcile(TOKENS.reconciler, "conversation", iid, definitive)).outcome.status).toBe("completed");
  expect(s.executor.executions).toBe(1);
}));
test("lease expiration alone does not fabricate failure or reject an authenticated late result", async () => withSystem(async s => {
  const view = await start(s), iid = view.outcome.state.pending!.request.invocation_id;
  const claim = await s.service.claim(TOKENS.worker, "conversation", iid, 5);
  s.clock.now += 6;
  expect((await s.service.get(TOKENS.customer, "conversation")).invocation_status).toBe("claimed");
  expect((await s.service.submitResult(TOKENS.worker, "conversation", iid, claim.token, s.executor.execute(claim.request))).outcome.status).toBe("completed");
}));
test("Python null evidence remains optional but explicit null expiration is invalid", async () => withSystem(async s => {
  const view = await start(s), request = view.outcome.state.pending!.request;
  expect((await s.service.authorize(TOKENS.customer, "conversation", request.invocation_id, null)).invocation_status).toBe("ready");
  await expect(s.service.issueConfirmation(TOKENS.customer, "conversation", request.invocation_id, {
    input_digest: request.input_digest, ttl: null as unknown as number,
  })).rejects.toThrow("INVALID_EXPIRATION");
}));
test("unfinished execution APIs remain inaccessible through Fastify", async () => {
  const app = createApp();
  try {
    for (const url of ["/runtime/conversations", "/runtime/claim", "/runtime/results", "/runtime/confirmations"]) expect((await app.inject({ method: "POST", url, payload: {} })).statusCode).toBe(404);
  } finally { await app.close(); }
});

interface WorkerResult { ok: boolean; code?: string; value?: string | null }
function worker(data: object) {
  fixtureUrl();
  const child = spawn(process.execPath, ["tests/postgres/worker.ts"], { stdio: ["pipe", "pipe", "pipe"], env: process.env });
  let output = "", errors = "";
  child.stdout.on("data", chunk => { output += String(chunk); });
  child.stderr.on("data", chunk => { errors += String(chunk); });
  const completed = new Promise<WorkerResult>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", code => {
      if (code !== 0) { reject(new Error("Fixture worker exited: " + errors)); return; }
      try { resolve(JSON.parse(output.trim().split("\n").at(-1)!) as WorkerResult); } catch { reject(new Error("Invalid worker response: " + output)); }
    });
  });
  void completed.catch(() => {});
  child.stdin.end(JSON.stringify(data));
  return { child, completed, output: () => output };
}
async function stop(child: ChildProcessWithoutNullStreams) {
  if (child.exitCode === null && child.signalCode === null) {
    const closed = new Promise<void>(resolve => child.once("close", () => resolve()));
    child.kill("SIGKILL");
    await closed;
  }
}
async function until(check: () => Promise<boolean>) {
  for (let i = 0; i < 100; i++) { if (await check()) return; await delay(50); }
  throw new Error("Fixture synchronization deadline exceeded");
}
test("independent Node processes serialize claims, one-use dispatch and concurrent duplicate results", async () => withSystem(async (s, schema) => {
  const view = await start(s), iid = view.outcome.state.pending!.request.invocation_id;
  const blocker = await s.pool.connect();
  const jobs: ReturnType<typeof worker>[] = [];
  try {
    await blocker.query("BEGIN");
    await blocker.query("SELECT pg_advisory_xact_lock($1::bigint)", [advisoryLockId("canonical:conversation").toString()]);
    for (let i = 0; i < 4; i++) jobs.push(worker({ op: "claim", schema, cid: "conversation", iid }));
    await until(async () => Number((await s.pool.query("SELECT count(*) FROM pg_stat_activity WHERE application_name LIKE 'servinexa_phase2_%' AND wait_event='advisory'")).rows[0].count) >= 4);
    await blocker.query("COMMIT");
    const claims = await Promise.all(jobs.map(job => job.completed));
    expect(claims.filter(result => result.ok)).toHaveLength(1);
    expect(claims.filter(result => !result.ok).every(result => result.code === "INVOCATION_CONFLICT")).toBe(true);
    const claim = parseJson(claims.find(result => result.ok)!.value!) as unknown as { token: string; request: InvocationRequest };
    const dispatch = Array.from({ length: 4 }, () => worker({ op: "dispatch", schema, cid: "conversation", iid, token: claim.token }));
    jobs.push(...dispatch);
    const dispatched = await Promise.all(dispatch.map(job => job.completed));
    expect(dispatched.filter(result => result.ok)).toHaveLength(1);
    expect(dispatched.filter(result => !result.ok).every(result => result.code === "DISPATCH_CONFLICT")).toBe(true);
    const receipt = s.executor.execute(parseInvocationRequest(claim.request));
    const submissions = Array.from({ length: 4 }, () => worker({ op: "result", schema, cid: "conversation", iid, token: claim.token, result: canonicalJson(receipt) }));
    jobs.push(...submissions);
    const completed = await Promise.all(submissions.map(job => job.completed));
    expect(completed.every(result => result.ok)).toBe(true);
    expect(new Set(completed.map(result => result.value)).size).toBe(1);
    expect((await s.service.get(TOKENS.customer, "conversation")).revision).toBe(view.revision + 1);
    const committed = await invocation(s, iid);
    expect(committed.attempts).toBe(1);
    expect(Object.keys(parseJson(committed.receipts as string) as object)).toHaveLength(1);
  } finally {
    await blocker.query("ROLLBACK"); blocker.release();
    await Promise.all(jobs.map(job => stop(job.child)));
  }
}));
test("Python and TypeScript hold the same signed advisory lock across independent processes", async () => withSystem(async (s, schema) => {
  const view = await start(s), iid = view.outcome.state.pending!.request.invocation_id;
  const holder = spawn(".venv/bin/python", ["tests/postgres/reference.py", "hold", schema, "conversation"], { stdio: ["pipe", "pipe", "pipe"], env: process.env });
  let output = ""; holder.stdout.on("data", value => { output += String(value); });
  let job: ReturnType<typeof worker> | undefined;
  try {
    await until(async () => output.includes("locked"));
    job = worker({ op: "claim", schema, cid: "conversation", iid });
    await until(async () => Number((await s.pool.query("SELECT count(*) FROM pg_stat_activity WHERE application_name LIKE 'servinexa_phase2_%' AND wait_event='advisory'")).rows[0].count) >= 1);
    holder.stdin.end("release\n");
    expect((await job.completed).ok).toBe(true);
  } finally {
    await stop(holder);
    if (job) await stop(job.child);
  }
}));
test("SIGKILL during state/intent transaction rolls back and a fresh process restores committed state", async () => withSystem(async (s, schema) => {
  const first = await s.service.create(TOKENS.customer, "conversation", parseExperience(s.bundles["status-inquiry"]!.experience)), before = await snapshot(s.pool);
  const job = worker({ op: "partial", schema, cid: "conversation" });
  // This worker is intentionally killed; its normal completion rejection is consumed.
  void job.completed.catch(() => {});
  try {
    await until(async () => job.output().includes("intent-written"));
    expect(await snapshot(s.pool)).toBe(before);
  } finally { await stop(job.child); }
  await until(async () => Number((await s.pool.query("SELECT count(*) FROM pg_stat_activity WHERE application_name=$1", ["servinexa_phase2_" + job.child.pid])).rows[0].count) === 0);
  expect(await snapshot(s.pool)).toBe(before);
  const restarted = worker({ op: "get", schema, cid: "conversation" });
  try {
    const restored = await restarted.completed;
    expect(restored.ok).toBe(true);
    expect(restored.value).toBe(canonicalJson(first, false));
  } finally { await stop(restarted.child); }
  await s.service.advance(TOKENS.customer, "conversation", { type: "value", value: "synthetic" }, { revision: first.revision, turn_id: "first" });
  expect((await s.pool.query("SELECT count(*) FROM runtime_invocations")).rows[0].count).toBe("1");
}));
test("separate processes suppress duplicate conversation creation and duplicate turn commits", async () => withSystem(async (s, schema) => {
  const creations = Array.from({ length: 4 }, () => worker({ op: "create", schema, cid: "conversation" }));
  const jobs = [...creations];
  try {
    const created = await Promise.all(creations.map(job => job.completed));
    expect(created.every(result => result.ok)).toBe(true);
    expect(new Set(created.map(result => result.value)).size).toBe(1);
    const turns = Array.from({ length: 4 }, () => worker({ op: "advance", schema, cid: "conversation", revision: 1, turn: "same-turn" }));
    jobs.push(...turns);
    const advanced = await Promise.all(turns.map(job => job.completed));
    expect(advanced.every(result => result.ok)).toBe(true);
    expect(new Set(advanced.map(result => result.value)).size).toBe(1);
    expect((await s.service.get(TOKENS.customer, "conversation")).revision).toBe(2);
    for (const table of ["runtime_conversations", "runtime_invocations", "runtime_turns"]) expect((await s.pool.query(`SELECT count(*) FROM ${table}`)).rows[0].count).toBe("1");
    await expect(s.service.advance(TOKENS.customer, "conversation", { type: "value", value: "synthetic" }, { revision: 1, turn_id: "another-turn" })).rejects.toThrow("REVISION_CONFLICT");
  } finally { await Promise.all(jobs.map(job => stop(job.child))); }
}));
test("SIGKILL after a committed claim preserves unknown recovery and authenticated late accounting", async () => withSystem(async (s, schema) => {
  const view = await start(s), iid = view.outcome.state.pending!.request.invocation_id;
  const job = worker({ op: "heldClaim", schema, cid: "conversation", iid });
  let claim: { token: string; request: InvocationRequest };
  try {
    await until(async () => job.output().includes("claimCommitted"));
    const line = job.output().split("\n").find(value => value.startsWith('{"claimCommitted"'))!;
    claim = parseJson((JSON.parse(line) as { claimCommitted: string }).claimCommitted) as unknown as typeof claim;
  } finally { await stop(job.child); }
  expect((await invocation(s, iid)).status).toBe("claimed");
  const recovery = worker({ op: "recover", schema, cid: "conversation", now: 1006 });
  try {
    expect((await recovery.completed).ok).toBe(true);
    expect((await invocation(s, iid)).status).toBe("unknown");
    expect((await invocation(s, iid)).last_error).toBe("LEASE_EXPIRED");
  } finally { await stop(recovery.child); }
  s.clock.now = 1006;
  await expect(s.service.claim(TOKENS.worker, "conversation", iid)).rejects.toThrow("INVOCATION_CONFLICT");
  const late = worker({ op: "result", schema, cid: "conversation", iid, token: claim!.token, result: canonicalJson(s.executor.execute(claim!.request)), now: 1006 });
  try { expect((await late.completed).ok).toBe(true); } finally { await stop(late.child); }
  expect((await s.service.get(TOKENS.customer, "conversation")).outcome.status).toBe("completed");
  expect((await invocation(s, iid)).attempts).toBe(1);
}));
