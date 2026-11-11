import type { FastifyInstance, FastifyRequest } from "fastify";
import type { ControlIdentity } from "@servinexa/contracts";
import { ControlRejected } from "../application/control-plane.js";
import type { ApplicationOffboarding } from "../infrastructure/application-offboarding.js";

export function registerApplicationOffboarding(
  app: FastifyInstance,
  actor: (request: FastifyRequest) => ControlIdentity,
  service?: ApplicationOffboarding,
) {
  app.get("/control/api/studio/offboarding/config", async () => ({
    configured: !!service,
  }));
  app.post(
    "/control/api/studio/apps/:appId/offboarding",
    {
      bodyLimit: 8192,
      schema: {
        params: {
          type: "object",
          required: ["appId"],
          additionalProperties: false,
          properties: { appId: { type: "string", pattern: "^[a-f0-9]{32}$" } },
        },
        body: {
          type: "object",
          additionalProperties: false,
          required: ["confirmation_name", "reason", "revoke_credentials"],
          properties: {
            confirmation_name: { type: "string", minLength: 1, maxLength: 120 },
            reason: { type: "string", minLength: 1, maxLength: 500 },
            revoke_credentials: { const: true },
          },
        },
      },
    },
    async (request) => {
      if (!service) throw new ControlRejected(503, "OFFBOARDING_UNAVAILABLE");
      return service.offboard(
        actor(request),
        (request.params as { appId: string }).appId,
        request.body as {
          confirmation_name: string;
          reason: string;
          revoke_credentials: true;
        },
      );
    },
  );
}
