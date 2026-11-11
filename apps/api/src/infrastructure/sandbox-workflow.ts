import {
  canonicalJson,
  digest,
  parseExperience,
  parseJson,
  type ConnectIntegration,
  type ChannelContext,
  type SandboxWorkflowRequest,
  type SandboxWorkflowResult,
} from "@servinexa/contracts";
import { ControlRejected, requireRole } from "../application/control-policy.js";
import {
  ExecutionRejected,
  type CapabilityGrant,
  type TrustedPrincipal,
} from "../application/authorization.js";
import {
  TrustedExecutionService,
  type ConversationView,
  type HttpExecutor,
} from "../application/execution.js";
import type { InvocationJournal } from "../application/journal.js";
import { claimProofs, randomIdentifier } from "./development-auth.js";
import type {
  PostgresSandboxHttpStore,
  SandboxHttpScope,
} from "./sandbox-http-store.js";

interface Options {
  store: PostgresSandboxHttpStore;
  journal: InvocationJournal;
  key: Uint8Array;
  clock: () => number;
  executor: (
    scope: SandboxHttpScope,
    integration: ConnectIntegration,
  ) => HttpExecutor;
  channel?: {
    context: ChannelContext;
    view: (view: ConversationView) => void;
  };
}
type ChannelConfirmation = {
  operation: "confirm";
  operation_id: string;
  revision: number;
  invocation_id: string;
  input_digest: string;
  confirmed: true;
};

/** Developer-only real API tests; never accepts channel or mock authority. */
export class SandboxWorkflow {
  constructor(private readonly options: Options) {}

  async run(
    scope: SandboxHttpScope,
    versionId: string,
    runId: string,
    source?: SandboxWorkflowRequest | ChannelConfirmation,
  ): Promise<SandboxWorkflowResult> {
    const hex = (value: string) => /^[a-f0-9]{32}$/.test(value);
    if (!hex(versionId) || !hex(runId))
      throw new ControlRejected(422, "INVALID_SANDBOX_WORKFLOW");
    if (
      source &&
      (!hex(source.operation_id) ||
        ![
          "create",
          "input",
          "execute",
          ...(this.options.channel ? ["confirm"] : []),
        ].includes(source.operation) ||
        (source.operation !== "create" &&
          (!Number.isSafeInteger(source.revision) || source.revision < 1)) ||
        (source.operation === "input" &&
          (typeof source.event !== "string" ||
            Buffer.byteLength(source.event) > 16384)) ||
        (source.operation === "execute" &&
          (source.confirmed !== true ||
            typeof source.invocation_id !== "string" ||
            !/^[a-f0-9]{64}$/.test(source.input_digest))))
    )
      throw new ControlRejected(422, "SANDBOX_TEST_CONSENT_REQUIRED");
    const tenant = requireRole(scope.actor, true);
    const stored = await this.options.store.workflow(scope, versionId);
    const definition = parseExperience(parseJson(stored.version.definition));
    if (this.options.channel)
      for (const node of Object.values(definition.nodes))
        if (node.type === "action") node.confirmation_required = true;
    // Validate every exact integration and egress pin before reserving journal space.
    const executors = stored.integrations.map((integration) =>
      this.options.executor(
        { ...scope, integration: integration.id },
        integration,
      ),
    );
    const grants: CapabilityGrant[] = [];
    for (const node of Object.values(definition.nodes)) {
      if (node.type !== "action") continue;
      const ref = definition.capability_refs[node.capability]!;
      const cap = stored.capabilities.find(
        (item) => item.id === ref.id && item.contract_version === ref.version,
      );
      if (!cap) throw new ControlRejected(422, "INVALID_CAPABILITIES");
      grants.push({
        capability_id: cap.id,
        version: cap.contract_version,
        permission: node.authorization.permission,
        risks: [cap.policy.risk],
      });
    }
    const customer = Object.freeze({});
    const worker = Object.freeze({});
    const principal: TrustedPrincipal = {
      tenant_id: tenant,
      actor_id: scope.actor.actor_id,
      roles: ["customer"],
      grants,
      expires_at: scope.actor.session_expires_at ?? 0,
    };
    const current = () => {
      if ((principal.expires_at ?? 0) <= this.options.clock())
        throw new ExecutionRejected("AUTH_REQUIRED");
      return principal;
    };
    const service = new TrustedExecutionService({
      journal: this.options.journal,
      capabilities: stored.capabilities,
      resultKey: this.options.key,
      clock: this.options.clock,
      newId: randomIdentifier,
      proofs: claimProofs,
      authenticator: {
        verify: (token, role) => {
          current();
          if (token === customer && role === "customer") return principal;
          if (token === worker && role === "executor")
            return {
              ...principal,
              actor_id: "sandbox.workflow.worker",
              roles: ["executor"],
            };
          throw new ExecutionRejected("AUTH_REQUIRED");
        },
        actor: (scopedTenant, actor) => {
          if (scopedTenant !== tenant || actor !== principal.actor_id)
            throw new ExecutionRejected("ACCESS_DENIED");
          return current();
        },
        isCredential: () => false,
      },
    });
    const identity = {
      tenant,
      actor: scope.actor.actor_id,
      app: scope.app,
      anchor: scope.integration,
      version: versionId,
      run: runId,
    };
    const conversation =
      (this.options.channel ? "sandbox.channel." : "sandbox.workflow.") +
      digest(identity).slice(0, 40);
    const response = (view: ConversationView | null): SandboxWorkflowResult => {
      if (!view)
        return {
          mode: "sandbox_http",
          run_id: runId,
          version_id: versionId,
          view: null,
        };
      const { interaction, state } = view.outcome;
      this.options.channel?.view(view);
      const pending = state.pending?.request;
      const node = definition.nodes[interaction.node_id]!;
      if (node.type === "decision")
        throw new ControlRejected(409, "SANDBOX_WORKFLOW_CONFLICT");
      return {
        mode: "sandbox_http",
        run_id: runId,
        version_id: versionId,
        view: {
          revision: view.revision,
          status: view.outcome.status,
          node_id: interaction.node_id,
          type: interaction.type,
          // Render authored templates, never interpolated provider values or end data.
          message: definition.messages[node.message]!,
          ...(interaction.type === "collect"
            ? { input_type: interaction.input_schema.type }
            : {}),
          ...(interaction.type === "menu"
            ? {
                choices: interaction.choices.map((choice) => ({
                  ...choice,
                  label:
                    node.type === "menu"
                      ? (node.choices.find((item) => item.id === choice.id)
                          ?.label ?? choice.label)
                      : choice.label,
                })),
              }
            : {}),
          ...(pending
            ? {
                pending: {
                  invocation_id: pending.invocation_id,
                  input_digest: pending.input_digest,
                  capability_id: pending.capability.id,
                  status: view.invocation_status,
                },
              }
            : {}),
        },
      };
    };
    if (!source) return response(await service.get(customer, conversation));
    const fingerprint = digest({ identity, stored, source });
    // Every mutation reserves worst-case state, turn, confirmation and result space.
    // Even non-HTTP turns consume the shared allowance; GET never writes/dispatches.
    const bytes =
      65536 +
      8 *
        Buffer.byteLength(
          canonicalJson([stored.version, stored.capabilities, source]),
        );
    const reserved = await this.options.store.reserve(
      scope,
      source.operation_id,
      fingerprint,
      bytes,
    );
    const inspect = async () => {
      try {
        return response(await service.get(customer, conversation));
      } catch {
        return response(null);
      }
    };
    if (reserved.replay) return { ...(await inspect()), operation: reserved };
    let view: ConversationView;
    try {
      if (source.operation === "create")
        view = await service.create(
          customer,
          conversation,
          definition,
          this.options.channel?.context,
        );
      else if (source.operation === "input")
        view = await service.advance(
          customer,
          conversation,
          parseJson(source.event),
          { revision: source.revision, turn_id: source.operation_id },
        );
      else {
        view = await service.get(customer, conversation);
        const request = view.outcome.state.pending?.request;
        if (
          !request ||
          view.revision !== source.revision ||
          request.invocation_id !== source.invocation_id ||
          request.input_digest !== source.input_digest
        )
          throw new ControlRejected(409, "SANDBOX_WORKFLOW_CONFLICT");
        if (source.operation === "confirm") {
          const evidence = await service.issueConfirmation(
            customer,
            conversation,
            request.invocation_id,
            {
              input_digest: request.input_digest,
            },
          );
          view = await service.authorize(
            customer,
            conversation,
            request.invocation_id,
            evidence,
          );
        } else {
          const index = stored.capabilities.findIndex(
            (cap) => digest(cap) === request.capability_digest,
          );
          if (index < 0)
            throw new ControlRejected(409, "SANDBOX_WORKFLOW_CONFLICT");
          if (this.options.channel) {
            if (
              view.invocation_status !== "ready" ||
              request.confirmed !== true
            )
              throw new ControlRejected(409, "SANDBOX_TEST_CONSENT_REQUIRED");
          } else if (
            request.policy.confirmation_required ||
            view.outcome.state.expected_input === "confirmation"
          ) {
            const evidence = await service.issueConfirmation(
              customer,
              conversation,
              request.invocation_id,
              {
                input_digest: request.input_digest,
              },
            );
            await service.authorize(
              customer,
              conversation,
              request.invocation_id,
              evidence,
            );
          } else
            await service.authorize(
              customer,
              conversation,
              request.invocation_id,
            );
          // Session, app/version availability and exact registry are revalidated at dispatch.
          const fresh = await this.options.store.workflow(scope, versionId);
          if (digest(fresh) !== digest(stored))
            throw new ControlRejected(409, "SANDBOX_WORKFLOW_CONFLICT");
          view = await service.executeHttp(
            worker,
            conversation,
            request.invocation_id,
            executors[index]!,
          );
        }
      }
    } catch (error) {
      await this.options.store.finish(scope, source.operation_id, "unknown");
      if (this.options.channel) throw error;
      if (error instanceof ControlRejected) throw error;
      return {
        ...(await inspect()),
        operation: { ...reserved, status: "unknown" },
      };
    }
    const status =
      source.operation === "execute" &&
      view.outcome.state.pending?.request.invocation_id === source.invocation_id
        ? view.invocation_status === "pending"
          ? "pending"
          : "unknown"
        : "succeeded";
    await this.options.store.finish(scope, source.operation_id, status);
    return { ...response(view), operation: { ...reserved, status } };
  }
}
