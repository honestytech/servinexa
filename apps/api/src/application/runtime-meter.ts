import {
  canonicalJson,
  type BillingRecord,
  type BillingUsage,
  type BillingUsageTotals,
  type CommercialPlan,
  type ManagedConversation,
} from "@servinexa/contracts";
import type { BillingTransaction } from "./billing.js";
import { billingAllowance } from "./billing-allowance.js";
import { ControlRejected } from "./control-policy.js";

export interface RuntimeMeterTransaction extends Pick<
  BillingTransaction, "get" | "latestEntitlement" | "append"
> {
  readonly tenant_id: string;
  usageTotals(period: string): Promise<BillingUsageTotals>;
}

export class RuntimeConversationMeter {
  constructor(private readonly clock: () => number) {}

  async admit(tx: RuntimeMeterTransaction, source: ManagedConversation) {
    if (source.tenant_id !== tx.tenant_id)
      throw new ControlRejected(403, "FORBIDDEN");
    const id = `runtime.${source.surface}.${source.channel}.${source.conversation_id}`;
    if (id.length > 128 || !/^[A-Za-z0-9_.:-]+$/.test(id))
      throw new ControlRejected(422, "INVALID_BILLING_INPUT");
    const existing = await tx.get<BillingUsage>("usage", id);
    if (existing) {
      if (canonicalJson(existing.data.source) !== canonicalJson(source))
        throw new ControlRejected(409, "BILLING_IDEMPOTENCY_CONFLICT");
      // A purged session must not turn its durable usage receipt into a free restart.
      throw new ControlRejected(410, "CONVERSATION_EXPIRED");
    }
    const now = this.clock();
    const entitlement = await tx.latestEntitlement();
    if (!entitlement) throw new ControlRejected(403, "BILLING_ENTITLEMENT_REQUIRED");
    if (entitlement.state !== "active") throw new ControlRejected(403, "BILLING_SUSPENDED");
    if (now < entitlement.period.starts_at || now >= entitlement.period.ends_at)
      throw new ControlRejected(403, "BILLING_PERIOD_INACTIVE");
    const plan = (await tx.get<CommercialPlan>("plan", entitlement.period.plan_id))?.data;
    if (!plan) throw new ControlRejected(503, "BILLING_CONFIGURATION_INVALID");
    const allowance = billingAllowance(plan, await tx.usageTotals(entitlement.period.id));
    if (allowance.blocker) throw new ControlRejected(429, allowance.blocker);
    const usage: BillingUsage = {
      id,
      period_id: entitlement.period.id,
      metric: "conversation",
      quantity: "1",
      occurred_at: now,
      source: { ...source },
    };
    const record: BillingRecord<BillingUsage> = {
      kind: "usage", id, tenant_id: source.tenant_id,
      actor_id: "runtime.managed", created_at: now,
      request: usage, data: usage,
    };
    await tx.append(record);
    return record;
  }
}
