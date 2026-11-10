import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { canonicalJson, parseCapability, parseExperience, parseJson, PythonFloat, type JsonObject } from "@servinexa/contracts";
import { TrustedExecutionService, type ExecutionOptions } from "../../apps/api/src/application/execution.js";
import type { CapabilityGrant, ExecutionLogger, TrustedPrincipal } from "../../apps/api/src/application/authorization.js";
import { DevelopmentAuthenticator, claimProofs } from "../../apps/api/src/infrastructure/development-auth.js";
import { PostgresInvocationJournal } from "../../apps/api/src/infrastructure/postgres-journal.js";
import { MockCapabilityExecutor, type MockResponse } from "../../apps/api/src/infrastructure/mock-executor.js";

export const KEY = new TextEncoder().encode("fixture-result-verification-key-0001");
export const roles = ["customer", "worker", "reconciler", "outsider", "other_actor", "denied"] as const;
export type Actor = typeof roles[number];
export const TOKENS = Object.fromEntries(roles.map(role => [role, `synthetic-${role}-credential-` + "x".repeat(32)])) as Record<Actor, string>;
export const grants: readonly CapabilityGrant[] = [
  { capability_id: "demo.lookup", version: "1.0", permission: "status.read", risks: ["R0"], resource_field: "identifier", resource_ids: ["synthetic"] },
  { capability_id: "demo.submit", version: "1.0", permission: "request.submit", risks: ["R1"] },
];
export function authenticator() {
  const credentials = new Map<string, TrustedPrincipal>([
    [TOKENS.customer, { tenant_id: "default", actor_id: "customer", roles: ["customer"], grants }],
    [TOKENS.worker, { tenant_id: "default", actor_id: "worker", roles: ["executor"], grants }],
    [TOKENS.reconciler, { tenant_id: "default", actor_id: "reconciler", roles: ["reconciler"], grants }],
    [TOKENS.outsider, { tenant_id: "other", actor_id: "outsider", roles: ["customer", "executor", "reconciler"], grants }],
    [TOKENS.other_actor, { tenant_id: "default", actor_id: "other_actor", roles: ["customer"], grants }],
    [TOKENS.denied, { tenant_id: "default", actor_id: "denied", roles: ["customer"], grants: [] }],
  ]);
  return new DevelopmentAuthenticator(credentials);
}
export function fixtureUrl(): string {
  const value = process.env.SERVINEXA_TEST_DATABASE_URL;
  if (!value) throw new Error("Run pnpm test:postgres to create an owned fixture cluster");
  const url = new URL(value);
  if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" || url.username !== "servinexa_fixture" || url.password || url.search || url.pathname !== "/servinexa_phase2") throw new Error("Non-fixture database refused");
  return value;
}
export function poolFor(schema: string) {
  if (!/^test_phase2_[a-f0-9]{32}$/.test(schema)) throw new Error("Non-fixture schema refused");
  return new Pool({ connectionString: fixtureUrl(), ssl: false, options: "-csearch_path=" + schema, application_name: "servinexa_phase2_" + process.pid });
}
export function python(mode: string, schema: string, input?: unknown): unknown {
  const output = execFileSync(".venv/bin/python", ["tests/postgres/reference.py", mode, schema], {
    input: input === undefined ? "" : JSON.stringify(input), encoding: "utf8", maxBuffer: 16 * 1024 * 1024,
  });
  return output.trim() ? JSON.parse(output) as unknown : undefined;
}
export async function prepare(): Promise<string> {
  const schema = "test_phase2_" + randomUUID().replaceAll("-", "");
  python("prepare", schema);
  return schema;
}
export function system(schema: string, overrides: Partial<ExecutionOptions> = {}) {
  const pool = poolFor(schema), journal = new PostgresInvocationJournal(pool), auth = authenticator();
  const bundles = Object.fromEntries(["status-inquiry", "service-request"].map(name => [name, parseJson(readFileSync(`demos/${name}.mock.json`, "utf8")) as JsonObject]));
  bundles["incident-intake"] = { experience: parseJson(readFileSync("demos/incident-intake.experience.json", "utf8")) };
  const capabilities = Object.values(bundles).flatMap(bundle => ((bundle.capabilities ?? []) as unknown[]).map(parseCapability));
  const responses = new Map<string, MockResponse>();
  for (const bundle of Object.values(bundles)) {
    const definition = parseExperience(bundle.experience);
    for (const [alias, response] of Object.entries((bundle.responses ?? {}) as JsonObject)) {
      const ref = definition.capability_refs[alias]!;
      responses.set(`${ref.id}:${ref.version}`, response as unknown as MockResponse);
    }
  }
  const clock = { now: 1000 }, logs: { level: string; event: string; code: string }[] = [];
  const logger: ExecutionLogger = { log: (level, event, code) => { logs.push({ level, event, code }); } };
  let counter = 0;
  const options: ExecutionOptions = {
    journal, authenticator: auth, capabilities, resultKey: KEY, clock: () => clock.now,
    newId: () => (++counter).toString(16).padStart(32, "0"), proofs: claimProofs, logger,
    ...overrides,
  };
  const service = new TrustedExecutionService(options);
  const executor = new MockCapabilityExecutor(capabilities, responses, ["status.read", "request.submit"], KEY);
  return { pool, journal, auth, bundles, capabilities, clock, logs, options, service, executor };
}
export type System = ReturnType<typeof system>;
export async function start(s: Pick<System, "service" | "bundles">, name = "status-inquiry", cid = "conversation", actor: Actor = "customer") {
  const token = TOKENS[actor];
  let view = await s.service.create(token, cid, parseExperience(s.bundles[name]!.experience));
  view = await s.service.advance(token, cid, { type: "value", value: "synthetic" }, { revision: view.revision, turn_id: "first" });
  if (name === "service-request") view = await s.service.advance(token, cid, { type: "value", value: "Synthetic description" }, { revision: view.revision, turn_id: "second" });
  return view;
}
export async function snapshot(pool: Pool): Promise<string> {
  const result: Record<string, unknown[]> = {};
  const documents = new Set(["definition", "capabilities", "state", "request", "result", "receipts", "outcome"]);
  const timestamps = new Set(["created_at", "updated_at", "lease_until", "authorized_at", "dispatch_started_at", "expires_at", "consumed_at"]);
  for (const table of ["runtime_conversations", "runtime_invocations", "runtime_confirmations", "runtime_turns"]) {
    const rows = (await pool.query<Record<string, unknown>>(`SELECT * FROM ${table} ORDER BY id`)).rows;
    result[table] = rows.map(row => Object.fromEntries(Object.entries(row).map(([key, value]) => [
      key, value === null ? null : documents.has(key) ? parseJson(value as string) : timestamps.has(key) ? new PythonFloat(value as number) : value,
    ])));
  }
  return canonicalJson(result, false);
}
