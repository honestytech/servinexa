import { cloneJson, applicationEnvironment } from "@servinexa/contracts";
import type { HybridScope } from "@servinexa/runtime";
import type { ControlRepository } from "../application/control-plane.js";
import { ControlRejected } from "../application/control-policy.js";
import type { HybridPublicationReader } from "../application/hybrid-delivery.js";

export class ControlHybridPublications implements HybridPublicationReader {
  constructor(private readonly control: Pick<ControlRepository, "workspace">) {}
  publication(scope: HybridScope, bindingId: string) {
    return this.control.workspace(
      scope.tenantId,
      scope.applicationId,
      (workspace) => {
        const binding = workspace.bindings.find(
          (item) => item.id === bindingId,
        );
        const version = workspace.versions.find(
          (item) => item.id === binding?.version_id,
        );
        if (
          workspace.app.tenant_id !== scope.tenantId ||
          workspace.app.id !== scope.applicationId ||
          workspace.app.status !== "active" ||
          applicationEnvironment(workspace.app) !== scope.environment ||
          !binding ||
          !version
        )
          throw new ControlRejected(404, "HYBRID_PUBLICATION_NOT_FOUND");
        return cloneJson({
          tenant_id: workspace.app.tenant_id,
          application_id: workspace.app.id,
          binding,
          version,
        });
      },
    );
  }
}
