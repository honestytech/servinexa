import {
  canonicalJson,
  parseJson,
  isNumeric,
  type Json,
  type JsonObject,
} from "@servinexa/contracts";
import { ControlRejected } from "./control-policy.js";
import { metaPriceDecimal } from "./meta-commerce.js";

export interface MetaWebhookAccount {
  tenantId: string;
  applicationId: string;
  connectionId: string;
  revision: number;
  wabaId: string;
  phoneNumberId: string;
}
export interface MetaWebhookRouteOwner {
  tenant_id: string;
  application_id: string;
  connection_id: string;
}
export interface MetaWebhookRoutePolicy<Transaction> {
  route(
    transaction: Transaction,
    asset: {
      appSlot: string;
      appId: string;
      wabaId: string;
      phoneNumberId: string;
    },
    immutableOwner: MetaWebhookRouteOwner,
  ): Promise<{ owner: MetaWebhookRouteOwner; previous?: MetaWebhookAccount }>;
}
export interface RoutedMetaWebhookEvent {
  account: MetaWebhookAccount;
  kind: "message" | "status" | "unsupported";
  identity: string;
  record: string;
  submittedPrices?: Json[];
}
const fail = (): never => {
  throw new ControlRejected(422, "META_INVALID_PAYLOAD");
};
function object(value: Json | undefined): JsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return fail();
  return value as JsonObject;
}
function list(value: Json | undefined): Json[] {
  if (!Array.isArray(value) || value.length > 1000) return fail();
  return value;
}
const opaque = (value: Json | undefined): value is string =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= 512 &&
  !/\p{Cc}/u.test(value);

export function parseMetaWebhook(text: string): Json {
  const source = parseJson(text);
  const prices = JSON.parse(text, (key: string, value: unknown, context?: { source?: string }) =>
    key === "item_price" && typeof value === "number"
      ? context?.source ?? fail()
      : value) as Json;
  const record = (value: Json | undefined): JsonObject | undefined =>
    value && typeof value === "object" && !Array.isArray(value) && !isNumeric(value)
      ? value : undefined;
  const entries = record(source)?.entry, rawEntries = record(prices)?.entry;
  if (!Array.isArray(entries) || !Array.isArray(rawEntries)) return source;
  for (const [entryIndex, entry] of entries.entries()) {
    const changes = record(entry)?.changes, rawChanges = record(rawEntries[entryIndex])?.changes;
    if (!Array.isArray(changes) || !Array.isArray(rawChanges)) continue;
    for (const [changeIndex, change] of changes.entries()) {
      const messages = record(record(change)?.value)?.messages;
      const rawMessages = record(record(rawChanges[changeIndex])?.value)?.messages;
      if (!Array.isArray(messages) || !Array.isArray(rawMessages)) continue;
      for (const [messageIndex, message] of messages.entries()) {
        const event = record(message), raw = record(rawMessages[messageIndex]);
        const items = record(event?.order)?.product_items;
        const rawItems = record(raw?.order)?.product_items;
        if (event?.type !== "order" || !Array.isArray(items) || !Array.isArray(rawItems)) continue;
        for (const [itemIndex, item] of items.entries()) {
          const product = record(item), token = record(rawItems[itemIndex])?.item_price;
          if (!product || !isNumeric(product.item_price) || typeof token !== "string") continue;
          // Invalid cart prices remain durable inputs for worker-side quarantine.
          try { product.item_price = metaPriceDecimal(token); }
          catch (error) {
            if (!(error instanceof ControlRejected)) throw error;
            product.item_price = token;
          }
        }
      }
    }
  }
  return source;
}

export function metaWebhookRouteKeys(source: Json): {
  wabaId: string;
  phoneNumberId: string;
}[] {
  const root = object(source);
  if (root.object !== "whatsapp_business_account") return fail();
  const result = new Map<string, { wabaId: string; phoneNumberId: string }>();
  for (const rawEntry of list(root.entry)) {
    const entry = object(rawEntry);
    for (const rawChange of list(entry.changes)) {
      const change = object(rawChange), value = object(change.value), metadata = object(value.metadata);
      if (change.field !== "messages" || value.messaging_product !== "whatsapp") return fail();
      if (typeof entry.id !== "string" || typeof metadata.phone_number_id !== "string")
        throw new ControlRejected(403, "META_ACCOUNT_DENIED");
      result.set(entry.id + ":" + metadata.phone_number_id, {
        wabaId: entry.id, phoneNumberId: metadata.phone_number_id,
      });
      if (result.size > 1000) throw new ControlRejected(413, "META_BATCH_LIMIT");
    }
  }
  return [...result.values()];
}

export function routeMetaWebhook(
  source: Json,
  accounts: readonly MetaWebhookAccount[],
): RoutedMetaWebhookEvent[] {
  const root = object(source);
  if (root.object !== "whatsapp_business_account") return fail();
  const routes = new Map(
    accounts.map((account) => [
      account.wabaId + ":" + account.phoneNumberId,
      account,
    ]),
  );
  const result: RoutedMetaWebhookEvent[] = [];
  for (const rawEntry of list(root.entry)) {
    const entry = object(rawEntry);
    for (const rawChange of list(entry.changes)) {
      const change = object(rawChange);
      const value = object(change.value);
      const metadata = object(value.metadata);
      if (change.field !== "messages" || value.messaging_product !== "whatsapp")
        return fail();
      if (
        typeof entry.id !== "string" ||
        typeof metadata.phone_number_id !== "string"
      )
        throw new ControlRejected(403, "META_ACCOUNT_DENIED");
      const account = routes.get(entry.id + ":" + metadata.phone_number_id);
      if (!account) throw new ControlRejected(403, "META_ACCOUNT_DENIED");
      const append = (
        kind: RoutedMetaWebhookEvent["kind"],
        identity: string,
        event: Json,
      ) => {
        if (result.length >= 1000)
          throw new ControlRejected(413, "META_BATCH_LIMIT");
        result.push({
          account,
          kind,
          identity,
          record: canonicalJson({
            waba_id: account.wabaId,
            phone_number_id: account.phoneNumberId,
            kind,
            event,
          }),
        });
      };
      for (const field of ["messages", "statuses"] as const) {
        for (const raw of list(value[field] ?? [])) {
          const event = object(raw);
          if (
            !opaque(event.id) ||
            typeof event.timestamp !== "string" ||
            !/^[0-9]{1,12}$(?![\s\S])/.test(event.timestamp)
          )
            return fail();
          if (field === "messages") {
            append("message", canonicalJson(["message", event.id]), event);
          } else {
            if (!opaque(event.status)) return fail();
            append(
              "status",
              canonicalJson([
                "status",
                event.id,
                event.status,
                event.timestamp,
              ]),
              event,
            );
          }
        }
      }
      if (value.errors !== undefined) {
        const errors = list(value.errors);
        if (errors.length)
          append("unsupported", canonicalJson(["errors", errors]), { errors });
      }
    }
  }
  if (!result.length) return fail();
  return result;
}
