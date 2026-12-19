import {
  canonicalJson,
  cloneJson,
  digest,
  parseCapability,
  parseInvocationRequest,
  signResult,
  validatePayload,
  type CapabilityVersion,
  type InvocationRequest,
  type InvocationResult,
  type JsonObject,
  type FlowValue,
} from "@servinexa/contracts";
import {
  TrustedExecutionService,
  type ExecutionClaim,
  type HttpExecutor,
} from "../application/execution.js";
import { ExecutionRejected } from "../application/authorization.js";

export interface OperationScope {
  tenant_id: string;
  application_id: string;
  actor_id: string;
  run_id: string;
  conversation_id: string;
}
export interface VerifiedOperationAdmission {
  readonly subject: string;
  readonly expires_at: number;
  readonly permission: string;
}
export interface OperationRegistration {
  capability: CapabilityVersion;
  permission: string;
  revision: string;
}
export interface RegisteredOperation extends OperationRegistration {
  prepare(
    inputs: JsonObject,
    admission: VerifiedOperationAdmission,
    signal: AbortSignal,
    invocation: { invocation_id: string; conversation_id: string },
  ): Promise<{ execute(): Promise<JsonObject> }>;
}

/** Uses the existing claim, confirmation and durable one-use dispatch boundary. */
export class OperationDispatcher implements HttpExecutor {
  readonly kind = "secure_http" as const;
  readonly enabled = true;
  readonly #catalog = new Map<string, RegisteredOperation>();
  constructor(
    private readonly options: {
      scope: OperationScope;
      operations: readonly RegisteredOperation[];
      admission: () => Promise<VerifiedOperationAdmission>;
      key: Uint8Array;
      clock: () => number;
      timeout_ms?: number;
    },
  ) {
    if (
      options.key.length < 32 ||
      !options.operations.length ||
      options.operations.length > 64
    )
      throw new ExecutionRejected("OPERATION_CONFIGURATION_REQUIRED");
    for (const source of options.operations) {
      const capability = parseCapability(source.capability);
      if (
        capability.execution.kind !== "generic_operation" ||
        this.#catalog.has(digest(capability))
      )
        throw new ExecutionRejected("OPERATION_CONFIGURATION_INVALID");
      this.#catalog.set(digest(capability), { ...source, capability });
    }
  }
  forClaim(
    service: TrustedExecutionService,
    token: unknown,
    source: ExecutionClaim,
  ) {
    const claim = cloneJson(source);
    return {
      execute: (request: InvocationRequest) =>
        this.#execute(service, token, claim, request),
    };
  }
  async #execute(
    service: TrustedExecutionService,
    token: unknown,
    claim: ExecutionClaim,
    source: InvocationRequest,
  ): Promise<InvocationResult> {
    const request = parseInvocationRequest(source);
    const result = (
      status: InvocationResult["status"],
      code?: string,
      outputs: JsonObject = {},
    ) =>
      signResult(
        {
          invocation_id: request.invocation_id,
          input_digest: request.input_digest,
          capability_digest: request.capability_digest,
          status,
          outputs,
          ...(code ? { error_code: code } : {}),
        },
        this.options.key,
      );
    let dispatched = false;
    const timeout = AbortSignal.timeout(this.options.timeout_ms ?? 5000);
    try {
      if (
        canonicalJson(request) !== canonicalJson(claim.request) ||
        claim.conversation_id !== this.options.scope.conversation_id ||
        (await service.getExecutorTenant(token, claim)) !==
          this.options.scope.tenant_id
      )
        throw new ExecutionRejected("CLAIM_INVALID");
      const operation = this.#catalog.get(request.capability_digest);
      if (
        !operation ||
        operation.permission !== request.permission ||
        request.capability.id !== operation.capability.id ||
        request.capability.version !== operation.capability.contract_version ||
        canonicalJson(request.policy) !==
          canonicalJson(operation.capability.policy) ||
        request.max_attempts !== 1
      )
        return result("failed", "NOT_SUPPORTED");
      validatePayload(operation.capability.inputs, request.inputs);
      const fingerprint = digest({
        scope: this.options.scope,
        capability: request.capability_digest,
        permission: operation.permission,
        revision: operation.revision,
      });
      await service.authorizeDispatch(
        token,
        claim.conversation_id,
        claim.invocation_id,
        claim.token,
        request,
        fingerprint,
        false,
      );
      const admission = await this.options.admission();
      if (
        admission.permission !== request.permission ||
        admission.expires_at <= this.options.clock()
      )
        throw new ExecutionRejected("VERIFIED_TENANT_ADMISSION_REQUIRED");
      const prepared = await operation.prepare(
        request.inputs,
        admission,
        timeout,
        {
          invocation_id: request.invocation_id,
          conversation_id: claim.conversation_id,
        },
      );
      const current = await this.options.admission();
      if (
        current.subject !== admission.subject ||
        current.permission !== admission.permission ||
        current.expires_at <= this.options.clock()
      )
        throw new ExecutionRejected("VERIFIED_TENANT_ADMISSION_REQUIRED");
      timeout.throwIfAborted();
      await service.authorizeDispatch(
        token,
        claim.conversation_id,
        claim.invocation_id,
        claim.token,
        request,
        fingerprint,
      );
      dispatched = true;
      const outputs = await prepared.execute();
      validatePayload(
        operation.capability.outputs,
        outputs as Record<string, FlowValue>,
      );
      return result("succeeded", undefined, outputs);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const definitive = [
        "FORBIDDEN",
        "PROVIDER_FAILED",
        "VALIDATION_FAILED",
      ].includes(code);
      const uncertain =
        dispatched && request.policy.effect === "write" && !definitive;
      return result(
        uncertain ? "unknown" : "failed",
        uncertain
          ? "OUTCOME_UNKNOWN"
          : timeout.aborted
            ? "DEADLINE_EXCEEDED"
            : definitive
              ? code
              : dispatched
                ? "PROVIDER_UNAVAILABLE"
                : "FORBIDDEN",
      );
    }
  }
}
