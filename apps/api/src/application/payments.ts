import {
  isPaymentPhoneNumber,
  type CreatePayment,
  type PaymentAmount,
  type PaymentState,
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
    (input.email !== undefined &&
      (!paymentText(input.email, 254) ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$(?![\s\S])/.test(input.email)))
  )
    throw new ControlRejected(422, "PAYMENT_INPUT_INVALID");
  return structuredClone(input);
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
export function paymentMinor(value: unknown, exponent: number): string {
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
  if (digits.length > 18) throw new Error("Amount exceeds limit");
  return digits;
}
export interface PreparedPayment {
  body: Buffer;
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
  ): Promise<ProviderPayment>;
  prepare(input: CreatePayment, reference: string): PreparedPayment;
  create(
    prepared: PreparedPayment,
    input: CreatePayment,
    reference: string,
    authorize: () => Promise<void>,
  ): Promise<ProviderPayment>;
  verify(
    id: string,
    input: PaymentAmount,
    reference: string,
    authorize: () => Promise<void>,
  ): Promise<ProviderPayment>;
}
export class PaymentNotDispatched extends Error {}
