import { readFileSync } from "node:fs";
import {
  canonicalJson, parseCapability, parseExperience, parseJson, requireCondition,
  safeInvocationSummary, signResult, type JsonObject,
} from "@servinexa/contracts";
import { safeStateSummary, TransitionEngine, type TransitionOutcome } from "@servinexa/runtime";

const [file, events] = process.argv.slice(2);
requireCondition(file && events, "Provide a mock workflow fixture and a JSON array of typed inputs");
const fixture = parseJson(readFileSync(file, "utf8")) as JsonObject;
requireCondition(Array.isArray(fixture.capabilities));
const inputs = parseJson(events);
requireCondition(Array.isArray(inputs));
const key = new Uint8Array(32).fill(0x11);
const engine = new TransitionEngine(parseExperience(fixture.experience), {
  capabilities: fixture.capabilities.map(parseCapability), result_key: key,
});
function show(outcome: TransitionOutcome) {
  console.log(canonicalJson({
    status: outcome.status,
    ...(outcome.state ? { state: safeStateSummary(outcome.state) } : {}),
    ...(outcome.status === "error" ? { error: outcome.error } : { interaction: outcome.interaction }),
    ...(outcome.status === "pending" ? { invocation: safeInvocationSummary(outcome.invocation) } : {}),
  }, false));
}
let outcome = engine.initialize({ execution_id: "local-typescript-demo" });
show(outcome);
for (const input of inputs) {
  requireCondition(outcome.status !== "error");
  outcome = engine.advance(outcome.state, input);
  show(outcome);
}
if (outcome.status === "pending") {
  const request = outcome.invocation;
  const response = (fixture.responses as JsonObject)[request.node_id] as JsonObject;
  requireCondition(response, "Mock response is missing");
  const result = signResult({
    ...response, invocation_id: request.invocation_id,
    input_digest: request.input_digest, capability_digest: request.capability_digest,
  }, key);
  outcome = engine.acceptResult(outcome.state, result);
  show(outcome);
}
requireCondition(outcome.status === "completed", "Mock workflow did not complete");
