import { sha256 } from "@noble/hashes/sha256";
import { hmac } from "@noble/hashes/hmac";
import { bytesToHex } from "@noble/hashes/utils";
import { canonicalJson, cloneJson } from "./json.js";
import { requireCondition, parseInvocationResult } from "./validation.js";
import type { InvocationRequest, InvocationResult } from "./models.js";

export function safeInvocationSummary(
  request: InvocationRequest,
): InvocationRequest {
  const summary = cloneJson(request);
  for (const key of Object.keys(summary.inputs))
    summary.inputs[key] = "[redacted]";
  return summary;
}

export function safeResultSummary(result: InvocationResult): InvocationResult {
  const summary = cloneJson(result);
  for (const key of Object.keys(summary.outputs))
    summary.outputs[key] = "[redacted]";
  return summary;
}

export function digest(value: unknown): string {
  return bytesToHex(
    sha256(new TextEncoder().encode(canonicalJson(value, false))),
  );
}
export function unsignedResult(
  result: InvocationResult,
): Omit<InvocationResult, "signature"> {
  const data: Partial<InvocationResult> = cloneJson(result);
  delete data.signature;
  return data as Omit<InvocationResult, "signature">;
}
export function keyedDigest(value: unknown, key: Uint8Array): string {
  requireCondition(
    key.length >= 32,
    "Identity key must contain at least 32 bytes",
  );
  return bytesToHex(hmac(sha256, key, new TextEncoder().encode(digest(value))));
}
export function signResult(data: unknown, key: Uint8Array): InvocationResult {
  requireCondition(
    key.length >= 32,
    "Result verification key must contain at least 32 bytes",
  );
  requireCondition(data !== null && typeof data === "object");
  const result = parseInvocationResult({ ...data, signature: "0".repeat(64) });
  result.signature = bytesToHex(
    hmac(sha256, key, new TextEncoder().encode(digest(unsignedResult(result)))),
  );
  return result;
}
export function verifyResult(
  result: InvocationResult,
  key: Uint8Array,
): boolean {
  const expected = signResult(unsignedResult(result), key).signature;
  let difference = expected.length ^ result.signature.length;
  for (let i = 0; i < expected.length; i++)
    difference |=
      expected.charCodeAt(i) ^ (result.signature.charCodeAt(i) || 0);
  return difference === 0;
}
