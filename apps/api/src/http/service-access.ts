import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  serviceAudience,
  type ServiceAccess,
} from "../application/service-access.js";
import type { ApplicationEnvironment } from "@servinexa/contracts";

const identifier = { type: "string", pattern: "^[a-f0-9]{32}$" };
const environment = { type: "string", enum: ["sandbox", "production"] };
const object = (properties: Record<string, unknown>) => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
const bearer = (request: FastifyRequest) => {
  const header = request.headers.authorization;
  return header?.startsWith("Bearer ") ? header.slice(7) : undefined;
};

// Register beside (never inside) the ordinary human-authenticated control scope.
export async function registerServiceAccess(
  app: FastifyInstance,
  service: ServiceAccess,
) {
  await app.register(async (scoped) => {
    scoped.addHook("onRequest", async (_request, reply) => {
      reply.header("Cache-Control", "no-store");
    });
    const root = "/control/api/service-access/apps/:appId/credentials";
    scoped.post<{
      Params: { appId: string };
      Body: {
        environment: ApplicationEnvironment;
        audience: typeof serviceAudience;
        ttl_seconds: number;
      };
    }>(
      root,
      {
        bodyLimit: 1024,
        schema: {
          params: object({ appId: identifier }),
          body: object({
            environment,
            audience: { type: "string", const: serviceAudience },
            ttl_seconds: { type: "integer", minimum: 300, maximum: 86400 },
          }),
        },
      },
      (request) =>
        service.issue(bearer(request), request.params.appId, request.body),
    );
    scoped.get<{
      Params: { appId: string };
      Querystring: { environment: ApplicationEnvironment };
    }>(
      root,
      {
        exposeHeadRoute: false,
        schema: {
          params: object({ appId: identifier }),
          querystring: object({ environment }),
        },
      },
      (request) =>
        service.list(
          bearer(request),
          request.params.appId,
          request.query.environment,
        ),
    );
    scoped.post<{
      Params: { appId: string; id: string };
      Body: { environment: ApplicationEnvironment };
    }>(
      root + "/:id/revoke",
      {
        bodyLimit: 1024,
        schema: {
          params: object({ appId: identifier, id: identifier }),
          body: object({ environment }),
        },
      },
      (request) =>
        service.revoke(
          bearer(request),
          request.params.appId,
          request.body.environment,
          request.params.id,
        ),
    );
    scoped.get<{
      Params: { appId: string };
      Querystring: { environment: ApplicationEnvironment };
    }>(
      "/control/service-api/apps/:appId/metadata",
      {
        exposeHeadRoute: false,
        schema: {
          params: object({ appId: identifier }),
          querystring: object({ environment }),
        },
      },
      (request) =>
        service.metadata(
          bearer(request),
          request.params.appId,
          request.query.environment,
        ),
    );
  });
}
