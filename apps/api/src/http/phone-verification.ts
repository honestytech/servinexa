import type { FastifyInstance, FastifyRequest } from "fastify";
import type {
  ControlIdentity,
  PhoneVerificationChange,
} from "@servinexa/contracts";
import { ControlRejected } from "../application/control-policy.js";
import type { PostgresPhoneVerificationStore } from "../infrastructure/phone-verification-store.js";
import type { PhoneVerificationTests } from "../application/phone-verification-test.js";

export function registerPhoneVerification(
  app: FastifyInstance,
  actor: (request: FastifyRequest) => ControlIdentity,
  store?: PostgresPhoneVerificationStore,
  tests?: PhoneVerificationTests,
) {
  const path = "/control/api/connect/apps/:appId/phone-verification";
  const params = {
    type: "object",
    properties: { appId: { type: "string", pattern: "^[a-f0-9]{32}$" } },
    required: ["appId"],
    additionalProperties: false,
  };
  app.get(path, { schema: { params } }, async (request) => {
    if (!store)
      return {
        available: false,
        revision: 0,
        enabled: false,
        account_sid: "",
        service_sid: "",
        credential_configured: false,
      };
    return store.settings(
      actor(request),
      (request.params as { appId: string }).appId,
    );
  });
  app.put(
    path,
    {
      bodyLimit: 1024,
      schema: {
        params,
        body: {
          type: "object",
          properties: {
            revision: { type: "integer", minimum: 0, maximum: 2147483646 },
            enabled: { type: "boolean" },
            account_sid: { type: "string", pattern: "^AC[a-fA-F0-9]{32}$" },
            service_sid: { type: "string", pattern: "^VA[a-fA-F0-9]{32}$" },
            auth_token: { type: "string", pattern: "^[a-fA-F0-9]{32}$" },
          },
          required: ["revision", "enabled", "account_sid", "service_sid"],
          additionalProperties: false,
        },
      },
    },
    async (request) => {
      if (!store)
        throw new ControlRejected(503, "PHONE_VERIFICATION_UNAVAILABLE");
      return store.configure(
        actor(request),
        (request.params as { appId: string }).appId,
        request.body as PhoneVerificationChange,
      );
    },
  );
  app.post(
    path + "/tests/:id",
    {
      bodyLimit: 1024,
      schema: {
        params: {
          type: "object",
          properties: {
            appId: { type: "string", pattern: "^[a-f0-9]{32}$", maxLength: 32 },
            id: { type: "string", pattern: "^[a-f0-9]{32}$", maxLength: 32 },
          },
          required: ["appId", "id"],
          additionalProperties: false,
        },
        body: {
          oneOf: [
            {
              type: "object",
              properties: {
                operation: { const: "send" },
                phone: {
                  type: "string",
                  pattern: "^\\+[1-9][0-9]{7,14}$",
                  maxLength: 16,
                },
                consent: { const: true },
              },
              required: ["operation", "phone", "consent"],
              additionalProperties: false,
            },
            {
              type: "object",
              properties: {
                operation: { const: "check" },
                code: {
                  type: "string",
                  pattern: "^[0-9]{4,10}$",
                  maxLength: 10,
                },
              },
              required: ["operation", "code"],
              additionalProperties: false,
            },
            {
              type: "object",
              properties: {
                operation: { const: "resend" },
                consent: { const: true },
              },
              required: ["operation", "consent"],
              additionalProperties: false,
            },
            {
              type: "object",
              properties: { operation: { const: "cancel" } },
              required: ["operation"],
              additionalProperties: false,
            },
          ],
        },
      },
    },
    async (request) => {
      if (!tests)
        throw new ControlRejected(503, "PHONE_VERIFICATION_UNAVAILABLE");
      const { appId, id } = request.params as { appId: string; id: string };
      return tests.run(
        actor(request),
        appId,
        id,
        request.body as Parameters<PhoneVerificationTests["run"]>[3],
      );
    },
  );
}
