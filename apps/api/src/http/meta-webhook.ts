import type { FastifyInstance } from "fastify";
import { ControlRejected } from "../application/control-plane.js";
import { metaWebhookChallenge } from "./meta-webhook-challenge.js";
import type { MetaWebhookVerificationConfiguration } from "../config/meta-webhook.js";

export interface MetaWebhookIngress {
  appSlot: string;
  verifyToken: string;
  receive(signature: unknown, bytes: Buffer): Promise<void>;
}

export function registerMetaWebhook(
  app: FastifyInstance,
  config: Pick<MetaWebhookVerificationConfiguration, "appSlot" | "verifyToken">,
  ingress?: MetaWebhookIngress,
) {
  void app.register(async (scoped) => {
    scoped.removeContentTypeParser("application/json");
    scoped.addContentTypeParser(
      "application/json",
      { parseAs: "buffer", bodyLimit: 256 * 1024 },
      (_request, body, done) => done(null, body),
    );
    const register = (url: string) =>
      scoped.route<{ Params: { appSlot: string } }>({
        method: ["GET", "POST"],
        url,
        exposeHeadRoute: false,
        bodyLimit: 256 * 1024,
        onRequest: async (request, reply) => {
          reply.header("cache-control", "no-store");
          if (request.params.appSlot !== config.appSlot)
            throw new ControlRejected(404, "META_APP_DENIED");
          // Never acknowledge deliveries before durable ingress is activated.
          if (request.method === "POST" && !ingress)
            return reply
              .header("retry-after", "60")
              .code(503)
              .send({ error: "META_INGRESS_NOT_ACTIVATED" });
          if (request.method === "POST" && request.headers["content-encoding"])
            throw new ControlRejected(401, "META_SIGNATURE_DENIED");
        },
        handler: async (request, reply) => {
          if (request.method === "GET")
            return reply
              .type("text/plain")
              .send(metaWebhookChallenge(request.query, config.verifyToken));
          if (!ingress || !Buffer.isBuffer(request.body))
            throw new ControlRejected(422, "META_INVALID_PAYLOAD");
          await ingress.receive(
            request.headers["x-hub-signature-256"],
            request.body,
          );
          return reply.send({ received: true });
        },
      });
    register("/webhooks/meta/whatsapp/:appSlot");
    const canonical = "/api/v1/webhooks/meta/whatsapp/:appSlot";
    // The public callback also works without the optional global API alias hook.
    if (!scoped.hasRoute({ method: "GET", url: canonical }))
      register(canonical);
  });
}
