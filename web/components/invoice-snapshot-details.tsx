"use client";

import type {
  BillingRecord,
  InvoiceBasis,
  InvoiceIdentity,
  InvoiceSnapshot,
} from "@servinexa/contracts";
import { useLocale } from "../lib/i18n";
import { commercialAmount } from "../lib/commercial-format";
import { Badge } from "./ui";
import TechnicalDetails from "./technical-details";
import styles from "./commercial.module.css";

function Identity({ value, label }: { value: InvoiceIdentity; label: string }) {
  const { t } = useLocale();
  return (
    <section aria-label={label}>
      <h4>{label}</h4>
      <p>{value.legal_name}</p>
      <p>{value.billing_address}</p>
      <p>
        {t("Billing jurisdiction")}: {value.jurisdiction}
      </p>
      {value.tax_identifiers.map((item, index) => (
        <p key={index}>
          {item.scheme}: {item.value}
        </p>
      ))}
      {!value.tax_identifiers.length && (
        <p>{t("No tax identifier supplied; no registration claim.")}</p>
      )}
      <TechnicalDetails
        id={value.version_ref}
        label={t("Identity version reference")}
        name={value.legal_name}
      />
    </section>
  );
}

export function InvoiceBasisDetails({
  record,
}: {
  record: BillingRecord<InvoiceBasis>;
}) {
  const { t, date } = useLocale();
  const basis = record.data;
  return (
    <div className={styles.snapshot}>
      <dl className={styles.facts}>
        {[
          [
            "Invoice currency / minor-unit exponent",
            `${basis.currency} / ${basis.minor_unit_exponent}`,
          ],
          ["Finance approval reference", basis.approval_ref],
          ["Payment terms", basis.payment_terms],
          [
            "FX ratio (invoice major units per source major unit)",
            `${basis.fx.numerator} / ${basis.fx.denominator}`,
          ],
          ["FX source reference", basis.fx.source_ref],
          ["FX effective time", date(basis.fx.effective_at)],
          ["Recorded tax treatment", basis.tax.treatment],
          ["Tax assessment reference", basis.tax.decision_ref],
          ["Tax assessment time", date(basis.tax.assessed_at)],
          [
            "Tax ratio (tax-exclusive)",
            `${basis.tax.numerator} / ${basis.tax.denominator}`,
          ],
          ["Basis recorded by", record.actor_id],
          ["Basis recorded at", date(record.created_at)],
        ].map(([label, value]) => (
          <div key={label}>
            <dt>{t(label!)}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <div className={styles.facts}>
        <Identity value={basis.seller} label={t("Approved seller identity")} />
        <Identity
          value={basis.buyer}
          label={t("Approved buyer / payer identity")}
        />
      </div>
      <TechnicalDetails
        id={record.id}
        label={t("Basis ID")}
        name={t("Approved basis for this period and payer")}
      />
    </div>
  );
}

export default function InvoiceSnapshotDetails({
  snapshot,
  recordedBy,
  recordedAt,
}: {
  snapshot: InvoiceSnapshot;
  recordedBy?: string;
  recordedAt?: number;
}) {
  const { t, language, date } = useLocale();
  const source = snapshot.invoice.data;
  const money = (value: string) =>
    commercialAmount(
      value,
      snapshot.currency,
      snapshot.minor_unit_exponent,
      language,
    );
  const original = (value: string) =>
    commercialAmount(
      value,
      source.plan.currency,
      source.plan.minor_unit_exponent,
      language,
    );
  return (
    <section
      className={styles.snapshot}
      aria-label={t("Assessed draft snapshot")}
    >
      <Badge>{t("Assessed draft · not issued · not collected")}</Badge>
      <p>
        {t(
          "Recorded external assessment only. No statutory invoice, payment or legal approval is created.",
        )}
      </p>
      {recordedBy && (
        <p>
          {t("Snapshot recorded by")}: {recordedBy}
        </p>
      )}
      {recordedAt !== undefined && (
        <p>
          {t("Snapshot recorded at")}: {date(recordedAt)}
        </p>
      )}
      <dl className={styles.facts}>
        {[
          ["Invoice subtotal", money(snapshot.subtotal_minor)],
          ["Assessed tax", money(snapshot.tax_minor)],
          ["Assessed draft total", money(snapshot.total_minor)],
          ["Original draft subtotal", original(source.total_minor)],
          ["As-of source adjustments", original(snapshot.adjustments_minor)],
          [
            "Adjusted source subtotal",
            original(snapshot.source_subtotal_minor),
          ],
          [
            "Source currency / minor-unit exponent",
            `${source.plan.currency} / ${source.plan.minor_unit_exponent}`,
          ],
          [
            "Billing period",
            `${date(source.period.starts_at)} — ${date(source.period.ends_at)}`,
          ],
          [
            "Invoice payer",
            t(source.payer === "sponsor" ? "Contracted sponsor" : "Customer"),
          ],
        ].map(([label, value]) => (
          <div key={label}>
            <dt>{t(label!)}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <p>
        {t(
          "Round the converted subtotal half up to invoice minor units, then calculate and round the assessed tax half up. Source usage lines remain in source currency.",
        )}
      </p>
      <InvoiceBasisDetails record={snapshot.basis} />
      <TechnicalDetails
        id={snapshot.id}
        label={t("Snapshot ID")}
        name={t("Assessed draft snapshot")}
      />
      <TechnicalDetails
        id={snapshot.invoice.id}
        label={t("Source draft ID")}
        name={t("Assessed draft snapshot")}
      />
      <details>
        <summary>{t("Exact immutable snapshot (JSON)")}</summary>
        <pre className={styles.exact}>{JSON.stringify(snapshot, null, 2)}</pre>
      </details>
    </section>
  );
}
