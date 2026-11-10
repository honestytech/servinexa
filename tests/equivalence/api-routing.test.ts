import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import {
  cloneJson,
  parseCapability,
  parseExperience,
  parseJson,
  signResult,
  type InvocationResult,
  type JsonObject,
} from "@servinexa/contracts";
import { TransitionEngine } from "@servinexa/runtime";

const key = new Uint8Array(32).fill(7);
function fixture() {
  const raw = parseJson(
    readFileSync("demos/api-directed-process.mock.json", "utf8"),
  ) as JsonObject;
  return {
    definition: parseExperience(raw.experience),
    capabilities: (raw.capabilities as unknown[]).map(parseCapability),
  };
}
function pending() {
  const source = fixture();
  const engine = new TransitionEngine(source.definition, {
    capabilities: source.capabilities,
    result_key: key,
  });
  const initial = engine.initialize({ execution_id: "api-routing-example" });
  if (initial.status === "error") throw new Error(initial.error.code);
  const outcome = engine.advance(initial.state, {
    type: "value",
    value: "example-request",
  });
  if (outcome.status !== "pending") throw new Error("Expected API invocation");
  const result = (
    outputs: InvocationResult["outputs"],
    status: InvocationResult["status"] = "succeeded",
  ) =>
    signResult(
      {
        invocation_id: outcome.invocation.invocation_id,
        input_digest: outcome.invocation.input_digest,
        capability_digest: outcome.invocation.capability_digest,
        status,
        outputs,
        ...(status === "failed" ? { error_code: "PROVIDER_FAILED" } : {}),
      },
      key,
    );
  return { engine, outcome, result };
}

it.each(["accepted", "review"])(
  "lets a verified API response select the configured %s step",
  (next_node) => {
    const { engine, outcome, result } = pending();
    const receipt = result({
      next_node,
      message: "Deterministic API response",
    });
    const completed = engine.acceptResult(outcome.state, receipt);
    expect(completed).toMatchObject({
      status: "completed",
      state: {
        current_node: next_node,
        values: { message: "Deterministic API response" },
      },
      interaction: {
        message: expect.stringContaining("Deterministic API response"),
      },
    });
    if (completed.status === "error") throw new Error("Expected completion");
    expect(engine.acceptResult(completed.state, receipt)).toEqual(completed);
    expect(outcome.state.current_node).toBe("decide");
  },
);
it("rejects unknown API steps and missing routing outputs without advancing or applying data", () => {
  const { engine, outcome, result } = pending();
  for (const outputs of [
    { next_node: "unconfigured-node", message: "must not apply" },
    { message: "missing next step" },
  ])
    expect(engine.acceptResult(outcome.state, result(outputs))).toMatchObject({
      status: "error",
      error: { code: "invalid_result" },
      state: outcome.state,
    });
  expect(outcome.state.values.message).toBeUndefined();
});
it("does not interpret an uncertain API result as success or route it to a new step", () => {
  const { engine, outcome, result } = pending();
  expect(
    engine.acceptResult(outcome.state, result({}, "unknown")),
  ).toMatchObject({
    status: "pending",
    state: { current_node: "decide", pending: { uncertain: true } },
  });
  expect(
    engine.acceptResult(outcome.state, result({}, "failed")),
  ).toMatchObject({
    status: "completed",
    state: { current_node: "failed" },
  });
});
it("requires a declared target, matching required enum output and the new schema version", () => {
  const source = fixture();
  const previous = cloneJson(source.definition);
  previous.schema_version = "1.1";
  previous.navigation = { history_return: false };
  expect(() => parseExperience(previous)).toThrow();
  const missing = cloneJson(source.definition);
  if (missing.nodes.decide!.type !== "action")
    throw new Error("Expected action");
  missing.nodes.decide!.routing!.targets.review = "missing";
  expect(() => parseExperience(missing)).toThrow();
  const invalid = cloneJson(source.capabilities);
  invalid[0]!.outputs.required = ["message"];
  expect(
    () =>
      new TransitionEngine(source.definition, {
        capabilities: invalid,
        result_key: key,
      }),
  ).toThrow();
});
