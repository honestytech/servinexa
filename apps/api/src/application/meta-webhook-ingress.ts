import {
  canonicalJson,
  type Json,
  type JsonObject,
} from "@servinexa/contracts";
import { ControlRejected } from "./control-policy.js";

export interface MetaWebhookAccount {
  tenantId: string;
  applicationId: string;
  connectionId: string;
  revision: number;
  wabaId: string;
  phoneNumberId: string;
}
export interface RoutedMetaWebhookEvent {
  account: MetaWebhookAccount;
  kind: "message" | "status" | "unsupported";
  identity: string;
  record: string;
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
