import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  API_PATHS,
  type ControlIdentity,
  type OperationRunRequest,
} from "@servinexa/contracts";
import { ControlRejected, requireRole } from "../application/control-policy.js";
import type { OperationRuns } from "../infrastructure/operation-runs.js";

export type OperationAdmission = (
  request: FastifyRequest,
  actor: ControlIdentity,
  applicationId: string,
  runId: string,
) => unknown;

export function registerOperationRuns(
  app: FastifyInstance,
  actor: (request: FastifyRequest) => ControlIdentity,
  service?: Pick<OperationRuns, "run" | "policy">,
  admission?: OperationAdmission,
) {
  const root = API_PATHS.control + "/studio/apps/:appId/operation-runs";
  const identifier = { type: "string", pattern: "^[a-f0-9]{32}$" };
  app.get(
    root,
    {
      schema: {
        params: {
          type: "object",
          properties: { appId: identifier },
          required: ["appId"],
          additionalProperties: false,
        },
      },
    },
    async (request) => {
      requireRole(actor(request));
      const { appId } = request.params as { appId: string };
      return service
        ? service.policy(actor(request), appId)
        : {
            enabled: false,
            verified_channel_admission_required: true,
            automatic_execution: false,
          };
    },
  );
  app.post(
    root + "/:runId",
    {
      bodyLimit: 800 * 1024,
      schema: {
        params: {
          type: "object",
          properties: { appId: identifier, runId: identifier },
          required: ["appId", "runId"],
          additionalProperties: false,
        },
        body: {
          type: "object",
          additionalProperties: false,
          required: ["document", "operation"],
          properties: {
            document: {
              type: "object",
              required: ["definition", "capabilities", "canvas"],
              additionalProperties: false,
              properties: {
                definition: { type: "string", maxLength: 262144 },
                capabilities: { type: "string", maxLength: 262144 },
                canvas: { type: "object" },
              },
            },
            operation: {
              enum: ["create", "get", "input", "confirm", "execute", "recover"],
            },
            revision: { type: "integer", minimum: 1 },
            event: { type: "string", maxLength: 16384 },
            turn_id: identifier,
            input_digest: { type: "string", pattern: "^[a-f0-9]{64}$" },
            confirmed: { type: "boolean" },
            invocation_id: {
              type: "string",
              pattern: "^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$",
            },
          },
        },
      },
    },
    async (request) => {
      if (!service)
        throw new ControlRejected(503, "REGISTERED_OPERATIONS_UNCONFIGURED");
      const { appId, runId } = request.params as {
        appId: string;
        runId: string;
      };
      const identity = actor(request);
      const proof = admission
        ? await admission(request, identity, appId, runId)
        : request.headers["x-servinexa-channel-admission"];
      return service.run(
        identity,
        appId,
        runId,
        request.body as OperationRunRequest,
        proof,
      );
    },
  );
}
