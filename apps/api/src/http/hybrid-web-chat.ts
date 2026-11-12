import type { FastifyInstance } from "fastify";
import { canonicalJson, parseJson } from "@servinexa/contracts";
import type { HybridWebChatBroker } from "../infrastructure/hybrid-web-chat.js";

export async function registerHybridWebChat(
  app: FastifyInstance,
  broker: HybridWebChatBroker,
) {
  await app.register(async (scoped) => {
    scoped.removeContentTypeParser("application/json");
    scoped.addContentTypeParser(
      "application/json",
      { parseAs: "string" },
      (_request, body, done) => {
        try {
          done(null, parseJson(String(body)));
        } catch {
          done(
            Object.assign(new Error("INVALID_HYBRID_WEB_CHAT"), {
              statusCode: 422,
            }),
          );
        }
      },
    );
    scoped.post(
      "/runtime/api/hybrid/web-chat",
      { bodyLimit: 65536 },
      async (request, reply) =>
        reply
          .header("Cache-Control", "no-store")
          .header("X-Content-Type-Options", "nosniff")
          .type("application/json")
          .send(canonicalJson(await broker.handle(request.body))),
    );
    scoped.post(
      "/control/api/hybrid/web-chat/reconcile",
      { bodyLimit: 65536 },
      async (request, reply) => {
        const body = request.body as { request?: unknown; approval?: unknown };
        if (
          !body ||
          Object.keys(body).sort().join(",") !== "approval,request" ||
          !body.approval
        )
          return reply
            .code(403)
            .send({ error: "HYBRID_RECONCILIATION_REFUSED" });
        return reply
          .header("Cache-Control", "no-store")
          .header("X-Content-Type-Options", "nosniff")
          .type("application/json")
          .send(
            canonicalJson(await broker.reconcile(body.request, body.approval)),
          );
      },
    );
  });
}
