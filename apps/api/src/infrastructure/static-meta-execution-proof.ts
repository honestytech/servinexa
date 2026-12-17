import { digest } from "@servinexa/contracts";
import type { CommercialMarketPolicyCatalog } from "../application/commercial-market-catalog.js";
import { ControlRejected } from "../application/control-policy.js";
import type { ProductionExecutionFence } from "../application/production.js";
import type { MetaWorkflowConnection } from "../config/meta-workflow.js";

export function staticMetaExecutionProof(
  item: MetaWorkflowConnection, catalog: CommercialMarketPolicyCatalog | undefined, now: number,
): ProductionExecutionFence {
  if (now < item.approved_at || now >= item.expires_at)
    throw new ControlRejected(403, "META_WORKFLOW_APPROVAL_EXPIRED");
  if (!catalog) throw new ControlRejected(503, "COMMERCIAL_POLICY_UNCONFIGURED");
  const approval = catalog.assertEligible({
    tenant_id: item.tenant_id, application_id: item.application_id, environment: "production",
  }, item.market_id, item.eligibility, now);
  if (!approval.approval_identity) throw new ControlRejected(503, "COMMERCIAL_POLICY_UNCONFIGURED");
  return {
    source: "static",
    provider_connection_id: item.provider_connection_id,
    provider_revision: item.provider_revision,
    configuration_digest: digest({configuration: item, approval_identity: approval.approval_identity}),
  };
}
