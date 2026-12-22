import {
  applicationEnvironment,
  digest,
  parseCapability,
  parseExperience,
  parseJson,
  parseInvocationRequest,
  type ControlIdentity,
  type OperationRunRequest,
  type OperationRunPolicy,
  type OperationRunView,
} from "@servinexa/contracts";
import { ControlPlane, ControlRejected } from "../application/control-plane.js";
import type { ManagedConnectionSource, ManagedCredentialClassifier } from "../application/managed-connections.js";
import { TrustedExecutionService } from "../application/execution.js";
import {
  ExecutionRejected,
  type TrustedPrincipal,
} from "../application/authorization.js";
import type { InvocationJournal } from "../application/journal.js";
import { claimProofs, randomIdentifier } from "./development-auth.js";
import {
  OperationDispatcher,
  type OperationScope,
  type RegisteredOperation,
  type VerifiedOperationAdmission,
} from "./operation-dispatcher.js";
import { PrivateInvocationJournal } from "./private-invocation-journal.js";
import { OperationAudit } from "./operation-audit.js";
import {
  NonRetainingJournalValues,
  PrivateInputUnavailable,
} from "./non-retaining-journal.js";

interface PrivateInputLifecycle {
  release?: () => void;
  scope?: OperationScope;
  subject?: string;
  erase?: boolean;
}

interface OperationRegistryPolicy {
  configurationDigest?: string;
  readOnly?: boolean;
  allowDevelopmentAdmission?: boolean;
  admission(
    proof: unknown,
    scope: OperationScope,
  ): Promise<VerifiedOperationAdmission>;
  isCredential(value: string): boolean;
  sensitiveInputs?: readonly {
    capability_digest: string;
    fields: readonly string[];
  }[];
}
export type OperationRunRegistry = OperationRegistryPolicy &
  (
    | { operations: readonly RegisteredOperation[]; executor?: never }
    | {
        operations: readonly import("./operation-dispatcher.js").OperationRegistration[];
        executor(
          scope: OperationScope,
          admission: () => Promise<VerifiedOperationAdmission>,
        ): import("../application/execution.js").HttpExecutor;
      }
  );
export class OperationRuns {
  readonly connectionConfiguration?: ManagedConnectionSource | undefined;
  readonly isConnectionCredential?: ManagedCredentialClassifier | undefined;
  readonly #journal: InvocationJournal;
  readonly #privacy: NonRetainingJournalValues;
  constructor(
    private readonly options: {
      control: ControlPlane;
      journal: InvocationJournal;
      key: Uint8Array;
      clock: () => number;
      registry(tenant: string, app: string): OperationRunRegistry | undefined;
      connectionConfiguration?: ManagedConnectionSource;
      isConnectionCredential?: ManagedCredentialClassifier;
    },
  ) {
    this.connectionConfiguration = options.connectionConfiguration;
    this.isConnectionCredential = options.isConnectionCredential;
    this.#privacy = new NonRetainingJournalValues(options.key, options.clock);
    this.#journal = new PrivateInvocationJournal(
      options.journal,
      options.key,
      this.#privacy,
    );
  }
  async policy(
    actor: ControlIdentity,
    app: string,
  ): Promise<OperationRunPolicy> {
    await this.options.control.workspace(actor, app, () => undefined);
    const registry = this.options.registry(actor.tenant_id!, app);
    return {
      enabled:
        !!registry &&
        (!actor.development || registry.allowDevelopmentAdmission === true),
      verified_channel_admission_required: true as const,
      automatic_execution: false as const,
      read_only: registry?.readOnly === true,
    };
  }
  async run(
    actor: ControlIdentity,
    app: string,
    run: string,
    source: OperationRunRequest,
    proof: unknown,
  ): Promise<OperationRunView> {
    const lifecycle: PrivateInputLifecycle = {};
    try {
      return await this.#run(actor, app, run, source, proof, lifecycle);
    } catch (error) {
      if (error instanceof PrivateInputUnavailable) {
        const view = await this.#unavailable(
          actor,
          run,
          source,
          lifecycle,
          error,
        );
        await new OperationAudit(
          this.options.control,
          this.#journal,
          actor,
          lifecycle.scope!,
        ).reconcile();
        return view;
      }
      throw error;
    } finally {
      try {
        if (lifecycle.erase && lifecycle.scope)
          this.#privacy.retire(lifecycle.scope.conversation_id);
      } finally {
        lifecycle.release?.();
      }
    }
  }
  async #unavailable(
    actor: ControlIdentity,
    run: string,
    source: OperationRunRequest,
    lifecycle: PrivateInputLifecycle,
    error: PrivateInputUnavailable,
  ): Promise<OperationRunView> {
    const scope = lifecycle.scope!;
    return this.options.journal.transaction(
      "canonical:" + scope.conversation_id,
      async (tx) => {
        const row = await tx.loadConversation(
          scope.conversation_id,
          scope.tenant_id,
        );
        if (
          !row ||
          row.actor_id !== actor.actor_id ||
          error.checkpoint.subject !== lifecycle.subject
        )
          throw new ControlRejected(403, "VERIFIED_TENANT_ADMISSION_REQUIRED");
        lifecycle.erase = true;
        if (!["get", "recover", "execute", "create"].includes(source.operation))
          throw new ControlRejected(409, "PRIVATE_INPUT_EXPIRED");
        const pending = error.checkpoint.invocation;
        const invocation = pending
          ? await tx.loadInvocation(
              pending.invocation_id,
              row.id,
              row.tenant_id,
            )
          : undefined;
        if (pending && !invocation)
          throw new ControlRejected(409, "OPERATION_OUTCOME_REQUIRED");
        let status = invocation?.status ?? "failed";
        if (
          invocation &&
          (status === "ready" || status.startsWith("awaiting_"))
        ) {
          status = "failed";
          await tx.updateInvocation(invocation.id, {
            status,
            last_error: "PRIVATE_INPUT_EXPIRED",
            updated_at: this.options.clock(),
          });
        } else if (
          invocation &&
          status === "claimed" &&
          (invocation.lease_until ?? 0) <= this.options.clock()
        ) {
          status = "unknown";
          await tx.updateInvocation(invocation.id, {
            status,
            last_error: "LEASE_EXPIRED",
            updated_at: this.options.clock(),
          });
        }
        const uncertain = status === "unknown" || status === "claimed";
        let revision = row.revision;
        if (!uncertain && !error.checkpoint.terminal) {
          if (
            !(await tx.saveConversation(
              row.id,
              row.revision,
              this.#privacy.retireCheckpoint(row.id, error.checkpoint),
              this.options.clock(),
            ))
          )
            throw new ControlRejected(409, "REVISION_CONFLICT");
          revision++;
        }
        const definition = parseExperience(parseJson(row.definition));
        const french = definition.default_locale.startsWith("fr");
        const message = uncertain
          ? french
            ? "Le résultat est incertain. Ne réessayez pas. Ouvrez une nouvelle conversation pour une vérification autorisée."
            : "The outcome is uncertain. Do not retry. Start a new conversation for authorized discovery."
          : french
            ? "La saisie privée a été effacée. Ouvrez une nouvelle conversation pour continuer."
            : "Private input was cleared. Start a new conversation to continue.";
        return {
          mode: "registered_operations",
          run_id: run,
          revision,
          status: uncertain ? "pending" : "completed",
          interaction: {
            type: uncertain ? "pending" : "end",
            node_id: error.checkpoint.node_id,
            message,
          },
          ...(invocation && pending
            ? {
                last_operation: {
                  capability_id: pending.capability_id,
                  status,
                  dispatched: invocation.dispatch_started_at !== null,
                  ...(status === "unknown"
                    ? { error_code: "OUTCOME_UNKNOWN" }
                    : {}),
                },
                ...(uncertain
                  ? {
                      pending: { ...pending, status, execution_allowed: false },
                    }
                  : {}),
              }
            : {}),
        };
      },
    );
  }
  async #run(
    actor: ControlIdentity,
    app: string,
    run: string,
    source: OperationRunRequest,
    proof: unknown,
    lifecycle: PrivateInputLifecycle,
  ): Promise<OperationRunView> {
    if (
      !/^[a-f0-9]{32}$/.test(app) ||
      !/^[a-f0-9]{32}$/.test(run) ||
      !["create", "get", "input", "confirm", "execute", "recover"].includes(
        source.operation,
      )
    )
      throw new ControlRejected(422, "INVALID_OPERATION_RUN");
    if (
      source.invocation_id !== undefined &&
      (!["get", "recover"].includes(source.operation) ||
        !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$(?![\s\S])/.test(
          source.invocation_id,
        ))
    )
      throw new ControlRejected(422, "INVALID_OPERATION_RUN");
    const authorize = async () =>
      this.options.control.workspace(
        actor,
        app,
        (workspace) => {
          if (
            applicationEnvironment(workspace.app) !== "sandbox" ||
            workspace.app.status !== "active" ||
            workspace.app.offboarding
          )
            throw new ControlRejected(403, "SANDBOX_ONLY");
        },
        true,
      );
    await authorize();
    const registry = this.options.registry(actor.tenant_id!, app);
    if (!registry)
      throw new ControlRejected(503, "REGISTERED_OPERATIONS_UNCONFIGURED");
    if (actor.development && !registry.allowDevelopmentAdmission)
      throw new ControlRejected(403, "AUTH_REQUIRED");
    const scope: OperationScope = {
      tenant_id: actor.tenant_id!,
      application_id: app,
      actor_id: actor.actor_id,
      run_id: run,
      conversation_id:
        "operations." +
        digest([actor.tenant_id, app, actor.actor_id, run]).slice(0, 48),
    };
    const admission = async () => {
      await authorize();
      return registry.admission(proof, scope);
    };
    const verified = await admission();
    lifecycle.scope = scope;
    lifecycle.subject = verified.subject;
    const document = this.options.control.document(source.document);
    const definition = parseExperience(parseJson(document.definition));
    const raw = parseJson(document.capabilities);
    if (!Array.isArray(raw))
      throw new ControlRejected(422, "INVALID_CAPABILITIES");
    const capabilities = raw.map(parseCapability);
    if (
      !capabilities.length ||
      capabilities.some(
        (cap) =>
          !registry.operations.some(
            (operation) =>
              digest(operation.capability) === digest(cap) &&
              operation.permission === verified.permission,
          ),
      )
    )
      throw new ControlRejected(403, "OPERATION_CONTRACT_NOT_APPROVED");
    for (const variable of Object.values(definition.variables))
      if (
        variable.sensitivity === "sensitive" &&
        variable.default !== undefined &&
        variable.default !== ""
      )
        throw new ControlRejected(422, "SENSITIVE_DEFAULT_NOT_ALLOWED");
    for (const node of Object.values(definition.nodes)) {
      if (node.type !== "action") continue;
      const ref = definition.capability_refs[node.capability]!;
      const capability = capabilities.find(
        (cap) => cap.id === ref.id && cap.contract_version === ref.version,
      )!;
      if (!capability)
        throw new ControlRejected(403, "OPERATION_CONTRACT_NOT_APPROVED");
      const sensitive = registry.sensitiveInputs?.find(
        (item) => item.capability_digest === digest(capability),
      );
      if (
        sensitive?.fields.some(
          (field) =>
            !node.inputs[field] ||
            definition.variables[node.inputs[field]!]!.sensitivity !==
              "sensitive",
        )
      )
        throw new ControlRejected(422, "SENSITIVE_OPERATION_INPUT_REQUIRED");
      if (
        !registry.operations.some(
          (op) =>
            op.capability.id === ref.id &&
            op.capability.contract_version === ref.version &&
            op.permission === node.authorization.permission,
        )
      )
        throw new ControlRejected(403, "OPERATION_CONTRACT_NOT_APPROVED");
    }
    lifecycle.release = this.#privacy.configure(
      scope.conversation_id,
      definition,
      capabilities,
      scope.tenant_id,
    );
    const customer = Object.freeze({}),
      worker = Object.freeze({});
    let workerExpires: number | undefined;
    const principal: TrustedPrincipal = {
      tenant_id: scope.tenant_id,
      actor_id: actor.actor_id,
      roles: ["customer"],
      grants: capabilities.map((cap) => ({
        capability_id: cap.id,
        version: cap.contract_version,
        permission: verified.permission,
        risks: [cap.policy.risk],
      })),
      expires_at: Math.min(
        verified.expires_at,
        actor.development
          ? verified.expires_at
          : (actor.session_expires_at ?? 0),
      ),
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
            if (workerExpires === undefined) current();
            else if (workerExpires <= this.options.clock())
              throw new ExecutionRejected("AUTH_REQUIRED");
            return {
              ...principal,
              ...(workerExpires === undefined
                ? {}
                : { expires_at: workerExpires }),
              actor_id: "registered.operations.worker",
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
        isCredential: (value) =>
          registry.isCredential(value) ||
          this.options.control.options.identity.isCredential(value),
      },
    });
    const cid = scope.conversation_id;
    const audit = new OperationAudit(
      this.options.control,
      this.#journal,
      actor,
      scope,
    );
    const assertConfiguration = (
      audit: import("@servinexa/contracts").StudioAudit[],
    ) => {
      const created = audit.find(
        (record) =>
          record.action === "operation.test.created" &&
          record.resource_id === cid,
      );
      if (
        registry.configurationDigest &&
        (source.operation !== "create" || created) &&
        created?.operation_configuration_digest !== registry.configurationDigest
      )
        throw new ControlRejected(409, "OPERATION_CONFIGURATION_CONFLICT");
    };
    if (source.operation === "get")
      await this.options.control.workspace(actor, app, (workspace) => {
        assertConfiguration(workspace.audit);
      });
    else
      await this.options.control.workspace(
        actor,
        app,
        (workspace) => {
          assertConfiguration(workspace.audit);
          const created =
            source.operation === "create" &&
            !workspace.audit.some(
              (record) =>
                record.action === "operation.test.created" &&
                record.resource_id === cid,
            );
          const record = this.options.control.audit(
            actor,
            created ? "operation.test.created" : "operation.test.requested",
            cid,
          );
          if (created) {
            record.id = cid.slice(11, 43);
            if (registry.configurationDigest)
              record.operation_configuration_digest =
                registry.configurationDigest;
          }
          workspace.audit.unshift(record);
        },
        true,
      );
    let executedRead = false;
    let view =
      source.operation === "create"
        ? await service.create(customer, cid, definition, {
            channel: "simulator",
            user_id: verified.subject,
            conversation_id: run,
          })
        : await service.get(customer, cid);
    let inspectedInvocation = source.invocation_id;
    if (view.outcome.state.definition_digest !== digest(definition))
      throw new ControlRejected(409, "OPERATION_DEFINITION_CONFLICT");
    if (view.outcome.state.context?.user_id !== verified.subject)
      throw new ControlRejected(403, "VERIFIED_TENANT_ADMISSION_REQUIRED");
    if (
      source.operation !== "create" &&
      source.operation !== "get" &&
      (!Number.isSafeInteger(source.revision) ||
        source.revision !== view.revision)
    )
      throw new ControlRejected(409, "REVISION_CONFLICT");
    if (source.operation === "input") {
      if (
        typeof source.event !== "string" ||
        Buffer.byteLength(source.event) > 16384 ||
        typeof source.turn_id !== "string" ||
        !/^[a-f0-9]{32}$/.test(source.turn_id)
      )
        throw new ControlRejected(422, "INVALID_OPERATION_INPUT");
      const event = parseJson(source.event);
      const cancelled =
        event &&
        typeof event === "object" &&
        !Array.isArray(event) &&
        "type" in event &&
        event.type === "confirmation" &&
        event.confirmed === false;
      if (
        event &&
        typeof event === "object" &&
        !Array.isArray(event) &&
        "type" in event &&
        event.type === "confirmation" &&
        event.confirmed !== false
      )
        throw new ControlRejected(403, "CONFIRMATION_EVIDENCE_REQUIRED");
      view = await service.advance(customer, cid, event, {
        revision: source.revision,
        turn_id: source.turn_id,
      });
      if (cancelled) lifecycle.erase = true;
    } else if (source.operation === "confirm") {
      const request = view.outcome.state.pending?.request;
      if (registry.readOnly && request?.policy.effect === "write") {
        lifecycle.erase = true;
        throw new ControlRejected(403, "READ_ONLY_OPERATION_INTEGRATION");
      }
      if (
        source.confirmed !== true ||
        !request ||
        source.input_digest !== request.input_digest
      )
        throw new ControlRejected(409, "CONFIRMATION_REQUIRED");
      const evidence = await service.issueConfirmation(
        customer,
        cid,
        request.invocation_id,
        { input_digest: source.input_digest },
      );
      view = await service.authorize(
        customer,
        cid,
        request.invocation_id,
        evidence,
      );
    } else if (source.operation === "execute") {
      const request = view.outcome.state.pending?.request;
      if (registry.readOnly && request?.policy.effect === "write") {
        lifecycle.erase = true;
        throw new ControlRejected(403, "READ_ONLY_OPERATION_INTEGRATION");
      }
      if (source.confirmed !== true)
        throw new ControlRejected(403, "REAL_OPERATION_CONSENT_REQUIRED");
      if (request && view.invocation_status === "ready") {
        executedRead = request.policy.effect === "read";
        inspectedInvocation = request.invocation_id;
        await audit.dispatch(request);
        const executor = registry.executor
          ? registry.executor(scope, admission)
          : new OperationDispatcher({
              scope,
              operations: registry.operations,
              admission,
              key: this.options.key,
              clock: this.options.clock,
            });
        try {
          view = await service.executeHttp(worker, cid, request.invocation_id, {
            kind: executor.kind,
            enabled: executor.enabled,
            forClaim: (claimedService, token, claim) => {
              if (
                token !== worker ||
                claim.conversation_id !== cid ||
                claim.invocation_id !== request.invocation_id
              )
                throw new ExecutionRejected("CLAIM_INVALID");
              lifecycle.erase = true;
              // Caller freshness still gates dispatch; this lease only settles its acquired claim.
              workerExpires = this.options.clock() + 300;
              return executor.forClaim(claimedService, token, claim);
            },
          });
        } finally {
          await audit.reconcile();
        }
      }
    } else if (source.operation === "recover")
      view = await service.recover(worker, cid);
    if (source.operation !== "execute") await audit.reconcile();
    const lastOperation = inspectedInvocation
      ? await this.#journal.transaction("canonical:" + cid, async (tx) => {
          const row = await tx.loadInvocation(
            inspectedInvocation,
            cid,
            scope.tenant_id,
          );
          if (!row)
            throw new ControlRejected(409, "OPERATION_OUTCOME_REQUIRED");
          const request = parseInvocationRequest(parseJson(row.request));
          const safeErrors = [
            "FORBIDDEN",
            "PROVIDER_FAILED",
            "VALIDATION_FAILED",
            "OUTCOME_UNKNOWN",
            "DEADLINE_EXCEEDED",
            "NOT_SUPPORTED",
            "PROVIDER_UNAVAILABLE",
            "RATE_LIMITED",
          ];
          return {
            capability_id: request.capability.id,
            status: row.status,
            dispatched: row.dispatch_started_at !== null,
            ...(row.last_error && safeErrors.includes(row.last_error)
              ? { error_code: row.last_error }
              : {}),
          };
        })
      : undefined;
    const { interaction, state } = view.outcome;
    lifecycle.erase ||=
      (source.operation === "recover" &&
        view.invocation_status !== "claimed") ||
      state.completed;
    const node = definition.nodes[interaction.node_id];
    const pending = state.pending?.request;
    const response: OperationRunView = {
      mode: "registered_operations",
      run_id: run,
      revision: view.revision,
      status: view.outcome.status,
      ...(lastOperation ? { last_operation: lastOperation } : {}),
      interaction: {
        type: interaction.type,
        node_id: interaction.node_id,
        message: interaction.message,
        ...(interaction.type === "menu"
          ? {
              choices: interaction.choices.map(({ id, label, enabled }) => ({
                id,
                label,
                enabled,
              })),
            }
          : {}),
        ...(interaction.type === "collect"
          ? {
              input_type: interaction.input_schema.type,
              sensitive:
                node?.type === "collect" &&
                definition.variables[node.variable]?.sensitivity ===
                  "sensitive",
            }
          : {}),
      },
      ...(pending
        ? {
            pending: {
              invocation_id: pending.invocation_id,
              input_digest: pending.input_digest,
              capability_id: pending.capability.id,
              status: view.invocation_status,
              execution_allowed:
                !registry.readOnly || pending.policy.effect !== "write",
            },
          }
        : {}),
    };
    if (
      executedRead &&
      lastOperation?.status === "succeeded" &&
      !state.completed
    )
      lifecycle.erase = false;
    return response;
  }
}
