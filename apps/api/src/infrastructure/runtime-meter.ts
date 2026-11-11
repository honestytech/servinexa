import type { PoolClient } from "pg";
import type { ManagedConversation } from "@servinexa/contracts";
import { RuntimeConversationMeter } from "../application/runtime-meter.js";
import type { PostgresBillingRepository } from "./billing-repository.js";
import { ControlRejected } from "../application/control-policy.js";

export type MeterConversation = (client: PoolClient, source: ManagedConversation) => Promise<void>;

export function managedConversationMeter(
  repository: PostgresBillingRepository,
  clock: () => number,
): MeterConversation {
  const meter = new RuntimeConversationMeter(clock);
  return async (client, source) => {
    await repository.withClient(client, source.tenant_id, async (tx) => {
      const publication = await client.query(
        `SELECT b.id FROM connect_bindings b
         JOIN studio_applications a ON a.id=b.application_id
         WHERE b.id=$1 AND a.tenant_id=$2 AND a.id=$3 AND b.version_id=$4
           AND coalesce(a.document::jsonb->>'environment','production')='production'
           AND a.document::jsonb->>'status'='active'
           AND b.document::jsonb->>'execution_mode'='production'
           AND b.document::jsonb->>'channel'=$5
           AND b.document::jsonb->>'enabled'='true'`,
        [source.binding_id, source.tenant_id, source.application_id, source.version_id, source.channel],
      );
      if (!publication.rowCount)
        throw new ControlRejected(409, "PRODUCTION_EXECUTION_DENIED");
      if (!tx.usageTotals)
        throw new ControlRejected(503, "BILLING_CONFIGURATION_INVALID");
      await meter.admit({
        ...tx, tenant_id: source.tenant_id, usageTotals: tx.usageTotals,
      }, source);
    });
  };
}
