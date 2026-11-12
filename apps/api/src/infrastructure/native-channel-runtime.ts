import {
  canonicalJson,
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

export class NativeChannelRuntime implements StudioRuntime {
  constructor(
    private readonly options: {
      channel: "ussd" | "whatsapp";
      journal: InvocationJournal;
      key: Uint8Array;
      clock: () => number;
      publication: () => Promise<ChannelPublication>;
      executor: HttpExecutor;
      grants: readonly CapabilityGrant[];
    },
  ) {}
  async run(
    actor: ControlIdentity,
    simulation: StudioSimulation,
    operation: Parameters<StudioRuntime["run"]>[2],
    payload?: Parameters<StudioRuntime["run"]>[3],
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
    for (const node of Object.values(definition.nodes)) {
      if (node.type !== "action") continue;
      const ref = definition.capability_refs[node.capability]!;
      const cap = capabilities.find(
        (cap) => cap.id === ref.id && cap.contract_version === ref.version,
      );
      if (!cap || cap.execution.kind !== "http" || !node.confirmation_required)
        throw new ControlRejected(403, "NATIVE_CAPABILITY_NOT_APPROVED");
    }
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
    const prefix = "native." + this.options.channel;
    const service = new TrustedExecutionService({
      journal: this.options.journal,
      capabilities,
      resultKey: this.options.key,
      clock: this.options.clock,
      newId: randomIdentifier,
      proofs: claimProofs,
      authenticator: {
        verify: (token, role) => {
          current();
          if (token === customer && role === "customer") return principal;
          if (token === worker && ["executor", "reconciler"].includes(role))
            return {
              ...principal,
              actor_id: prefix + ".worker",
              roles: ["executor", "reconciler"],
            };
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
    const id = prefix + "." + simulation.id;
    let view =
      operation === "create"
        ? await service.create(customer, id, definition, simulation.context)
        : await service.get(customer, id);
    if (operation === "input")
      view = await service.advance(
        customer,
        id,
        parseJson(payload?.event ?? ""),
        { revision: payload?.revision, turn_id: payload?.turn_id },
      );
    else if (operation === "recover") view = await service.recover(worker, id);
    else if (operation === "confirm") {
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
      if (request)
        view = await service.executeHttp(
          worker,
          id,
          request.invocation_id,
          this.options.executor,
        );
    }
    return {
      id: simulation.id,
      view: canonicalJson(view, false),
      mode: "production" as const,
    };
  }
}
