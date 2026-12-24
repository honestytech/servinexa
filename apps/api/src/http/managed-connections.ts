import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  API_PATHS,
  type ControlIdentity,
  type ManagedConnectionChange,
} from "@servinexa/contracts";
import { ManagedConnections } from "../application/managed-connections.js";

const text = (maxLength: number, minLength = 1) => ({
  type: "string",
  minLength,
  maxLength,
});
const object = (
  properties: Record<string, unknown>,
  required = Object.keys(properties),
) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
const mappings = {
  type: "object",
  maxProperties: 32,
  propertyNames: text(128),
  additionalProperties: text(1024),
};
const configuration = object({
  name: text(120),
  base_url: text(2048),
  method: {
    enum: ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"],
  },
  path: text(1024),
  auth_type: { enum: ["none", "header", "bearer", "basic", "api_key"] },
  auth_header: text(128),
  auth_location: { enum: ["header"] },
  timeout_seconds: { type: "number", exclusiveMinimum: 0, maximum: 5 },
  path_parameters: mappings,
  query_parameters: mappings,
  body_parameters: mappings,
  output_parameters: { ...mappings, additionalProperties: text(1024, 0) },
});
export function registerManagedConnections(
  app: FastifyInstance,
  actor: (request: FastifyRequest) => ControlIdentity,
  service: ManagedConnections,
) {
  const route =
    API_PATHS.control +
    "/connect/apps/:appId/managed-actions/:capability/:version/connection";
  const params = object({
    appId: { type: "string", pattern: "^[a-f0-9]{32}$" },
    capability: { ...text(128), pattern: "^[A-Za-z0-9_.-]+$" },
    version: { ...text(64), pattern: "^[A-Za-z0-9_.-]+$" },
  });
  const capabilityDigest = { type: "string", pattern: "^[a-f0-9]{64}$" };
  app.get(
    route,
    {
      schema: { params, querystring: object({ digest: capabilityDigest }) },
    },
    (request) => {
      const { appId, capability, version } = request.params as {
        appId: string;
        capability: string;
        version: string;
      };
      return service.get(
        actor(request),
        appId,
        capability,
        version,
        (request.query as { digest: string }).digest,
      );
    },
  );
  app.put(
    route,
    {
      bodyLimit: 48 * 1024,
      schema: {
        params,
        body: object(
          {
            capability_digest: capabilityDigest,
            environment: { enum: ["sandbox", "production"] },
            expected_revision: {
              type: "integer",
              minimum: 0,
              maximum: 2147483647,
            },
            registered_revision: { anyOf: [text(128), { type: "null" }] },
            configuration,
            credentials: object(
              {
                secret: { anyOf: [text(4096), { type: "null" }] },
                username: { anyOf: [text(4096), { type: "null" }] },
              },
              [],
            ),
          },
          [
            "capability_digest",
            "environment",
            "expected_revision",
            "registered_revision",
            "configuration",
          ],
        ),
      },
    },
    (request, reply) => {
      const { appId, capability, version } = request.params as {
        appId: string;
        capability: string;
        version: string;
      };
      reply.code(201);
      return service.save(
        actor(request),
        appId,
        capability,
        version,
        request.body as ManagedConnectionChange,
      );
    },
  );
}
