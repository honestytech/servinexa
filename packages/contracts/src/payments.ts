export const MAKUTA_UAT_CALLBACK_PATH = "/api/v1/webhooks/payments/makuta/uat";
export const MAKUTA_UAT_RETURN_PATH = "/payments/makuta/uat/return";

export interface PaymentReceipt {
  charge_id: string;
  provider: string;
  account_reference: string;
  provider_payment_id: string;
  currency: string;
  amount_minor: string;
}

export interface PaymentReceiptAcknowledgment extends PaymentReceipt {
  id: string;
  status: "applied" | "needs_review";
  applied_amount_minor: string;
  review_reason: string | null;
  recorded_at: string;
  recorded_by: string;
}

export function isPaymentReceiptReference(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$(?![\s\S])/i.test(
      value,
    )
  );
}

export type PaymentFeeMode = "DEDUCT" | "ADD";
export interface PaymentAmount {
  amount_minor: string;
  currency: string;
  minor_unit_exponent: number;
  fee_mode?: PaymentFeeMode;
}
export interface CreatePayment extends PaymentAmount {
  request_id: string;
  retry_of?: string;
  business_reference: string;
  operator: string;
  account_number: string;
  reason: string;
  email?: string;
  confirmProviderCalls: true;
}
export function isMakutaPaymentReason(value: unknown): value is string {
  return (
    typeof value === "string" && /^[A-Za-z0-9]{1,160}$(?![\s\S])/.test(value)
  );
}
export function isPaymentPhoneNumber(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    !/^\+?[1-9][0-9]{7,14}$(?![\s\S])/.test(value)
  )
    return false;
  const digits = value.replace(/^\+/, "");
  if (digits.length < 13) return true;
  // A leading "+" must not let ambiguous card-like input bypass the no-PAN boundary.
  let checksum = 0;
  for (
    let index = digits.length - 1, double = false;
    index >= 0;
    index--, double = !double
  ) {
    let digit = Number(digits[index]);
    if (double) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    checksum += digit;
  }
  return checksum % 10 !== 0;
}
export type PaymentState =
  "unknown" | "not_sent" | "pending" | "paid" | "failed";
export const PAYMENT_RESPONSE_ISSUES = [
  "TRANSACTION_ID_INVALID",
  "TRANSACTION_ID_MISMATCH",
  "REFERENCE_MISMATCH",
  "CURRENCY_MISMATCH",
  "FEE_MODE_MISMATCH",
  "AMOUNT_INVALID",
  "AMOUNT_MISMATCH",
  "DEBIT_INVALID",
  "FEE_INVALID",
  "CREDIT_INVALID",
  "FEE_TOTAL_MISMATCH",
  "STATUS_INVALID",
  "CHECKOUT_URL_REJECTED",
] as const;
export type PaymentResponseIssue = (typeof PAYMENT_RESPONSE_ISSUES)[number];
export type PaymentDiagnosticCode =
  | "REQUEST_ATTEMPTED"
  | "HTTP_RESPONSE_RECEIVED"
  | "TRANSPORT_FAILED"
  | "TIMEOUT"
  | "HTTP_STATUS_REJECTED"
  | "RESPONSE_FORMAT_REJECTED"
  | "OAUTH_RESPONSE_REJECTED"
  | "PAYMENT_RESPONSE_REJECTED";
export type PaymentCreationEvidenceField =
  | "returned_amount"
  | "returned_fee"
  | "returned_debit"
  | "returned_credit"
  | "returned_transaction_id";
export interface PaymentCreationEvidence {
  events: {
    stage: "oauth" | "create";
    code: PaymentDiagnosticCode;
    observed_at: number;
    http_status: number | null;
  }[];
  validation_basis: "recorded" | "reconstructed" | null;
  validation_issues: PaymentResponseIssue[];
  comparison: {
    requested_amount: string;
    requested_currency: string;
    requested_fee_mode: PaymentFeeMode;
    returned_amount: string | null;
    returned_currency: string | null;
    returned_fee_mode: PaymentFeeMode | null;
    returned_fee: string | null;
    returned_debit: string | null;
    returned_credit: string | null;
    returned_transaction_id: string | null;
    redacted_fields?: PaymentCreationEvidenceField[];
    reference_matches: boolean;
  } | null;
}
export interface PaymentView extends PaymentAmount {
  creation_evidence?: PaymentCreationEvidence;
  result_source?: "unsigned_callback" | "provider_verification";
  id: string;
  request_id?: string;
  mode: "servinexa_makuta" | "merchant_api";
  connection_id: string;
  business_reference: string;
  provider_reference: string;
  provider_transaction_id: string | null;
  operator: string;
  state: PaymentState;
  retry_eligible?: boolean;
  checkout_url: string | null;
  created_at: number;
  checked_at: number | null;
  callback_received: boolean;
}
export interface PaymentConnectionView {
  receipt_reference_required?: true;
  id: string;
  name: string;
  environment: "uat";
  mode: "servinexa_makuta" | "merchant_api";
  create_timeout_seconds?: number;
  operators: string[];
  currencies: { code: string; minor_unit_exponent: number }[];
  fee_mode?: PaymentFeeMode;
  approved_at?: number;
  expires_at: number;
}
export interface PaymentStatus {
  enabled: boolean;
  connections: PaymentConnectionView[];
}
export interface PaymentPage {
  items: PaymentView[];
  total: number;
  next_cursor: string | null;
}
export interface VerifyPayment {
  confirmProviderCalls: true;
  request_id: string;
  provider_transaction_id?: string;
}
