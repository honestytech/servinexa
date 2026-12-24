import { ControlRejected } from "./control-policy.js";
import type { ManagedMetaCommerceBindingChange } from "@servinexa/contracts";

const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const exact = (value: Record<string, unknown>, keys: string[]) =>
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const numericId = (value: unknown) =>
  typeof value === "string" && /^[1-9][0-9]{0,31}$(?![\s\S])/.test(value);
const resourceId = (value: unknown) =>
  typeof value === "string" && /^[a-f0-9]{32}$(?![\s\S])/.test(value);

export function managedMetaCommerceChange(value: unknown): ManagedMetaCommerceBindingChange {
  if (!object(value) || !exact(value, ["expected_revision", "context", "configuration", "acknowledge_pause"]) ||
    !Number.isInteger(value.expected_revision) || (value.expected_revision as number) < 0 ||
    (value.expected_revision as number) >= 2147483646 || value.acknowledge_pause !== true ||
    !object(value.context) || !exact(value.context, [
      "provider_revision", "app_id", "waba_id", "phone_number_id", "graph_version", "binding_id", "publication_id",
    ]) || !Number.isInteger(value.context.provider_revision) || (value.context.provider_revision as number) < 1 ||
    (value.context.provider_revision as number) >= 2147483647 ||
    !["app_id", "waba_id", "phone_number_id"].every(key => numericId(value.context && (value.context as Record<string, unknown>)[key])) ||
    typeof value.context.graph_version !== "string" || !/^v[0-9]{1,3}\.0$(?![\s\S])/.test(value.context.graph_version) ||
    !resourceId(value.context.binding_id) || !resourceId(value.context.publication_id) ||
    (value.configuration !== null && (!object(value.configuration) ||
      !exact(value.configuration, ["catalog_id", "accept_order_requests"]) ||
      !numericId(value.configuration.catalog_id) || typeof value.configuration.accept_order_requests !== "boolean")))
    throw new ControlRejected(422, "INVALID_MANAGED_META_COMMERCE_BINDING");
  return value as unknown as ManagedMetaCommerceBindingChange;
}

export function managedMetaCommerceHistoryQuery(query: Record<string, unknown> = {}) {
  const limit = query.limit === undefined ? 25 : Number(query.limit);
  const offset = query.offset === undefined ? 0 : Number(query.offset);
  const order = query.order ?? "desc";
  if (Object.keys(query).some(key => !["limit", "offset", "sort", "order"].includes(key)) ||
    (query.limit !== undefined && (typeof query.limit !== "string" || !/^(?:10|25|50|100)$/.test(query.limit))) ||
    (query.offset !== undefined && (typeof query.offset !== "string" || !/^(?:0|[1-9][0-9]{0,6})$/.test(query.offset))) ||
    ![10, 25, 50, 100].includes(limit) || !Number.isSafeInteger(offset) || offset < 0 || offset > 1000000 ||
    (query.sort !== undefined && query.sort !== "revision") || !["asc", "desc"].includes(order as string))
    throw new ControlRejected(422, "INVALID_PAGINATION");
  return {limit, offset, order: order as "asc" | "desc"};
}
