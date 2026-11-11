import type { FastifyInstance, FastifyRequest } from "fastify";
import type {
  ControlIdentity,
  ProviderConnectionChange,
} from "@servinexa/contracts";
import {
  ProviderOnboarding,
  providerSlots,
} from "../infrastructure/provider-onboarding.js";
import { ControlRejected, requireRole } from "../application/control-policy.js";

export function registerProviderOnboarding(
  app: FastifyInstance,
  actor: (request: FastifyRequest) => ControlIdentity,
  service?: ProviderOnboarding,
) {
  const root = "/control/api/connect";
  const id = { type: "string", pattern: "^[a-f0-9]{32}$" };
  const params = {
    type: "object",
    properties: { appId: id, id },
    required: ["appId", "id"],
    additionalProperties: false,
  };
  const selected = () => {
    if (!service)
      throw new ControlRejected(503, "PROVIDER_ONBOARDING_DISABLED");
    return service;
  };
  app.get(root + "/providers/config", async (request) => {
    const identity = actor(request);
    requireRole(identity);
    return {
      configured: !!service,
      can_configure: identity.role === "admin" && !identity.development,
      providers: providerSlots,
      execution_enabled: false,
    };
  });
  app.get(
    root + "/apps/:appId/providers",
    {
      schema: {
        params: { ...params, properties: { appId: id }, required: ["appId"] },
      },
    },
    async (request) =>
      selected().list(
        actor(request),
        (request.params as { appId: string }).appId,
      ),
  );
  app.put(
    root + "/apps/:appId/providers/:id",
    {
      bodyLimit: 8192,
      schema: { params },
    },
    async (request) => {
      const ids = request.params as { appId: string; id: string };
      return selected().save(
        actor(request),
        ids.appId,
        ids.id,
        request.body as ProviderConnectionChange,
      );
      app.get(
        root + "/apps/:appId/providers/:id/readiness",
        { schema: { params } },
        (request) => {
          const ids = request.params as { appId: string; id: string };
          return selected().readiness(actor(request), ids.appId, ids.id);
        },
      );
    },
  );
  app.put(
    root + "/apps/:appId/providers/:id/credential",
    {
      bodyLimit: 8192,
      schema: {
        params,
        body: {
          type: "object",
          additionalProperties: false,
          required: ["revision", "slot", "value"],
          properties: {
            revision: { type: "integer", minimum: 1, maximum: 2147483646 },
            slot: { type: "string", maxLength: 32 },
            value: {
              anyOf: [
                { type: "string", minLength: 8, maxLength: 4096 },
                { type: "null" },
              ],
            },
          },
        },
      },
    },
    async (request) => {
      const ids = request.params as { appId: string; id: string };
      const body = request.body as {
        revision: number;
        slot: string;
        value: string | null;
      };
      return selected().credential(
        actor(request),
        ids.appId,
        ids.id,
        body.revision,
        body.slot,
        body.value,
      );
    },
  );
}
