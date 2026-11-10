import type {
  ChannelConversation,
  ChannelInput,
  WhatsAppAccountMode,
} from "@servinexa/contracts";
import { ControlRejected } from "./control-plane.js";

export const metaFail = (status: number, code: string): never => {
  throw new ControlRejected(status, code);
};
export const metaObject = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    return metaFail(422, "META_INVALID_PAYLOAD");
  return value as Record<string, unknown>;
};
const text = (value: unknown, maximum: number): value is string =>
  typeof value === "string" &&
  value.isWellFormed() &&
  Buffer.byteLength(value) <= maximum &&
  !/\p{Cc}/u.test(value);
export const metaOpaque = (value: unknown): value is string =>
  text(value, 512) && value.length > 0;
const identifier = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{32}$/.test(value);
const asset = (value: unknown): value is string =>
  typeof value === "string" && /^[1-9][0-9]{0,31}$/.test(value);
const phone = (value: unknown): value is string =>
  typeof value === "string" && /^[1-9][0-9]{6,14}$/.test(value);
const bsuid = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Z]{2}\.[A-Za-z0-9]{1,128}$/.test(value);
function exact(value: Record<string, unknown>, keys: string[]) {
  if (Object.keys(value).some((key) => !keys.includes(key)))
    metaFail(422, "META_INVALID_CONFIGURATION");
}
export interface MetaRecipient {
  id: string;
  phone?: string;
  bsuid?: string;
  consent: true;
}
export interface MetaConnection {
  id: string;
  binding_id: string;
  tenant_id: string;
  application_id: string;
  version_id: string;
  fingerprint: string;
  ownership: WhatsAppAccountMode;
  app_slot: string;
  app_id: string;
  waba_id: string;
  phone_number_id: string;
  graph_version: string;
  graph_addresses: string[];
  locale: "en" | "fr";
  enabled: boolean;
  approved_test_sender: true;
  capabilities: "mock";
  expires_at: number;
  max_turns: number;
  recipients: MetaRecipient[];
  secrets: { app_secret: string; verify_token: string; access_token: string };
}
export function metaConnection(source: unknown): MetaConnection {
  const value = metaObject(source);
  exact(value, [
    "id",
    "binding_id",
    "tenant_id",
    "application_id",
    "version_id",
    "fingerprint",
    "ownership",
    "app_slot",
    "app_id",
    "waba_id",
    "phone_number_id",
    "graph_version",
    "graph_addresses",
    "locale",
    "enabled",
    "approved_test_sender",
    "capabilities",
    "expires_at",
    "max_turns",
    "recipients",
    "secrets",
  ]);
  const secrets = metaObject(value.secrets);
  exact(secrets, ["app_secret", "verify_token", "access_token"]);
  if (
    ![value.id, value.binding_id, value.application_id, value.version_id].every(
      identifier,
    ) ||
    value.id === value.binding_id ||
    typeof value.tenant_id !== "string" ||
    !/^[A-Za-z0-9_-]{1,64}$/.test(value.tenant_id) ||
    typeof value.fingerprint !== "string" ||
    !/^[a-f0-9]{64}$/.test(value.fingerprint) ||
    !["business_owned", "platform_managed"].includes(String(value.ownership)) ||
    typeof value.app_slot !== "string" ||
    !/^[a-z0-9-]{1,64}$/.test(value.app_slot) ||
    ![value.app_id, value.waba_id, value.phone_number_id].every(asset) ||
    typeof value.graph_version !== "string" ||
    !/^v[1-9][0-9]{0,2}\.0$/.test(value.graph_version) ||
    !Array.isArray(value.graph_addresses) ||
    value.graph_addresses.length < 1 ||
    value.graph_addresses.length > 8 ||
    value.graph_addresses.some((v) => typeof v !== "string") ||
    !["en", "fr"].includes(String(value.locale)) ||
    typeof value.enabled !== "boolean" ||
    value.approved_test_sender !== true ||
    value.capabilities !== "mock" ||
    typeof value.expires_at !== "number" ||
    !Number.isFinite(value.expires_at) ||
    !Number.isInteger(value.max_turns) ||
    Number(value.max_turns) < 1 ||
    Number(value.max_turns) > 32 ||
    !Array.isArray(value.recipients) ||
    !value.recipients.length ||
    value.recipients.length > 5 ||
    Object.keys(secrets).length !== 3 ||
    Object.values(secrets).some(
      (v) => typeof v !== "string" || !/^[a-z][a-z0-9-]{0,63}$/.test(v),
    ) ||
    new Set(Object.values(secrets)).size !== 3
  )
    metaFail(422, "META_INVALID_CONFIGURATION");
  const recipients = value.recipients as unknown[];
  const aliases = new Set<string>();
  const recipientIds = new Set<string>();
  for (const raw of recipients) {
    const recipient = metaObject(raw);
    exact(recipient, ["id", "phone", "bsuid", "consent"]);
    if (
      !identifier(recipient.id) ||
      recipientIds.has(recipient.id) ||
      recipient.consent !== true ||
      (!recipient.phone && !recipient.bsuid) ||
      (recipient.phone !== undefined && !phone(recipient.phone)) ||
      (recipient.bsuid !== undefined && !bsuid(recipient.bsuid))
    )
      metaFail(422, "META_INVALID_RECIPIENT");
    recipientIds.add(recipient.id as string);
    for (const alias of [recipient.phone, recipient.bsuid]) {
      if (alias === undefined) continue;
      if (aliases.has(alias as string)) metaFail(422, "META_INVALID_RECIPIENT");
      aliases.add(alias as string);
    }
  }
  return structuredClone(value) as unknown as MetaConnection;
}
export function activeMetaConnection(value: MetaConnection, now: number) {
  if (!value.enabled || now >= value.expires_at)
    metaFail(403, "META_PILOT_DISABLED");
}
export interface MetaSecretResolver {
  resolve(connection: MetaConnection, reference: string): Promise<string>;
}
export type MetaEvent =
  | {
      kind: "message";
      id: string;
      at: number;
      sender: { phone?: string; bsuid?: string };
      input: { type: "text" | "reply"; value: string } | null;
      context: string | null;
    }
  | {
      kind: "status";
      id: string;
      at: number;
      sender: { phone?: string; bsuid?: string };
      status: "sent" | "delivered" | "read" | "failed";
      callback: string | null;
    };
export interface MetaItem {
  connection: MetaConnection;
  recipient: MetaRecipient;
  event: MetaEvent;
}
function list(value: unknown): unknown[] {
  if (!Array.isArray(value) || value.length > 1000)
    return metaFail(422, "META_INVALID_PAYLOAD");
  return value;
}
function sender(phoneValue: unknown, bsuidValue: unknown) {
  if (
    (phoneValue !== undefined && !phone(phoneValue)) ||
    (bsuidValue !== undefined && !bsuid(bsuidValue)) ||
    (!phoneValue && !bsuidValue)
  )
    metaFail(422, "META_INVALID_RECIPIENT");
  return {
    ...(phoneValue ? { phone: phoneValue as string } : {}),
    ...(bsuidValue ? { bsuid: bsuidValue as string } : {}),
  };
}
function recipientFor(
  connection: MetaConnection,
  source: { phone?: string; bsuid?: string },
) {
  const matches = connection.recipients.filter(
    (recipient) =>
      ((source.phone && recipient.phone === source.phone) ||
        (source.bsuid && recipient.bsuid === source.bsuid)) &&
      !(source.phone && recipient.phone && source.phone !== recipient.phone) &&
      !(source.bsuid && recipient.bsuid && source.bsuid !== recipient.bsuid),
  );
  if (matches.length !== 1) return metaFail(403, "META_RECIPIENT_DENIED");
  return matches[0]!;
}
export function decodeMetaEnvelope(
  source: unknown,
  connections: readonly MetaConnection[],
): MetaItem[] {
  const envelope = metaObject(source);
  if (envelope.object !== "whatsapp_business_account")
    metaFail(422, "META_INVALID_PAYLOAD");
  const result: MetaItem[] = [];
  for (const rawEntry of list(envelope.entry)) {
    const entry = metaObject(rawEntry);
    for (const rawChange of list(entry.changes)) {
      const change = metaObject(rawChange),
        value = metaObject(change.value);
      const metadata = metaObject(value.metadata);
      const matches = connections.filter(
        (item) =>
          item.waba_id === entry.id &&
          item.phone_number_id === metadata.phone_number_id,
      );
      if (matches.length !== 1) metaFail(403, "META_ACCOUNT_DENIED");
      const connection = matches[0]!;
      if (change.field !== "messages" || value.messaging_product !== "whatsapp")
        metaFail(422, "META_INVALID_PAYLOAD");
      for (const kind of ["messages", "statuses"] as const) {
        for (const raw of list(value[kind] ?? [])) {
          if (result.length >= 1000) metaFail(413, "META_BATCH_LIMIT");
          const item = metaObject(raw);
          if (
            !metaOpaque(item.id) ||
            typeof item.timestamp !== "string" ||
            !/^[0-9]{1,12}$/.test(item.timestamp)
          )
            metaFail(422, "META_INVALID_PAYLOAD");
          const common = { id: item.id as string, at: Number(item.timestamp) };
          if (kind === "statuses") {
            if (
              !["sent", "delivered", "read", "failed"].includes(
                String(item.status),
              )
            )
              continue;
            if (item.recipient_type === "group")
              metaFail(403, "META_GROUPS_DISABLED");
            const origin = sender(item.recipient_id, item.recipient_user_id);
            if (
              item.biz_opaque_callback_data !== undefined &&
              !metaOpaque(item.biz_opaque_callback_data)
            )
              metaFail(422, "META_INVALID_PAYLOAD");
            result.push({
              connection,
              recipient: recipientFor(connection, origin),
              event: {
                ...common,
                kind: "status",
                sender: origin,
                status: item.status as "sent" | "delivered" | "read" | "failed",
                callback: (item.biz_opaque_callback_data as string) ?? null,
              },
            });
          } else {
            const origin = sender(item.from, item.from_user_id);
            let input: Extract<MetaEvent, { kind: "message" }>["input"] = null;
            if (item.type === "text") {
              const body = metaObject(item.text).body;
              if (
                typeof body !== "string" ||
                !body.isWellFormed() ||
                Array.from(body).length > 2048 ||
                body.includes("\0")
              )
                metaFail(422, "META_INVALID_PAYLOAD");
              input = { type: "text", value: body as string };
            } else if (item.type === "interactive") {
              const interactive = metaObject(item.interactive);
              const reply =
                interactive.type === "button_reply"
                  ? interactive.button_reply
                  : interactive.type === "list_reply"
                    ? interactive.list_reply
                    : undefined;
              if (reply !== undefined) {
                const id = metaObject(reply).id;
                if (!metaOpaque(id)) metaFail(422, "META_INVALID_PAYLOAD");
                input = { type: "reply", value: id as string };
              }
            }
            const context =
              item.context === undefined ? null : metaObject(item.context).id;
            if (context !== null && !metaOpaque(context))
              metaFail(422, "META_INVALID_PAYLOAD");
            result.push({
              connection,
              recipient: recipientFor(connection, origin),
              event: {
                ...common,
                kind: "message",
                sender: origin,
                input,
                context: context as string | null,
              },
            });
          }
        }
      }
    }
  }
  return result;
}
export function metaInput(
  event: Extract<MetaEvent, { kind: "message" }>,
  current: ChannelConversation,
  outbound: { id: string; provider_id: string | null } | undefined,
): { input: ChannelInput; reply_to?: string } {
  const source = event.input;
  if (!source) return metaFail(422, "META_UNSUPPORTED_MESSAGE");
  if (event.context && event.context !== outbound?.provider_id)
    metaFail(409, "META_STALE_INTERACTION");
  if (source.type === "reply") {
    const [prompt, choice, extra] = source.value.split(":");
    if (
      !outbound ||
      prompt !== outbound.id ||
      !choice ||
      extra ||
      !outbound.provider_id ||
      event.context !== outbound.provider_id
    )
      return metaFail(409, "META_STALE_INTERACTION");
    return {
      input: { type: "selection", choice_id: choice },
      reply_to: outbound.id,
    };
  }
  if (current.interaction.type === "menu") {
    const choices = current.interaction.choices ?? [];
    const numeric = choices.every((choice) => /^[0-9]+$/.test(choice.id));
    const choice = numeric
      ? choices.find((choice) => choice.id === source.value.trim())
      : /^[1-9][0-9]*$/.test(source.value.trim())
        ? choices[Number(source.value.trim()) - 1]
        : undefined;
    return {
      input: {
        type: "selection",
        choice_id: choice?.enabled ? choice.id : "invalid_input",
      },
    };
  }
  return { input: { type: "text", text: source.value } };
}
export function renderMeta(
  view: ChannelConversation,
  outboundId: string,
): Record<string, unknown> {
  const interaction = view.interaction;
  let body =
    (view.invalid
      ? interaction.locale === "fr"
        ? "Saisie invalide.\n"
        : "Invalid input.\n"
      : "") + interaction.message;
  if (interaction.type === "end" && interaction.data)
    body +=
      "\n" +
      Object.entries(interaction.data)
        .map(([key, value]) => key + ": " + value)
        .join("\n");
  const choices =
    interaction.type === "confirmation"
      ? [
          {
            id: "confirm",
            label: interaction.locale === "fr" ? "Confirmer" : "Confirm",
            enabled: true,
          },
          {
            id: "decline",
            label: interaction.locale === "fr" ? "Refuser" : "Decline",
            enabled: true,
          },
        ]
      : (interaction.choices ?? []);
  const enabled = choices.filter((choice) => choice.enabled);
  if (
    enabled.length &&
    enabled.length <= 3 &&
    Array.from(body).length <= 1024 &&
    enabled.every((choice) => Array.from(choice.label).length <= 20)
  ) {
    return {
      type: "interactive",
      interactive: {
        type: "button",
        body: { text: body },
        action: {
          buttons: enabled.map((choice) => ({
            type: "reply",
            reply: { id: outboundId + ":" + choice.id, title: choice.label },
          })),
        },
      },
    };
  }
  if (choices.length) {
    const numeric = choices.every((choice) => /^[0-9]+$/.test(choice.id));
    body +=
      "\n" +
      choices
        .map(
          (choice, index) =>
            `${numeric ? choice.id : index + 1}. ${choice.label}${
              choice.enabled
                ? ""
                : interaction.locale === "fr"
                  ? " (indisponible)"
                  : " (unavailable)"
            }`,
        )
        .join("\n");
  }
  if (Array.from(body).length > 4096) metaFail(422, "META_RENDER_LIMIT");
  return { type: "text", text: { body, preview_url: false } };
}
