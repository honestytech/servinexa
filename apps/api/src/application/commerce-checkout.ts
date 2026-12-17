import {
  canonicalJson,
  type CommerceCheckoutSnapshot,
  type CommerceCheckoutView,
  type CommerceCommand,
} from "@servinexa/contracts";
import { ControlRejected } from "./control-policy.js";

export interface CommerceGatewayConfiguration {
  merchant_id: string;
  origin: string;
  addresses: string[];
  path: string;
  secret_revision: string;
  secret_reference: string;
  checkout_origins: string[];
}
export interface CommerceGatewayRequest {
  merchant_id: string;
  schema_version: 1;
  operation_id: string;
  command: CommerceCommand | "operation.lookup";
  original_command: CommerceCommand;
  request_reference: string;
  catalog_id: string;
  items?: { retailer_id: string; quantity: number }[];
  expected: CommerceCheckoutSnapshot | null;
}
export class CommerceDispatchNotStarted extends Error {}
export type CommerceGatewayResult =
  | { outcome: "pending" }
  | {
      outcome: "rejected";
      code: NonNullable<CommerceCheckoutView["operation"]["code"]>;
    }
  | { outcome: "succeeded"; snapshot: CommerceCheckoutSnapshot };
export const commerceCommands: readonly CommerceCommand[] = [
  "checkout.create",
  "payment.verify",
  "stock.commit",
  "checkout.cancel",
  "stock.sync",
];
const fail = (): never => {
  throw new ControlRejected(422, "COMMERCE_PROVIDER_RESULT_INVALID");
};
const object = (value: unknown) => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return fail();
  return value as Record<string, unknown>;
};
const identifier = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$(?![\s\S])/.test(value);
export function checkoutOrigin(value: unknown): string {
  if (typeof value !== "string" || value.length > 256 || /[\s\\]/u.test(value))
    return fail();
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return fail();
  }
  if (
    url.protocol !== "https:" ||
    url.origin !== value ||
    url.username ||
    url.password
  )
    return fail();
  return url.origin;
}
export function commerceGatewayConfiguration(
  value: unknown,
): CommerceGatewayConfiguration {
  const config = object(value);
  if (
    Object.keys(config).sort().join(",") !==
      "addresses,checkout_origins,merchant_id,origin,path,secret_reference,secret_revision" ||
    !identifier(config.merchant_id) ||
    !Array.isArray(config.addresses) ||
    !config.addresses.length ||
    config.addresses.length > 16 ||
    !config.addresses.every((address) => typeof address === "string") ||
    !identifier(config.secret_revision) ||
    !identifier(config.secret_reference) ||
    typeof config.path !== "string" ||
    !/^\/[A-Za-z0-9/_-]{1,255}$(?![\s\S])/.test(config.path) ||
    config.path.includes("//") ||
    !Array.isArray(config.checkout_origins) ||
    !config.checkout_origins.length ||
    config.checkout_origins.length > 10
  )
    return fail();
  checkoutOrigin(config.origin);
  for (const origin of config.checkout_origins) checkoutOrigin(origin);
  if (new Set(config.checkout_origins).size !== config.checkout_origins.length)
    return fail();
  return structuredClone(config) as unknown as CommerceGatewayConfiguration;
}
export function assertCommerceCommand(
  command: CommerceCommand,
  current: CommerceCheckoutView | null,
) {
  if (current?.operation.state === "unknown")
    throw new ControlRejected(409, "COMMERCE_RECONCILIATION_REQUIRED");
  const snapshot = current?.snapshot;
  const allowed =
    command === "checkout.create"
      ? !snapshot
      : command === "payment.verify"
        ? snapshot?.stock === "reserved"
        : command === "stock.commit"
          ? snapshot?.payment === "paid" && snapshot.stock === "reserved"
          : command === "checkout.cancel"
            ? snapshot?.payment !== "paid" && snapshot?.stock === "reserved"
            : snapshot?.stock === "committed" && snapshot.catalog === "pending";
  if (!allowed) throw new ControlRejected(409, "COMMERCE_STATE_CONFLICT");
}
export function commerceGatewayResult(
  source: unknown,
  request: CommerceGatewayRequest,
  config: CommerceGatewayConfiguration,
  now: number,
): CommerceGatewayResult {
  const value = object(source);
  if (
    value.schema_version !== 1 ||
    value.merchant_id !== request.merchant_id ||
    value.operation_id !== request.operation_id ||
    value.command !== request.original_command
  )
    return fail();
  if (value.outcome === "pending") return { outcome: "pending" };
  if (value.outcome === "rejected") {
    const codes = [
      "unavailable",
      "conflict",
      "not_authorized",
      "expired",
      "invalid_request",
      ...(request.command === "operation.lookup" ? ["not_executed"] : []),
    ];
    if (typeof value.code !== "string" || !codes.includes(value.code))
      return fail();
    return {
      outcome: "rejected",
      code: value.code as NonNullable<
        CommerceCheckoutView["operation"]["code"]
      >,
    };
  }
  if (value.outcome !== "succeeded") return fail();
  const result = object(value.snapshot);
  const keys = [
    "checkout_id",
    "order_id",
    "reservation_id",
    "amount_minor",
    "currency",
    "minor_unit_exponent",
    "checkout_url",
    "expires_at",
    "payment",
    "stock",
    "stock_revision",
    "catalog",
  ];
  if (
    Object.keys(result).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(result, key)) ||
    ![result.checkout_id, result.order_id, result.reservation_id].every(
      identifier,
    ) ||
    typeof result.amount_minor !== "string" ||
    !/^[1-9][0-9]{0,17}$(?![\s\S])/.test(result.amount_minor) ||
    typeof result.currency !== "string" ||
    !/^[A-Z]{3}$(?![\s\S])/.test(result.currency) ||
    typeof result.minor_unit_exponent !== "number" ||
    !Number.isInteger(result.minor_unit_exponent) ||
    result.minor_unit_exponent < 0 ||
    result.minor_unit_exponent > 6 ||
    typeof result.expires_at !== "number" ||
    !Number.isFinite(result.expires_at) ||
    result.expires_at <= 0 ||
    result.expires_at > 8_640_000_000_000 ||
    typeof result.checkout_url !== "string" ||
    result.checkout_url.length > 2048 ||
    /[\s\\]/u.test(result.checkout_url) ||
    !["pending", "paid", "failed"].includes(result.payment as string) ||
    !["reserved", "committed", "released"].includes(result.stock as string) ||
    !(result.stock_revision === null || identifier(result.stock_revision)) ||
    ![null, "pending", "updated"].includes(result.catalog as null | string)
  )
    return fail();
  let url: URL;
  try {
    url = new URL(result.checkout_url);
  } catch {
    return fail();
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.hash ||
    (!config.checkout_origins.includes(url.origin) &&
      result.checkout_url !== request.expected?.checkout_url)
  )
    return fail();
  const snapshot = result as unknown as CommerceCheckoutSnapshot,
    prior = request.expected,
    command = request.original_command;
  if (prior) {
    for (const key of [
      "checkout_id",
      "order_id",
      "reservation_id",
      "amount_minor",
      "currency",
      "minor_unit_exponent",
      "checkout_url",
      "expires_at",
    ] as const)
      if (snapshot[key] !== prior[key]) return fail();
    if (prior.payment === "paid" && snapshot.payment !== "paid") return fail();
  }
  if (
    command === "checkout.create" &&
    (prior ||
      snapshot.payment !== "pending" ||
      snapshot.stock !== "reserved" ||
      snapshot.catalog !== null ||
      snapshot.stock_revision !== null ||
      (request.command !== "operation.lookup" && snapshot.expires_at <= now))
  )
    return fail();
  if (
    command === "payment.verify" &&
    (snapshot.stock !== "reserved" ||
      snapshot.catalog !== null ||
      snapshot.stock_revision !== null)
  )
    return fail();
  if (
    command === "stock.commit" &&
    (prior?.payment !== "paid" ||
      snapshot.payment !== "paid" ||
      snapshot.stock !== "committed" ||
      !snapshot.stock_revision ||
      !snapshot.catalog)
  )
    return fail();
  if (
    command === "stock.sync" &&
    (snapshot.stock !== "committed" ||
      snapshot.payment !== "paid" ||
      snapshot.stock_revision !== prior?.stock_revision ||
      !snapshot.catalog)
  )
    return fail();
  if (
    command === "checkout.cancel" &&
    (snapshot.payment === "paid" ||
      snapshot.stock !== "released" ||
      snapshot.catalog !== null ||
      snapshot.stock_revision !== null)
  )
    return fail();
  return {
    outcome: "succeeded",
    snapshot: JSON.parse(canonicalJson(snapshot)) as CommerceCheckoutSnapshot,
  };
}
