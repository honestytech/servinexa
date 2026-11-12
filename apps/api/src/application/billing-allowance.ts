import type {
  BillingAllowance,
  BillingUsageTotals,
  CommercialPlan,
} from "@servinexa/contracts";

export function roundedUsageMinor(rate: string, quantity: bigint, divisor: string) {
  const denominator = BigInt(divisor);
  return (2n * BigInt(rate) * quantity + denominator) / (2n * denominator);
}

export function billingAllowance(
  plan: CommercialPlan,
  totals: BillingUsageTotals,
): BillingAllowance {
  const quantity = BigInt(totals.quantity) + BigInt(totals.reserved_quantity ?? "0");
  const included = BigInt(plan.included_usage_quantity);
  const overage = quantity > included ? quantity - included : 0n;
  const price = (value: bigint) =>
    roundedUsageMinor(plan.usage_unit_minor, value, plan.unit_divisor ?? "1");
  const spent = price(overage) + BigInt(totals.positive_adjustments_minor);
  const cap = BigInt(plan.overage_spend_cap_minor);
  const nextOverage = quantity + 1n > included ? quantity + 1n - included : 0n;
  const blocker = nextOverage === 0n
    ? null
    : !plan.overage_enabled
      ? "BILLING_ALLOWANCE_EXHAUSTED"
      : price(nextOverage) + BigInt(totals.positive_adjustments_minor) > cap
        ? "BILLING_SPEND_CAP_REACHED"
        : null;
  return {
    ...totals,
    included_remaining: (quantity < included ? included - quantity : 0n).toString(),
    overage_quantity: overage.toString(),
    estimated_overage_minor: price(overage).toString(),
    remaining_spend_minor: (spent < cap ? cap - spent : 0n).toString(),
    blocker,
  };
}
