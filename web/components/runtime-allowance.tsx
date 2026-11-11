"use client";

import type { BillingAllowance, CommercialPlan } from "@servinexa/contracts";
import { commercialAmount, commercialQuantity } from "../lib/commercial-format";
import { useLocale } from "../lib/i18n";
import styles from "./commercial.module.css";

export default function RuntimeAllowance({
  allowance, plan,
}: { allowance: BillingAllowance; plan: CommercialPlan }) {
  const { t, language } = useLocale();
  const quantity = (value: string) => commercialQuantity(value, language);
  const money = (value: string) => commercialAmount(value, plan.currency, plan.minor_unit_exponent, language);
  const facts: [string, string][] = [
    ["Recorded conversations this period", quantity(allowance.quantity)],
    ["Automatically metered conversations", quantity(allowance.managed_quantity)],
    ["Included conversations remaining", quantity(allowance.included_remaining)],
    ["Estimated conversation overage", money(allowance.estimated_overage_minor)],
    ["Remaining overage budget", money(allowance.remaining_spend_minor)],
  ];
  return (
    <section aria-label={t("Current period Runtime usage")}>
      <h3>{t("Current period Runtime usage")}</h3>
      <dl className={styles.facts}>
        {facts.map(([label, value]) => <div key={label}><dt>{t(label)}</dt><dd>{value}</dd></div>)}
      </dl>
      {allowance.blocker && <p role="status">{t(
        allowance.blocker === "BILLING_ALLOWANCE_EXHAUSTED"
          ? "Included conversations exhausted. New conversations require approved overage."
          : "Overage spending limit reached. New conversations are blocked.",
      )}</p>}
      <p>{t("Usage estimates exclude subscription and taxes. Financial records remain subject to review.")}</p>
    </section>
  );
}
