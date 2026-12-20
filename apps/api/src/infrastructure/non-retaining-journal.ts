import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import {
  canonicalJson,
  cloneJson,
  parseJson,
  parseState,
  parseInvocationResult,
  digest,
  unsignedResult,
  verifyResult,
  type ExperienceDefinition,
  type CapabilityVersion,
  type InvocationRequest,
  type InvocationResult,
} from "@servinexa/contracts";
import { TransitionEngine } from "@servinexa/runtime";
import { ExecutionRejected } from "../application/authorization.js";
import { ControlRejected } from "../application/control-policy.js";
import type {
  ConversationRow,
  InvocationInsert,
  InvocationRow,
} from "../application/journal.js";
import {
  PrivateJournalValues,
  type JournalValueProtection,
} from "./private-invocation-journal.js";

export interface UnavailablePrivateInput {
  definition_digest: string;
  subject: string;
  node_id: string;
  terminal?: boolean;
  invocation?: {
    invocation_id: string;
    input_digest: string;
    capability_id: string;
  };
}
export class PrivateInputUnavailable extends ExecutionRejected {
  constructor(readonly checkpoint: UnavailablePrivateInput) {
    super("PRIVATE_INPUT_EXPIRED");
  }
}
type Fallback = { value: string } | { unavailable: UnavailablePrivateInput };
interface Envelope {
  version: 1;
  fallback: Fallback;
  generation?: string;
  sealed?: string;
  result_digest?: string;
}
interface Context {
  tenant: string;
  references: number;
  definition: ExperienceDefinition;
  capabilities: readonly CapabilityVersion[];
}
interface Generation {
  retiring?: boolean;
  timer?: NodeJS.Timeout;
  id: string;
  key: Buffer;
  expires: number;
}
const prefix = "nonretained1.";
const maxContexts = 256;

export function retainedJournalFallback(
  values: PrivateJournalValues,
  id: string,
  field: string,
  value: string,
): string {
  if (!value.startsWith(prefix)) return values.open(id, field, value);
  const envelope = JSON.parse(
    values.open(id, "nonretained:" + field, value.slice(prefix.length)),
  ) as Envelope;
  if (
    envelope.version !== 1 ||
    !envelope.fallback ||
    "unavailable" in envelope.fallback
  )
    throw new ExecutionRejected("PRIVATE_INPUT_EXPIRED");
  return envelope.fallback.value;
}

export function retiredJournalCheckpoint(
  values: PrivateJournalValues,
  id: string,
  value: string,
): boolean {
  if (!value.startsWith(prefix)) return false;
  const envelope = JSON.parse(
    values.open(id, "nonretained:state", value.slice(prefix.length)),
  ) as Envelope;
  return (
    envelope.version === 1 &&
    "unavailable" in envelope.fallback &&
    envelope.fallback.unavailable.terminal === true
  );
}

export function retainedJournalResultDigest(
  values: PrivateJournalValues,
  id: string,
  value: string,
): string | undefined {
  if (!value.startsWith(prefix)) return undefined;
  const envelope = JSON.parse(
    values.open(id, "nonretained:result", value.slice(prefix.length)),
  ) as Envelope;
  if (
    envelope.version !== 1 ||
    (envelope.result_digest !== undefined &&
      !/^[a-f0-9]{64}$/.test(envelope.result_digest))
  )
    throw new ExecutionRejected("PRIVATE_CHECKPOINT_INVALID");
  return envelope.result_digest;
}

/** Persistent keys can open only the sanitized fallback, never transient inputs. */
export class NonRetainingJournalValues implements JournalValueProtection {
  readonly #persistent: PrivateJournalValues;
  readonly #contexts = new Map<string, Context>();
  readonly #invocations = new Map<string, string>();
  readonly #generations = new Map<string, Generation>();
  constructor(
    private readonly key: Uint8Array,
    private readonly clock: () => number,
  ) {
    this.#persistent = new PrivateJournalValues(key);
  }
  hasPrivateState() {
    return [...this.#contexts.values()].some(context => context.references > 0) ||
      [...this.#generations.values()].some(generation => generation.expires > this.clock());
  }
  configure(
    cid: string,
    definition: ExperienceDefinition,
    capabilities: readonly CapabilityVersion[],
    tenant = cid,
  ) {
    for (const [id, generation] of this.#generations)
      if (
        generation.expires <= this.clock() &&
        !this.#contexts.get(id)?.references
      )
        this.forget(id);
    const existing = this.#contexts.get(cid);
    const generation = this.#generations.get(cid);
    if (generation && generation.expires <= this.clock())
      generation.retiring = true;
    if (this.#generations.get(cid)?.retiring)
      throw new ControlRejected(503, "PRIVATE_INPUT_EXITING");
    if (existing && digest(existing.definition) !== digest(definition))
      throw new ExecutionRejected("OPERATION_DEFINITION_CONFLICT");
    if (!this.#contexts.has(cid) && this.#contexts.size >= maxContexts) {
      throw new ControlRejected(503, "PRIVATE_INPUT_CAPACITY");
    }
    if (
      !existing &&
      [...this.#contexts.values()].filter(
        (context) => context.tenant === tenant,
      ).length >= 32
    )
      throw new ControlRejected(503, "PRIVATE_INPUT_CAPACITY");
    const context = existing ?? {
      tenant,
      definition,
      capabilities,
      references: 0,
    };
    context.references++;
    this.#contexts.set(cid, context);
    return () => {
      context.references--;
      if (context.references) return;
      if (
        this.#generations.get(cid)?.retiring ||
        (this.#generations.get(cid)?.expires ?? Infinity) <= this.clock()
      )
        this.forget(cid);
      if (!this.#generations.has(cid)) {
        this.#contexts.delete(cid);
        for (const [id, conversation] of this.#invocations)
          if (conversation === cid) this.#invocations.delete(id);
      }
    };
  }
  conversation(row: ConversationRow) {
    const context = this.#contexts.get(row.id);
    if (!context || digest(context.definition) !== row.definition_digest)
      throw new ExecutionRejected("DEFINITION_MISMATCH");
  }
  invocation(row: InvocationRow | InvocationInsert) {
    this.#invocations.set(row.id, row.conversation_id);
  }
  forget(cid: string) {
    const generation = this.#generations.get(cid);
    clearTimeout(generation?.timer);
    generation?.key.fill(0);
    this.#generations.delete(cid);
    if (!this.#contexts.get(cid)?.references) {
      this.#contexts.delete(cid);
      for (const [id, conversation] of this.#invocations)
        if (conversation === cid) this.#invocations.delete(id);
    }
  }
  retire(cid: string) {
    const generation = this.#generations.get(cid);
    if (generation) generation.retiring = true;
    if (!this.#contexts.get(cid)?.references) this.forget(cid);
  }
  retireCheckpoint(id: string, checkpoint: UnavailablePrivateInput): string {
    return (
      prefix +
      this.#persistent.seal(
        id,
        "nonretained:state",
        JSON.stringify({
          version: 1,
          fallback: { unavailable: { ...checkpoint, terminal: true } },
        } satisfies Envelope),
      )
    );
  }
  #generation(cid: string, create: boolean): Generation | undefined {
    for (const [id, generation] of this.#generations)
      if (
        generation.expires <= this.clock() &&
        !this.#contexts.get(id)?.references
      )
        this.forget(id);
    let generation = this.#generations.get(cid);
    if (!generation && create) {
      generation = {
        id: randomBytes(16).toString("hex"),
        key: randomBytes(32),
        expires: this.clock() + 300,
      };
      this.#generations.set(cid, generation);
      const current = generation;
      generation.timer = setTimeout(() => {
        if (this.#generations.get(cid) === current) this.retire(cid);
      }, 300_000);
      generation.timer.unref();
    }
    return generation;
  }
  #fields(
    cid: string,
    request: InvocationRequest,
    outputs = false,
  ): Set<string> {
    const context = this.#contexts.get(cid);
    if (!context) throw new ExecutionRejected("PRIVATE_INPUT_CONTEXT_REQUIRED");
    const fields = new Set<string>();
    for (const node of Object.values(context.definition.nodes)) {
      if (node.type !== "action") continue;
      const ref = context.definition.capability_refs[node.capability];
      if (
        ref?.id !== request.capability.id ||
        ref.version !== request.capability.version
      )
        continue;
      for (const [name, variable] of Object.entries(
        outputs ? node.outputs : node.inputs,
      ))
        if (context.definition.variables[variable]?.sensitivity === "sensitive")
          fields.add(name);
    }
    return fields;
  }
  #state(
    cid: string,
    value: string,
  ): { fallback: Fallback; transient: boolean } {
    const context = this.#contexts.get(cid);
    if (!context) throw new ExecutionRejected("PRIVATE_INPUT_CONTEXT_REQUIRED");
    const state = parseState(parseJson(value));
    const clean = cloneJson(state);
    let transient = false;
    for (const [name, variable] of Object.entries(
      context.definition.variables,
    )) {
      if (variable.sensitivity !== "sensitive") continue;
      transient ||=
        state.values[name] !== undefined && state.values[name] !== "";
      delete clean.values[name];
    }
    const engine = new TransitionEngine(context.definition, {
      capabilities: context.capabilities,
      result_key: this.key,
    });
    const resumed = engine.resume(clean);
    if (resumed.status !== "error")
      return { fallback: { value: canonicalJson(resumed.state) }, transient };
    const original = engine.resume(state);
    if (original.status === "error")
      throw new ExecutionRejected("PRIVATE_STATE_INVALID");
    const request = state.pending?.request;
    return {
      transient: true,
      fallback: {
        unavailable: {
          definition_digest: state.definition_digest,
          subject: state.context?.user_id ?? "",
          node_id: state.current_node,
          ...(request
            ? {
                invocation: {
                  invocation_id: request.invocation_id,
                  input_digest: request.input_digest,
                  capability_id: request.capability.id,
                },
              }
            : {}),
        },
      },
    };
  }
  seal(id: string, field: string, value: string): string {
    const cid = field === "state" ? id : this.#invocations.get(id);
    let fallback: Fallback = { value };
    let transient = false;
    if (field === "turn") fallback = { value: '{"redacted":true}' };
    else if (field === "state")
      ({ fallback, transient } = this.#state(id, value));
    else if (field === "request" || field === "result") {
      if (!cid) throw new ExecutionRejected("PRIVATE_INPUT_CONTEXT_REQUIRED");
      const data = parseJson(value) as unknown as InvocationRequest &
        InvocationResult;
      const clean = cloneJson(data);
      const request = field === "request" ? data : undefined;
      const fields = request
        ? this.#fields(cid, request)
        : new Set(
            Object.values(this.#contexts.get(cid)!.definition.nodes).flatMap(
              (node) =>
                node.type === "action"
                  ? Object.entries(node.outputs).flatMap(([name, variable]) =>
                      this.#contexts.get(cid)!.definition.variables[variable]
                        ?.sensitivity === "sensitive"
                        ? [name]
                        : [],
                    )
                  : [],
            ),
          );
      const values = field === "request" ? clean.inputs : clean.outputs;
      for (const name of fields) {
        if (values && values[name] !== undefined && values[name] !== "") {
          transient = true;
          delete values[name];
        }
      }
      fallback = { value: canonicalJson(clean) };
    }
    const envelope: Envelope = { version: 1, fallback };
    if (field === "result" && transient) {
      const result = parseInvocationResult(parseJson(value));
      if (result.invocation_id !== id || !verifyResult(result, this.key))
        throw new ExecutionRejected("PRIVATE_RESULT_INVALID");
      envelope.result_digest = digest(unsignedResult(result));
    }
    if (transient) {
      const generation = this.#generation(cid!, true)!;
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", generation.key, iv);
      cipher.setAAD(Buffer.from(JSON.stringify([generation.id, id, field])));
      const body = Buffer.concat([
        cipher.update(value, "utf8"),
        cipher.final(),
      ]);
      envelope.generation = generation.id;
      envelope.sealed = [iv, cipher.getAuthTag(), body]
        .map((bytes) => bytes.toString("base64url"))
        .join(".");
    }
    return (
      prefix +
      this.#persistent.seal(
        id,
        "nonretained:" + field,
        JSON.stringify(envelope),
      )
    );
  }
  open(id: string, field: string, value: string): string {
    const envelope = this.fallback(id, field, value);
    const cid = field === "state" ? id : this.#invocations.get(id);
    const generation = cid ? this.#generation(cid, false) : undefined;
    if (
      envelope.sealed &&
      generation &&
      generation.id === envelope.generation
    ) {
      const [iv, tag, body] = envelope.sealed.split(".");
      const cipher = createDecipheriv(
        "aes-256-gcm",
        generation.key,
        Buffer.from(iv!, "base64url"),
      );
      cipher.setAAD(Buffer.from(JSON.stringify([generation.id, id, field])));
      cipher.setAuthTag(Buffer.from(tag!, "base64url"));
      return Buffer.concat([
        cipher.update(Buffer.from(body!, "base64url")),
        cipher.final(),
      ]).toString("utf8");
    }
    if ("unavailable" in envelope.fallback)
      throw new PrivateInputUnavailable(envelope.fallback.unavailable);
    return envelope.fallback.value;
  }
  fallback(id: string, field: string, value: string): Envelope {
    if (!value.startsWith(prefix))
      throw new ExecutionRejected("PRIVATE_CHECKPOINT_UPGRADE_REQUIRED");
    const envelope = JSON.parse(
      this.#persistent.open(
        id,
        "nonretained:" + field,
        value.slice(prefix.length),
      ),
    ) as Envelope;
    if (envelope.version !== 1 || !envelope.fallback)
      throw new ExecutionRejected("PRIVATE_CHECKPOINT_INVALID");
    return envelope;
  }
}
