import { hkdfSync } from "node:crypto";
import {
  canonicalJson,
  parseCapability,
  parseExperience,
  parseJson,
  type ControlIdentity,
  type StudioSimulation,
} from "@servinexa/contracts";
import {
  ExecutionRejected,
  type CapabilityGrant,
  type PrincipalVerifier,
  type TrustedPrincipal,
} from "../application/authorization.js";
import { TrustedExecutionService } from "../application/execution.js";
import {
  ControlRejected,
  type StudioRuntime,
} from "../application/control-plane.js";
import type { InvocationJournal } from "../application/journal.js";
import { claimProofs, randomIdentifier } from "./development-auth.js";
import { MockCapabilityExecutor, type MockResponse } from "./mock-executor.js";

class MockStudioRuntime implements StudioRuntime {
  readonly #key: Uint8Array;
  constructor(
    private readonly journal: InvocationJournal,
    key: Uint8Array,
    private readonly clock: () => number,
    private readonly authorize: (actor: ControlIdentity) => Promise<void>,
    private readonly namespace = "",
  ) {
    this.#key = key.slice();
  }
  async run(
    actor: ControlIdentity,
    simulation: StudioSimulation,
    operation: Parameters<StudioRuntime["run"]>[2],
    payload?: Parameters<StudioRuntime["run"]>[3],
  ) {
    if (
      !["admin", "editor"].includes(actor.role) ||
      !actor.tenant_id ||
      simulation.actor_id !== actor.actor_id
    )
      throw new ControlRejected(403, "SANDBOX_ONLY");
    await this.authorize(actor);
    const definition = parseExperience(parseJson(simulation.definition)),
      raw = parseJson(simulation.capabilities);
    if (!Array.isArray(raw))
      throw new ControlRejected(422, "INVALID_CAPABILITIES");
    const capabilities = raw.map(parseCapability),
      grants: CapabilityGrant[] = [];
    for (const node of Object.values(definition.nodes))
      if (node.type === "action") {
        const ref = definition.capability_refs[node.capability]!,
          cap = capabilities.find(
            (item) =>
              item.id === ref.id && item.contract_version === ref.version,
          )!;
        grants.push({
          capability_id: cap.id,
          version: cap.contract_version,
          permission: node.authorization.permission,
          risks: [cap.policy.risk],
        });
      }
    // Mock-only grants never authorize real HTTP execution.
    const customer = Object.freeze({}),
      worker = Object.freeze({});
    const principal: TrustedPrincipal = {
      tenant_id: actor.tenant_id,
      actor_id: actor.actor_id,
      roles: ["customer"],
      grants,
      expires_at: actor.development
        ? Infinity
        : (actor.session_expires_at ?? 0),
    };
    const workerPrincipal: TrustedPrincipal = {
      ...principal,
      actor_id: "studio.mock.worker",
      roles: ["executor", "reconciler"],
    };
    const current = () => {
      if ((principal.expires_at ?? 0) <= this.clock())
        throw new ExecutionRejected("AUTH_REQUIRED");
      return principal;
    };
    const auth: PrincipalVerifier = {
      verify: (token, role) => {
        current();
        if (token === customer && role === "customer") return principal;
        if (token === worker && workerPrincipal.roles.includes(role))
          return workerPrincipal;
        throw new ExecutionRejected("AUTH_REQUIRED");
      },
      actor: (tenant, id) => {
        if (tenant !== principal.tenant_id || id !== principal.actor_id)
          throw new ExecutionRejected("AUTH_REQUIRED");
        return current();
      },
      isCredential: () => false,
    };
    const service = new TrustedExecutionService({
      journal: this.journal,
      authenticator: auth,
      capabilities,
      resultKey: this.#key,
      clock: this.clock,
      newId: randomIdentifier,
      proofs: claimProofs,
    });
    const conversation = this.namespace + simulation.id;
    let view =
      operation === "create"
        ? await service.create(
            customer,
            conversation,
            definition,
            simulation.context,
          )
        : await service.get(customer, conversation);
    if (operation === "input")
      view = await service.advance(
        customer,
        conversation,
        parseJson(payload?.event ?? ""),
        { revision: payload?.revision, turn_id: payload?.turn_id },
      );
    if (operation === "recover")
      view = await service.recover(worker, conversation);
    if (operation === "confirm") {
      const request = view.outcome.state.pending?.request;
      if (!request || !payload?.input_digest)
        throw new ControlRejected(409, "NO_PENDING_INVOCATION");
      const evidence = await service.issueConfirmation(
        customer,
        conversation,
        request.invocation_id,
        { input_digest: payload.input_digest },
      );
      view = await service.authorize(
        customer,
        conversation,
        request.invocation_id,
        evidence,
      );
    }
    if (operation === "execute") {
      const request = view.outcome.state.pending?.request;
      if (!request)
        return {
          id: simulation.id,
          view: canonicalJson(view, false),
          mode: "mock" as const,
        };
      const responses = new Map<string, MockResponse>(
        Object.entries(simulation.responses).map(([name, outputs]) => [
          name,
          {
            status: "succeeded",
            outputs: parseJson(outputs) as MockResponse["outputs"],
          },
        ]),
      );
      const executor = new MockCapabilityExecutor(
        capabilities,
        responses,
        grants.map((grant) => grant.permission),
        this.#key,
      );
      view = await service.executeMock(
        worker,
        conversation,
        request.invocation_id,
        executor,
      );
    }
    return {
      id: simulation.id,
      view: canonicalJson(view, false),
      mode: "mock" as const,
    };
  }
}

export class TrustedStudioRuntime extends MockStudioRuntime {
  constructor(
    journal: InvocationJournal,
    key: Uint8Array,
    clock: () => number,
  ) {
    super(journal, key, clock, async (actor) => {
      if (!actor.development || process.env.NODE_ENV === "production")
        throw new ControlRejected(403, "SANDBOX_ONLY");
    });
  }
}

export class AuthorPreviewRuntime extends MockStudioRuntime {
  constructor(
    journal: InvocationJournal,
    key: Uint8Array,
    clock: () => number,
    validateActor: (actor: ControlIdentity) => Promise<void>,
  ) {
    super(
      journal,
      Buffer.from(
        hkdfSync(
          "sha256",
          key,
          Buffer.alloc(0),
          "servinexa.author-preview.v1",
          32,
        ),
      ),
      clock,
      async (actor) => {
        if (actor.development || (actor.session_expires_at ?? 0) <= clock())
          throw new ControlRejected(403, "SANDBOX_ONLY");
        await validateActor(actor);
      },
      "preview.",
    );
  }
}

export class ChannelSandboxRuntime extends MockStudioRuntime {
  constructor(
    journal: InvocationJournal,
    key: Uint8Array,
    clock: () => number,
  ) {
    super(
      journal,
      Buffer.from(
        hkdfSync(
          "sha256",
          key,
          Buffer.alloc(0),
          "servinexa.channel-sandbox.v1",
          32,
        ),
      ),
      clock,
      async (actor) => {
        if (
          actor.development ||
          actor.production_allowed ||
          !actor.actor_id.startsWith("channel.test.") ||
          (actor.session_expires_at ?? 0) <= clock()
        )
          throw new ControlRejected(403, "SANDBOX_ONLY");
      },
      "channel-sandbox.",
    );
  }
}
