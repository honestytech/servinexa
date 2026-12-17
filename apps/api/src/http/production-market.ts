import type { FastifyInstance, FastifyRequest } from "fastify";
import type { ControlIdentity, ProductionMarketQualificationChange } from "@servinexa/contracts";
import type { ProductionMarketService } from "../application/production-market.js";

export async function registerProductionMarket(
  app: FastifyInstance,
  service: ProductionMarketService,
  actor: (request: FastifyRequest) => ControlIdentity,
) {
  app.get("/control/api/operator/production-market-profiles", {
    exposeHeadRoute: false,
    schema: {querystring: {type: "object", additionalProperties: false}},
  }, (request) => service.listProfiles(actor(request)));
  const path = "/control/api/operator/workspaces/:tenantId/production-market-qualification";
  const params = {
    type: "object", required: ["tenantId"], additionalProperties: false,
    properties: {tenantId: {type: "string", pattern: "^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$"}},
  };
  app.get<{Params: {tenantId: string}}>(path, {
    exposeHeadRoute: false, schema: {params, querystring: {type: "object", additionalProperties: false}},
  }, (request) => service.get(actor(request), request.params.tenantId));
  app.put<{Params: {tenantId: string}; Body: ProductionMarketQualificationChange}>(path, {
    bodyLimit: 4096,
    schema: {
      params,
      body: {
        type: "object", additionalProperties: false,
        required: ["expected_revision", "profile_id", "sector", "state", "expires_at", "reason"],
        properties: {
          expected_revision: {type: "integer", minimum: 0, maximum: 2147483646},
          profile_id: {type: "string", minLength: 1, maxLength: 128},
          sector: {type: "string", minLength: 1, maxLength: 80},
          state: {enum: ["approved", "revoked"]},
          expires_at: {type: "number"},
          reason: {type: "string", minLength: 1, maxLength: 1000},
        },
      },
    },
  }, (request) => service.change(actor(request), request.params.tenantId, request.body));
}
