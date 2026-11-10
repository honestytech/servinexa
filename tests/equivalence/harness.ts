import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  canonicalJson, digest, parseCapability, parseExperience, parseInvocationRequest,
  parseInvocationResult, parseJson, parseState, parseScalarSchema,
  signResult, unsignedResult, validateScalar, parseInteraction, parseOutcome,
  type ExecutionState, type InvocationResult,
} from "@servinexa/contracts";
import { TransitionEngine } from "@servinexa/runtime";

export type Step = {
  kind: "advance" | "resume" | "result"; json?: string; patch?: string;
  status?: InvocationResult["status"]; outputs?: string; bad_signature?: boolean; duplicate?: boolean;
};
export type Case = {
  kind: "contract" | "trace" | "numbers"; model?: string; json?: string; value_json?: string;
  definition?: string; capabilities?: string[]; execution_id?: string; steps?: Step[];
};
export type Result = { ok: boolean; canonical?: string; trace?: string[]; definition?: string; fingerprint?: string };
const key = new Uint8Array(32).fill(0x11);

export function python(cases: Case[]): Result[] {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const response = spawnSync(root + ".venv/bin/python", [root + "tests/equivalence/reference.py"], {
    input: JSON.stringify(cases), encoding: "utf8", maxBuffer: 32 * 1024 * 1024,
  });
  if (response.status !== 0) throw new Error("Python reference failed: " + response.stderr);
  return JSON.parse(response.stdout) as Result[];
}

export function typescript(test: Case): Result {
  try {
    if (test.kind === "numbers") return { ok: true, canonical: canonicalJson(parseJson(test.json!)) };
    if (test.kind === "contract") {
      const source = parseJson(test.json!);
      let value: unknown;
      switch (test.model) {
        case "experience": value = parseExperience(source); break;
        case "capability": value = parseCapability(source); break;
        case "state": value = parseState(source); break;
        case "request": value = parseInvocationRequest(source); break;
        case "result": value = parseInvocationResult(source); break;
        case "interaction": value = parseInteraction(source); break;
        case "outcome": value = parseOutcome(source); break;
        case "scalar": {
          const schema = parseScalarSchema(source);
          if (test.value_json !== undefined) validateScalar(schema, parseJson(test.value_json));
          value = schema; break;
        }
        default: return { ok: false };
      }
      return { ok: true, canonical: canonicalJson(value) };
    }
    const definition = parseExperience(parseJson(test.definition!));
    const caps = (test.capabilities ?? []).map(value => parseCapability(parseJson(value)));
    const engine = new TransitionEngine(definition, { capabilities: caps, result_key: key });
    let outcome = engine.initialize(test.execution_id === undefined ? {} : { execution_id: test.execution_id });
    const trace = [canonicalJson(parseOutcome(outcome), false)];
    let state = outcome.state as ExecutionState;
    let previousResult: InvocationResult | undefined;
    for (const step of test.steps ?? []) {
      if (step.kind === "advance") outcome = engine.advance(state, parseJson(step.json!));
      else if (step.kind === "resume") {
        const source = parseJson(step.json ?? canonicalJson(state));
        outcome = engine.resume(step.patch ? { ...state, ...parseJson(step.patch) as object } : source);
      } else {
        let result: InvocationResult;
        if (step.duplicate) result = step.patch
          ? signResult({ ...unsignedResult(previousResult!), ...parseJson(step.patch) as object }, key)
          : previousResult!;
        else {
          const request = state.pending!.request;
          result = signResult({
            invocation_id: request.invocation_id, input_digest: request.input_digest,
            capability_digest: request.capability_digest, status: step.status ?? "succeeded",
            outputs: parseJson(step.outputs ?? "{}"), ...parseJson(step.patch ?? "{}") as object,
          }, key);
          if (step.bad_signature) result.signature = "0".repeat(64);
          previousResult = result;
        }
        outcome = engine.acceptResult(state, result);
      }
      trace.push(canonicalJson(parseOutcome(outcome), false));
      if (outcome.state) state = outcome.state;
    }
    return { ok: true, trace, definition: canonicalJson(definition), fingerprint: digest(definition) };
  } catch {
    return { ok: false };
  }
}
