import type { FastifyInstance, FastifyRequest } from "fastify";
import type { ChannelInput, ControlIdentity } from "@servinexa/contracts";
import type { WebsiteChat } from "../application/website-chat.js";
import { ControlRejected } from "../application/control-plane.js";

const id = { type: "string", pattern: "^[a-f0-9]{32}$" };
const object = (
  properties: Record<string, unknown>,
  required = Object.keys(properties),
) => ({ type: "object", properties, required, additionalProperties: false });
export async function registerWebsiteSettings(
  app: FastifyInstance,
  service: WebsiteChat | undefined,
  actor: (request: FastifyRequest) => ControlIdentity,
) {
  const root = "/control/api/connect/apps/:appId/website-chat";
  app.get(root, { schema: { params: object({ appId: id }) } }, (request) =>
    service
      ? service.list(
          actor(request),
          (request.params as { appId: string }).appId,
        )
      : { configured: false, bindings: [] },
  );
  app.post(
    root,
    {
      bodyLimit: 8192,
      schema: {
        params: object({ appId: id }),
        body: object(
          {
            binding_id: id,
            version_id: id,
            revision: { type: "integer", minimum: 0, maximum: 2147483646 },
            settings: object({
              enabled: { type: "boolean" },
              title: { type: "string", minLength: 1, maxLength: 60 },
              origins: {
                type: "array",
                minItems: 1,
                maxItems: 8,
                uniqueItems: true,
                items: { type: "string", minLength: 1, maxLength: 300 },
              },
              privacy_url: { type: "string", minLength: 1, maxLength: 2048 },
            }),
          },
          ["version_id", "revision", "settings"],
        ),
      },
    },
    (request) => {
      if (!service) throw new ControlRejected(501, "WEBSITE_CHAT_UNAVAILABLE");
      return service.configure(
        actor(request),
        (request.params as { appId: string }).appId,
        request.body as Parameters<WebsiteChat["configure"]>[2],
      );
    },
  );
}
export async function registerPublicWebsiteChat(
  app: FastifyInstance,
  service: WebsiteChat,
) {
  await app.register(async (scoped) => {
    scoped.addHook("onRequest", async (request, reply) => {
      reply.header("Cache-Control", "no-store").header("Vary", "Origin");
      const origin = request.headers.origin;
      if (typeof origin !== "string")
        throw new ControlRejected(403, "WEBSITE_ORIGIN_DENIED");
      await service.publication(
        (request.params as { binding: string }).binding,
        origin,
      );
      reply.header("Access-Control-Allow-Origin", origin);
    });
    const root = "/public/web-chat/:binding/conversations";
    const params = object({ binding: id });
    const conversation = object({ binding: id, id });
    for (const [path, schema] of [
      [root, params],
      [root + "/:id/messages", conversation],
    ] as const) {
      scoped.options(path, { schema: { params: schema } }, (request, reply) => {
        const headers = request.headers["access-control-request-headers"] ?? "";
        if (
          request.headers["access-control-request-method"] !== "POST" ||
          headers
            .split(",")
            .some(
              (header) =>
                header.trim() &&
                !["authorization", "content-type"].includes(
                  header.trim().toLowerCase(),
                ),
            )
        )
          throw new ControlRejected(403, "WEBSITE_ORIGIN_DENIED");
        return reply
          .header("Access-Control-Allow-Methods", "POST")
          .header("Access-Control-Allow-Headers", "Authorization, Content-Type")
          .header("Access-Control-Max-Age", "600")
          .code(204)
          .send();
      });
    }
    scoped.post(
      root,
      {
        bodyLimit: 2048,
        schema: {
          params,
          body: object({
            client_nonce: { type: "string", pattern: "^[a-f0-9]{64}$" },
            locale: { enum: ["en", "fr"] },
          }),
        },
      },
      (request) => {
        const body = request.body as {
          client_nonce: string;
          locale: "en" | "fr";
        };
        return service.start(
          (request.params as { binding: string }).binding,
          request.headers.origin!,
          body.client_nonce,
          body.locale,
        );
      },
    );
    scoped.post(
      root + "/:id/messages",
      {
        bodyLimit: 8192,
        schema: {
          params: conversation,
          body: object({
            message_id: id,
            sequence: { type: "integer", minimum: 1, maximum: 64 },
            input: {
              oneOf: [
                object({
                  type: { const: "text" },
                  text: { type: "string", maxLength: 2048 },
                }),
                object({
                  type: { const: "selection" },
                  choice_id: {
                    type: "string",
                    pattern: "^[A-Za-z0-9_.-]{1,64}$",
                  },
                }),
              ],
            },
          }),
        },
      },
      (request) => {
        const { binding, id } = request.params as {
            binding: string;
            id: string;
          },
          body = request.body as {
            message_id: string;
            sequence: number;
            input: ChannelInput;
          },
          authorization = request.headers.authorization;
        return service.send(
          binding,
          request.headers.origin!,
          id,
          authorization?.startsWith("Bearer ") ? authorization.slice(7) : "",
          body.message_id,
          body.sequence,
          body.input,
        );
      },
    );
  });
}
