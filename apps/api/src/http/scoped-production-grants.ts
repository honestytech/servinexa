import type { FastifyInstance, FastifyRequest } from "fastify";
import type { ControlIdentity } from "@servinexa/contracts";
import type {
  ProductionActivationRequest,
  ProductionMarketScope,
  ProductionStandingRule,
  ProductionWorkspaceSuspension,
} from "@servinexa/contracts";
import type {
  GrantCursor,
  ScopedProductionGrantService,
} from "../application/scoped-production-grants.js";

const identifier = {
  type: "string",
  pattern: "^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$",
};
const integer = { type: "integer", minimum: 0, maximum: 2147483646 };
const text = (maxLength: number) => ({
  type: "string",
  minLength: 1,
  maxLength,
});
const object = (
  properties: Record<string, unknown>,
  required = Object.keys(properties),
) => ({ type: "object", properties, required, additionalProperties: false });
const market = object(
  Object.fromEntries(
    [
      "country",
      "sector",
      "channel",
      "provider",
      "runtime_placement",
      "processing_region",
    ].map((key) => [
      key,
      key === "runtime_placement"
        ? {
            type: "string",
            enum: ["managed_gcp", "customer_premises", "hybrid"],
          }
        : { type: "string", pattern: "^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$" },
    ]),
  ),
);
type Params = {
  tenantId: string;
  appId: string;
  bindingId: string;
  publicationId: string;
};
const scope = (params: Params) => ({
  tenant_id: params.tenantId,
  application_id: params.appId,
  binding_id: params.bindingId,
  publication_id: params.publicationId,
});

/** Mount only inside the existing authenticated/CSRF-protected human control scope.
 * Identity is resolved server-side; bodies cannot supply actors or tenant authority.
 */
export async function registerScopedProductionGrants(
  app: FastifyInstance,
  service: ScopedProductionGrantService,
  identity: (request: FastifyRequest) => Promise<ControlIdentity>,
) {
  await app.register(async (scoped) => {
    scoped.addHook("onRequest", async (_request, reply) => {
      reply.header("Cache-Control", "no-store");
    });
    const root =
      "/control/api/workspaces/:tenantId/apps/:appId/production-grants";
    scoped.get<{Params: Pick<Params, "tenantId" | "appId">}>(
      `${root}/menu-selections`,
      {exposeHeadRoute: false, schema: {params: object({tenantId: identifier, appId: identifier})}},
      async request => service.menuSelections(await identity(request),
        request.params.tenantId, request.params.appId),
    );
    scoped.get<{ Params: { tenantId: string } }>(
      "/control/api/workspaces/:tenantId/production-suspension",
      {
        exposeHeadRoute: false,
        schema: { params: object({ tenantId: identifier }) },
      },
      async (request) => ({
        suspension: await service.workspaceSuspension(
          await identity(request),
          request.params.tenantId,
        ),
      }),
    );
    scoped.put<{
      Params: { tenantId: string };
      Body: {
        expected_revision: number;
        state: ProductionWorkspaceSuspension["state"];
        reason: string;
      };
    }>(
      "/control/api/operator/workspaces/:tenantId/production-suspension",
      {
        bodyLimit: 4096,
        schema: {
          params: object({ tenantId: identifier }),
          body: object({
            expected_revision: integer,
            state: { type: "string", enum: ["active", "suspended"] },
            reason: text(1000),
          }),
        },
      },
      async (request) =>
        service.setWorkspaceSuspension(
          await identity(request),
          request.params.tenantId,
          request.body,
        ),
    );
    scoped.get<{
      Params: Pick<Params, "tenantId" | "appId">;
      Querystring: {
        limit?: string;
        after_binding?: string;
        after_publication?: string;
      };
    }>(
      root,
      {
        exposeHeadRoute: false,
        schema: {
          params: object({ tenantId: identifier, appId: identifier }),
          querystring: object(
            {
              limit: { type: "string", pattern: "^(?:[1-9]|[1-9][0-9]|100)$" },
              after_binding: identifier,
              after_publication: identifier,
            },
            [],
          ),
        },
      },
      async (request) => {
        const { after_binding, after_publication } = request.query;
        // An incomplete cursor cannot silently restart the first page.
        const cursor: GrantCursor | undefined =
          after_binding !== undefined || after_publication !== undefined
            ? {
                binding_id: after_binding ?? "",
                publication_id: after_publication ?? "",
              }
            : undefined;
        return service.list(
          await identity(request),
          request.params.tenantId,
          request.params.appId,
          request.query.limit === undefined
            ? undefined
            : Number(request.query.limit),
          cursor,
        );
      },
    );
    for (const operation of ["request", "approve", "revoke"] as const) {
      scoped.post<{ Params: Params; Body: ProductionActivationRequest }>(
        `${root}/bindings/:bindingId/publications/:publicationId/${operation}`,
        {
          bodyLimit: 4096,
          schema: {
            params: object({
              tenantId: identifier,
              appId: identifier,
              bindingId: identifier,
              publicationId: identifier,
            }),
            body: object({
              request_id: identifier,
              expected_revision: integer,
              expires_at: { type: "number" },
              reason: text(1000),
              expected_eligibility_digest: {type: "string", pattern: "^[a-f0-9]{64}$"},
            }, ["request_id", "expected_revision", "expires_at", "reason"]),
          },
        },
        async (request) =>
          service.change(
            await identity(request),
            scope(request.params),
            request.body,
            operation,
          ),
      );
    }
    scoped.get<{ Params: Params }>(
      `${root}/bindings/:bindingId/publications/:publicationId`,
      {
        exposeHeadRoute: false,
        schema: {
          params: object({
            tenantId: identifier,
            appId: identifier,
            bindingId: identifier,
            publicationId: identifier,
          }),
        },
      },
      async (request) =>
        service.inspectGrant(await identity(request), scope(request.params)),
    );
    scoped.get<{
      Querystring: ProductionMarketScope & { market_profile_id: string };
    }>(
      "/control/api/operator/production-standing-rule",
      {
        exposeHeadRoute: false,
        schema: {
          querystring: object({
            ...market.properties,
            market_profile_id: identifier,
          }),
        },
      },
      async (request) => {
        const { market_profile_id, ...marketScope } = request.query;
        return {
          rule: await service.globalStandingRule(
            await identity(request),
            market_profile_id,
            marketScope,
          ),
        };
      },
    );
    scoped.put<{
      Body: {
        market_profile_id: string;
        market: ProductionMarketScope;
        expected_revision: number;
        state: ProductionStandingRule["state"];
        expires_at: number;
        max_grant_seconds: number;
        reason: string;
      };
    }>(
      "/control/api/operator/production-standing-rule",
      {
        bodyLimit: 4096,
        schema: {
          body: object({
            market_profile_id: identifier,
            market,
            expected_revision: integer,
            state: { type: "string", enum: ["approved", "revoked"] },
            expires_at: { type: "number" },
            max_grant_seconds: {
              type: "integer",
              minimum: 1,
              maximum: 366 * 86400,
            },
            reason: text(1000),
          }),
        },
      },
      async (request) =>
        service.setGlobalRule(
          await identity(request),
          request.body.market_profile_id,
          request.body.market,
          request.body,
        ),
    );
    scoped.get<{
      Params: { tenantId: string };
      Querystring: ProductionMarketScope;
    }>(
      "/control/api/operator/workspaces/:tenantId/production-standing-rule",
      {
        exposeHeadRoute: false,
        schema: {
          params: object({ tenantId: identifier }),
          querystring: market,
        },
      },
      async (request) => ({
        rule: await service.standingRule(
          await identity(request),
          request.params.tenantId,
          request.query,
        ),
      }),
    );
    scoped.put<{
      Params: { tenantId: string };
      Body: {
        market: ProductionMarketScope;
        expected_revision: number;
        state: ProductionStandingRule["state"];
        expires_at: number;
        max_grant_seconds: number;
        reason: string;
      };
    }>(
      "/control/api/operator/workspaces/:tenantId/production-standing-rule",
      {
        bodyLimit: 4096,
        schema: {
          params: object({ tenantId: identifier }),
          body: object({
            market,
            expected_revision: integer,
            state: { type: "string", enum: ["approved", "revoked"] },
            expires_at: { type: "number" },
            max_grant_seconds: {
              type: "integer",
              minimum: 1,
              maximum: 366 * 86400,
            },
            reason: text(1000),
          }),
        },
      },
      async (request) =>
        service.setRule(
          await identity(request),
          request.params.tenantId,
          request.body.market,
          request.body,
        ),
    );
  });
}
