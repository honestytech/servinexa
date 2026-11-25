"use client";

import type {
  BillingRecord,
  IssuedInvoice,
  ManualPayment,
  InvoiceBalance,
  PaymentBalance,
  PaymentAllocation,
  AllocationReversal,
  InvoiceCreditNote,
  PaymentRefund,
  BillingReconciliation,
} from "@servinexa/contracts";
import { useLocale } from "../lib/i18n";
import { commercialAmount } from "../lib/commercial-format";

export function SettlementBalance({
  balance,
}: {
  balance: InvoiceBalance | PaymentBalance;
}) {
  const { language } = useLocale();
  const l = (en: string, fr: string) => (language === "fr" ? fr : en);
  const money = (value: string) =>
    commercialAmount(
      value,
      balance.currency,
      balance.minor_unit_exponent,
      language,
    );
  return (
    <dl>
      {"issue_id" in balance ? (
        <>
          <dt>{l("Current outstanding balance", "Solde restant actuel")}</dt>
          <dd>{money(balance.outstanding_minor)}</dd>
          <dt>{l("Approved credits", "Avoirs approuvés")}</dt>
          <dd>{money(balance.credits_minor)}</dd>
          <dt>
            {l("Overpayment / credit balance", "Trop-perçu / solde créditeur")}
          </dt>
          <dd>{money(balance.overpayment_minor)}</dd>
          {balance.overdue && (
            <>
              <dt>{l("Due date", "Échéance")}</dt>
              <dd>{l("Overdue", "En retard")}</dd>
            </>
          )}
        </>
      ) : (
        <>
          <dt>
            {l("Unallocated funds available", "Fonds non affectés disponibles")}
          </dt>
          <dd>{money(balance.available_minor)}</dd>
          <dt>{l("Recorded refunds", "Remboursements enregistrés")}</dt>
          <dd>{money(balance.refunded_minor)}</dd>
        </>
      )}
      <dt>{l("Net allocated payments", "Paiements affectés nets")}</dt>
      <dd>{money(balance.allocated_minor)}</dd>
    </dl>
  );
}

export default function SettlementDetails({
  record,
  balance,
}: {
  record: BillingRecord;
  balance?: InvoiceBalance | PaymentBalance;
}) {
  const { language, date } = useLocale();
  const l = (en: string, fr: string) => (language === "fr" ? fr : en);
  let detail;
  if (record.kind === "invoice_issue") {
    const issue = record.data as IssuedInvoice;
    const snapshot = issue.snapshot.data;
    detail = (
      <>
        <p>
          {l("Issued invoice", "Facture émise")}: {issue.legal_number}
        </p>
        <p>
          {commercialAmount(
            snapshot.total_minor,
            snapshot.currency,
            snapshot.minor_unit_exponent,
            language,
          )}
        </p>
        <p>
          {l("Due date", "Échéance")}: {date(issue.due_at)}
        </p>
        <p>
          {l("Issuer approval", "Approbation de l’émetteur")}:{" "}
          {issue.approval_ref}
        </p>
      </>
    );
  } else if (record.kind === "payment") {
    const payment = record.data as ManualPayment;
    detail = (
      <>
        <p>
          {l("Recorded incoming payment", "Paiement reçu enregistré")}:{" "}
          {payment.reference}
        </p>
        <p>
          {commercialAmount(
            payment.amount_minor,
            payment.currency,
            payment.minor_unit_exponent,
            language,
          )}{" "}
          · {date(payment.received_at)}
        </p>
      </>
    );
  } else if (record.kind === "payment_allocation") {
    const allocation = record.data as PaymentAllocation;
    detail = (
      <p>
        {l("Payment allocation", "Affectation de paiement")}:{" "}
        {allocation.payment_id} → {allocation.issue_id} ·{" "}
        {l("Minor units", "Unités mineures")}: {allocation.amount_minor}
      </p>
    );
  } else if (record.kind === "allocation_reversal") {
    const reversal = record.data as AllocationReversal;
    detail = (
      <p>
        {l("Reversed allocation", "Affectation annulée")}:{" "}
        {reversal.allocation_id} · {reversal.reason}
      </p>
    );
  } else if (record.kind === "credit_note") {
    const credit = record.data as InvoiceCreditNote;
    detail = (
      <p>
        {l("Approved credit note", "Avoir approuvé")}: {credit.legal_number} ·{" "}
        {credit.issue_id} · {l("Minor units", "Unités mineures")}:{" "}
        {credit.amount_minor} · {credit.reason}
      </p>
    );
  } else if (record.kind === "payment_refund") {
    const refund = record.data as PaymentRefund;
    detail = (
      <p>
        {l("Recorded external refund", "Remboursement externe enregistré")}:{" "}
        {refund.reference} · {refund.payment_id} ·{" "}
        {l("Minor units", "Unités mineures")}: {refund.amount_minor} ·{" "}
        {date(refund.refunded_at)}
      </p>
    );
  } else if (record.kind === "billing_reconciliation") {
    const review = record.data as BillingReconciliation;
    detail = (
      <>
        <p>
          {l("Historical reconciliation", "Rapprochement historique")}:{" "}
          {review.status === "matched"
            ? l("Matched", "Rapproché")
            : l("Open", "Ouvert")}
        </p>
        <p>
          {l(
            "This is a historical review, not the current balance. Refresh issued invoices for current balances.",
            "Ceci est une revue historique, pas le solde actuel. Actualisez les factures émises pour consulter les soldes actuels.",
          )}
        </p>
        <p>
          {l("Evidence reference", "Référence de preuve")}:{" "}
          {review.evidence_ref}
        </p>
      </>
    );
  }
  return (
    <>
      {detail}
      {balance && <SettlementBalance balance={balance} />}
    </>
  );
}
