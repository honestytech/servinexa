import type { PoolClient } from "pg";
import type { ControlIdentity } from "@servinexa/contracts";
import type { ProductionScopedAdmission } from "../application/production.js";
import { grantFor } from "../application/production.js";
import type { ScopedProductionGrantService } from "../application/scoped-production-grants.js";
import { scopedBillingEntitlementReader } from "./billing-repository.js";
import type { PostgresProductionRepository } from "./production-repository.js";
import type { PostgresManagedMetaRegistry } from "./managed-meta-registry.js";

export function scopedProductionAdmission(
  grants: ScopedProductionGrantService,
  legacy: PostgresProductionRepository,
  revalidate: (actor: ControlIdentity, client: PoolClient) => Promise<void>,
  managed?: PostgresManagedMetaRegistry,
): ProductionScopedAdmission {
  return {
    guard: (publication, work, fence) => {
      const target = {
        tenant_id: publication.tenant_id, application_id: publication.application_id,
        binding_id: publication.binding.id, publication_id: publication.version.id,
      };
      return grants.guard(target, async (result, tx) => {
        const client = tx.authority as PoolClient;
        if (fence && (result === "absent" || !managed)) result = "denied";
        if (result === "allowed" &&
          (await tx.grant(target))?.fingerprint !== grantFor(publication).fingerprint)
          result = "denied";
        if (result === "allowed" && fence) await managed!.assertExecutionScope(client, {
          tenantId: target.tenant_id, applicationId: target.application_id,
          connectionId: fence.provider_connection_id,
        }, fence, target);
        return work(result, {
          billing: scopedBillingEntitlementReader(client, target.tenant_id),
          revalidateActor: (actor) => revalidate(actor, client),
        }, (action) => legacy.withClient(client, target.tenant_id, action));
      });
    },
  };
}
