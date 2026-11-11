import type { FastifyInstance, FastifyRequest } from "fastify";
import type { ControlIdentity } from "@servinexa/contracts";
import type { PlatformService } from "../application/platform.js";
import { ControlRejected, requireRole } from "../application/control-plane.js";

const text = (maxLength: number, minLength = 0) => ({
  type: "string",
  maxLength,
  minLength,
});
const revision = { type: "integer", minimum: 1, maximum: 2147483647 };
const object = (
  properties: Record<string, unknown>,
  required = Object.keys(properties),
) => ({ type: "object", properties, required, additionalProperties: false });
export async function registerPlatform(
  app: FastifyInstance,
  service: PlatformService,
  actor: (request: FastifyRequest) => ControlIdentity,
) {
  const root = "/control/api/platform";
  app.get(root + "/onboarding", (request) => service.get(actor(request)));
  const documentId = { type: "string", pattern: "^[a-f0-9]{32}$" };
  const documentQuery = {
    revision: { type: "string", pattern: "^[1-9][0-9]{0,9}$" },
  };
  const documents = () => {
    if (!service.documents)
      throw new ControlRejected(501, "PRIVATE_DOCUMENTS_UNAVAILABLE");
    return service.documents;
  };
  const download = async (
    request: FastifyRequest,
    reply: import("fastify").FastifyReply,
    tenant: string,
  ) => {
    const id = (request.params as { id: string }).id;
    const result = await documents().download(actor(request), tenant, id);
    const extension =
      result.content_type === "application/pdf"
        ? "pdf"
        : result.content_type === "image/png"
          ? "png"
          : "jpg";
    return reply
      .type(result.content_type)
      .header(
        "Content-Disposition",
        `attachment; filename="${id}.${extension}"`,
      )
      .header("X-Content-Type-Options", "nosniff")
      .header("Content-Security-Policy", "sandbox; default-src 'none'")
      .send(Buffer.from(result.bytes));
  };
  app.get(
    root + "/onboarding/documents/:id",
    { schema: { params: object({ id: documentId }) } },
    (request, reply) => download(request, reply, requireRole(actor(request))),
  );
  app.get(
    root + "/tenants/:tenantId/documents/:id",
    {
      schema: {
        params: object({
          tenantId: { type: "string", pattern: "^[A-Za-z0-9_.-]{1,64}$" },
          id: documentId,
        }),
      },
    },
    (request, reply) =>
      download(
        request,
        reply,
        (request.params as { tenantId: string }).tenantId,
      ),
  );
  app.delete(
    root + "/onboarding/documents/:id",
    {
      schema: {
        params: object({ id: documentId }),
        querystring: object(documentQuery),
      },
    },
    async (request) => {
      await documents().remove(
        actor(request),
        (request.params as { id: string }).id,
        Number((request.query as { revision: string }).revision),
      );
      return service.get(actor(request));
    },
  );
  await app.register(async (scoped) => {
    scoped.addContentTypeParser(
      ["application/pdf", "image/png", "image/jpeg"],
      { parseAs: "buffer", bodyLimit: 5 * 1024 * 1024 },
      (_request, body, done) => done(null, body),
    );
    scoped.post(
      root + "/onboarding/documents",
      {
        bodyLimit: 5 * 1024 * 1024,
        schema: {
          querystring: object(
            {
              ...documentQuery,
              category: {
                enum: ["business_registration", "representative_authorization"],
              },
              expires_at: {
                type: "string",
                pattern: "^[0-9]{1,13}(\\.[0-9]{1,6})?$",
              },
            },
            ["revision", "category"],
          ),
        },
      },
      async (request) => {
        const query = request.query as {
          revision: string;
          category: string;
          expires_at?: string;
        };
        if (!Buffer.isBuffer(request.body))
          throw new ControlRejected(422, "INVALID_DOCUMENT");
        await documents().upload(actor(request), {
          revision: Number(query.revision),
          category: query.category,
          content_type: (request.headers["content-type"] ?? "")
            .split(";")[0]!
            .trim(),
          expires_at:
            query.expires_at === undefined ? null : Number(query.expires_at),
          bytes: request.body,
        });
        return service.get(actor(request));
      },
    );
  });
  app.put(
    root + "/onboarding",
    {
      schema: {
        body: object({
          revision,
          profile: object(
            {
              name: text(120, 1),
              country: { type: "string", pattern: "^[A-Z]{2}$" },
              registration_number: text(120),
              business_address: text(500),
              representative_name: text(120),
              representative_email: text(254, 1),
              service_description: text(2000),
            },
            ["name", "country", "representative_email"],
          ),
        }),
      },
    },
    (request) => {
      const body = request.body as { revision: number; profile: unknown };
      return service.save(actor(request), body.profile, body.revision);
    },
  );
  app.post(
    root + "/onboarding/submit",
    { schema: { body: object({ revision }) } },
    (request) =>
      service.submit(
        actor(request),
        (request.body as { revision: number }).revision,
      ),
  );
  app.get(root + "/members", (request) => service.members(actor(request)));
  const params = object({
    tenantId: { type: "string", pattern: "^[A-Za-z0-9_.-]{1,64}$" },
  });
  const productionStatus = (request: FastifyRequest, tenant: string) => {
    const identity = actor(request);
    if (identity.role !== "operator" && requireRole(identity) !== tenant)
      throw new ControlRejected(403, "FORBIDDEN");
    return (
      service.production?.status(identity, tenant) ?? {
        configured: false,
        production_allowed: false,
        state: "inactive",
        revision: 0,
        expires_at: null,
        blockers: ["PRODUCTION_NOT_CONFIGURED"],
        grants: [],
        candidates: [],
      }
    );
  };
  app.get(root + "/production", (request) =>
    productionStatus(request, requireRole(actor(request))),
  );
  app.get(
    root + "/tenants/:tenantId/production",
    { schema: { params } },
    (request) =>
      productionStatus(
        request,
        (request.params as { tenantId: string }).tenantId,
      ),
  );
  app.post(
    root + "/tenants/:tenantId/workspace-approval",
    {
      schema: {
        params,
        body: object(
          {
            revision: { ...revision, minimum: 0 },
            state: { enum: ["approved", "revoked"] },
            reason: text(2000, 1),
            reference: {
              type: "string",
              pattern: "^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,199}$",
            },
            expires_at: { type: "number", exclusiveMinimum: 0 },
          },
          ["revision", "state", "reason"],
        ),
      },
    },
    (request) => {
      if (actor(request).role !== "operator")
        throw new ControlRejected(403, "OPERATOR_REQUIRED");
      if (!service.production)
        throw new ControlRejected(409, "PRODUCTION_NOT_CONFIGURED");
      return service.production.changeWorkspaceApproval(
        actor(request),
        (request.params as { tenantId: string }).tenantId,
        request.body as Parameters<
          NonNullable<PlatformService["production"]>["changeWorkspaceApproval"]
        >[2],
      );
    },
  );
  app.post(
    root + "/tenants/:tenantId/production",
    {
      schema: {
        params,
        body: object(
          {
            revision: { ...revision, minimum: 0 },
            state: { enum: ["active", "suspended"] },
            reason: text(2000, 1),
            evidence_ref: {
              type: "string",
              pattern: "^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,199}$",
            },
            expires_at: { type: "number", exclusiveMinimum: 0 },
            grants: {
              type: "array",
              minItems: 1,
              maxItems: 20,
              items: object({
                binding_id: { type: "string", pattern: "^[a-f0-9]{32}$" },
                version_id: { type: "string", pattern: "^[a-f0-9]{32}$" },
              }),
            },
          },
          ["revision", "state", "reason"],
        ),
      },
    },
    (request) => {
      if (actor(request).role !== "operator")
        throw new ControlRejected(403, "OPERATOR_REQUIRED");
      if (!service.production)
        throw new ControlRejected(409, "PRODUCTION_NOT_CONFIGURED");
      return service.production.change(
        actor(request),
        (request.params as { tenantId: string }).tenantId,
        request.body as Parameters<
          NonNullable<PlatformService["production"]>["change"]
        >[2],
      );
    },
  );
  const invitation = object({
    email: text(254, 1),
    role: { enum: ["admin", "editor", "viewer"] },
  });
  app.post(root + "/members", { schema: { body: invitation } }, (request) => {
    const source = request.body as {
      email: string;
      role: "admin" | "editor" | "viewer";
    };
    return service.invite(
      actor(request),
      actor(request).tenant_id ?? "",
      source.email,
      source.role,
    );
  });
  app.post(
    root + "/tenants/:tenantId/members",
    { schema: { params, body: invitation } },
    (request) => {
      const source = request.body as {
        email: string;
        role: "admin" | "editor" | "viewer";
      };
      return service.invite(
        actor(request),
        (request.params as { tenantId: string }).tenantId,
        source.email,
        source.role,
      );
    },
  );
  const memberParams = object({
    id: { type: "string", pattern: "^[a-f0-9]{32}$" },
  });
  app.put(
    root + "/members/:id",
    {
      schema: {
        params: memberParams,
        body: object({ role: { enum: ["admin", "editor", "viewer"] } }),
      },
    },
    (request) =>
      service.changeMember(
        actor(request),
        (request.params as { id: string }).id,
        (request.body as { role: "admin" | "editor" | "viewer" }).role,
      ),
  );
  app.delete(
    root + "/members/:id",
    { schema: { params: memberParams } },
    (request) =>
      service.changeMember(
        actor(request),
        (request.params as { id: string }).id,
        null,
      ),
  );
  app.get(
    root + "/tenants/:tenantId/onboarding",
    { schema: { params } },
    (request) =>
      service.get(
        actor(request),
        (request.params as { tenantId: string }).tenantId,
      ),
  );
  app.get(
    root + "/tenants/:tenantId/members",
    { schema: { params } },
    (request) =>
      service.members(
        actor(request),
        (request.params as { tenantId: string }).tenantId,
      ),
  );
  app.post(
    root + "/tenants/:tenantId/review",
    {
      schema: {
        params,
        body: object(
          {
            revision,
            status: {
              enum: [
                "under_review",
                "needs_information",
                "approved",
                "rejected",
                "suspended",
              ],
            },
            reason: text(2000, 1),
            review_due_at: { type: ["number", "null"], exclusiveMinimum: 0 },
          },
          ["revision", "status", "reason"],
        ),
      },
    },
    (request) =>
      service.review(
        actor(request),
        (request.params as { tenantId: string }).tenantId,
        request.body as Parameters<PlatformService["review"]>[2],
      ),
  );
}
