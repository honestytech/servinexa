import {
  canonicalJson,
  cloneJson,
  digest,
  parseCapability,
  parseInvocationRequest,
  parseInvocationResult,
  signResult,
  validatePayload,
  type CapabilityVersion,
  type InvocationRequest,
  type InvocationResult,
} from "@servinexa/contracts";
import type { MockExecutor } from "../application/execution.js";

export type MockResponse = Pick<InvocationResult, "status" | "outputs"> & {
  error_code?: string;
};
export class MockCapabilityExecutor implements MockExecutor {
  readonly kind = "deterministic_mock" as const;
  readonly #catalog = new Map<string, CapabilityVersion>();
  readonly #responses = new Map<string, MockResponse>();
  readonly #cache = new Map<
    string,
    { fingerprint: string; result: InvocationResult }
  >();
  readonly #key: Uint8Array;
  readonly #permissions: readonly string[];
  executions = 0;
  constructor(
    capabilities: readonly CapabilityVersion[],
    responses: ReadonlyMap<string, MockResponse>,
    permissions: readonly string[],
    key: Uint8Array,
  ) {
    if (key.length < 32 || capabilities.length > 64 || responses.size > 64)
      throw new Error("Mock configuration exceeds its bounds");
    this.#key = key.slice();
    this.#permissions = [...permissions];
    for (const source of capabilities) {
      const cap = parseCapability(source),
        name = `${cap.id}:${cap.contract_version}`;
      if (this.#catalog.has(name)) throw new Error("Duplicate mock capability");
      this.#catalog.set(name, cap);
    }
    for (const [name, source] of responses) {
      if (!this.#catalog.has(name))
        throw new Error("Mock response requires an exact capability");
      const response = cloneJson(source);
      // The result parser validates status/output/error combinations and scalar limits.
      parseInvocationResult({
        ...response,
        invocation_id: "0".repeat(64),
        input_digest: "0".repeat(64),
        capability_digest: "0".repeat(64),
        signature: "0".repeat(64),
      });
      this.#responses.set(name, response);
    }
  }
  execute(source: InvocationRequest): InvocationResult {
    const request = parseInvocationRequest(source),
      cap = this.#catalog.get(
        `${request.capability.id}:${request.capability.version}`,
      );
    if (!cap || request.capability_digest !== digest(cap))
      throw new Error("Mock capability mismatch");
    validatePayload(cap.inputs, request.inputs);
    if (
      request.input_digest !== digest(request.inputs) ||
      request.invocation_id !==
        digest({
          execution: request.execution_id,
          definition: request.definition_digest,
          node: request.node_id,
          ordinal: request.ordinal,
          capability: request.capability_digest,
          input: request.input_digest,
        }) ||
      canonicalJson(request.policy) !== canonicalJson(cap.policy)
    )
      throw new Error("Mock invocation changed");
    const correlate = {
      invocation_id: request.invocation_id,
      input_digest: request.input_digest,
      capability_digest: request.capability_digest,
    };
    if (
      !this.#permissions.includes(request.permission) ||
      (cap.policy.confirmation_required && !request.confirmed)
    )
      return signResult(
        { ...correlate, status: "failed", error_code: "FORBIDDEN" },
        this.#key,
      );
    const fingerprint = digest(request),
      cached = this.#cache.get(request.invocation_id);
    if (cached) {
      if (cached.fingerprint !== fingerprint)
        throw new Error("Mock idempotency conflict");
      return cloneJson(cached.result);
    }
    if (this.#cache.size >= 1024) throw new Error("Mock cache full");
    const response = this.#responses.get(
      `${cap.id}:${cap.contract_version}`,
    ) ?? { status: "failed", outputs: {}, error_code: "NOT_SUPPORTED" };
    if (response.status === "succeeded")
      validatePayload(cap.outputs, response.outputs);
    this.executions++;
    const result = signResult({ ...correlate, ...response }, this.#key);
    this.#cache.set(request.invocation_id, { fingerprint, result });
    return cloneJson(result);
  }
}
