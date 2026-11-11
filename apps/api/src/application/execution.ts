import {
  canonicalJson,
  cloneJson,
  digest,
  parseCapability,
  parseExperience,
  parseInput,
  parseInvocationRequest,
  parseInvocationResult,
  parseJson,
  parseState,
  parseChannelContext,
  type ChannelContext,
  PythonFloat,
  signResult,
  unsignedResult,
  type CapabilityVersion,
  type InvocationRequest,
  type InvocationResult,
  type JsonObject,
} from "@servinexa/contracts";
import { TransitionEngine, type TransitionOutcome } from "@servinexa/runtime";
import {
  checkGrant,
  ExecutionRejected,
  identifier,
  type ClaimProofs,
  type ExecutionLogger,
  type PrincipalRole,
  type PrincipalVerifier,
  type TrustedPrincipal,
} from "./authorization.js";
import type {
  ConfirmationRow,
  ConversationRow,
  InvocationJournal,
  InvocationRow,
  JournalTransaction,
} from "./journal.js";

type ReadyOutcome = Exclude<TransitionOutcome, { status: "error" }>;
export interface ConversationView {
  conversation_id: string;
  revision: number;
  outcome: ReadyOutcome;
  invocation_status: string | null;
}
export interface ExecutionClaim {
  conversation_id: string;
  invocation_id: string;
  token: string;
  request: InvocationRequest;
}
export interface MockExecutor {
  readonly kind: "deterministic_mock";
  execute(
    request: InvocationRequest,
  ): InvocationResult | Promise<InvocationResult>;
}
export interface HttpExecutor {
  readonly kind: "secure_http";
  readonly enabled: boolean;
  forClaim(
    service: TrustedExecutionService,
    token: unknown,
    claim: ExecutionClaim,
  ): { execute(request: InvocationRequest): Promise<InvocationResult> };
}
export interface ExecutionOptions {
  journal: InvocationJournal;
  authenticator: PrincipalVerifier;
  capabilities: readonly CapabilityVersion[];
  resultKey: Uint8Array;
  clock: () => number;
  newId: () => string;
  proofs: ClaimProofs;
  logger?: ExecutionLogger;
}
const terminal = (status: string) =>
  status === "succeeded" || status === "failed";
const errorCodes = new Set([
  "FORBIDDEN",
  "NOT_SUPPORTED",
  "PROVIDER_FAILED",
  "PROVIDER_UNAVAILABLE",
  "VALIDATION_FAILED",
  "OUTCOME_UNKNOWN",
  "DEADLINE_EXCEEDED",
  "RATE_LIMITED",
]);
const same = (left: unknown, right: unknown) =>
  canonicalJson(left, false) === canonicalJson(right, false);

export class TrustedExecutionService {
  readonly #journal: InvocationJournal;
  readonly #auth: PrincipalVerifier;
  readonly #catalog: readonly CapabilityVersion[];
  readonly #key: Uint8Array;
  readonly #clock: () => number;
  readonly #newId: () => string;
  readonly #proofs: ClaimProofs;
  readonly #logger: ExecutionLogger | undefined;
  constructor(options: ExecutionOptions) {
    if (
      !(options.resultKey instanceof Uint8Array) ||
      options.resultKey.length < 32
    )
      throw new Error("Explicit development result key required");
    this.#journal = options.journal;
    this.#auth = options.authenticator;
    this.#catalog = options.capabilities.map(parseCapability);
    this.#key = options.resultKey.slice();
    this.#clock = options.clock;
    this.#newId = options.newId;
    this.#proofs = options.proofs;
    this.#logger = options.logger;
  }
  #log(level: "warning" | "error", event: string, code: string) {
    try {
      this.#logger?.log(level, event, code);
    } catch {
      /* Logging must not expose or replace the symbolic boundary error. */
    }
  }
  async #boundary<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof ExecutionRejected) {
        this.#log("warning", "trusted_execution_rejected", error.message);
        throw error;
      }
      this.#log("error", "trusted_execution_failed", "INTERNAL_ERROR");
      throw new ExecutionRejected("INTERNAL_ERROR");
    }
  }
  #principal(token: unknown, role: PrincipalRole = "customer") {
    return this.#auth.verify(token, role, this.#clock());
  }
  #clean(value: unknown): void {
    if (Array.isArray(value)) {
      for (const item of value) this.#clean(item);
    } else if (value !== null && typeof value === "object") {
      for (const [key, item] of Object.entries(value)) {
        const lower = key.toLowerCase(),
          parts = [...lower.split(/[_.-]/), lower.replaceAll("-", "_")];
        if (
          parts.some((part) =>
            [
              "password",
              "secret",
              "credential",
              "credentials",
              "token",
              "pin",
              "api_key",
            ].includes(part),
          )
        )
          throw new ExecutionRejected("SECRET_PAYLOAD");
        this.#clean(item);
      }
    } else if (
      typeof value === "string" &&
      (this.#auth.isCredential(value) ||
        /(?:^Bearer\s|-----BEGIN .*PRIVATE KEY-----)/i.test(value))
    )
      throw new ExecutionRejected("SECRET_PAYLOAD");
  }
  #engine(row: ConversationRow): TransitionEngine {
    const definition = parseExperience(parseJson(row.definition));
    const source = parseJson(row.capabilities);
    if (!Array.isArray(source))
      throw new ExecutionRejected("DEFINITION_MISMATCH");
    const engine = new TransitionEngine(definition, {
      capabilities: source.map(parseCapability),
      result_key: this.#key,
    });
    if (digest(parseJson(row.definition)) !== row.definition_digest)
      throw new ExecutionRejected("DEFINITION_MISMATCH");
    return engine;
  }
  async #load(
    tx: JournalTransaction,
    principal: TrustedPrincipal,
    cid: unknown,
    customer = true,
  ): Promise<ConversationRow> {
    const row = await tx.loadConversation(identifier(cid), principal.tenant_id);
    if (!row || (customer && row.actor_id !== principal.actor_id))
      throw new ExecutionRejected("ACCESS_DENIED");
    return row;
  }
  #fingerprint(row: ConversationRow, request: InvocationRequest): string {
    const data: Partial<InvocationRequest> = cloneJson(request);
    delete data.confirmed;
    return digest({
      tenant: row.tenant_id,
      actor: row.actor_id,
      conversation: row.id,
      request: data,
    });
  }
  async #invocation(
    tx: JournalTransaction,
    row: ConversationRow,
    iid: unknown,
  ): Promise<[InvocationRow, InvocationRequest]> {
    const invocation = await tx.loadInvocation(
      identifier(iid),
      row.id,
      row.tenant_id,
    );
    if (!invocation) throw new ExecutionRejected("ACCESS_DENIED");
    const request = parseInvocationRequest(parseJson(invocation.request));
    if (this.#fingerprint(row, request) !== invocation.request_digest)
      throw new ExecutionRejected("REQUEST_CHANGED");
    return [invocation, request];
  }
  #authorizeOwner(row: ConversationRow, request: InvocationRequest): void {
    checkGrant(
      this.#auth.actor(row.tenant_id, row.actor_id, this.#clock()),
      request,
    );
    const current = this.#catalog.find(
      (cap) =>
        cap.id === request.capability.id &&
        cap.contract_version === request.capability.version,
    );
    if (!current || digest(current) !== request.capability_digest)
      throw new ExecutionRejected("CAPABILITY_CHANGED");
  }
  #valid(outcome: TransitionOutcome): ReadyOutcome {
    if (outcome.status === "error")
      throw new ExecutionRejected(outcome.error.code.toUpperCase());
    return outcome;
  }
  async #view(
    tx: JournalTransaction,
    row: ConversationRow,
    engine: TransitionEngine,
  ): Promise<ConversationView> {
    const outcome = this.#valid(
      engine.resume(parseState(parseJson(row.state))),
    );
    let status: string | null = null;
    if (outcome.state.pending) {
      const [invocation, request] = await this.#invocation(
        tx,
        row,
        outcome.state.pending.request.invocation_id,
      );
      if (!same(request, outcome.state.pending.request))
        throw new ExecutionRejected("REQUEST_CHANGED");
      status = invocation.status;
    }
    return {
      conversation_id: row.id,
      revision: row.revision,
      outcome,
      invocation_status: status,
    };
  }
  async #save(
    tx: JournalTransaction,
    row: ConversationRow,
    outcome: ReadyOutcome,
  ): Promise<ConversationRow> {
    this.#clean(outcome.state.values);
    const state = canonicalJson(outcome.state),
      revision = row.revision + 1;
    if (
      !(await tx.saveConversation(row.id, row.revision, state, this.#clock()))
    )
      throw new ExecutionRejected("REVISION_CONFLICT");
    const current = { ...row, state, revision };
    if (outcome.state.pending) {
      const request = outcome.state.pending.request;
      this.#clean(request.inputs);
      const previous = await tx.findInvocation(request.invocation_id);
      if (!previous) {
        let status: InvocationRow["status"];
        try {
          this.#authorizeOwner(row, request);
          status =
            outcome.state.expected_input === "confirmation"
              ? "awaiting_confirmation"
              : "ready";
        } catch (error) {
          if (!(error instanceof ExecutionRejected)) throw error;
          status = "awaiting_authorization";
        }
        const now = this.#clock();
        await tx.insertInvocation({
          id: request.invocation_id,
          tenant_id: row.tenant_id,
          conversation_id: row.id,
          idempotency_key: request.invocation_id,
          request: canonicalJson(request),
          request_digest: this.#fingerprint(row, request),
          status,
          attempts: 0,
          receipts: "{}",
          created_at: now,
          updated_at: now,
        });
      } else {
        if (previous.request_digest !== this.#fingerprint(row, request))
          throw new ExecutionRejected("REQUEST_CHANGED");
        await tx.updateInvocation(request.invocation_id, {
          request: canonicalJson(request),
          updated_at: this.#clock(),
        });
      }
    }
    return current;
  }
  async create(
    token: unknown,
    conversationId: unknown,
    source: unknown,
    channelContext?: ChannelContext,
  ): Promise<ConversationView> {
    return this.#boundary(async () => {
      const principal = this.#principal(token),
        cid = identifier(conversationId),
        definition = parseExperience(source);
      const context =
        channelContext === undefined
          ? undefined
          : parseChannelContext(channelContext);
      this.#clean(definition);
      this.#clean(
        Object.fromEntries(
          Object.keys(definition.variables).map((name) => [name, null]),
        ),
      );
      for (const cap of this.#catalog) {
        this.#clean(cap);
        this.#clean(
          Object.fromEntries(
            [
              ...Object.keys(cap.inputs.properties),
              ...Object.keys(cap.outputs.properties),
            ].map((name) => [name, null]),
          ),
        );
      }
      const engine = new TransitionEngine(definition, {
        capabilities: this.#catalog,
        result_key: this.#key,
      });
      return this.#journal.transaction("canonical:" + cid, async (tx) => {
        if (await tx.conversationExists(cid)) {
          const row = await this.#load(tx, principal, cid);
          if (
            row.definition !== canonicalJson(definition) ||
            canonicalJson(parseState(parseJson(row.state)).context ?? null) !==
              canonicalJson(context ?? null)
          )
            throw new ExecutionRejected("IDEMPOTENCY_CONFLICT");
          return this.#view(tx, row, this.#engine(row));
        }
        const eid = this.#newId();
        const outcome = this.#valid(
          engine.initialize({
            ...(definition.schema_version !== "1.0"
              ? { execution_id: eid }
              : {}),
            ...(context ? { context } : {}),
          }),
        );
        const now = this.#clock();
        let row: ConversationRow = {
          id: cid,
          tenant_id: principal.tenant_id,
          actor_id: principal.actor_id,
          execution_id: eid,
          definition: canonicalJson(definition),
          definition_digest: digest(definition),
          capabilities: canonicalJson(this.#catalog, false),
          state: canonicalJson(outcome.state),
          revision: 0,
          created_at: now,
          updated_at: now,
        };
        await tx.insertConversation(row);
        row = await this.#save(tx, row, outcome);
        return this.#view(tx, row, engine);
      });
    });
  }
  async get(
    token: unknown,
    conversationId: unknown,
  ): Promise<ConversationView> {
    return this.#boundary(async () => {
      const principal = this.#principal(token),
        cid = identifier(conversationId);
      return this.#journal.transaction("canonical:" + cid, async (tx) => {
        const row = await this.#load(tx, principal, cid);
        return this.#view(tx, row, this.#engine(row));
      });
    });
  }
  async advance(
    token: unknown,
    conversationId: unknown,
    source: unknown,
    options: { revision: unknown; turn_id: unknown },
  ): Promise<ConversationView> {
    return this.#boundary(async () => {
      const principal = this.#principal(token),
        event = parseInput(source);
      if (event.type === "confirmation" && event.confirmed !== false)
        throw new ExecutionRejected("CONFIRMATION_EVIDENCE_REQUIRED");
      this.#clean(event);
      const tid = identifier(options.turn_id),
        cid = identifier(conversationId);
      const eventDigest = digest({
        actor: principal.actor_id,
        event,
        revision: options.revision,
      });
      return this.#journal.transaction("canonical:" + cid, async (tx) => {
        let row = await this.#load(tx, principal, cid);
        const previous = await tx.loadTurn(cid, tid);
        if (previous) {
          if (previous.input_digest !== eventDigest)
            throw new ExecutionRejected("IDEMPOTENCY_CONFLICT");
          return this.#view(tx, row, this.#engine(row));
        }
        if (
          typeof options.revision !== "number" ||
          !Number.isSafeInteger(options.revision) ||
          row.revision !== options.revision
        )
          throw new ExecutionRejected("REVISION_CONFLICT");
        const engine = this.#engine(row),
          before = parseState(parseJson(row.state));
        const outcome = this.#valid(engine.advance(before, event));
        row = await this.#save(tx, row, outcome);
        if (event.type === "confirmation")
          await tx.updateInvocation(before.pending!.request.invocation_id, {
            status: "failed",
            last_error: "DECLINED",
            updated_at: this.#clock(),
          });
        await tx.insertTurn({
          conversation_id: cid,
          id: tid,
          actor_id: principal.actor_id,
          input_digest: eventDigest,
          outcome: canonicalJson(outcome, false),
          revision: row.revision,
          created_at: this.#clock(),
        });
        return this.#view(tx, row, engine);
      });
    });
  }
  async issueConfirmation(
    token: unknown,
    conversationId: unknown,
    invocationId: unknown,
    options: { input_digest: string; ttl?: number },
  ): Promise<string> {
    return this.#boundary(async () => {
      const principal = this.#principal(token),
        ttl = options.ttl === undefined ? 120 : options.ttl;
      if (!Number.isSafeInteger(ttl) || ttl < 1 || ttl > 300)
        throw new ExecutionRejected("INVALID_EXPIRATION");
      const cid = identifier(conversationId);
      return this.#journal.transaction("canonical:" + cid, async (tx) => {
        const row = await this.#load(tx, principal, cid);
        const [invocation, request] = await this.#invocation(
          tx,
          row,
          invocationId,
        );
        this.#authorizeOwner(row, request);
        if (
          ![
            "awaiting_authorization",
            "awaiting_confirmation",
            "ready",
          ].includes(invocation.status)
        )
          throw new ExecutionRejected("INVOCATION_CONFLICT");
        if (request.input_digest !== options.input_digest)
          throw new ExecutionRejected("REQUEST_CHANGED");
        if (
          !request.policy.confirmation_required &&
          this.#valid(
            this.#engine(row).resume(parseState(parseJson(row.state))),
          ).state.expected_input !== "confirmation"
        )
          throw new ExecutionRejected("CONFIRMATION_NOT_REQUIRED");
        const evidence = this.#newId(),
          now = this.#clock();
        await tx.insertConfirmation({
          id: evidence,
          invocation_id: request.invocation_id,
          tenant_id: row.tenant_id,
          actor_id: principal.actor_id,
          request_digest: this.#fingerprint(row, request),
          created_at: now,
          expires_at: now + ttl,
        });
        return evidence;
      });
    });
  }
  async #evidence(
    tx: JournalTransaction,
    row: ConversationRow,
    request: InvocationRequest,
    id: string | undefined,
    consumed: boolean,
  ): Promise<ConfirmationRow> {
    const evidence =
      id === undefined
        ? undefined
        : await tx.loadConfirmation(
            id,
            request.invocation_id,
            row.tenant_id,
            row.actor_id,
          );
    if (
      !evidence ||
      evidence.request_digest !== this.#fingerprint(row, request)
    )
      throw new ExecutionRejected("CONFIRMATION_INVALID");
    if (evidence.expires_at <= this.#clock())
      throw new ExecutionRejected("CONFIRMATION_EXPIRED");
    if (consumed !== (evidence.consumed_at !== null))
      throw new ExecutionRejected("CONFIRMATION_REPLAY");
    return evidence;
  }
  async authorize(
    token: unknown,
    conversationId: unknown,
    invocationId: unknown,
    evidenceId?: string | null,
  ): Promise<ConversationView> {
    return this.#boundary(async () => {
      const principal = this.#principal(token),
        cid = identifier(conversationId),
        confirmationId = evidenceId ?? undefined;
      return this.#journal.transaction("canonical:" + cid, async (tx) => {
        let row = await this.#load(tx, principal, cid);
        const [invocation, request] = await this.#invocation(
          tx,
          row,
          invocationId,
        );
        if (
          ![
            "awaiting_authorization",
            "awaiting_confirmation",
            "ready",
          ].includes(invocation.status)
        )
          throw new ExecutionRejected("INVOCATION_CONFLICT");
        this.#authorizeOwner(row, request);
        const engine = this.#engine(row);
        let outcome = this.#valid(
          engine.resume(parseState(parseJson(row.state))),
        );
        if (
          request.policy.confirmation_required ||
          outcome.state.expected_input === "confirmation" ||
          invocation.confirmation_id !== null
        ) {
          const evidence = await this.#evidence(
            tx,
            row,
            request,
            confirmationId,
            false,
          );
          await tx.consumeConfirmation(evidence.id, this.#clock());
          if (outcome.state.expected_input === "confirmation")
            outcome = this.#valid(
              engine.advance(outcome.state, {
                type: "confirmation",
                confirmed: true,
              }),
            );
        } else if (confirmationId !== undefined)
          throw new ExecutionRejected("CONFIRMATION_INVALID");
        row = await this.#save(tx, row, outcome);
        await tx.updateInvocation(request.invocation_id, {
          status: "ready",
          confirmation_id: confirmationId ?? null,
          authorized_by: principal.actor_id,
          authorized_at: this.#clock(),
          updated_at: this.#clock(),
        });
        return this.#view(tx, row, engine);
      });
    });
  }
  async claim(
    token: unknown,
    conversationId: unknown,
    invocationId: unknown,
    leaseSeconds = 30,
  ): Promise<ExecutionClaim> {
    return this.#boundary(async () => {
      const principal = this.#principal(token, "executor"),
        cid = identifier(conversationId);
      if (
        !Number.isSafeInteger(leaseSeconds) ||
        leaseSeconds < 1 ||
        leaseSeconds > 300
      )
        throw new ExecutionRejected("INVALID_EXPIRATION");
      return this.#journal.transaction("canonical:" + cid, async (tx) => {
        const row = await this.#load(tx, principal, cid, false);
        const [invocation, request] = await this.#invocation(
          tx,
          row,
          invocationId,
        );
        const outcome = (await this.#view(tx, row, this.#engine(row))).outcome;
        if (
          !outcome.state.pending ||
          !same(outcome.state.pending.request, request)
        )
          throw new ExecutionRejected("STALE_INVOCATION");
        checkGrant(principal, request);
        this.#authorizeOwner(row, request);
        if (
          invocation.status !== "ready" ||
          invocation.attempts >= request.max_attempts
        )
          throw new ExecutionRejected("INVOCATION_CONFLICT");
        if (
          request.policy.confirmation_required ||
          invocation.confirmation_id !== null
        )
          await this.#evidence(
            tx,
            row,
            request,
            invocation.confirmation_id ?? undefined,
            true,
          );
        if (outcome.state.expected_input !== "pending")
          throw new ExecutionRejected("CONFIRMATION_EVIDENCE_REQUIRED");
        const leaseToken = this.#newId(),
          now = this.#clock();
        await tx.updateInvocation(request.invocation_id, {
          status: "claimed",
          attempts: invocation.attempts + 1,
          claim_digest: this.#proofs.digest(leaseToken),
          claimed_by: principal.actor_id,
          lease_until: now + leaseSeconds,
          authorized_by: row.actor_id,
          authorized_at: now,
          updated_at: now,
        });
        return {
          conversation_id: cid,
          invocation_id: request.invocation_id,
          token: leaseToken,
          request,
        };
      });
    });
  }
  async #applyResult(
    tx: JournalTransaction,
    row: ConversationRow,
    invocation: InvocationRow,
    source: unknown,
  ): Promise<ConversationView> {
    const result = parseInvocationResult(source);
    if (result.error_code !== undefined && !errorCodes.has(result.error_code))
      throw new ExecutionRejected("INVALID_ERROR_CODE");
    this.#clean(result.outputs);
    const engine = this.#engine(row),
      state = parseState(parseJson(row.state)),
      resultDigest = digest(unsignedResult(result));
    const receipts = parseJson(invocation.receipts) as JsonObject;
    if (
      terminal(invocation.status) &&
      invocation.result_digest !== resultDigest
    )
      throw new ExecutionRejected("STALE_RESULT");
    if (Object.hasOwn(receipts, resultDigest)) {
      this.#valid(engine.acceptResult(state, result));
      return this.#view(tx, row, engine);
    }
    if (Object.keys(receipts).length >= 32)
      throw new ExecutionRejected("RECEIPT_LIMIT");
    const outcome = this.#valid(engine.acceptResult(state, result));
    row = await this.#save(tx, row, outcome);
    receipts[resultDigest] = {
      status: result.status,
      accepted_at: new PythonFloat(this.#clock()),
      error_code: result.error_code ?? null,
    };
    const status = terminal(result.status)
      ? (result.status as "succeeded" | "failed")
      : result.status === "pending"
        ? invocation.status
        : "unknown";
    await tx.updateInvocation(invocation.id, {
      status,
      result: canonicalJson(result),
      result_digest: resultDigest,
      receipts: canonicalJson(receipts, false),
      last_error:
        status === "unknown"
          ? (result.error_code ?? "AWAITING_RECONCILIATION")
          : (result.error_code ?? null),
      updated_at: this.#clock(),
    });
    return this.#view(tx, row, engine);
  }
  async submitResult(
    token: unknown,
    conversationId: unknown,
    invocationId: unknown,
    claimToken: unknown,
    result: InvocationResult,
  ): Promise<ConversationView> {
    return this.#boundary(async () => {
      const principal = this.#principal(token, "executor"),
        cid = identifier(conversationId);
      return this.#journal.transaction("canonical:" + cid, async (tx) => {
        const row = await this.#load(tx, principal, cid, false);
        const [invocation, request] = await this.#invocation(
          tx,
          row,
          invocationId,
        );
        checkGrant(principal, request);
        if (
          !["claimed", "unknown", "succeeded", "failed"].includes(
            invocation.status,
          ) ||
          invocation.claimed_by !== principal.actor_id ||
          typeof claimToken !== "string" ||
          !this.#proofs.equal(
            invocation.claim_digest ?? "",
            this.#proofs.digest(claimToken),
          )
        )
          throw new ExecutionRejected("CLAIM_INVALID");
        if (result.invocation_id !== invocationId)
          throw new ExecutionRejected("STALE_RESULT");
        return this.#applyResult(tx, row, invocation, result);
      });
    });
  }
  async authorizeDispatch(
    token: unknown,
    conversationId: unknown,
    invocationId: unknown,
    claimToken: unknown,
    request: InvocationRequest,
    integrationDigest: string,
    consume = true,
  ): Promise<void> {
    return this.#boundary(async () => {
      const principal = this.#principal(token, "executor"),
        cid = identifier(conversationId);
      if (!/^[a-f0-9]{64}$(?![\s\S])/.test(integrationDigest))
        throw new ExecutionRejected("INTEGRATION_INVALID");
      return this.#journal.transaction("canonical:" + cid, async (tx) => {
        const row = await this.#load(tx, principal, cid, false);
        const [invocation, pinned] = await this.#invocation(
          tx,
          row,
          invocationId,
        );
        checkGrant(principal, pinned);
        this.#authorizeOwner(row, pinned);
        const outcome = (await this.#view(tx, row, this.#engine(row))).outcome;
        if (
          invocation.status !== "claimed" ||
          invocation.lease_until === null ||
          invocation.lease_until <= this.#clock() ||
          invocation.claimed_by !== principal.actor_id ||
          typeof claimToken !== "string" ||
          !this.#proofs.equal(
            invocation.claim_digest ?? "",
            this.#proofs.digest(claimToken),
          ) ||
          !same(request, pinned) ||
          !same(request, outcome.state.pending?.request)
        )
          throw new ExecutionRejected("CLAIM_INVALID");
        if (invocation.dispatch_started_at !== null)
          throw new ExecutionRejected("DISPATCH_CONFLICT");
        if (
          pinned.policy.confirmation_required ||
          invocation.confirmation_id !== null
        )
          await this.#evidence(
            tx,
            row,
            pinned,
            invocation.confirmation_id ?? undefined,
            true,
          );
        if (consume)
          await tx.updateInvocation(pinned.invocation_id, {
            dispatch_started_at: this.#clock(),
            integration_digest: integrationDigest,
            updated_at: this.#clock(),
          });
      });
    });
  }
  #unknownResult(request: InvocationRequest): InvocationResult {
    return signResult(
      {
        invocation_id: request.invocation_id,
        input_digest: request.input_digest,
        capability_digest: request.capability_digest,
        status: "unknown",
        error_code: "OUTCOME_UNKNOWN",
      },
      this.#key,
    );
  }
  async recover(
    token: unknown,
    conversationId: unknown,
  ): Promise<ConversationView> {
    return this.#boundary(async () => {
      const principal = this.#principal(token, "reconciler"),
        cid = identifier(conversationId);
      return this.#journal.transaction("canonical:" + cid, async (tx) => {
        let row = await this.#load(tx, principal, cid, false);
        for (const invocation of await tx.expiredInvocations(
          cid,
          this.#clock(),
        )) {
          const request = parseInvocationRequest(parseJson(invocation.request));
          checkGrant(principal, request);
          const view = await this.#applyResult(
            tx,
            row,
            invocation,
            this.#unknownResult(request),
          );
          row = {
            ...row,
            state: canonicalJson(view.outcome.state),
            revision: view.revision,
          };
          await tx.updateInvocation(invocation.id, {
            status: "unknown",
            last_error: "LEASE_EXPIRED",
            updated_at: this.#clock(),
          });
        }
        return this.#view(tx, row, this.#engine(row));
      });
    });
  }
  async reconcile(
    token: unknown,
    conversationId: unknown,
    invocationId: unknown,
    result: InvocationResult,
  ): Promise<ConversationView> {
    return this.#boundary(async () => {
      const principal = this.#principal(token, "reconciler"),
        cid = identifier(conversationId);
      return this.#journal.transaction("canonical:" + cid, async (tx) => {
        const row = await this.#load(tx, principal, cid, false);
        const [invocation, request] = await this.#invocation(
          tx,
          row,
          invocationId,
        );
        checkGrant(principal, request);
        if (!["unknown", "succeeded", "failed"].includes(invocation.status))
          throw new ExecutionRejected("RECONCILIATION_REQUIRED");
        if (result.invocation_id !== invocationId)
          throw new ExecutionRejected("STALE_RESULT");
        return this.#applyResult(tx, row, invocation, result);
      });
    });
  }
  async executeMock(
    token: unknown,
    conversationId: unknown,
    invocationId: unknown,
    executor: MockExecutor,
    loseResponse = false,
  ): Promise<ConversationView> {
    return this.#boundary(async () => {
      if (executor.kind !== "deterministic_mock")
        throw new ExecutionRejected("MOCK_ONLY");
      const claim = await this.claim(token, conversationId, invocationId);
      try {
        const result = await executor.execute(claim.request);
        if (!loseResponse)
          return await this.submitResult(
            token,
            conversationId,
            invocationId,
            claim.token,
            result,
          );
      } catch {
        this.#log("warning", "mock_outcome_unknown", "OUTCOME_UNKNOWN");
      }
      const principal = this.#principal(token, "executor");
      return this.#journal.transaction(
        "canonical:" + claim.conversation_id,
        async (tx) => {
          const row = await this.#load(
            tx,
            principal,
            claim.conversation_id,
            false,
          );
          const [invocation, request] = await this.#invocation(
            tx,
            row,
            invocationId,
          );
          if (
            invocation.status === "claimed" &&
            invocation.claim_digest === this.#proofs.digest(claim.token)
          )
            return this.#applyResult(
              tx,
              row,
              invocation,
              this.#unknownResult(request),
            );
          return this.#view(tx, row, this.#engine(row));
        },
      );
    });
  }
  async executeHttp(
    token: unknown,
    conversationId: unknown,
    invocationId: unknown,
    executor: HttpExecutor,
  ): Promise<ConversationView> {
    return this.#boundary(async () => {
      if (executor.kind !== "secure_http" || executor.enabled !== true)
        throw new ExecutionRejected("NONPRODUCTION_HTTP_REQUIRED");
      const claim = await this.claim(token, conversationId, invocationId);
      try {
        const result = await executor
          .forClaim(this, token, claim)
          .execute(claim.request);
        return await this.submitResult(
          token,
          conversationId,
          invocationId,
          claim.token,
          result,
        );
      } catch {
        this.#log("warning", "http_outcome_uncommitted", "OUTCOME_UNKNOWN");
      }
      const principal = this.#principal(token, "executor");
      return this.#journal.transaction(
        "canonical:" + claim.conversation_id,
        async (tx) => {
          const row = await this.#load(
            tx,
            principal,
            claim.conversation_id,
            false,
          );
          const [invocation, request] = await this.#invocation(
            tx,
            row,
            invocationId,
          );
          if (
            invocation.status === "claimed" &&
            invocation.claim_digest === this.#proofs.digest(claim.token)
          ) {
            const result =
              invocation.dispatch_started_at === null
                ? signResult(
                    {
                      invocation_id: request.invocation_id,
                      input_digest: request.input_digest,
                      capability_digest: request.capability_digest,
                      status: "failed",
                      error_code: "FORBIDDEN",
                    },
                    this.#key,
                  )
                : this.#unknownResult(request);
            return this.#applyResult(tx, row, invocation, result);
          }
          return this.#view(tx, row, this.#engine(row));
        },
      );
    });
  }
  async getExecutorTenant(
    token: unknown,
    claim: ExecutionClaim,
  ): Promise<string> {
    return this.#boundary(async () => {
      const principal = this.#principal(token, "executor"),
        cid = identifier(claim.conversation_id);
      return this.#journal.transaction("canonical:" + cid, async (tx) => {
        const row = await this.#load(tx, principal, cid, false);
        const [invocation, request] = await this.#invocation(
          tx,
          row,
          claim.invocation_id,
        );
        checkGrant(principal, request);
        if (
          !same(request, claim.request) ||
          invocation.claimed_by !== principal.actor_id ||
          !this.#proofs.equal(
            invocation.claim_digest ?? "",
            this.#proofs.digest(claim.token),
          )
        )
          throw new ExecutionRejected("CLAIM_INVALID");
        return principal.tenant_id;
      });
    });
  }
}
