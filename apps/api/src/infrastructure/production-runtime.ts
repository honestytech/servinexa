import {
  canonicalJson,
  parseExperience,
  parseJson,
  type ControlIdentity,
  type StudioSimulation,
} from "@servinexa/contracts";
import {
  ControlRejected,
  type StudioRuntime,
} from "../application/control-plane.js";
import {
  ExecutionRejected,
  type PrincipalVerifier,
  type TrustedPrincipal,
} from "../application/authorization.js";
import { TrustedExecutionService } from "../application/execution.js";
import type { InvocationJournal } from "../application/journal.js";
import { claimProofs, randomIdentifier } from "./development-auth.js";

export class ProductionRuntime implements StudioRuntime {
  readonly #key: Uint8Array;
  constructor(
    private readonly journal: InvocationJournal,
    key: Uint8Array,
    private readonly clock: () => number,
  ) {
    if (key.length < 32) throw new Error("Production execution key required");
    this.#key = key.slice();
  }
  async run(
    actor: ControlIdentity,
    simulation: StudioSimulation,
    operation: Parameters<StudioRuntime["run"]>[2],
    payload?: Parameters<StudioRuntime["run"]>[3],
  ) {
    const definition = parseExperience(parseJson(simulation.definition));
    if (
      actor.development ||
      !actor.production_allowed ||
      !actor.tenant_id ||
      actor.role !== "editor" ||
      actor.actor_id !== simulation.actor_id ||
      canonicalJson(parseJson(simulation.capabilities)) !== "[]" ||
      Object.keys(simulation.responses).length ||
      Object.keys(definition.capability_refs).length ||
      Object.values(definition.nodes).some((node) => node.type === "action") ||
      !["create", "get", "input"].includes(operation)
    )
      throw new ControlRejected(403, "PRODUCTION_EXECUTION_DENIED");
    const credential = Object.freeze({});
    const principal: TrustedPrincipal = {
      tenant_id: actor.tenant_id,
      actor_id: actor.actor_id,
      roles: ["customer"],
      grants: [],
      expires_at: actor.session_expires_at ?? 0,
    };
    const authorize = (now: number) => {
      if ((principal.expires_at ?? 0) <= now)
        throw new ExecutionRejected("AUTH_REQUIRED");
      return principal;
    };
    const authenticator: PrincipalVerifier = {
      verify: (token, role, now) => {
        if (token !== credential || role !== "customer")
          throw new ExecutionRejected("AUTH_REQUIRED");
        return authorize(now);
      },
      actor: (tenant, id, now) => {
        if (tenant !== principal.tenant_id || id !== principal.actor_id)
          throw new ExecutionRejected("AUTH_REQUIRED");
        return authorize(now);
      },
      isCredential: () => false,
    };
    const service = new TrustedExecutionService({
      journal: this.journal,
      authenticator,
      capabilities: [],
      resultKey: this.#key,
      clock: this.clock,
      newId: randomIdentifier,
      proofs: claimProofs,
    });
    let view =
      operation === "create"
        ? await service.create(
            credential,
            simulation.id,
            definition,
            simulation.context,
          )
        : await service.get(credential, simulation.id);
    if (operation === "input")
      view = await service.advance(
        credential,
        simulation.id,
        parseJson(payload?.event ?? ""),
        { revision: payload?.revision, turn_id: payload?.turn_id },
      );
    return {
      id: simulation.id,
      view: canonicalJson(view, false),
      mode: "production" as const,
    };
  }
}
