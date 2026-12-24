import type { PoolClient } from "pg";
import type { ControlIdentity } from "@servinexa/contracts";
import type { CommercialMarketPolicyCatalog } from "../application/commercial-market-catalog.js";
import { ControlRejected } from "../application/control-policy.js";
import type { MetaWorkflowConnection } from "../config/meta-workflow.js";
import type { ProductionScopedAdmission } from "../application/production.js";
import { grantFor, ProductionGrantExpired } from "../application/production.js";
import type { ScopedProductionGrantService } from "../application/scoped-production-grants.js";
import { scopedBillingEntitlementReader } from "./billing-repository.js";
import type { PostgresProductionRepository } from "./production-repository.js";
import type { PostgresManagedMetaRegistry } from "./managed-meta-registry.js";
import { staticMetaExecutionProof } from "./static-meta-execution-proof.js";

export function scopedProductionAdmission(
  grants: ScopedProductionGrantService,
  legacy: PostgresProductionRepository,
  revalidate: (actor: ControlIdentity, client: PoolClient) => Promise<void>,
  managed?: PostgresManagedMetaRegistry,
  fixed?: {appSlot: string; connections: readonly MetaWorkflowConnection[]; catalog: CommercialMarketPolicyCatalog},
): ProductionScopedAdmission {
  return {
    guard: (publication, work, fence) => {
      const target = {
        tenant_id: publication.tenant_id, application_id: publication.application_id,
        binding_id: publication.binding.id, publication_id: publication.version.id,
      };
      return grants.guard(target, async (result, tx) => {
        const client = tx.authority as PoolClient;
        const staticFence = fence?.source === "static";
        const grant = result === "absent" ? undefined : await tx.grant(target);
        if (fence && result === "denied" && grant?.state === "active" &&
          grant.expires_at <= grants.clock())
          throw new ProductionGrantExpired();
        if (fence && !staticFence && (result === "absent" || !managed)) result = "denied";
        if (result === "allowed" &&
          grant?.fingerprint !== grantFor(publication).fingerprint)
          result = "denied";
        if (result !== "denied" && fence && staticFence) {
          if (managed && await managed.hasBinding({
            tenantId: target.tenant_id, applicationId: target.application_id,
            connectionId: fence.provider_connection_id,
          }, client)) result = "denied";
          const item = fixed?.connections.find((candidate) =>
            candidate.tenant_id === target.tenant_id && candidate.application_id === target.application_id &&
            candidate.binding_id === target.binding_id && candidate.version_id === target.publication_id &&
            candidate.provider_connection_id === fence.provider_connection_id);
          if (!item || item.provider_revision !== fence.provider_revision ||
            staticMetaExecutionProof(item, fixed!.catalog, grants.clock()).configuration_digest !== fence.configuration_digest)
            throw new ControlRejected(409, "META_WORKFLOW_EXECUTION_CHANGED");
          if (fence.pending_event_key) {
            const pending = await client.query(
              `SELECT 1 FROM servinexa_meta_workflow_queue
               WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4
                 AND event_key=$5 AND state='pending' FOR SHARE`,
              [fixed!.appSlot, target.tenant_id, target.application_id, fence.provider_connection_id, fence.pending_event_key],
            );
            if (pending.rowCount !== 1) throw new ControlRejected(409, "META_WORKFLOW_EXECUTION_CHANGED");
          }
        }
        if (result === "allowed" && fence && !staticFence) await managed!.assertExecutionScope(client, {
          tenantId: target.tenant_id, applicationId: target.application_id,
          connectionId: fence.provider_connection_id,
        }, fence, target);
        return work(result, {
          transaction: client,
          billing: scopedBillingEntitlementReader(client, target.tenant_id),
          revalidateActor: (actor) => revalidate(actor, client),
        }, (action) => legacy.withClient(client, target.tenant_id, action));
      });
    },
  };
}
