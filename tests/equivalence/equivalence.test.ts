import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test, vi } from "vitest";
import {
  canonicalJson, cloneJson, ContractError, parseCapability, parseExperience, parseJson, PythonFloat,
  safeInvocationSummary, safeResultSummary, signResult, validateShape, ExperienceSchema,
} from "@servinexa/contracts";
import { safeStateSummary, TransitionEngine } from "@servinexa/runtime";
import { python, typescript, type Case, type Step } from "./harness.js";

const root = fileURLToPath(new URL("../../", import.meta.url));
const demo = (name: string) => readFileSync(root + `demos/${name}`, "utf8");
const selection = demo("service-selection.experience.json");
const incident = demo("incident-intake.experience.json");
const status = JSON.parse(demo("status-inquiry.mock.json")) as { experience: unknown; capabilities: unknown[] };
const submission = JSON.parse(demo("service-request.mock.json")) as typeof status;
const advance = (value: unknown): Step => ({ kind: "advance", json: JSON.stringify(value) });
const contract = (model: string, value: unknown): Case => ({ kind: "contract", model, json: canonicalJson(value) });
const trace = (definition: string, steps: Step[] = []): Case => ({ kind: "trace", definition, steps });
const actionTrace = (bundle: typeof status, steps: Step[]): Case => ({
  kind: "trace", definition: JSON.stringify(bundle.experience),
  capabilities: bundle.capabilities.map(value => JSON.stringify(value)),
  execution_id: "equivalence-execution", steps,
});

const cases: { name: string; input: Case }[] = [];
function add(name: string, input: Case) { cases.push({ name, input }); }
add("schema 1.0 definition", { kind: "contract", model: "experience", json: selection });
add("canonical size bound does not reject transport whitespace", { kind: "contract", model: "experience", json: " ".repeat(300000) + selection });
add("schema 1.1 definition", contract("experience", status.experience));
add("HTTP capability declaration", contract("capability", status.capabilities[0]));
add("generic capability declaration", contract("capability", submission.capabilities[0]));
for (const [key, value] of Object.entries({ schema_version: "2.0", id: "bad/id", entry: "missing", name: "x".repeat(121), variables: null, navigation: { history_return: 0 }, expression: "eval()" })) {
  const definition = JSON.parse(selection) as Record<string, unknown>;
  definition[key] = value;
  add(`invalid experience ${key}`, contract("experience", definition));
}
for (const type of ["string", "integer", "number", "boolean"]) {
  const schema = type === "string" ? { type, minLength: 1, maxLength: 2 } : type === "boolean" ? { type } : { type, minimum: 0, maximum: 2 };
  for (const value of [null, true, false, "", "a", "ab", "abc", -1, 0, 1, 2, 3, new PythonFloat(1), new PythonFloat(1.5)]) {
    add(`${type} scalar ${canonicalJson(value)}`, { ...contract("scalar", schema), value_json: canonicalJson(value) });
  }
}
for (const schema of [
  { type: "string" }, { type: "string", maxLength: 4097 },
  { type: "string", minLength: 4, maxLength: 3 }, { type: "string", maxLength: true },
  { type: "string", maxLength: 32, enum: null }, { type: "string", maxLength: 32, pattern: ".*" },
  { type: "string", maxLength: 32, enum: ["a", "a"] },
  { type: "integer", minimum: new PythonFloat(0), maximum: 1 },
  { type: "integer", minimum: false, maximum: 1 },
  { type: "integer", minimum: 0, maximum: 1, enum: [new PythonFloat(1)] },
  { type: "number", minimum: 0, maximum: 1, enum: [1, new PythonFloat(1)] },
  { type: "boolean", enum: [0] }, { type: "array", items: { type: "boolean" } },
  { $ref: "https://schemas.invalid/remote" },
]) add(`reject schema ${canonicalJson(schema)}`, contract("scalar", schema));
add("integer above JS safe range", { kind: "contract", model: "scalar", json: '{"type":"integer","minimum":0,"maximum":9007199254740993}', value_json: "9007199254740993" });
for (const digits of [4300, 4301]) add(`Python integer digit bound ${digits}`, { kind: "numbers", json: "1" + "0".repeat(digits - 1) });
add("Unicode code-point key ordering and escaping", { kind: "numbers", json: '{"\\ue000":1,"😀":2,"control":"\\b\\f\\n\\r\\t"}' });
add("Unicode code-point bounds", { ...contract("scalar", { type: "string", maxLength: 1 }), value_json: '"\\ud83d\\ude00"' });
for (const json of ['{"a":1,"a":2}', '{"schema_version":"1.0","schema_version":"1.1"}', "NaN", "Infinity", '{"x":1e999}', '{"x":"\\ud800"}']) {
  add(`malicious JSON ${json}`, { kind: "contract", model: "experience", json });
}
for (const [effect, risk, confirmation] of ["read", "write"].flatMap(effect => ["R0", "R1", "R2", "R3"].flatMap(risk => [true, false].map(confirmation => [effect, risk, confirmation] as const)))) {
  const cap = structuredClone(status.capabilities[0]) as Record<string, unknown>;
  cap.policy = { effect, risk, confirmation_required: confirmation };
  add(`policy ${effect} ${risk} ${confirmation}`, contract("capability", cap));
}
for (const path of ["/ok", "/{identifier}", "//evil", "/../metadata", "/%252e%252e", "/x?token=secret", "/x#fragment", "/{secret:KEY}", "/%ff", "/%zz", "/x%0a"]) {
  const cap = structuredClone(status.capabilities[0]) as { execution: { path: string } };
  cap.execution.path = path;
  add(`path ${path}`, contract("capability", cap));
}
add("menu individual", trace(selection, [advance({ type: "selection", choice_id: "individual" }), { kind: "resume" }]));
add("menu collect decision", trace(selection, [advance({ type: "selection", choice_id: "group" }), advance({ type: "value", value: 5 }), { kind: "resume" }]));
for (const value of [true, "3", null, 0, 2, 11, new PythonFloat(3)]) add(`collect rejects ${canonicalJson(value)}`, trace(selection, [advance({ type: "selection", choice_id: "group" }), { kind: "advance", json: canonicalJson({ type: "value", value }) }]));
for (const event of [{ type: "selection", choice_id: "unavailable" }, { type: "selection", choice_id: "missing" }, { choice_id: "individual" }, { type: "value", value: "x" }, { type: "selection", choice_id: "group", expression: "eval()" }]) add(`menu rejects ${JSON.stringify(event)}`, trace(selection, [advance(event)]));
add("unrelated incident workflow", trace(incident, [advance({ type: "value", value: "facility" }), advance({ type: "value", value: "Synthetic example issue" }), advance({ type: "value", value: 3 })]));
add("invalid Unicode input preserves Python checkpoint behavior", trace(incident, [
  advance({ type: "value", value: "other" }),
  { kind: "advance", json: '{"type":"value","value":"xxxxxxxx\\ud800"}' },
]));
for (const patch of [{ definition_digest: "0".repeat(64) }, { current_node: "missing" }, { transition_count: 1025 }, { transition_count: new PythonFloat(1) }, { values: { units: true } }, { completed: true }, { pending: null }]) add(`invalid restored state ${canonicalJson(patch)}`, trace(selection, [{ kind: "resume", patch: canonicalJson(patch) }]));
const beginStatus = [advance({ type: "value", value: "synthetic" })];
add("status action successful replay", actionTrace(status, [...beginStatus, { kind: "resume" }, { kind: "result", outputs: '{"status":"available"}' }, { kind: "resume" }, { kind: "result", duplicate: true }]));
for (const step of [
  { kind: "result", status: "failed" },
  { kind: "result", status: "unknown" },
  { kind: "result", status: "pending" },
  { kind: "result", outputs: '{"status":42}' },
  { kind: "result", outputs: '{"status":"available"}', bad_signature: true },
  { kind: "result", outputs: '{"status":"available"}', patch: '{"input_digest":"' + "0".repeat(64) + '"}' },
] as Step[]) add(`action result ${JSON.stringify(step)}`, actionTrace(status, [...beginStatus, step]));
add("unknown remains sticky across pending", actionTrace(status, [...beginStatus, { kind: "result", status: "unknown" }, { kind: "result", status: "pending" }]));
const collectSubmission = [advance({ type: "value", value: "synthetic" }), advance({ type: "value", value: "Synthetic description" })];
add("write requires confirmation then maps output", actionTrace(submission, [...collectSubmission, { kind: "resume" }, advance({ type: "confirmation", confirmed: true }), { kind: "resume" }, { kind: "result", outputs: '{"reference":"mock-reference-001"}' }]));
add("write can be declined", actionTrace(submission, [...collectSubmission, advance({ type: "confirmation", confirmed: false })]));
add("write cannot accept ordinary value confirmation", actionTrace(submission, [...collectSubmission, advance({ type: "value", value: true })]));
for (const patch of [{ capabilities: [] }, { execution_id: "different" }]) add(`action identity ${JSON.stringify(patch)}`, { ...actionTrace(status, beginStatus), ...patch });

const cycle = JSON.parse(selection) as Record<string, unknown> & { entry: string; nodes: Record<string, unknown>; messages: Record<string, string> };
cycle.entry = "cycle";
cycle.nodes = {
  cycle: { type: "decision", cases: [{ variable: "units", operator: "equals", value: 1, target: "cycle" }], default: "end" },
  end: { type: "end", message: Object.keys(cycle.messages)[0] },
};
add("bounded automatic cycle", trace(JSON.stringify(cycle)));
add("total transition limit", trace(selection, [{ kind: "resume", patch: '{"transition_count":1024}' }, advance({ type: "selection", choice_id: "group" })]));

const capacity = {
  schema_version: "1.0", id: "bounded-state", name: "Bounded", entry: "collect-0",
  default_locale: "en", messages: { collect: "Value.", end: "Done." },
  variables: Object.fromEntries(Array.from({ length: 64 }, (_, i) => [`value-${i}`, {
    type: "string", min_length: 1, max_length: 4096, sensitivity: "internal", persistence: "conversation",
  }])),
  nodes: {
    ...Object.fromEntries(Array.from({ length: 64 }, (_, i) => [`collect-${i}`, {
      type: "collect", message: "collect", variable: `value-${i}`, next: i === 63 ? "end" : `collect-${i + 1}`,
    }])),
    end: { type: "end", message: "end" },
  },
};
add("state capacity failure rolls back to previous checkpoint", trace(JSON.stringify(capacity), Array.from({ length: 64 }, () => advance({ type: "value", value: "x".repeat(4096) }))));
for (const [variable, value] of [
  [{ type: "boolean", default: false }, false], [{ type: "integer", minimum: 0, maximum: 5, default: 0 }, 0],
  [{ type: "string", max_length: 8, default: "" }, ""], [{ type: "number", minimum: 0, maximum: 5, default: new PythonFloat(1) }, 1],
] as const) {
  add(`typed falsy decision ${variable.type}`, trace(canonicalJson({
    schema_version: "1.0", id: "falsy-decision", name: "Decision", entry: "decide", default_locale: "en",
    variables: { flag: { ...variable, sensitivity: "public", persistence: "conversation" } },
    messages: { match: "Match", fallback: "Fallback" },
    nodes: {
      decide: { type: "decision", cases: [{ variable: "flag", operator: "equals", value, target: "match" }], default: "fallback" },
      match: { type: "end", message: "match" }, fallback: { type: "end", message: "fallback" },
    },
  })));
}
const initial = new TransitionEngine(parseExperience(parseJson(selection))).initialize();
add("normalized outcome", contract("outcome", initial));
for (const patch of [{ status: "completed" }, { state: null }, { invocation: {} }, { error: {} }, { interaction: null }]) {
  add(`inconsistent outcome ${JSON.stringify(patch)}`, contract("outcome", { ...initial, ...patch }));
}
if (initial.status !== "error") {
  add("menu interaction", contract("interaction", initial.interaction));
  add("interaction unknown fields", contract("interaction", { ...initial.interaction, expression: "eval()" }));
}
add("structured checkpoint error", contract("outcome", { status: "error", error: { category: "validation", code: "invalid_state", message: "Invalid" } }));
for (const [name, modify] of [
  ["wrong exact capability version", (definition: Record<string, unknown>) => { for (const ref of Object.values(definition.capability_refs as Record<string, { version: string }>)) ref.version = "9.0"; }],
  ["unknown mapped variable", (definition: Record<string, unknown>) => { const nodes = definition.nodes as Record<string, { inputs?: Record<string, string> }>; for (const node of Object.values(nodes)) if (node.inputs) node.inputs.identifier = "missing"; }],
  ["capability confirmation cannot be weakened", (definition: Record<string, unknown>) => { const nodes = definition.nodes as Record<string, { type: string; confirmation_required?: boolean }>; for (const node of Object.values(nodes)) if (node.type === "action") node.confirmation_required = false; }],
] as const) {
  const bundle = name.includes("confirmation") ? submission : status;
  const definition = structuredClone(bundle.experience) as Record<string, unknown>;
  modify(definition);
  add(name, { ...actionTrace(bundle, []), definition: JSON.stringify(definition) });
}
add("conflicting terminal result is stale", actionTrace(status, [...beginStatus, { kind: "result", outputs: '{"status":"available"}' }, { kind: "result", duplicate: true, patch: '{"status":"failed","outputs":{}}' }]));
add("unknown recovery accepts definitive success", actionTrace(status, [...beginStatus, { kind: "result", status: "unknown" }, { kind: "resume" }, { kind: "result", outputs: '{"status":"available"}' }]));
for (const [name, modify] of [
  ["incompatible input type", (definition: Record<string, unknown>) => { (definition.variables as Record<string, unknown>).identifier = { type: "integer", minimum: 0, maximum: 100, sensitivity: "internal", persistence: "conversation" }; }],
  ["incompatible output type", (definition: Record<string, unknown>) => { (definition.variables as Record<string, unknown>).status = { type: "integer", minimum: 0, maximum: 100, sensitivity: "public", persistence: "conversation" }; }],
  ["missing required input mapping", (definition: Record<string, unknown>) => { (definition.nodes as Record<string, Record<string, unknown>>).lookup!.inputs = {}; }],
  ["unknown output property mapping", (definition: Record<string, unknown>) => { (definition.nodes as Record<string, Record<string, unknown>>).lookup!.outputs = { wrong: "status" }; }],
] as const) {
  const definition = structuredClone(status.experience) as Record<string, unknown>;
  modify(definition);
  add(name, { ...actionTrace(status, []), definition: JSON.stringify(definition) });
}
const actionEngine = new TransitionEngine(parseExperience(status.experience), {
  capabilities: status.capabilities.map(parseCapability), result_key: new Uint8Array(32).fill(0x11),
});
const ready = actionEngine.initialize({ execution_id: "contract-request" });
const prepared = actionEngine.advance(ready.state, { type: "value", value: "synthetic" });
if (prepared.status !== "pending") throw new Error("Expected fixture invocation");
add("typed invocation request defaults", contract("request", prepared.invocation));
for (const patch of [{ ordinal: new PythonFloat(1) }, { max_attempts: 2 }, { confirmed: "yes" }, { permission: null }, { policy: { effect: "write", risk: "R0", confirmation_required: true } }]) {
  add(`invalid invocation request ${canonicalJson(patch)}`, contract("request", { ...prepared.invocation, ...patch }));
}
for (const patch of [{ invocation_id: "0".repeat(64) }, { capability_digest: "0".repeat(64) }]) {
  add(`cross-invocation correlation ${JSON.stringify(patch)}`, actionTrace(status, [...beginStatus, { kind: "result", outputs: '{"status":"available"}', patch: JSON.stringify(patch) }]));
}

const references = python(cases.map(item => item.input));
describe("Python/TypeScript behavioral equivalence", () => {
  cases.forEach((item, index) => test(item.name, () => expect(typescript(item.input)).toEqual(references[index])));
});

test("numeric canonicalization matches Python across IEEE-754 samples", () => {
  const samples = [0, -0, 1, 1e-4, 1e-5, 1e16, 1e23, Number.MIN_VALUE, Number.MAX_VALUE, 0.1, 1000000000000000100];
  let seed = 0x9e3779b9;
  const bits = new DataView(new ArrayBuffer(8));
  for (let i = 0; i < 20000; i++) {
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
    bits.setUint32(0, seed >>> 0);
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
    bits.setUint32(4, seed >>> 0);
    const value = bits.getFloat64(0);
    if (Number.isFinite(value)) samples.push(value);
  }
  const inputs: Case[] = samples.map(value => ({ kind: "numbers", json: value === 0 && Object.is(value, -0) ? "-0.0" : value.toExponential() }));
  const expected = python(inputs);
  inputs.forEach((input, index) => expect(typescript(input), input.json).toEqual(expected[index]));
});

test("definition and returned states are independent snapshots", () => {
  const definition = parseExperience(parseJson(selection)), before = canonicalJson(definition);
  const engine = new TransitionEngine(definition), first = engine.initialize();
  expect(first.status).toBe("waiting");
  if (first.status === "error") throw new Error("Initialization failed");
  const initial = canonicalJson(first.state);
  engine.advance(first.state, { type: "selection", choice_id: "group" });
  expect(canonicalJson(first.state)).toBe(initial);
  definition.messages[Object.keys(definition.messages)[0]!] = "Changed";
  expect(engine.initialize()).toEqual(first);
  expect(canonicalJson(parseExperience(parseJson(before)))).toBe(before);
});

test("unsafe native integers and accidental JSON.stringify fail instead of changing wire data", () => {
  expect(() => canonicalJson(Number("9007199254740993"))).toThrow(ContractError);
  expect(() => JSON.stringify(new PythonFloat(1))).toThrow(ContractError);
  expect(canonicalJson(9007199254740993n)).toBe("9007199254740993");
  expect(canonicalJson(cloneJson({ constructor: "ordinary data" }))).toBe('{"constructor":"ordinary data"}');
  expect(() => canonicalJson(Array<unknown>(1))).toThrow(ContractError);
});

test("tenant schemas are never compiled and sensitive summaries leave originals intact", () => {
  expect(() => validateShape({ ...ExperienceSchema }, {})).toThrow(ContractError);
  const key = new Uint8Array(32).fill(0x11);
  const engine = new TransitionEngine(parseExperience(status.experience), {
    capabilities: status.capabilities.map(parseCapability), result_key: key,
  });
  const first = engine.initialize({ execution_id: "redaction-test" });
  const pending = engine.advance(first.state, { type: "value", value: "synthetic-value" });
  if (pending.status !== "pending") throw new Error("Expected pending action");
  const before = canonicalJson(pending.state), request = pending.invocation;
  expect(canonicalJson(safeStateSummary(pending.state))).not.toContain("synthetic-value");
  expect(canonicalJson(safeInvocationSummary(request))).not.toContain("synthetic-value");
  const result = signResult({
    invocation_id: request.invocation_id, capability_digest: request.capability_digest,
    input_digest: request.input_digest, status: "succeeded", outputs: { status: "private-result" },
  }, key);
  expect(canonicalJson(safeResultSummary(result))).not.toContain("private-result");
  expect(canonicalJson(pending.state)).toBe(before);
  expect(result.outputs.status).toBe("private-result");
});

test("HTTP-declared actions complete through fixture results without network, clock or randomness", () => {
  const clock = vi.spyOn(Date, "now").mockImplementation(() => { throw new Error("Clock forbidden"); });
  const random = vi.spyOn(Math, "random").mockImplementation(() => { throw new Error("Randomness forbidden"); });
  const network = vi.fn(() => { throw new Error("Network forbidden"); });
  vi.stubGlobal("fetch", network);
  let result: ReturnType<typeof typescript>;
  try {
    result = typescript(actionTrace(status, [...beginStatus, { kind: "result", outputs: '{"status":"available"}' }]));
  } finally {
    clock.mockRestore();
    random.mockRestore();
    vi.unstubAllGlobals();
  }
  expect(result.ok).toBe(true);
  expect(result.trace?.at(-1)).toContain('"status":"completed"');
  expect(network).not.toHaveBeenCalled();
});
