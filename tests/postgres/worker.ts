import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { canonicalJson, parseCapability, parseExperience, parseInvocationResult, parseJson, type JsonObject } from "@servinexa/contracts";

const { TrustedExecutionService } = await import(new URL("../../apps/api/dist/application/execution.js", import.meta.url).href) as typeof import("../../apps/api/src/application/execution.js");
const { PostgresInvocationJournal } = await import(new URL("../../apps/api/dist/infrastructure/postgres-journal.js", import.meta.url).href) as typeof import("../../apps/api/src/infrastructure/postgres-journal.js");
const { DevelopmentAuthenticator, claimProofs, randomIdentifier } = await import(new URL("../../apps/api/dist/infrastructure/development-auth.js", import.meta.url).href) as typeof import("../../apps/api/src/infrastructure/development-auth.js");
type Journal = import("../../apps/api/src/application/journal.js").InvocationJournal;
const chunks: Buffer[] = [];
for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk as Uint8Array));
const data = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { schema: string; cid: string; iid?: string; op: string; token?: string; result?: string; revision?: number; turn?: string; now?: number; capabilities?: string; integrations?: string; claim?: string; origin?: string };
const base = process.env.SERVINEXA_TEST_DATABASE_URL;
if (!base) throw new Error("Fixture URL missing");
const url = new URL(base);
if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" || url.username !== "servinexa_fixture" || url.password || url.search || url.pathname !== "/servinexa_phase2" || !/^test_phase2_[a-f0-9]{32}$/.test(data.schema)) throw new Error("Non-fixture database refused");
const pool = new Pool({ connectionString: base, ssl: false, options: "-csearch_path=" + data.schema, application_name: "servinexa_phase2_" + process.pid, max: 1 });
const underlying = new PostgresInvocationJournal(pool);
const journal: Journal = data.op === "partial" ? {
  transaction: (key, work) => underlying.transaction(key, tx => work(new Proxy(tx, {
    get(target, name, receiver) {
      if (name === "insertInvocation") return async (row: Parameters<typeof tx.insertInvocation>[0]) => {
        await target.insertInvocation(row);
        console.log("intent-written");
        await new Promise<never>(() => {});
      };
      return Reflect.get(target, name, receiver) as unknown;
    },
  }))),
} : underlying;
const grants = [
  { capability_id: "demo.lookup", version: "1.0", permission: "status.read", risks: ["R0"], resource_field: "identifier", resource_ids: ["synthetic"] },
  { capability_id: "demo.submit", version: "1.0", permission: "request.submit", risks: ["R1"] },
];
const token = (actor: string) => `synthetic-${actor}-credential-` + "x".repeat(32);
const auth = new DevelopmentAuthenticator(new Map([
  [token("customer"), { tenant_id: "default", actor_id: "customer", roles: ["customer"] as const, grants }],
  [token("worker"), { tenant_id: "default", actor_id: "worker", roles: ["executor"] as const, grants }],
  [token("reconciler"), { tenant_id: "default", actor_id: "reconciler", roles: ["reconciler"] as const, grants }],
]));
const bundle = parseJson(readFileSync("demos/status-inquiry.mock.json", "utf8")) as JsonObject;
const submission = parseJson(readFileSync("demos/service-request.mock.json", "utf8")) as JsonObject;
const service = new TrustedExecutionService({
  journal, authenticator: auth,
  capabilities: (data.op === "http" ? parseJson(data.capabilities!) as unknown[] : [...bundle.capabilities as unknown[], ...submission.capabilities as unknown[]]).map(parseCapability),
  resultKey: new TextEncoder().encode("fixture-result-verification-key-0001"),
  clock: () => data.now ?? 1000, newId: randomIdentifier, proofs: claimProofs,
});
try {
  console.log("ready");
  let value: unknown;
  if (data.op === "claim") value = await service.claim(token("worker"), data.cid, data.iid);
  else if (data.op === "http") {
    if (!data.origin || !/^http:\/\/127\.0\.0\.1:\d+$/.test(data.origin)) throw new Error("Non-fixture HTTP refused");
    const { HttpCapabilityExecutor } = await import(new URL("../../apps/api/dist/infrastructure/http-capabilities.js", import.meta.url).href) as typeof import("../../apps/api/src/infrastructure/http-capabilities.js");
    const integrations = parseJson(data.integrations!) as unknown as import("../../apps/api/src/infrastructure/http-capabilities.js").HttpIntegration[];
    if (integrations.some(integration => integration.egress.origin !== data.origin || !integration.egress.local_fixture || integration.connector.base_url !== data.origin)) throw new Error("Non-fixture HTTP refused");
    const executor = new HttpCapabilityExecutor({
      capabilities: parseJson(data.capabilities!) as unknown as import("@servinexa/contracts").CapabilityVersion[], integrations,
      resultKey: new TextEncoder().encode("fixture-result-verification-key-0001"), enableNonproduction: true,
      secrets: { resolve: (tenant, revision, reference) => {
        if (tenant !== "default" || !["fixture.lookup", "fixture.submit"].includes(revision) || reference !== "CONNECTOR_FIXTURE_HTTP") throw new Error("Non-fixture secret refused");
        return "synthetic-http-password-0000000001";
      } },
    });
    const claim = parseJson(data.claim!) as unknown as import("../../apps/api/src/application/execution.js").ExecutionClaim;
    value = await executor.forClaim(service, token("worker"), claim).execute(claim.request);
  }
  else if (data.op === "heldClaim") {
    value = await service.claim(token("worker"), data.cid, data.iid, 5);
    console.log(JSON.stringify({ claimCommitted: canonicalJson(value, false) }));
    await new Promise<never>(() => {});
  }
  else if (data.op === "recover") value = await service.recover(token("reconciler"), data.cid);
  else if (data.op === "result") value = await service.submitResult(token("worker"), data.cid, data.iid, data.token, parseInvocationResult(parseJson(data.result!)));
  else if (data.op === "dispatch") value = await service.authorizeDispatch(token("worker"), data.cid, data.iid, data.token, (await service.get(token("customer"), data.cid)).outcome.state.pending!.request, "a".repeat(64));
  else if (data.op === "get") value = await service.get(token("customer"), data.cid);
  else if (data.op === "create") value = await service.create(token("customer"), data.cid, parseExperience(bundle.experience));
  else if (data.op === "advance") value = await service.advance(token("customer"), data.cid, { type: "value", value: "synthetic" }, { revision: data.revision, turn_id: data.turn ?? "first" });
  else if (data.op === "partial") {
    const initial = await service.get(token("customer"), data.cid);
    value = await service.advance(token("customer"), data.cid, { type: "value", value: "synthetic" }, { revision: initial.revision, turn_id: "first" });
  } else throw new Error("Unsupported worker operation");
  console.log(JSON.stringify({ ok: true, value: value === undefined ? null : canonicalJson(value, false) }));
} catch (error) {
  const code = error instanceof Error && /^[A-Z][A-Z0-9_]+$/.test(error.message) ? error.message : "INTERNAL_ERROR";
  console.log(JSON.stringify({ ok: false, code }));
} finally { await pool.end(); }
