import type { FastifyInstance, FastifyRequest } from "fastify";
import type {
  ControlIdentity,
  SandboxHttpTestRequest,
} from "@servinexa/contracts";
import type { SandboxHttp } from "../infrastructure/sandbox-http.js";
import { ControlRejected, requireRole } from "../application/control-policy.js";
import { sandboxHttpLimits } from "../infrastructure/sandbox-http-store.js";

export function registerSandboxHttp(
  app: FastifyInstance,
  actor: (request: FastifyRequest) => ControlIdentity,
  service?: SandboxHttp,
) {
  const root = "/control/api/connect";
  const id = { type: "string", pattern: "^[a-f0-9]{32}$" };
  const params = {
    type: "object",
    properties: { appId: id, id },
    required: ["appId", "id"],
    additionalProperties: false,
  };
  const scope = (request: FastifyRequest) => {
    if (!service) throw new ControlRejected(503, "SANDBOX_HTTP_DISABLED");
    const ids = request.params as { appId: string; id: string };
    return { actor: actor(request), app: ids.appId, integration: ids.id };
  };
  app.get(root + "/sandbox-http", async (request) => {
    requireRole(actor(request));
    return (
      service?.policy() ?? {
        enabled: false,
        origins: [],
        egress: [],
        limits: { ...sandboxHttpLimits },
      }
    );
  });
  app.put(
    root + "/apps/:appId/integrations/:id/sandbox-credential",
    {
      bodyLimit: 8192,
      schema: {
        params,
        body: {
          type: "object",
          additionalProperties: false,
          required: ["reference", "value"],
          properties: {
            reference: {
              type: "string",
              pattern: "^CONNECTOR_[A-Z0-9_]{1,118}$",
            },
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
      const scoped = scope(request);
      const body = request.body as { reference: string; value: string | null };
      return service!.credential(scoped, body.reference, body.value);
    },
  );
  app.post(
    root + "/apps/:appId/integrations/:id/sandbox-test",
    {
      bodyLimit: 20000,
      schema: {
        params,
        body: {
          type: "object",
          additionalProperties: false,
          required: ["test_id", "confirmed", "inputs"],
          properties: {
            test_id: id,
            confirmed: { const: true },
            inputs: { type: "string", maxLength: 16384, minLength: 2 },
          },
        },
      },
    },
    async (request) => {
      const scoped = scope(request);
      return service!.test(scoped, request.body as SandboxHttpTestRequest);
    },
  );
  app.get(
    root + "/apps/:appId/integrations/:id/sandbox-tests/:testId",
    {
      schema: {
        params: {
          type: "object",
          properties: { appId: id, id, testId: id },
          required: ["appId", "id", "testId"],
          additionalProperties: false,
        },
      },
    },
    async (request) => {
      const scoped = scope(request);
      return service!.result(
        scoped,
        (request.params as { testId: string }).testId,
      );
    },
  );
}
