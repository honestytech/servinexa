import { createHmac, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type {
  ChannelInput,
  ChannelLocale,
  ChannelTranslations,
  ControlIdentity,
  WhatsAppInbound,
  WhatsAppStatus,
} from "@servinexa/contracts";
import { ControlRejected } from "../application/control-plane.js";
import type { CanonicalChannels } from "../application/channels.js";

const identifier = { type: "string", pattern: "^[a-f0-9]{32}$" };
const providerId = { type: "string", pattern: "^[A-Za-z0-9_.:-]{1,128}$" };
const locale = { enum: ["en", "fr"] };
const sequence = { type: "integer", minimum: 0, maximum: 255 };
const object = (
  properties: Record<string, unknown>,
  required = Object.keys(properties),
) => ({ type: "object", properties, required, additionalProperties: false });
const input = {
  oneOf: [
    object({
      type: { const: "text" },
      text: { type: "string", maxLength: 2048 },
    }),
    object({
      type: { const: "selection" },
      choice_id: { type: "string", pattern: "^[A-Za-z0-9_.-]{1,64}$" },
    }),
    object({ type: { const: "confirmation" }, confirmed: { type: "boolean" } }),
  ],
};
export async function registerChannels(
  app: FastifyInstance,
  channels: CanonicalChannels,
  actor: (request: FastifyRequest) => ControlIdentity,
) {
  const root = "/control/api";
  app.post(
    root + "/connect/apps/:appId/channel-bindings",
    {
      schema: {
        params: object({ appId: identifier }),
        body: object(
          {
            channel: { enum: ["web_chat", "whatsapp"] },
            version_id: identifier,
            name: { type: "string", minLength: 1, maxLength: 120 },
            account_id: providerId,
            runtime_placement: { const: "hybrid" },
            sandbox_http: object({
              confirmed: { const: true },
              integration_id: identifier,
            }),
            translations: {
              type: "object",
              maxProperties: 2,
              additionalProperties: false,
              properties: Object.fromEntries(
                ["en", "fr"].map((lang) => [
                  lang,
                  {
                    type: "object",
                    maxProperties: 128,
                    additionalProperties: object(
                      {
                        message: { type: "string", maxLength: 2048 },
                        choices: {
                          type: "object",
                          maxProperties: 50,
                          additionalProperties: {
                            type: "string",
                            maxLength: 120,
                          },
                        },
                      },
                      ["message"],
                    ),
                  },
                ]),
              ),
            },
          },
          ["channel", "version_id", "name"],
        ),
      },
    },
    (request) =>
      channels.bind(
        actor(request),
        (request.params as { appId: string }).appId,
        request.body as {
          channel: "web_chat" | "whatsapp";
          version_id: string;
          name: string;
          translations?: ChannelTranslations;
          account_id?: string;
          sandbox_http?: { confirmed: true; integration_id: string };
          runtime_placement?: "hybrid";
        },
      ),
  );
  app.post(
    root + "/channels/web-chat/conversations",
    {
      schema: {
        body: object(
          {
            binding_id: identifier,
            client_id: providerId,
            locale,
            sandbox_http: object({ confirmed: { const: true } }),
          },
          ["binding_id", "client_id", "locale"],
        ),
      },
    },
    (request) => {
      const body = request.body as {
        binding_id: string;
        client_id: string;
        locale: ChannelLocale;
        sandbox_http?: { confirmed: true };
      };
      return channels.startChat(
        actor(request),
        body.binding_id,
        body.client_id,
        body.locale,
        body.sandbox_http?.confirmed === true,
      );
    },
  );
  const params = object({ id: identifier });
  app.get(
    root + "/channels/web-chat/conversations/:id",
    { schema: { params } },
    (request) =>
      channels.chat(actor(request), (request.params as { id: string }).id),
  );
  app.post(
    root + "/channels/web-chat/conversations/:id/messages",
    {
      schema: {
        params,
        body: object({ message_id: providerId, sequence, input }),
      },
    },
    (request) => {
      const source = request.body as {
        message_id: string;
        sequence: number;
        input: ChannelInput;
      };
      return channels.chat(
        actor(request),
        (request.params as { id: string }).id,
        source.message_id,
        source.sequence,
        source.input,
      );
    },
  );
  const waParams = object({ appId: identifier, id: identifier });
  app.get(
    root + "/connect/apps/:appId/whatsapp-conversations/:id",
    { schema: { params: waParams } },
    (request) => {
      const params = request.params as { appId: string; id: string };
      return channels.whatsappSessions(actor(request), params.appId, params.id);
    },
  );
  app.post(
    root + "/connect/apps/:appId/whatsapp-conversations/:id/dispatch",
    {
      schema: {
        params: waParams,
        body: object({ outbound_id: identifier }),
      },
    },
    (request) => {
      const params = request.params as { appId: string; id: string };
      return channels.dispatch(
        actor(request),
        params.appId,
        params.id,
        (request.body as { outbound_id: string }).outbound_id,
      );
    },
  );
}
export interface WhatsAppWebhookVerifier {
  verify(account: string, signature: unknown, bytes: Buffer): void;
}
export class LocalWhatsAppWebhookVerifier implements WhatsAppWebhookVerifier {
  readonly #keys: ReadonlyMap<string, Uint8Array>;
  constructor(keys: ReadonlyMap<string, Uint8Array>) {
    if (
      process.env.NODE_ENV === "production" ||
      [...keys.values()].some((key) => key.length < 32)
    )
      throw new Error("Explicit local webhook keys only");
    this.#keys = new Map([...keys].map(([id, key]) => [id, key.slice()]));
  }
  verify(account: string, signature: unknown, bytes: Buffer) {
    const key = this.#keys.get(account);
    if (
      process.env.NODE_ENV === "production" ||
      !key ||
      typeof signature !== "string" ||
      !/^sha256=[a-f0-9]{64}$/.test(signature)
    )
      throw new ControlRejected(401, "WEBHOOK_SIGNATURE_INVALID");
    const expected = createHmac("sha256", key).update(bytes).digest();
    if (!timingSafeEqual(expected, Buffer.from(signature.slice(7), "hex")))
      throw new ControlRejected(401, "WEBHOOK_SIGNATURE_INVALID");
  }
}
export async function registerWhatsAppWebhook(
  app: FastifyInstance,
  channels: CanonicalChannels,
  verifier: WhatsAppWebhookVerifier,
) {
  // This encapsulated parser retains exact signed bytes, not reserialized JSON.
  await app.register(async (scoped) => {
    scoped.removeContentTypeParser("application/json");
    scoped.addContentTypeParser(
      "application/json",
      { parseAs: "buffer", bodyLimit: 65536 },
      (_request, body, done) => done(null, body),
    );
    scoped.post(
      "/channels/whatsapp/:accountId/webhook",
      {
        bodyLimit: 65536,
        schema: { params: object({ accountId: providerId }) },
      },
      async (request, reply) => {
        reply.header("Cache-Control", "no-store");
        const account = (request.params as { accountId: string }).accountId;
        if (!Buffer.isBuffer(request.body))
          throw new ControlRejected(422, "INVALID_WEBHOOK");
        verifier.verify(
          account,
          request.headers["x-hub-signature-256"],
          request.body,
        );
        let source: unknown;
        try {
          source = JSON.parse(
            new TextDecoder("utf-8", { fatal: true }).decode(request.body),
          );
        } catch {
          throw new ControlRejected(422, "INVALID_WEBHOOK");
        }
        // Only server-owned fixed schemas are compiled.
        const valid = scoped.getSchema("local-whatsapp-envelope");
        if (!valid) throw new Error("Webhook schema unavailable");
        const validate = request.compileValidationSchema(valid);
        if (!validate(source))
          throw new ControlRejected(422, "INVALID_WEBHOOK");
        const envelope = source as {
          issued_at: number;
          event: WhatsAppInbound | WhatsAppStatus;
        };
        if (Math.abs(channels.options.clock() - envelope.issued_at) > 300)
          throw new ControlRejected(401, "WEBHOOK_EXPIRED");
        return envelope.event.kind === "message"
          ? channels.inbound(account, envelope.event)
          : channels.delivery(account, envelope.event);
      },
    );
    scoped.addSchema({
      $id: "local-whatsapp-envelope",
      ...object({
        issued_at: { type: "number", minimum: 0 },
        event: {
          oneOf: [
            object(
              {
                kind: { const: "message" },
                event_id: providerId,
                message_id: providerId,
                conversation_id: providerId,
                sender: providerId,
                sequence,
                sent_at: { type: "number", minimum: 0 },
                locale,
                input,
                reply_to: identifier,
              },
              [
                "kind",
                "event_id",
                "message_id",
                "conversation_id",
                "sender",
                "sent_at",
                "locale",
              ],
            ),
            object({
              kind: { const: "status" },
              event_id: providerId,
              outbound_id: identifier,
              provider_id: providerId,
              status: { enum: ["sent", "delivered", "read", "failed"] },
            }),
          ],
        },
      }),
    });
  });
}
