import {
  parseInvocationRequest,
  parseJson,
  type ControlIdentity,
  type InvocationRequest,
  type StudioAudit,
} from "@servinexa/contracts";
import type { ControlPlane } from "../application/control-plane.js";
import type { InvocationJournal } from "../application/journal.js";
import type { OperationScope } from "./operation-dispatcher.js";

type Operation = NonNullable<StudioAudit["operation"]>;
const final = (status: string) =>
  ["succeeded", "failed", "unknown"].includes(status);
export class OperationAudit {
  constructor(
    private readonly control: ControlPlane,
    private readonly journal: InvocationJournal,
    private readonly actor: ControlIdentity,
    private readonly scope: OperationScope,
  ) {}

  async dispatch(request: InvocationRequest) {
    await this.control.workspace(
      this.actor,
      this.scope.application_id,
      (workspace) => {
        if (
          workspace.audit.some(
            (record) =>
              record.operation?.invocation_id === request.invocation_id,
          )
        )
          return;
        workspace.audit.unshift({
          ...this.control.audit(
            this.actor,
            "operation.test.dispatching",
            request.invocation_id,
          ),
          operation: {
            conversation_id: this.scope.conversation_id,
            capability_id: request.capability.id,
            invocation_id: request.invocation_id,
            status: "dispatching",
          },
        });
      },
      true,
    );
  }

  async reconcile() {
    const repository = this.control.options.repository;
    const pending = await repository.workspace(
      this.scope.tenant_id,
      this.scope.application_id,
      (workspace) => {
        const settled = new Set(
          workspace.audit
            .filter(
              (record) => record.operation && final(record.operation.status),
            )
            .map((record) => record.operation!.invocation_id),
        );
        return workspace.audit
          .flatMap((record) =>
            record.actor_id === this.actor.actor_id &&
            record.operation?.conversation_id === this.scope.conversation_id &&
            record.operation.status === "dispatching" &&
            !settled.has(record.operation.invocation_id)
              ? [record.operation]
              : [],
          )
          .slice(0, 32);
      },
    );
    if (!pending.length) return;
    const outcomes: Operation[] = [];
    await this.journal.transaction(
      "canonical:" + this.scope.conversation_id,
      async (tx) => {
        for (const intent of pending) {
          const row = await tx.loadInvocation(
            intent.invocation_id,
            this.scope.conversation_id,
            this.scope.tenant_id,
          );
          if (!row || !final(row.status)) continue;
          const request = parseInvocationRequest(parseJson(row.request));
          if (request.capability.id !== intent.capability_id)
            throw new Error("Operation audit integrity failure");
          outcomes.push({
            ...intent,
            status: row.status as Operation["status"],
          });
        }
      },
    );
    for (const operation of outcomes)
      await repository.workspace(
        this.scope.tenant_id,
        this.scope.application_id,
        (workspace) => {
          if (
            workspace.audit.some(
              (record) =>
                record.operation?.invocation_id === operation.invocation_id &&
                record.operation.status === operation.status,
            )
          )
            return;
          workspace.audit.unshift({
            ...this.control.audit(
              this.actor,
              "operation.test." + operation.status,
              operation.invocation_id,
            ),
            operation,
          });
        },
      );
  }
}
