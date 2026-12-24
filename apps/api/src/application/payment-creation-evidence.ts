import type {
  PaymentAmount,
  PaymentCreationEvidence,
  PaymentCreationEvidenceField,
  PaymentFeeMode,
  PaymentResponseIssue,
} from "@servinexa/contracts";
import type { PaymentRecord } from "./payment-service.js";
import {
  paymentDecimal,
  paymentFeesBalance,
  paymentMinor,
  paymentOpaque,
  paymentProviderDiagnostics,
  paymentResponse,
} from "./payments.js";

export class PaymentResponseRejected extends Error {
  constructor(readonly issues: PaymentResponseIssue[]) {
    super("Payment provider outcome unknown");
  }
}

export function paymentResponseIssues(
  response: Record<string, unknown>,
  input: PaymentAmount,
  reference: string,
  feeMode: PaymentFeeMode,
  creation: boolean,
  expectedId?: string,
): PaymentResponseIssue[] {
  const issues: PaymentResponseIssue[] = [];
  if (!paymentOpaque(response.id)) issues.push("TRANSACTION_ID_INVALID");
  else if (expectedId !== undefined && response.id !== expectedId)
    issues.push("TRANSACTION_ID_MISMATCH");
  if (response.thirdPartyReference !== reference)
    issues.push("REFERENCE_MISMATCH");
  if (response.currency !== input.currency) issues.push("CURRENCY_MISMATCH");
  if (response.feeMode !== feeMode || (input.fee_mode ?? "DEDUCT") !== feeMode)
    issues.push("FEE_MODE_MISMATCH");
  const minor = (
    value: unknown,
    invalid: PaymentResponseIssue,
    maximum: 18 | 19 = 18,
  ): string | null => {
    try {
      return paymentMinor(value, input.minor_unit_exponent, maximum);
    } catch {
      issues.push(invalid);
      return null;
    }
  };
  const amount = minor(response.amount, "AMOUNT_INVALID");
  if (amount !== null && amount !== input.amount_minor)
    issues.push("AMOUNT_MISMATCH");
  const debit = minor(
    response.amountDebited,
    "DEBIT_INVALID",
    feeMode === "ADD" ? 19 : 18,
  );
  const fee = minor(response.totalFee, "FEE_INVALID");
  const credit = minor(response.amountCredited, "CREDIT_INVALID");
  if (
    debit !== null &&
    fee !== null &&
    credit !== null &&
    !paymentFeesBalance(feeMode, input.amount_minor, debit, fee, credit)
  )
    issues.push("FEE_TOTAL_MISMATCH");
  if (
    (response.status !== undefined &&
      (typeof response.status !== "string" ||
        !["TS", "TF", "TP"].includes(response.status))) ||
    (!creation && response.status === undefined)
  )
    issues.push("STATUS_INVALID");
  return issues;
}

function sensitiveEcho(value: string | null, account: string): boolean {
  if (value === null) return false;
  const digits = account.replace(/^\+/, "");
  if (value.replace(/[^0-9]/g, "").includes(digits)) return true;
  try {
    return paymentMinor(value, 0, 19) === digits;
  } catch {
    return false;
  }
}

export function paymentCreationEvidence(
  record: PaymentRecord,
): PaymentCreationEvidence | undefined {
  if (record.view.mode !== "servinexa_makuta") return undefined;
  const diagnostics = paymentProviderDiagnostics(
    record.provider_diagnostics?.creation,
  ).filter((event) => event.stage !== "verify");
  const response = record.creation_response
    ? paymentResponse(record.creation_response)
    : undefined;
  if (!response && !diagnostics.length) return undefined;
  const recorded = diagnostics.findLast(
    (event) =>
      event.code === "PAYMENT_RESPONSE_REJECTED" &&
      (event.validation_issues?.length ?? 0) > 0,
  );
  const comparison: PaymentCreationEvidence["comparison"] = response
    ? {
        requested_amount: paymentDecimal(record.input),
        requested_currency: record.input.currency,
        requested_fee_mode: record.input.fee_mode ?? "DEDUCT",
        returned_amount: response.amount ?? null,
        returned_currency: response.currency ?? null,
        returned_fee_mode:
          response.feeMode === "ADD" || response.feeMode === "DEDUCT"
            ? response.feeMode
            : null,
        returned_fee: response.totalFee ?? null,
        returned_debit: response.amountDebited ?? null,
        returned_credit: response.amountCredited ?? null,
        returned_transaction_id: response.id ?? null,
        reference_matches:
          response.thirdPartyReference === record.view.provider_reference,
      }
    : null;
  if (comparison) {
    const fields: PaymentCreationEvidenceField[] = [
      "returned_amount",
      "returned_fee",
      "returned_debit",
      "returned_credit",
      "returned_transaction_id",
    ];
    const redacted = fields.filter((field) =>
      sensitiveEcho(comparison[field], record.input.account_number),
    );
    if (redacted.length) {
      for (const field of redacted) comparison[field] = null;
      comparison.redacted_fields = redacted;
    }
  }
  return {
    events: diagnostics.map((event) => ({
      stage: event.stage as "oauth" | "create",
      code: event.code,
      observed_at: event.observed_at,
      http_status: event.http_status,
    })),
    validation_basis: recorded ? "recorded" : response ? "reconstructed" : null,
    validation_issues:
      recorded?.validation_issues ??
      (response
        ? paymentResponseIssues(
            response,
            record.input,
            record.view.provider_reference,
            record.input.fee_mode ?? "DEDUCT",
            true,
          )
        : []),
    comparison,
  };
}
