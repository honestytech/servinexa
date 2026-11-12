import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  canonicalJson,
  parseJson,
  type ControlIdentity,
} from "@servinexa/contracts";
import type { HybridUsageService } from "../application/hybrid-usage.js";

export async function registerHybridUsage(
  app: FastifyInstance,
  actor: (request: FastifyRequest) => ControlIdentity,
  service?: HybridUsageService,
) {
  app.get("/control/api/hybrid/usage/config", async () => ({
    configured: !!service,
    purpose: service?.billingEnabled
      ? "versioned-managed-conversation-settlement"
      : "nonbillable-telemetry",
    billing_enabled: service?.billingEnabled ?? false,
    ...(service?.billingEnabled
      ? {
          billable_scope: "managed-capability-free-hybrid-web-chat",
          billable_protocol: "servinexa.hybrid-usage/2",
        }
      : {}),
  }));
  if (!service) return;
  await app.register(async (scoped) => {
    scoped.removeContentTypeParser("application/json");
    scoped.addContentTypeParser(
      "application/json",
      { parseAs: "string" },
      (_request, body, done) => {
        try {
          done(null, parseJson(body as string));
        } catch {
          done(
            Object.assign(new Error("INVALID_HYBRID_USAGE"), {
              statusCode: 422,
            }),
          );
        }
      },
    );
    scoped.post(
      "/control/api/hybrid/usage",
      { bodyLimit: 65536 },
      async (request, reply) => {
        const result = await service.ingest(actor(request), request.body);
        return reply
          .header("Cache-Control", "no-store")
          .header("X-Content-Type-Options", "nosniff")
          .type("application/json")
          .send(canonicalJson(result));
      },
    );
    scoped.post(
      "/control/api/hybrid/usage/authority",
      { bodyLimit: 1024 },
      async (request, reply) => {
        const result = await service.authority(actor(request), request.body);
        return reply
          .header("Cache-Control", "no-store")
          .type("application/json")
          .send(canonicalJson(result));
      },
    );
  });
}
