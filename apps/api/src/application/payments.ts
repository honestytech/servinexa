import {
  PAYMENT_RESPONSE_ISSUES,
  isPaymentPhoneNumber,
  type CreatePayment,
  type PaymentAmount,
  type PaymentFeeMode,
  type PaymentState,
  type PaymentDiagnosticCode,
  type PaymentResponseIssue,
} from "@servinexa/contracts";
import { ControlRejected } from "./control-policy.js";

export const paymentId = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{32}$(?![\s\S])/.test(value);
export const paymentText = (value: unknown, maximum = 128): value is string =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= maximum &&
  value.isWellFormed() &&
  !Array.from(value).some(
    (c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127,
  );
export const paymentOpaque = (value: unknown): value is string =>
  paymentText(value) && /^[A-Za-z0-9][A-Za-z0-9_.:-]*$(?![\s\S])/.test(value);
export function paymentInput(source: unknown): CreatePayment {
  if (!source || typeof source !== "object" || Array.isArray(source))
    throw new ControlRejected(422, "PAYMENT_INPUT_INVALID");
  const input = source as CreatePayment;
  const keys = [
    "request_id",
    "business_reference",
    "operator",
    "account_number",
    "reason",
    "amount_minor",
    "currency",
    "minor_unit_exponent",
    "confirmProviderCalls",
    ...(input.retry_of === undefined ? [] : ["retry_of"]),
    ...(input.email === undefined ? [] : ["email"]),
    ...(input.fee_mode === undefined ? [] : ["fee_mode"]),
  ];
  if (
    Object.keys(input).sort().join(",") !== keys.sort().join(",") ||
    input.confirmProviderCalls !== true ||
    !paymentId(input.request_id) ||
    (input.retry_of !== undefined && !paymentId(input.retry_of)) ||
    !paymentOpaque(input.business_reference) ||
    !paymentOpaque(input.operator) ||
    !isPaymentPhoneNumber(input.account_number) ||
    !paymentText(input.reason, 160) ||
    typeof input.amount_minor !== "string" ||
    !/^[1-9][0-9]{0,17}$(?![\s\S])/.test(input.amount_minor) ||
    !/^[A-Z]{3}$(?![\s\S])/.test(input.currency) ||
    !Number.isInteger(input.minor_unit_exponent) ||
    input.minor_unit_exponent < 0 ||
    input.minor_unit_exponent > 6 ||
    (input.fee_mode !== undefined &&
      !["DEDUCT", "ADD"].includes(input.fee_mode)) ||
    (input.email !== undefined &&
      (!paymentText(input.email, 254) ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$(?![\s\S])/.test(input.email)))
  )
    throw new ControlRejected(422, "PAYMENT_INPUT_INVALID");
  const normalized = structuredClone(input);
  // Keep legacy request digests unchanged for the default policy.
  if (normalized.fee_mode === "DEDUCT") delete normalized.fee_mode;
  return normalized;
}
export function paymentDecimal(amount: PaymentAmount): string {
  const digits = amount.amount_minor.padStart(
    amount.minor_unit_exponent + 1,
    "0",
  );
  return amount.minor_unit_exponent
    ? digits.slice(0, -amount.minor_unit_exponent) +
        "." +
        digits.slice(-amount.minor_unit_exponent)
    : digits;
}
export function paymentMinor(
  value: unknown,
  exponent: number,
  maximumDigits: 18 | 19 = 18,
): string {
  if (typeof value !== "string" || value.length > 80)
    throw new Error("Invalid monetary response");
  const match =
    /^(0|[1-9][0-9]*)(?:\.([0-9]+))?(?:[eE]([+-]?[0-9]{1,2}))?$(?![\s\S])/.exec(
      value,
    );
  if (!match) throw new Error("Invalid monetary response");
  let digits = match[1]! + (match[2] ?? "");
  if (/^0+$/.test(digits)) return "0";
  const shift = exponent + Number(match[3] ?? 0) - (match[2]?.length ?? 0);
  if (Math.abs(shift) > 40) throw new Error("Invalid monetary response");
  if (shift < 0) {
    if (!digits.endsWith("0".repeat(-shift)))
      throw new Error("Fractional minor units");
    digits = digits.slice(0, shift) || "0";
  } else digits += "0".repeat(shift);
  digits = digits.replace(/^0+(?=[0-9])/, "");
  if (digits.length > maximumDigits) throw new Error("Amount exceeds limit");
  return digits;
}
export function paymentFeesBalance(
  mode: PaymentFeeMode,
  amount: string,
  debited: unknown,
  fee: unknown,
  credited: unknown,
): boolean {
  const minor = (value: unknown, maximumDigits = 18): value is string =>
    typeof value === "string" &&
    value.length <= maximumDigits &&
    /^(?:0|[1-9][0-9]*)$(?![\s\S])/.test(value);
  if (
    !minor(amount) ||
    !minor(debited, mode === "ADD" ? 19 : 18) ||
    !minor(fee) ||
    !minor(credited)
  )
    return false;
  const gross = BigInt(amount),
    debit = BigInt(debited),
    fees = BigInt(fee),
    net = BigInt(credited);
  return mode === "DEDUCT"
    ? debit === gross && net + fees === gross
    : mode === "ADD" && debit === gross + fees && net === gross;
}
export interface PreparedPayment {
  body: Buffer;
}
export interface MakutaCallback {
  txnId: string;
  scope: "ctob";
  status: "TS" | "TF" | "TP";
  message?: string;
  callbackReference?: string;
}
export type PaymentResponse = Partial<
  Record<
    | "id"
    | "thirdPartyReference"
    | "feeMode"
    | "currency"
    | "amount"
    | "totalFee"
    | "amountDebited"
    | "amountCredited"
    | "status",
    string
  >
>;
export function paymentResponse(
  source: Record<string, unknown>,
): PaymentResponse {
  const result: PaymentResponse = {};
  for (const field of ["id", "thirdPartyReference"] as const)
    if (paymentOpaque(source[field])) result[field] = source[field];
  if (typeof source.currency === "string" && /^[A-Z]{3}$/.test(source.currency))
    result.currency = source.currency;
  if (source.feeMode === "ADD" || source.feeMode === "DEDUCT")
    result.feeMode = source.feeMode;
  if (
    typeof source.status === "string" &&
    ["TS", "TF", "TP"].includes(source.status)
  )
    result.status = source.status;
  for (const field of [
    "amount",
    "totalFee",
    "amountDebited",
    "amountCredited",
  ] as const)
    if (
      typeof source[field] === "string" &&
      /^(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]{1,2})?$/.test(
        source[field],
      ) &&
      source[field].length <= 80
    )
      result[field] = source[field];
  return result;
}
export interface PaymentProviderDiagnostic {
  stage: "oauth" | "create" | "verify";
  code: PaymentDiagnosticCode;
  observed_at: number;
  http_status: number | null;
  correlation_id?: string;
  validation_issues?: PaymentResponseIssue[];
}
export type PaymentProviderObserver = (
  diagnostic: PaymentProviderDiagnostic,
) => void;
export function paymentProviderDiagnostics(
  source: unknown,
): PaymentProviderDiagnostic[] {
  if (!Array.isArray(source)) return [];
  return source.slice(0, 8).flatMap((value: unknown) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return [];
    const item = value as PaymentProviderDiagnostic;
    if (
      !["oauth", "create", "verify"].includes(item.stage) ||
      ![
        "REQUEST_ATTEMPTED",
        "HTTP_RESPONSE_RECEIVED",
        "TRANSPORT_FAILED",
        "TIMEOUT",
        "HTTP_STATUS_REJECTED",
        "RESPONSE_FORMAT_REJECTED",
        "OAUTH_RESPONSE_REJECTED",
        "PAYMENT_RESPONSE_REJECTED",
      ].includes(item.code) ||
      !Number.isFinite(item.observed_at) ||
      item.observed_at < 0 ||
      (item.http_status !== null &&
        (!Number.isInteger(item.http_status) ||
          item.http_status < 100 ||
          item.http_status > 599))
    )
      return [];
    return [
      {
        stage: item.stage,
        code: item.code,
        observed_at: item.observed_at,
        http_status: item.http_status,
        ...(item.code === "PAYMENT_RESPONSE_REJECTED" &&
        Array.isArray(item.validation_issues)
          ? {
              validation_issues: [
                ...new Set(
                  item.validation_issues
                    .slice(0, PAYMENT_RESPONSE_ISSUES.length)
                    .filter((issue) => PAYMENT_RESPONSE_ISSUES.includes(issue)),
                ),
              ],
            }
          : {}),
        ...(typeof item.correlation_id === "string" &&
        /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$(?![\s\S])/i.test(
          item.correlation_id,
        )
          ? { correlation_id: item.correlation_id }
          : {}),
      },
    ];
  });
}
export interface ProviderPayment {
  id: string;
  checkout_url: string | null;
  state: Extract<PaymentState, "pending" | "paid" | "failed">;
}
export interface PaymentProvider {
  readonly binding: string;
  readonly realm: string;
  lookupReference?(id: string, authorize: () => Promise<void>): Promise<string>;
  findByReference?(
    input: PaymentAmount,
    reference: string,
    authorize: () => Promise<void>,
    observe?: PaymentProviderObserver,
  ): Promise<ProviderPayment>;
  prepare(input: CreatePayment, reference: string): PreparedPayment;
  create(
    prepared: PreparedPayment,
    input: CreatePayment,
    reference: string,
    authorize: () => Promise<void>,
    observe?: PaymentProviderObserver,
    retainResponse?: (response: PaymentResponse) => void,
  ): Promise<ProviderPayment>;
  verify(
    id: string,
    input: PaymentAmount,
    reference: string,
    authorize: () => Promise<void>,
    observe?: PaymentProviderObserver,
  ): Promise<ProviderPayment>;
}
export class PaymentNotDispatched extends Error {}
