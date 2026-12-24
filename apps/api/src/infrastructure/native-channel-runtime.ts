import {
  canonicalJson,
  digest,
  PythonFloat,
  parseCapability,
  parseExperience,
  parseJson,
  type ControlIdentity,
  type StudioSimulation,
} from "@servinexa/contracts";
import {
  ControlRejected,
  type StudioRuntime,
} from "../application/control-plane.js";
import type { ChannelPublication } from "../application/channels.js";
import { hasUnsupportedSensitiveDefaults } from "../application/channel-menu-authority.js";
import {
  ExecutionRejected,
  type CapabilityGrant,
  type TrustedPrincipal,
} from "../application/authorization.js";
import {
  TrustedExecutionService,
  type HttpExecutor,
} from "../application/execution.js";
import type { InvocationJournal } from "../application/journal.js";
import { claimProofs, randomIdentifier } from "./development-auth.js";
import type {
  PrivateChannelRuntime,
  VerifiedChannelIdentity,
} from "../application/channel-execution.js";
import { NonRetainingJournalValues } from "./non-retaining-journal.js";
import { PrivateInvocationJournal } from "./private-invocation-journal.js";

export class NativeChannelRuntime implements PrivateChannelRuntime {
  #privateInputs: boolean;
  readonly #privacy: NonRetainingJournalValues;
  #journal: InvocationJournal;
  constructor(
    private readonly options: {
      channel: "ussd" | "whatsapp";
      journal: InvocationJournal;
      key: Uint8Array;
      clock: () => number;
      publication: () => Promise<ChannelPublication>;
      executor:
        HttpExecutor | ((identity?: VerifiedChannelIdentity) => HttpExecutor);
      grants: readonly CapabilityGrant[];
      privateValues?: NonRetainingJournalValues;
      verifiedPhoneCapabilities?: readonly string[];
      sensitiveInputs?: readonly {
        capability_digest?: string;
        publication_digest?: string;
        fields: readonly string[];
      }[];
    },
  ) {
    this.#privateInputs =
      options.sensitiveInputs?.some((item) => item.fields.length) === true;
    this.#privacy = options.privateValues ?? new NonRetainingJournalValues(options.key, options.clock);
    this.#journal = this.privateInputs
      ? new PrivateInvocationJournal(
          options.journal,
          options.key,
          this.#privacy,
        )
      : options.journal;
  }
  get privateInputs() { return this.#privateInputs; }
  retainSensitiveInputs(inputs: NonNullable<typeof this.options.sensitiveInputs>) {
    this.options.sensitiveInputs = inputs;
    if (!this.#privateInputs && inputs.some(input => input.fields.length)) {
      this.#privateInputs = true;
      this.#journal = new PrivateInvocationJournal(this.options.journal, this.options.key, this.#privacy);
    }
  }
  retirePrivateInputs(simulation: string) {
    this.#privacy.retire(`native.${this.options.channel}.${simulation}`);
  }
  forIdentity(identity?: VerifiedChannelIdentity): PrivateChannelRuntime {
    const verified = identity ? Object.freeze({ ...identity }) : undefined;
    return {
      privateInputs: this.privateInputs,
      retirePrivateInputs: this.retirePrivateInputs.bind(this),
      run: (actor, simulation, operation, payload) =>
        this.#run(actor, simulation, operation, payload, verified),
    };
  }
  run(
    actor: ControlIdentity,
    simulation: StudioSimulation,
    operation: Parameters<StudioRuntime["run"]>[2],
    payload?: Parameters<StudioRuntime["run"]>[3],
  ) {
    return this.#run(actor, simulation, operation, payload);
  }
  async #run(
    actor: ControlIdentity,
    simulation: StudioSimulation,
    operation: Parameters<StudioRuntime["run"]>[2],
    payload?: Parameters<StudioRuntime["run"]>[3],
    identity?: VerifiedChannelIdentity,
  ) {
    const publication = await this.options.publication();
    if (
      actor.development ||
      !actor.production_allowed ||
      actor.tenant_id !== publication.tenant_id ||
      actor.actor_id !== simulation.actor_id ||
      actor.role !== "editor" ||
      simulation.definition !== publication.version.definition ||
      simulation.capabilities !== publication.version.capabilities ||
      Object.keys(simulation.responses).length ||
      simulation.context?.channel !== this.options.channel ||
      (actor.session_expires_at ?? 0) <= this.options.clock()
    )
      throw new ControlRejected(403, "NATIVE_EXECUTION_DENIED");
    const definition = parseExperience(parseJson(simulation.definition));
    const raw = parseJson(simulation.capabilities);
    if (!Array.isArray(raw))
      throw new ControlRejected(422, "INVALID_CAPABILITIES");
    const capabilities = raw.map(parseCapability);
    const verified = identity?.conversation_id === simulation.id &&
      typeof identity.phone === "string" && /^\+[1-9][0-9]{1,14}$(?![\s\S])/.test(identity.phone)
      ? identity : undefined;
    if (!verified && Object.values(definition.nodes).some(node => {
      if (node.type !== "action") return false;
      const ref = definition.capability_refs[node.capability];
      const cap = capabilities.find(item => item.id === ref?.id && item.contract_version === ref.version);
      return cap && (this.options.verifiedPhoneCapabilities?.includes(digest(cap)) ||
        this.options.sensitiveInputs?.some(item =>
          item.capability_digest === digest(cap) && item.fields.length > 0));
    }))
      throw new ControlRejected(403, "VERIFIED_CHANNEL_IDENTITY_REQUIRED");
    for (const node of Object.values(definition.nodes)) {
      if (node.type !== "action") continue;
      const ref = definition.capability_refs[node.capability]!;
      const cap = capabilities.find(
        (cap) => cap.id === ref.id && cap.contract_version === ref.version,
      );
      if (
        !cap ||
        !["http", "generic_operation"].includes(cap.execution.kind) ||
        (cap.execution.kind === "http" && !node.confirmation_required) ||
        (cap.policy.effect === "write" &&
          (!node.confirmation_required || !cap.policy.confirmation_required))
      )
        throw new ControlRejected(403, "NATIVE_CAPABILITY_NOT_APPROVED");
      const fields = this.options.sensitiveInputs?.filter(
        (item) => item.capability_digest === digest(cap),
      ).flatMap(item => item.fields);
      if (
        fields?.some(
          (field) =>
            !node.inputs[field] ||
            definition.variables[node.inputs[field]!]!.sensitivity !==
              "sensitive",
        )
      )
        throw new ControlRejected(422, "SENSITIVE_OPERATION_INPUT_REQUIRED");
    }
    if (this.privateInputs && hasUnsupportedSensitiveDefaults(definition))
      throw new ControlRejected(422, "SENSITIVE_DEFAULT_NOT_ALLOWED");
    const prefix = "native." + this.options.channel;
    const id = prefix + "." + simulation.id;
    const release = this.privateInputs
      ? this.#privacy.configure(
          id,
          definition,
          capabilities,
          publication.tenant_id,
        )
      : undefined;
    let erase = false;
    let workerExpires: number | undefined;
    try {
      const customer = Object.freeze({}),
        worker = Object.freeze({});
      const principal: TrustedPrincipal = {
        tenant_id: publication.tenant_id,
        actor_id: actor.actor_id,
        roles: ["customer"],
        grants: this.options.grants,
        expires_at: actor.session_expires_at!,
      };
      const current = () => {
        if (principal.expires_at! <= this.options.clock())
          throw new ExecutionRejected("AUTH_REQUIRED");
        return principal;
      };
      const service = new TrustedExecutionService({
        journal: this.#journal,
        capabilities,
        resultKey: this.options.key,
        clock: this.options.clock,
        newId: randomIdentifier,
        proofs: claimProofs,
        authenticator: {
          verify: (token, role) => {
            if (token === customer && role === "customer") return current();
            if (token === worker && ["executor", "reconciler"].includes(role)) {
              if (
                (workerExpires ?? principal.expires_at!) <= this.options.clock()
              )
                throw new ExecutionRejected("AUTH_REQUIRED");
              return {
                ...principal,
                actor_id: prefix + ".worker",
                roles: ["executor", "reconciler"],
              };
            }
            throw new ExecutionRejected("AUTH_REQUIRED");
          },
          actor: (tenant, id) => {
            if (tenant !== principal.tenant_id || id !== principal.actor_id)
              throw new ExecutionRejected("ACCESS_DENIED");
            return current();
          },
          isCredential: () => false,
        },
      });
      let view =
        operation === "create"
          ? await service.create(customer, id, definition, simulation.context)
          : await service.get(customer, id);
      if (operation === "input") {
        const event = parseJson(payload?.event ?? "");
        if (
          event &&
          typeof event === "object" &&
          !Array.isArray(event) &&
          !(event instanceof PythonFloat) &&
          event.type === "confirmation" &&
          event.confirmed !== false
        )
          throw new ControlRejected(403, "CONFIRMATION_EVIDENCE_REQUIRED");
        view = await service.advance(customer, id, event, {
          revision: payload?.revision,
          turn_id: payload?.turn_id,
        });
        if (
          event &&
          typeof event === "object" &&
          !Array.isArray(event) &&
          !(event instanceof PythonFloat) &&
          event.type === "confirmation" &&
          event.confirmed === false
        )
          erase = true;
      } else if (operation === "recover") {
        view = await service.recover(worker, id);
        erase = view.invocation_status !== "claimed";
      } else if (operation === "confirm") {
        const request = view.outcome.state.pending?.request;
        if (!request || !payload?.input_digest)
          throw new ControlRejected(409, "NO_PENDING_INVOCATION");
        const proof = await service.issueConfirmation(
          customer,
          id,
          request.invocation_id,
          { input_digest: payload.input_digest },
        );
        view = await service.authorize(
          customer,
          id,
          request.invocation_id,
          proof,
        );
      } else if (operation === "execute") {
        const request = view.outcome.state.pending?.request;
        if (request) {
          const executor =
            typeof this.options.executor === "function"
              ? this.options.executor(verified)
              : this.options.executor;
          view = await service.executeHttp(worker, id, request.invocation_id, {
            kind: executor.kind,
            enabled: executor.enabled,
            forClaim: (claimedService, token, claim) => {
              if (
                token !== worker ||
                claim.conversation_id !== id ||
                claim.invocation_id !== request.invocation_id
              )
                throw new ExecutionRejected("CLAIM_INVALID");
              erase = true;
              workerExpires = this.options.clock() + 300;
              return executor.forClaim(claimedService, token, claim);
            },
          });
          if (
            request.policy.effect === "read" &&
            !view.outcome.state.completed
          ) {
            const row = await this.#journal.transaction(
              "canonical:" + id,
              (tx) =>
                tx.loadInvocation(
                  request.invocation_id,
                  id,
                  publication.tenant_id,
                ),
            );
            if (row?.status === "succeeded") erase = false;
          }
        }
      }
      erase ||= view.outcome.state.completed;
      return {
        id: simulation.id,
        view: canonicalJson(view, false),
        mode: "production" as const,
      };
    } finally {
      if (erase) this.#privacy.retire(id);
      release?.();
    }
  }
}
