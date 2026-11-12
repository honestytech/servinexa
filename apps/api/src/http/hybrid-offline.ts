import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  canonicalJson,
  parseJson,
  type ControlIdentity,
} from "@servinexa/contracts";
import type { HybridOfflineService } from "../infrastructure/hybrid-offline.js";
export async function registerHybridOffline(
  app: FastifyInstance,
  actor: (r: FastifyRequest) => ControlIdentity,
  service?: HybridOfflineService,
) {
  app.get("/control/api/hybrid/offline/config", async () => ({
    configured: !!service,
    scope: "reserved-capability-free-web-chat",
    offline_http: false,
  }));
  if (!service) return;
  await app.register(async (scoped) => {
    scoped.removeContentTypeParser("application/json");
    scoped.addContentTypeParser(
      "application/json",
      { parseAs: "string" },
      (_r, body, done) => {
        try {
          done(null, parseJson(body as string));
        } catch {
          done(
            Object.assign(new Error("INVALID_OFFLINE_REQUEST"), {
              statusCode: 422,
            }),
          );
        }
      },
    );
    for (const op of ["reserve", "reconcile"] as const)
      scoped.post(
        "/control/api/hybrid/offline/" + op,
        { bodyLimit: 65536 },
        async (request, reply) =>
          reply
            .header("Cache-Control", "no-store")
            .type("application/json")
            .send(
              canonicalJson(await service[op](actor(request), request.body)),
            ),
      );
  });
}
