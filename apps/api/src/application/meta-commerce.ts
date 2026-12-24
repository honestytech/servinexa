import {
  canonicalJson,
  isNumeric,
  type ChannelConversation,
} from "@servinexa/contracts";
import { ControlRejected } from "./control-policy.js";
import { nativeWhatsAppText } from "./native-whatsapp-presentation.js";
import { commerceGatewayConfiguration, type CommerceGatewayConfiguration } from "./commerce-checkout.js";

export type MetaCommercePresentation =
  | { type: "catalog"; thumbnail_retailer_id?: string }
  | { type: "product"; retailer_id: string }
  | {
      type: "product_list";
      title: string;
      sections: { title: string; retailer_ids: string[] }[];
    };
export interface MetaCommerceConfiguration {
  catalog_id: string;
  presentations: Record<string, MetaCommercePresentation>;
  accept_order_requests: boolean;
  checkout?: CommerceGatewayConfiguration;
  manage_availability?: boolean;
  manage_settings?: boolean;
}
export interface MetaCartRequest {
  catalog_id: string;
  text?: string;
  items: {
    retailer_id: string;
    quantity: number;
    submitted_price: string;
    currency: string;
  }[];
}
const fail = (): never => {
  throw new ControlRejected(422, "META_COMMERCE_INVALID");
};
const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return fail();
  return value as Record<string, unknown>;
};
const text = (value: unknown, maximum: number): value is string =>
  typeof value === "string" &&
  value.length > 0 &&
  value.isWellFormed() &&
  Array.from(value).length <= maximum &&
  !/\p{Cc}/u.test(value);
const exact = (
  value: Record<string, unknown>,
  required: string[],
  optional: string[] = [],
) => {
  if (
    required.some((key) => !Object.hasOwn(value, key)) ||
    Object.keys(value).some((key) => ![...required, ...optional].includes(key))
  )
    fail();
};
export function metaPriceDecimal(token: string): string {
  const match = /^([0-9]+)(?:\.([0-9]+))?(?:[eE]([+-]?[0-9]+))?$(?![\s\S])/.exec(token);
  if (!match) return fail();
  const digits = match[1]! + (match[2] ?? "");
  const point = match[1]!.length + Number(match[3] ?? 0);
  if (digits.length > 36 || !Number.isSafeInteger(point) || point < -18 || point > 18)
    return fail();
  const decimal = point <= 0
    ? "0." + "0".repeat(-point) + digits
    : point >= digits.length
      ? digits + "0".repeat(point - digits.length)
      : digits.slice(0, point) + "." + digits.slice(point);
  return decimal.replace(/^0+(?=[0-9])/, "");
}
export function metaCommerceConfiguration(
  source: unknown,
): MetaCommerceConfiguration {
  const value = object(source);
  exact(value, ["catalog_id", "presentations", "accept_order_requests"], ["checkout","manage_availability","manage_settings"]);
  if (value.checkout !== undefined) commerceGatewayConfiguration(value.checkout);
  if(value.manage_availability!==undefined && typeof value.manage_availability!=="boolean")fail();
  if(value.manage_settings!==undefined && typeof value.manage_settings!=="boolean")fail();
  if (
    typeof value.catalog_id !== "string" ||
    !/^[1-9][0-9]{0,31}$(?![\s\S])/.test(value.catalog_id) ||
    typeof value.accept_order_requests !== "boolean"
  )
    fail();
  const presentations = object(value.presentations);
  if (Object.keys(presentations).length > 128) fail();
  for (const [node, source] of Object.entries(presentations)) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$(?![\s\S])/.test(node)) fail();
    const item = object(source);
    if (item.type === "catalog") {
      exact(item, ["type"], ["thumbnail_retailer_id"]);
      if (
        item.thumbnail_retailer_id !== undefined &&
        !text(item.thumbnail_retailer_id, 100)
      )
        fail();
    } else if (item.type === "product") {
      exact(item, ["type", "retailer_id"]);
      if (!text(item.retailer_id, 100)) fail();
    } else if (item.type === "product_list") {
      exact(item, ["type", "title", "sections"]);
      if (
        !text(item.title, 60) ||
        !Array.isArray(item.sections) ||
        !item.sections.length ||
        item.sections.length > 10
      )
        fail();
      const ids = new Set<string>();
      for (const source of item.sections as unknown[]) {
        const section = object(source);
        exact(section, ["title", "retailer_ids"]);
        if (
          !text(section.title, 24) ||
          !Array.isArray(section.retailer_ids) ||
          !section.retailer_ids.length
        )
          fail();
        for (const id of section.retailer_ids as unknown[]) {
          if (!text(id, 100) || ids.has(id)) fail();
          ids.add(id as string);
        }
      }
      if (ids.size > 30) fail();
    } else fail();
  }
  return structuredClone(value) as unknown as MetaCommerceConfiguration;
}
export function metaCartRequest(
  source: unknown,
  catalog: string,
): MetaCartRequest {
  const value = object(source);
  if (
    value.catalog_id !== catalog ||
    !Array.isArray(value.product_items) ||
    !value.product_items.length ||
    value.product_items.length > 100
  )
    return fail();
  if (
    value.text !== undefined &&
    (typeof value.text !== "string" ||
      !value.text.isWellFormed() ||
      Array.from(value.text).length > 1024)
  )
    fail();
  const ids = new Set<string>();
  const currencies = new Set<string>();
  const items = (value.product_items as unknown[]).map((source) => {
    const item = object(source);
    const price =
      typeof item.item_price === "string"
        ? item.item_price
        : isNumeric(item.item_price)
          ? metaPriceDecimal(canonicalJson(item.item_price))
          : "";
    if (
      !text(item.product_retailer_id, 100) ||
      ids.has(item.product_retailer_id) ||
      typeof item.quantity !== "number" ||
      !Number.isSafeInteger(item.quantity) ||
      item.quantity < 1 ||
      item.quantity > 99 ||
      !/^(?:0|[1-9][0-9]{0,17})(?:\.[0-9]{1,18})?$(?![\s\S])/.test(price) ||
      typeof item.currency !== "string" ||
      !/^[A-Z]{3}$(?![\s\S])/.test(item.currency)
    )
      return fail();
    ids.add(item.product_retailer_id);
    currencies.add(item.currency);
    return {
      retailer_id: item.product_retailer_id,
      quantity: item.quantity,
      submitted_price: price,
      currency: item.currency,
    };
  });
  if (currencies.size !== 1) fail();
  return {
    catalog_id: catalog,
    ...(value.text !== undefined ? { text: value.text as string } : {}),
    items,
  };
}
export function metaCommerceMessage(
  commerce: MetaCommerceConfiguration | undefined,
  view: ChannelConversation,
  locale: "en" | "fr",
  confirmation: (view: ChannelConversation) => string,
): Record<string, unknown> {
  const body = nativeWhatsAppText(view, locale, confirmation);
  const item =
    view.node_id &&
    commerce &&
    Object.hasOwn(commerce.presentations, view.node_id)
      ? commerce.presentations[view.node_id]
      : undefined;
  if (
    !item ||
    view.invalid ||
    !["menu", "collect", "end"].includes(view.interaction.type) ||
    view.interaction.input_purpose
  )
    return { type: "text", text: { body } };
  if (Array.from(body).length > 1024)
    throw new ControlRejected(422, "CHANNEL_RENDER_LIMIT");
  const action =
    item.type === "catalog"
      ? {
          name: "catalog_message",
          ...(item.thumbnail_retailer_id
            ? {
                parameters: {
                  thumbnail_product_retailer_id: item.thumbnail_retailer_id,
                },
              }
            : {}),
        }
      : item.type === "product"
        ? {
            catalog_id: commerce!.catalog_id,
            product_retailer_id: item.retailer_id,
          }
        : {
            catalog_id: commerce!.catalog_id,
            sections: item.sections.map((section) => ({
              title: section.title,
              product_items: section.retailer_ids.map((id) => ({
                product_retailer_id: id,
              })),
            })),
          };
  return {
    type: "interactive",
    interactive: {
      type: item.type === "catalog" ? "catalog_message" : item.type,
      body: { text: body },
      action,
      ...(item.type === "product_list"
        ? { header: { type: "text", text: item.title } }
        : {}),
    },
  };
}
