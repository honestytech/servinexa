"use client";

import type { JsonApi } from "@servinexa/api-client";
import type {
  BillingUsage,
  CommercialPlan,
  InvoiceAdjustment,
  InvoiceSnapshot,
  WorkspaceInvoice,
} from "@servinexa/contracts";
import { useLocale } from "../lib/i18n";
import { commercialAmount, commercialQuantity } from "../lib/commercial-format";
import {
  useBillingRecords,
  type CommercialRecordKind,
} from "../lib/use-billing-records";
import { Badge, Button, Card, Label, Select } from "./ui";
import styles from "./commercial.module.css";
import RuntimeAllowance from "./runtime-allowance";
import InvoiceSnapshotDetails from "./invoice-snapshot-details";
import SettlementDetails from "./settlement-details";

export default function BillingUsageView({
  api,
  tenant,
  id,
}: {
  api: JsonApi;
  tenant: string;
  /** Anchor for in-page section navigation (operator console). */
  id?: string;
}) {
  const { t, language, date } = useLocale();
  const { current, kind, offset, refresh, selectKind, previous, next } =
    useBillingRecords(api, tenant);
  const value = current?.value;
  const money = (amount: string, plan: CommercialPlan) =>
    commercialAmount(amount, plan.currency, plan.minor_unit_exponent, language);
  return (
    <Card
      as="section"
      id={id}
      className={`card ${styles.view}`}
      aria-label={t("Billing & usage")}
    >
      <div className="card-heading">
        <h2>{t("Billing & usage")}</h2>
        <Button className="secondary" onClick={refresh}>
          {t("Refresh billing")}
        </Button>
      </div>
      <p>
        {t(
          "Workspace subscription and Runtime usage. Individual AI credits are separate and do not pay these charges.",
        )}
      </p>
      <p>
        {t(
          "Read-only commercial records. Payment collection is not enabled. No payment details are requested here.",
        )}
      </p>
      {!current && <p role="status">{t("Loading billing records…")}</p>}
      {current?.error && (
        <p role="alert">
          {t(
            "Billing records are unavailable. Refresh to retry; no commercial changes were made.",
          )}
        </p>
      )}
      {value && !value.configured && (
        <p role="status">
          {t(
            "Commercial billing is not configured for this installation. No subscription price or usage balance is available.",
          )}
        </p>
      )}
      {value?.configured && (
        <>
          <h3>{t("Current subscription")}</h3>
          {!value.status?.entitlement && (
            <p>
              {t(
                "No workspace entitlement has been recorded. No plan or price is assumed.",
              )}
            </p>
          )}
          {value.status?.entitlement && (
            <>
              <Badge>
                {t(
                  value.status.entitlement.state === "active"
                    ? "Active entitlement"
                    : "Suspended entitlement",
                )}
              </Badge>
              <p>
                {t("Billing period")}:{" "}
                {date(value.status.entitlement.period.starts_at)} —{" "}
                {date(value.status.entitlement.period.ends_at)}
              </p>
              <p>
                {t(
                  value.status.production_allowed
                    ? "Commercial admission permitted; workspace verification and channel approvals still apply."
                    : "Commercial admission blocked. Existing admitted sessions are not a new purchase.",
                )}
              </p>
            </>
          )}
          {value.plan && (
            <dl className={styles.facts}>
              <div>
                <dt>{t("Subscription per period")}</dt>
                <dd>{money(value.plan.subscription_minor, value.plan)}</dd>
              </div>
              <div>
                <dt>{t("Included conversations per period")}</dt>
                <dd>
                  {commercialQuantity(
                    value.plan.included_usage_quantity,
                    language,
                  )}
                </dd>
              </div>
              <div>
                <dt>{t("Conversation overage rate")}</dt>
                <dd>
                  {money(value.plan.usage_unit_minor, value.plan)} {t("per")}{" "}
                  {commercialQuantity(value.plan.unit_divisor ?? "1", language)}{" "}
                  {t("conversations")}
                </dd>
              </div>
              <div>
                <dt>{t("Overage authorization")}</dt>
                <dd>
                  {t(
                    value.plan.overage_enabled
                      ? "Explicitly enabled"
                      : "Not enabled",
                  )}
                </dd>
              </div>
              <div>
                <dt>{t("Overage spend cap per period")}</dt>
                <dd>{money(value.plan.overage_spend_cap_minor, value.plan)}</dd>
              </div>
              <div>
                <dt>{t("Subscription payer")}</dt>
                <dd>
                  {t(
                    value.plan.subscription_owner === "sponsor"
                      ? "Contracted sponsor"
                      : "Customer",
                  )}
                </dd>
              </div>
              <div>
                <dt>{t("Runtime usage payer")}</dt>
                <dd>
                  {t(
                    value.plan.usage_owner === "sponsor"
                      ? "Contracted sponsor"
                      : "Customer",
                  )}
                </dd>
              </div>
              {value.plan.provider_fee_policy && (
                <div>
                  <dt>{t("Provider fees")}</dt>
                  <dd>
                    {t(
                      value.plan.provider_fee_policy === "customer_direct"
                        ? "Customer’s direct provider agreement"
                        : "Included in the subscription",
                    )}
                  </dd>
                </div>
              )}
              <div>
                <dt>{t("Commercial terms")}</dt>
                <dd>{value.plan.terms}</dd>
              </div>
              <div>
                <dt>{t("Tax terms")}</dt>
                <dd>{value.plan.tax_terms}</dd>
              </div>
            </dl>
          )}
          {value.plan?.rounding_policy === "period_half_up" && (
            <p>
              {t(
                "Conversation overage is rounded once per billing period to the nearest minor unit (half up).",
              )}
            </p>
          )}
          {value.status?.metering_enabled &&
            value.status.allowance &&
            value.plan && (
              <RuntimeAllowance
                allowance={value.status.allowance}
                plan={value.plan}
              />
            )}
          <Label htmlFor="commercial-record-kind">
            {t("Commercial record type")}
          </Label>
          <Select
            id="commercial-record-kind"
            value={kind}
            onChange={(event) =>
              selectKind(event.target.value as CommercialRecordKind)
            }
          >
            <option value="invoice">{t("Draft invoices")}</option>
            <option value="invoice_snapshot">
              {t("Assessed draft snapshots")}
            </option>
            <option value="usage">{t("Conversation usage")}</option>
            <option value="adjustment">{t("Invoice adjustments")}</option>
            <option value="invoice_issue">{t("Issued invoices")}</option>
            <option value="payment">{t("Recorded payments")}</option>
            <option value="payment_allocation">
              {t("Payment allocations")}
            </option>
            <option value="allocation_reversal">
              {t("Allocation reversals")}
            </option>
            <option value="credit_note">{t("Credit notes")}</option>
            <option value="payment_refund">{t("Recorded refunds")}</option>
            <option value="billing_reconciliation">
              {t("Historical reconciliations")}
            </option>
          </Select>
          <p>
            {t("Records are paginated, not a complete period usage total.")}
          </p>
          {!value.records.length && (
            <p role="status">{t("No commercial records on this page.")}</p>
          )}
          <ul className={styles.records}>
            {value.records.map((record) => {
              const invoice = record.data as WorkspaceInvoice;
              const usage = record.data as BillingUsage;
              const adjustment = record.data as InvoiceAdjustment;
              return (
                <li key={record.id}>
                  <p>{date(record.created_at)}</p>
                  <SettlementDetails
                    record={record}
                    balance={value.balances?.[record.id]}
                  />
                  {kind === "invoice_snapshot" && (
                    <InvoiceSnapshotDetails
                      snapshot={record.data as InvoiceSnapshot}
                      recordedBy={record.actor_id}
                      recordedAt={record.created_at}
                    />
                  )}
                  {kind === "invoice" && (
                    <>
                      <Badge>{t("Draft · not collected")}</Badge>
                      <p>{money(invoice.total_minor, invoice.plan)}</p>
                      <p>
                        {t("Billing period")}: {date(invoice.period.starts_at)}{" "}
                        — {date(invoice.period.ends_at)}
                      </p>
                      <p>
                        {t(
                          "Tax not calculated. Not a legal invoice or proof of payment.",
                        )}
                      </p>
                      <p>
                        {t("Conversations")}:{" "}
                        {commercialQuantity(invoice.usage.quantity, language)}
                      </p>
                      <p>
                        {t("Included conversations")}:{" "}
                        {commercialQuantity(
                          invoice.usage.included_quantity,
                          language,
                        )}
                      </p>
                      <p>
                        {t("Overage conversations")}:{" "}
                        {commercialQuantity(
                          invoice.usage.overage_quantity,
                          language,
                        )}
                      </p>
                    </>
                  )}
                  {kind === "usage" && (
                    <p>
                      {t("Conversations")}:{" "}
                      {commercialQuantity(usage.quantity, language)} ·{" "}
                      {date(usage.occurred_at)}
                    </p>
                  )}
                  {kind === "adjustment" && (
                    <p>
                      {t("Adjustment in invoice minor units")}:{" "}
                      {commercialQuantity(
                        adjustment.amount_minor.replace(/^-/, ""),
                        language,
                      )}
                      {adjustment.amount_minor.startsWith("-")
                        ? ` (${t("Credit")})`
                        : ""}
                    </p>
                  )}
                  <details>
                    <summary>{t("Technical details")}</summary>
                    <p>
                      {t("Record ID")}: {record.id}
                    </p>
                    {kind === "usage" && (
                      <p>
                        {t("Period ID")}: {usage.period_id}
                      </p>
                    )}
                    {kind === "adjustment" && (
                      <p>
                        {t("Invoice ID")}: {adjustment.invoice_id}
                      </p>
                    )}
                  </details>
                </li>
              );
            })}
          </ul>
          <div className="button-row">
            <Button
              className="secondary"
              disabled={offset === 0}
              onClick={previous}
            >
              {t("Previous page")}
            </Button>
            <Button
              className="secondary"
              disabled={value.records.length < 10}
              onClick={next}
            >
              {t("Next page")}
            </Button>
          </div>
        </>
      )}
    </Card>
  );
}
