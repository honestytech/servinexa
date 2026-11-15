import { execFile } from "node:child_process";
import { expect, test } from "vitest";
import { canonicalJson, cloneJson, digest, parseCapability, parseExperience, parseInvocationResult, parseJson, signResult } from "@servinexa/contracts";
import { HttpCapabilityExecutor } from "../../apps/api/src/infrastructure/http-capabilities.js";
import { TrustedExecutionService } from "../../apps/api/src/application/execution.js";
import { fixture, SECRET } from "../http/fixtures.js";
import { KEY, prepare, snapshot, start, TOKENS } from "./support.js";
import { httpSystem } from "./http-support.js";
import type { InvocationJournal } from "../../apps/api/src/application/journal.js";
import { DevelopmentAuthenticator } from "../../apps/api/src/infrastructure/development-auth.js";
import { roles } from "./support.js";

type HttpSystem = ReturnType<typeof httpSystem>;
async function withHttp(work: (s: HttpSystem, server: Awaited<ReturnType<typeof fixture>>, schema: string) => Promise<void>, method = "GET", auth = "bearer", secure = false, wrongIdentity = false) {
  const schema = await prepare(), server = await fixture(secure, wrongIdentity);
  const s = httpSystem(schema, server.origin, method, auth, secure ? { fixtureCertificate: server.certificate! } : {});
  try { await work(s, server, schema); } finally { await s.pool.end(); await server.close(); }
}
async function ready(s: HttpSystem, name = "status-inquiry", cid = "conversation") {
  let view = await start(s, name, cid);
  if (view.outcome.status === "waiting") {
    const request = view.outcome.state.pending!.request;
    const evidence = await s.service.issueConfirmation(TOKENS.customer, cid, request.invocation_id, { input_digest: request.input_digest });
    view = await s.service.authorize(TOKENS.customer, cid, request.invocation_id, evidence);
  }
  return view;
}
async function row(s: HttpSystem, iid: string) { return (await s.pool.query("SELECT * FROM runtime_invocations WHERE id=$1", [iid])).rows[0] as { status: string; dispatch_started_at: number | null; integration_digest: string | null; attempts: number; result: string }; }
function changed(s: HttpSystem, transform: (value: HttpSystem["integrations"][number]) => HttpSystem["integrations"][number]) {
  return new HttpCapabilityExecutor({ ...s.executorConfig, integrations: s.integrations.map(transform) });
}
test.each(["normal", "review"])("actual HTTP %s response selects an explicit deterministic process step", async mode => withHttp(async (s, server) => {
  const definition = parseExperience(s.bundles["status-inquiry"]!.experience);
  definition.schema_version = "1.2";
  definition.navigation = { history_return: true, main_menu_return: true };
  definition.messages.review = "Manual review required.";
  definition.nodes.review = { type: "end", message: "review", display: ["status"] };
  const lookup = definition.nodes.lookup!;
  if (lookup.type !== "action") throw new Error("Expected action");
  lookup.routing = { output: "status", targets: { available: "done", unknown: "review" } };
  server.state.mode = mode;
  let view = await s.service.create(TOKENS.customer, "routed-http", parseExperience(definition));
  view = await s.service.advance(TOKENS.customer, "routed-http", { type: "value", value: "synthetic" }, { revision: view.revision, turn_id: "routed-input" });
  const invocation = view.outcome.state.pending!.request.invocation_id;
  const completed = await s.service.executeHttp(TOKENS.worker, "routed-http", invocation, s.executor);
  expect(completed.outcome.state.current_node).toBe(mode === "normal" ? "done" : "review");
  expect(completed.outcome.status).toBe("completed");
  expect(server.requests).toHaveLength(1);
  expect((await row(s, invocation)).status).toBe("succeeded");
}));
async function frozenFlow(data: object) {
  const child = execFile(".venv/bin/python", ["tests/http/reference.py", "flow"]);
  const output = new Promise<string>((resolve, reject) => {
    let text = "", error = ""; child.stdout!.on("data", value => { text += String(value); }); child.stderr!.on("data", value => { error += String(value); });
    child.once("error", reject); child.once("close", code => code === 0 ? resolve(text) : reject(new Error("Frozen oracle failed: " + error)));
  });
  child.stdin!.end(canonicalJson(data));
  return parseJson(await output) as { view: unknown; snapshot: string };
}
test.each(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"])("HTTP %s wire, signed outcome, integration fingerprint and durable rows equal frozen Python", async method => withHttp(async (s, server) => {
  const referenceSchema = await prepare();
  const expected = await frozenFlow({ origin: server.origin, schema: referenceSchema, method });
  const pythonWire = server.requests.at(-1)!;
  const view = await ready(s), iid = view.outcome.state.pending!.request.invocation_id;
  const done = await s.service.executeHttp(TOKENS.worker, "conversation", iid, s.executor);
  expect(canonicalJson(done, false)).toBe(canonicalJson(expected.view, false));
  expect(await snapshot(s.pool)).toBe(expected.snapshot);
  const nodeWire = server.requests.at(-1)!;
  expect(nodeWire.method).toBe(pythonWire.method); expect(nodeWire.path).toBe(pythonWire.path);
  for (const header of ["authorization", "x-fixture", "x-servinexa-invocation-id", "accept-encoding", "idempotency-key", "content-type"]) expect(nodeWire.headers[header]).toBe(pythonWire.headers[header]);
  if (nodeWire.body) expect(parseJson(nodeWire.body)).toEqual(parseJson(pythonWire.body));
  else expect(pythonWire.body).toBe("");
  expect((await row(s, iid)).status).toBe("succeeded");
}, method));
test.each(["redirect", "large", "invalid", "duplicate", "compressed", "error", "echo", "failure", "pending"])("write %s classification, signed receipts and durable state equal frozen Python", async mode => withHttp(async (s, server) => {
  server.state.mode = mode;
  const expected = await frozenFlow({ origin: server.origin, schema: await prepare(), workflow: "service-request", provider: true });
  const executor = changed(s, value => ({ ...value, provider_idempotency: true, idempotency_contract: "Fixture forwards this key.", definitive_failure_statuses: [422], failure_contract: "Fixture rejects before effects." }));
  const view = await ready(s, "service-request"), iid = view.outcome.state.pending!.request.invocation_id;
  const result = await s.service.executeHttp(TOKENS.worker, "conversation", iid, executor);
  expect(canonicalJson(result, false)).toBe(canonicalJson(expected.view, false));
  expect(await snapshot(s.pool)).toBe(expected.snapshot);
}));
test.each(["none", "basic", "api_key", "header"])("HTTP %s authentication executes without embedding credentials in state", async auth => withHttp(async (s, server) => {
  const view = await ready(s), iid = view.outcome.state.pending!.request.invocation_id;
  expect((await s.service.executeHttp(TOKENS.worker, "conversation", iid, s.executor)).outcome.status).toBe("completed");
  const headers = server.requests[0]!.headers;
  if (auth === "basic") expect(headers.authorization).toBe("Basic " + Buffer.from("fixture-user:" + SECRET).toString("base64"));
  else if (auth !== "none") expect(headers["x-api-key"]).toBe(SECRET);
  else expect(headers.authorization).toBeUndefined();
  expect(await snapshot(s.pool)).not.toContain(SECRET);
}, "GET", auth));
test.each(["redirect", "large", "chunkedLarge", "headers", "invalid", "duplicate", "nonfinite", "malformed", "compressed", "error", "echo", "wrongType", "disconnect"])("ambiguous write %s stays unknown with one dispatch and redacted persistence", async mode => withHttp(async (s, server) => {
  const view = await ready(s, "service-request"), iid = view.outcome.state.pending!.request.invocation_id;
  server.state.mode = mode;
  const result = await s.service.executeHttp(TOKENS.worker, "conversation", iid, s.executor);
  expect(result.invocation_status).toBe("unknown"); expect((await row(s, iid)).attempts).toBe(1);
  await expect(s.service.executeHttp(TOKENS.worker, "conversation", iid, s.executor)).rejects.toThrow("INVOCATION_CONFLICT");
  expect(server.requests).toHaveLength(1);
  expect(await snapshot(s.pool)).not.toContain(SECRET); expect(JSON.stringify(s.logs)).not.toContain(SECRET);
}));
test("provider failure and asynchronous acceptance use explicit contracts and forwarded keys", async () => withHttp(async (s, server) => {
  const executor = changed(s, value => ({ ...value, provider_idempotency: true, idempotency_contract: "Fixture forwards this key.", definitive_failure_statuses: [422], failure_contract: "Fixture rejects before effects." }));
  let view = await ready(s, "service-request"), iid = view.outcome.state.pending!.request.invocation_id;
  server.state.mode = "failure";
  expect((await s.service.executeHttp(TOKENS.worker, "conversation", iid, executor)).outcome.state.current_node).toBe("failed");
  expect(server.requests[0]!.headers["idempotency-key"]).toBe(iid);
  view = await ready(s, "service-request", "pending"); iid = view.outcome.state.pending!.request.invocation_id;
  server.state.mode = "pending";
  expect((await s.service.executeHttp(TOKENS.worker, "pending", iid, executor)).invocation_status).toBe("claimed");
  s.clock.now = 1031;
  expect((await s.service.recover(TOKENS.reconciler, "pending")).invocation_status).toBe("unknown");
}));
test("valid fixture CA and original IP TLS identity succeed", async () => withHttp(async (s, server) => {
  const view = await ready(s);
  expect((await s.service.executeHttp(TOKENS.worker, "conversation", view.outcome.state.pending!.request.invocation_id, s.executor)).outcome.status).toBe("completed");
  expect(server.requests).toHaveLength(1);
}, "GET", "bearer", true));
test("untrusted certificate cannot send HTTP headers or credentials", async () => withHttp(async (s, server) => {
  const view = await ready(s), options = { ...s.executorConfig };
  delete options.fixtureCertificate;
  const executor = new HttpCapabilityExecutor(options);
  expect((await s.service.executeHttp(TOKENS.worker, "conversation", view.outcome.state.pending!.request.invocation_id, executor)).outcome.state.current_node).toBe("failed");
  expect(server.requests).toHaveLength(0);
}, "GET", "bearer", true));
test("trusted certificate for another IP fails hostname verification before credentials are sent", async () => withHttp(async (s, server) => {
  const view = await ready(s);
  expect((await s.service.executeHttp(TOKENS.worker, "conversation", view.outcome.state.pending!.request.invocation_id, s.executor)).outcome.state.current_node).toBe("failed");
  expect(server.requests).toHaveLength(0);
}, "GET", "bearer", true, true));
test("cross-tenant claims and unconfirmed writes never resolve secrets or dispatch", async () => withHttp(async (s, server) => {
  let resolved = 0;
  const executor = new HttpCapabilityExecutor({ ...s.executorConfig, secrets: { resolve: () => { resolved++; return SECRET; } } });
  const view = await start(s, "service-request"), iid = view.outcome.state.pending!.request.invocation_id;
  await expect(s.service.executeHttp(TOKENS.outsider, "conversation", iid, executor)).rejects.toThrow("ACCESS_DENIED");
  await expect(s.service.executeHttp(TOKENS.worker, "conversation", iid, executor)).rejects.toThrow("INVOCATION_CONFLICT");
  expect(resolved).toBe(0); expect(server.requests).toHaveLength(0);
}));
test("authority and confirmation are checked both before and after secret resolution", async () => withHttp(async (s, server) => {
  const view = await ready(s, "service-request"), iid = view.outcome.state.pending!.request.invocation_id;
  const executor = new HttpCapabilityExecutor({ ...s.executorConfig, secrets: { resolve: () => { s.clock.now += 121; return SECRET; } } });
  expect((await s.service.executeHttp(TOKENS.worker, "conversation", iid, executor)).outcome.state.current_node).toBe("failed");
  expect((await row(s, iid)).dispatch_started_at).toBeNull(); expect(server.requests).toHaveLength(0);
  const second = await ready(s, "service-request", "revoked"), claim = await s.service.claim(TOKENS.worker, "revoked", second.outcome.state.pending!.request.invocation_id);
  let resolved = 0; s.auth.revoke(TOKENS.customer);
  const revoked = new HttpCapabilityExecutor({ ...s.executorConfig, secrets: { resolve: () => { resolved++; return SECRET; } } });
  await expect(revoked.forClaim(s.service, TOKENS.worker, claim).execute(claim.request)).rejects.toThrow("AUTH_REQUIRED");
  expect(resolved).toBe(0);
}));
test("preflight bounds, missing credentials and cancelled requests commit no dispatch marker", async () => withHttp(async (s, server) => {
  const cancelled = new AbortController(); cancelled.abort();
  const executors = [
    changed(s, value => ({ ...value, request_limit: 32 })),
    new HttpCapabilityExecutor({ ...s.executorConfig, secrets: { resolve: () => { throw new Error(SECRET); } } }),
    new HttpCapabilityExecutor({ ...s.executorConfig, cancellation: cancelled.signal }),
  ];
  for (let i = 0; i < executors.length; i++) {
    const cid = "preflight-" + i, view = await ready(s, "status-inquiry", cid), iid = view.outcome.state.pending!.request.invocation_id;
    expect((await s.service.executeHttp(TOKENS.worker, cid, iid, executors[i]!)).outcome.state.current_node).toBe("failed");
    expect((await row(s, iid)).dispatch_started_at).toBeNull();
  }
  expect(server.requests).toHaveLength(0); expect(JSON.stringify(s.logs)).not.toContain(SECRET);
}));
test("overall timeout includes stalled secret resolution without unsafe background dispatch", async () => withHttp(async (s, server) => {
  const executor = new HttpCapabilityExecutor({ ...s.executorConfig, integrations: s.integrations.map(value => ({ ...value, connector: { ...value.connector, timeout_seconds: 0.05 } })), secrets: { resolve: () => new Promise<string>(() => {}) } });
  const view = await ready(s), iid = view.outcome.state.pending!.request.invocation_id;
  expect((await s.service.executeHttp(TOKENS.worker, "conversation", iid, executor)).outcome.state.current_node).toBe("failed");
  expect((await row(s, iid)).dispatch_started_at).toBeNull(); expect(server.requests).toHaveLength(0);
}));
test.each(["timeout", "cancel"])("in-flight %s on a write is unknown and requires reconciliation", async mode => withHttp(async (s, server) => {
  const cancellation = new AbortController(), executor = new HttpCapabilityExecutor({ ...s.executorConfig, cancellation: cancellation.signal, integrations: s.integrations.map(value => ({ ...value, connector: { ...value.connector, timeout_seconds: mode === "timeout" ? 0.05 : 1 } })) });
  const view = await ready(s, "service-request"), iid = view.outcome.state.pending!.request.invocation_id;
  server.state.mode = "slow";
  const promise = s.service.executeHttp(TOKENS.worker, "conversation", iid, executor);
  if (mode === "cancel") {
    for (let i = 0; i < 100 && !server.requests.length; i++) await new Promise(resolve => setTimeout(resolve, 5));
    cancellation.abort();
  }
  expect((await promise).invocation_status).toBe("unknown"); expect(server.requests).toHaveLength(1);
  const restarted = new TrustedExecutionService(s.options);
  expect((await restarted.get(TOKENS.customer, "conversation")).invocation_status).toBe("unknown");
  await expect(restarted.claim(TOKENS.worker, "conversation", iid)).rejects.toThrow("INVOCATION_CONFLICT");
  const request = view.outcome.state.pending!.request;
  const reconciled = signResult({ invocation_id: iid, input_digest: request.input_digest, capability_digest: request.capability_digest, status: "succeeded", outputs: { reference: "reconciled-http-fixture" } }, KEY);
  expect((await restarted.reconcile(TOKENS.reconciler, "conversation", iid, reconciled)).outcome.status).toBe("completed");
}));
test("parallel independent database connections consume one fence and accept one result commit", async () => withHttp(async (s, server, schema) => {
  const view = await ready(s), iid = view.outcome.state.pending!.request.invocation_id, claim = await s.service.claim(TOKENS.worker, "conversation", iid);
  const systems = Array.from({ length: 4 }, () => httpSystem(schema, server.origin));
  try {
    const results = await Promise.all(systems.map(async peer => {
      try { return await peer.executor.forClaim(peer.service, TOKENS.worker, claim).execute(claim.request); }
      catch (error) { expect((error as Error).message).toBe("DISPATCH_CONFLICT"); return null; }
    }));
    const accepted = results.filter(value => value !== null);
    expect(accepted).toHaveLength(1); expect(server.requests).toHaveLength(1);
    const views = await Promise.all(systems.map(peer => peer.service.submitResult(TOKENS.worker, "conversation", iid, claim.token, accepted[0]!)));
    expect(new Set(views.map(value => canonicalJson(value))).size).toBe(1);
    expect((await row(s, iid)).attempts).toBe(1);
  } finally { await Promise.all(systems.map(peer => peer.pool.end())); }
}));
test("HTTP operation followed by transaction failure becomes unknown, without redispatch", async () => withHttp(async (s, server) => {
  const view = await ready(s, "service-request"), iid = view.outcome.state.pending!.request.invocation_id;
  let failed = false;
  const journal: InvocationJournal = { transaction: (key, work) => s.journal.transaction(key, async tx => {
    const original = tx.updateInvocation.bind(tx);
    tx.updateInvocation = async (id, patch) => { await original(id, patch); if (!failed && patch.status === "succeeded") { failed = true; throw new Error(SECRET); } };
    return work(tx);
  }) };
  const service = new TrustedExecutionService({ ...s.options, journal });
  expect((await service.executeHttp(TOKENS.worker, "conversation", iid, s.executor)).invocation_status).toBe("unknown");
  expect(server.requests).toHaveLength(1); expect((await row(s, iid)).status).toBe("unknown");
  expect(JSON.stringify(s.logs)).not.toContain(SECRET);
}));
test("query credentials, unsafe endpoints, managed headers and unsupported provider declarations reject at registration", async () => withHttp(async s => {
  for (const revise of [
    (value: HttpSystem["integrations"][number]) => ({ ...value, connector: { ...value.connector, auth_type: "api_key" as const, auth_location: "query" as const } }),
    (value: HttpSystem["integrations"][number]) => ({ ...value, connector: { ...value.connector, headers: { "Accept-Encoding": "gzip" } } }),
    (value: HttpSystem["integrations"][number]) => ({ ...value, connector: { ...value.connector, base_url: "http://169.254.169.254" } }),
    (value: HttpSystem["integrations"][number]) => ({ ...value, provider_idempotency: true }),
    (value: HttpSystem["integrations"][number]) => ({ ...value, definitive_failure_statuses: [422] }),
    (value: HttpSystem["integrations"][number]) => ({ ...value, success_statuses: [202] }),
  ]) expect(() => changed(s, revise)).toThrow();
}));
test.each(["0", "-1", "01"])("array output mapping %s preserves canonical index behavior", async index => withHttp(async (s, server) => {
  const executor = changed(s, value => value.capability_id === "demo.lookup" ? { ...value, output_parameters: { status: "/result/" + index + "/state" } } : value);
  const view = await ready(s); server.state.mode = "array";
  expect((await s.service.executeHttp(TOKENS.worker, "conversation", view.outcome.state.pending!.request.invocation_id, executor)).outcome.state.current_node).toBe(index === "0" ? "done" : "failed");
}));
test("configuration mutation after registration cannot change a pinned endpoint", async () => withHttp(async (s, server) => {
  const original = s.integrations[0]!; original.connector.base_url = "http://169.254.169.254";
  const view = await ready(s);
  expect((await s.service.executeHttp(TOKENS.worker, "conversation", view.outcome.state.pending!.request.invocation_id, s.executor)).outcome.status).toBe("completed");
  expect(server.requests).toHaveLength(1);
}));
test("four independent Node processes dispatch the same claimed HTTP request only once", async () => withHttp(async (s, server, schema) => {
  const view = await ready(s), iid = view.outcome.state.pending!.request.invocation_id, claim = await s.service.claim(TOKENS.worker, "conversation", iid);
  const jobs = Array.from({ length: 4 }, () => {
    const child = execFile(process.execPath, ["tests/postgres/worker.ts"]);
    const done = new Promise<{ ok: boolean; code?: string; value: string }>((resolve, reject) => {
      let output = ""; child.stdout!.on("data", value => { output += String(value); });
      child.once("error", reject);
      child.once("close", code => code === 0 ? resolve(JSON.parse(output.trim().split("\n").at(-1)!) as { ok: boolean; code?: string; value: string }) : reject(new Error("HTTP fixture worker failed")));
    });
    child.stdin!.end(JSON.stringify({ op: "http", schema, cid: "conversation", iid, origin: server.origin, capabilities: canonicalJson(s.capabilities), integrations: canonicalJson(s.integrations), claim: canonicalJson(claim) }));
    return { child, done };
  });
  try {
    const results = await Promise.all(jobs.map(job => job.done));
    expect(results.filter(result => result.ok)).toHaveLength(1);
    expect(results.filter(result => !result.ok).every(result => result.code === "DISPATCH_CONFLICT")).toBe(true);
    expect(server.requests).toHaveLength(1);
    const result = parseInvocationResult(parseJson(results.find(value => value.ok)!.value));
    expect((await s.service.submitResult(TOKENS.worker, "conversation", iid, claim.token, result)).outcome.status).toBe("completed");
  } finally {
    for (const job of jobs) if (job.child.exitCode === null && job.child.signalCode === null) job.child.kill("SIGKILL");
  }
}));
test("path traversal and encoded path payloads fail before the dispatch fence", async () => withHttp(async (s, server) => {
  const auth = new DevelopmentAuthenticator(new Map(roles.map(role => {
    const principal = s.auth.verify(TOKENS[role], role === "worker" ? "executor" : role === "reconciler" ? "reconciler" : "customer", 1000);
    return [TOKENS[role], { ...principal, grants: principal.grants.map(grant => { const copy = { ...grant }; delete copy.resource_field; return copy; }) }];
  })));
  const service = new TrustedExecutionService({ ...s.options, authenticator: auth });
  const values = [".", "..", "../metadata", "%2fmetadata", "back\\slash", "query?x", "line\r\n"];
  for (let i = 0; i < values.length; i++) {
    const cid = "path-" + i, first = await service.create(TOKENS.customer, cid, parseExperience(s.bundles["status-inquiry"]!.experience));
    const view = await service.advance(TOKENS.customer, cid, { type: "value", value: values[i] }, { revision: first.revision, turn_id: "first" }), iid = view.outcome.state.pending!.request.invocation_id;
    expect((await service.executeHttp(TOKENS.worker, cid, iid, s.executor)).outcome.state.current_node).toBe("failed");
    expect((await row(s, iid)).dispatch_started_at).toBeNull();
  }
  expect(server.requests).toHaveLength(0);
}));
test.each(["json", "xml"])("typed HTTP %s bodies preserve integers, booleans and Unicode across durable execution", async format => withHttp(async (s, server) => {
  const cap = cloneJson(s.capabilities[1]!), definition = parseExperience(s.bundles["service-request"]!.experience), action = definition.nodes.submit!;
  if (action.type !== "action") throw new Error("Invalid fixture");
  definition.variables.count = { type: "integer", default: 3, minimum: 0, maximum: 10, sensitivity: "internal", persistence: "conversation" };
  definition.variables.flag = { type: "boolean", default: true, sensitivity: "internal", persistence: "conversation" };
  definition.variables.note = { type: "string", default: "café & <tag> {unknown}", max_length: 32, sensitivity: "internal", persistence: "conversation" };
  cap.inputs.properties.count = { type: "integer", minimum: 0, maximum: 10 };
  cap.inputs.properties.flag = { type: "boolean" }; cap.inputs.properties.note = { type: "string", maxLength: 32 };
  for (const name of ["count", "flag", "note"]) { cap.inputs.required.push(name); action.inputs[name] = name; }
  const capabilities = [s.capabilities[0]!, parseCapability(cap)], options = { ...s.options, capabilities };
  const service = new TrustedExecutionService(options);
  const executor = new HttpCapabilityExecutor({ ...s.executorConfig, capabilities, integrations: s.integrations.map(value => value.capability_id === cap.id ? { ...value, ...(format === "xml" ? { xml_root: "request" } : {}), capability_digest: digest(cap), body_parameters: { ...value.body_parameters, count: "count", flag: "flag", note: "note" } } : value) });
  const local = { ...s, service, bundles: { ...s.bundles, "service-request": { ...s.bundles["service-request"]!, experience: definition } } };
  const view = await ready(local, "service-request");
  expect((await service.executeHttp(TOKENS.worker, "conversation", view.outcome.state.pending!.request.invocation_id, executor)).outcome.status).toBe("completed");
  if (format === "xml") {
    expect(server.requests[0]!.headers["content-type"]).toBe("application/xml");
    expect(server.requests[0]!.body).toContain("<count>3</count><flag>true</flag><note>café &amp; &lt;tag&gt; {unknown}</note>");
    expect(server.requests[0]!.body).toMatch(/^<request>.*<\/request>$/);
  } else expect(parseJson(server.requests[0]!.body)).toMatchObject({ count: 3, flag: true, note: "café & <tag> {unknown}" });
}));
test("short credential echoes cannot become validated workflow outputs", async () => withHttp(async (s, server) => {
  const executor = new HttpCapabilityExecutor({ ...s.executorConfig, secrets: { resolve: () => "tiny" } });
  const view = await ready(s, "service-request"); server.state.mode = "shortEcho";
  expect((await s.service.executeHttp(TOKENS.worker, "conversation", view.outcome.state.pending!.request.invocation_id, executor)).invocation_status).toBe("unknown");
  expect(await snapshot(s.pool)).not.toContain('"reference":"tiny"');
}));
test("transport response headers cannot leak provider credentials into logs", async () => withHttp(async (s, server) => {
  const view = await ready(s); server.state.mode = "header_secret";
  expect((await s.service.executeHttp(TOKENS.worker, "conversation", view.outcome.state.pending!.request.invocation_id, s.executor)).outcome.status).toBe("completed");
  expect(JSON.stringify(s.logs)).not.toContain(SECRET); expect(await snapshot(s.pool)).not.toContain(SECRET);
}));
test("HTTP execution is disabled unless explicitly enabled and signed stale results still reject", async () => withHttp(async (s, server) => {
  const view = await ready(s), request = view.outcome.state.pending!.request, before = await snapshot(s.pool);
  const disabled = new HttpCapabilityExecutor({ ...s.executorConfig, enableNonproduction: false });
  await expect(s.service.executeHttp(TOKENS.worker, "conversation", request.invocation_id, disabled)).rejects.toThrow("NONPRODUCTION_HTTP_REQUIRED");
  expect(await snapshot(s.pool)).toBe(before); expect(server.requests).toHaveLength(0);
  const claim = await s.service.claim(TOKENS.worker, "conversation", request.invocation_id);
  const result = await s.executor.forClaim(s.service, TOKENS.worker, claim).execute(claim.request);
  await s.service.submitResult(TOKENS.worker, "conversation", request.invocation_id, claim.token, result);
  const terminal = await snapshot(s.pool);
  await expect(s.service.submitResult(TOKENS.worker, "conversation", request.invocation_id, claim.token, { ...result, signature: "0".repeat(64) })).rejects.toThrow();
  expect(await snapshot(s.pool)).toBe(terminal);
}));
