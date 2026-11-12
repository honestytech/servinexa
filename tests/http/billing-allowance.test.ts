import { describe, expect, it } from "vitest";
import type { CommercialPlan } from "@servinexa/contracts";
import { billingAllowance } from "../../apps/api/src/application/billing-allowance.js";

const plan: CommercialPlan = {
  id: "synthetic",
  version: "1",
  currency: "CDF",
  minor_unit_exponent: 2,
  subscription_minor: "0",
  included_usage_quantity: "2",
  usage_unit_minor: "1",
  unit_divisor: "3",
  usage_metric: "conversation",
  overage_enabled: true,
  overage_approval_ref: "synthetic-approval",
  overage_spend_cap_minor: "1",
  subscription_owner: "customer",
  usage_owner: "customer",
  terms: "Synthetic only",
  tax_terms: "Synthetic only",
};
const totals = (quantity: string, corrections = "0") => ({
  quantity,
  managed_quantity: quantity,
  positive_adjustments_minor: corrections,
});
describe("next-conversation allowance policy", () => {
  it("holds offline units against every managed admission without reporting them as billed usage", () => {
    expect(
      billingAllowance(
        { ...plan, overage_enabled: false },
        { ...totals("0"), reserved_quantity: "2" },
      ),
    ).toMatchObject({
      quantity: "0",
      managed_quantity: "0",
      reserved_quantity: "2",
      included_remaining: "0",
      blocker: "BILLING_ALLOWANCE_EXHAUSTED",
    });
    expect(
      billingAllowance(plan, { ...totals("0"), reserved_quantity: "6" })
        .blocker,
    ).toBe("BILLING_SPEND_CAP_REACHED");
    expect(
      billingAllowance(plan, { ...totals("2"), reserved_quantity: "4" })
        .blocker,
    ).toBe("BILLING_SPEND_CAP_REACHED");
  });
  it("admits the last included unit and requires explicit overage authorization afterwards", () => {
    expect(
      billingAllowance({ ...plan, overage_enabled: false }, totals("1")),
    ).toMatchObject({ included_remaining: "1", blocker: null });
    expect(
      billingAllowance({ ...plan, overage_enabled: false }, totals("2"))
        .blocker,
    ).toBe("BILLING_ALLOWANCE_EXHAUSTED");
  });
  it("checks rounded cumulative cost, including sub-minor-unit usage at the exact cap boundary", () => {
    expect(billingAllowance(plan, totals("5"))).toMatchObject({
      overage_quantity: "3",
      estimated_overage_minor: "1",
      remaining_spend_minor: "0",
      blocker: null,
    });
    expect(billingAllowance(plan, totals("6")).blocker).toBe(
      "BILLING_SPEND_CAP_REACHED",
    );
    expect(billingAllowance(plan, totals("3", "1")).blocker).toBe(
      "BILLING_SPEND_CAP_REACHED",
    );
  });
  it("retains exact quantities and money above the IEEE-754 integer boundary", () => {
    expect(
      billingAllowance(
        {
          ...plan,
          included_usage_quantity: "0",
          usage_unit_minor: "9007199254740993",
          unit_divisor: "1",
          overage_spend_cap_minor: "18014398509481986",
        },
        totals("1"),
      ),
    ).toMatchObject({
      estimated_overage_minor: "9007199254740993",
      remaining_spend_minor: "9007199254740993",
      blocker: null,
    });
  });
});
