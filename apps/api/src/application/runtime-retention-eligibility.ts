import {
  digest,
  parseInvocationResult,
  parseJson,
  parseState,
  unsignedResult,
} from "@servinexa/contracts";
import type { InvocationRow } from "./journal.js";

export type RetentionInvocation = Pick<
  InvocationRow,
  | "id"
  | "idempotency_key"
  | "tenant_id"
  | "status"
  | "attempts"
  | "last_error"
  | "dispatch_started_at"
  | "result"
  | "result_digest"
  | "created_at"
  | "updated_at"
  | "lease_until"
>;

export function retentionCompleted(state: string): boolean {
  try {
    const parsed = parseState(parseJson(state));
    return (
      parsed.completed && parsed.expected_input === "none" && !parsed.pending
    );
  } catch {
    return false;
  }
}

export function retentionKnown(invocation: RetentionInvocation): boolean {
  if (!["succeeded", "failed"].includes(invocation.status)) return false;
  if (invocation.attempts === 0)
    return (
      invocation.status === "failed" &&
      ["DECLINED", "PRIVATE_INPUT_EXPIRED"].includes(
        invocation.last_error ?? "",
      ) &&
      invocation.dispatch_started_at === null &&
      invocation.result === null &&
      invocation.result_digest === null &&
      invocation.lease_until === null
    );
  if (!invocation.result || !invocation.result_digest) return false;
  try {
    const result = parseInvocationResult(parseJson(invocation.result));
    return (
      result.status === invocation.status &&
      result.invocation_id === invocation.id &&
      digest(unsignedResult(result)) === invocation.result_digest
    );
  } catch {
    return false;
  }
}
