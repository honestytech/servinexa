import type { FastifyInstance, FastifyRequest } from "fastify";
import { ControlRejected } from "../application/control-policy.js";
import type { MetaOnboardingService } from "../application/meta-onboarding.js";

export interface MetaOnboardingHttp<Actor> {
  origin: string;
  principal(request: FastifyRequest): Promise<Actor>;
  service: MetaOnboardingService<Actor>;
}
export function registerMetaOnboarding<Actor>(
  app: FastifyInstance,
  portal?: MetaOnboardingHttp<Actor>,
) {
  app.register(
    async (scoped) => {
      scoped.setErrorHandler((error, _request, reply) => {
        const known = error instanceof ControlRejected;
        return reply
          .code(known ? error.status : 503)
          .send({ error: known ? error.code : "META_ONBOARDING_UNAVAILABLE" });
      });
      scoped.addHook("onRequest", async (request, reply) => {
        reply.header("Cache-Control", "no-store");
        if (!portal) throw new ControlRejected(404, "META_ONBOARDING_DISABLED");
        if (
          Object.keys(request.query as object).length ||
          request.headers["sec-fetch-site"] !== "same-origin" ||
          (request.method !== "GET" &&
            (request.headers.origin !== portal.origin ||
              request.headers["content-type"]?.split(";")[0]?.trim() !==
                "application/json"))
        )
          throw new ControlRejected(403, "META_ONBOARDING_REQUEST_REJECTED");
      });
      const context = async (request: FastifyRequest) => {
        const params = request.params as {
          tenantId: string;
          applicationId: string;
          id: string;
        };
        return {
          actor: await portal!.principal(request),
          scope: {
            tenantId: params.tenantId,
            applicationId: params.applicationId,
          },
          id: params.id,
        };
      };
      scoped.post(
        "",
        { bodyLimit: 1024, logLevel: "silent" },
        async (request) => {
          const { actor, scope } = await context(request);
          return portal!.service.start(actor, scope, request.body);
        },
      );
      scoped.get("/:id", { logLevel: "silent" }, async (request) => {
        const { actor, scope, id } = await context(request);
        return portal!.service.status(actor, scope, id);
      });
      scoped.post(
        "/:id/complete",
        { bodyLimit: 12288, logLevel: "silent" },
        async (request) => {
          const { actor, scope, id } = await context(request);
          return portal!.service.complete(actor, scope, id, request.body);
        },
      );
      scoped.post(
        "/:id/cancel",
        { bodyLimit: 512, logLevel: "silent" },
        async (request) => {
          const { actor, scope, id } = await context(request);
          return portal!.service.cancel(actor, scope, id, request.body);
        },
      );
    },
    {
      prefix:
        "/control/api/tenants/:tenantId/applications/:applicationId/meta-onboarding",
    },
  );
}
