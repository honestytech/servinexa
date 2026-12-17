import type {
  MetaStockUpdate,
  MetaStockUpdateInput,
} from "@servinexa/contracts";
import { ControlRejected } from "./control-policy.js";

export const metaAsset = (value: unknown): value is string =>
  typeof value === "string" && /^[1-9][0-9]{0,31}$(?![\s\S])/.test(value);
export const stockReference = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{32}$(?![\s\S])/.test(value);
export const metaAvailability = (value: unknown): value is string =>
  typeof value === "string" &&
  [
    "in stock",
    "out of stock",
    "preorder",
    "available for order",
    "discontinued",
    "pending",
    "mark_as_sold",
    "mark_as_expired",
  ].includes(value);
export const stockText = (value: unknown, maximum: number): value is string =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= maximum &&
  value.isWellFormed() &&
  !/\p{Cc}/u.test(value);
export function stockInput(value: unknown): MetaStockUpdateInput {
  const input = value as MetaStockUpdateInput;
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).sort().join(",") !==
      "availability,confirmProviderCalls,expected_availability,expected_revision,request_id,retailer_id" ||
    input.confirmProviderCalls !== true ||
    !stockReference(input.request_id) ||
    !Number.isSafeInteger(input.expected_revision) ||
    input.expected_revision < 0 ||
    input.expected_revision >= 2147483646 ||
    !stockText(input.retailer_id, 1000) ||
    !metaAvailability(input.expected_availability) ||
    !["in stock", "out of stock"].includes(input.availability)
  )
    throw new ControlRejected(422, "META_STOCK_CONFIRMATION_REQUIRED");
  return input;
}
export type MetaStockResult = Pick<
  MetaStockUpdate,
  "state" | "observed_availability"
>;
export interface MetaStockPort {
  update(
    product: string,
    input: MetaStockUpdateInput,
  ): Promise<MetaStockResult>;
  observe(product: string, retailer: string): Promise<string>;
}
