import type { FastifyInstance, FastifyRequest } from "fastify";
import type { ControlIdentity } from "@servinexa/contracts";
import {
  ControlRejected,
  type ControlVerifier,
} from "../application/control-plane.js";
import type { EmailAuth } from "../infrastructure/email-auth.js";
import type { BrowserSessions } from "./browser-session.js";

const root = "/control/api/auth/email";
const schema = (properties: Record<string, unknown>) => ({
  bodyLimit: 1024,
  schema: {
    querystring: {
      type: "object",
      properties: { portal: { enum: ["customer"] } },
      additionalProperties: false,
    },
    body: {
      type: "object",
      properties,
      required: Object.keys(properties),
      additionalProperties: false,
    },
  },
});
const email = { type: "string", minLength: 3, maxLength: 254 };
const language = { enum: ["en", "fr"] };
const verification = {
  challenge_id: { type: "string", pattern: "^[A-Za-z0-9_-]{43}$" },
  code: { type: "string", pattern: "^[0-9]{8}$" },
};
export function registerEmailAuth(
  app: FastifyInstance,
  verifier: ControlVerifier,
  service?: EmailAuth,
  browserSessions?: BrowserSessions,
) {
  const enabled = () => {
    if (!service) throw new ControlRejected(503, "EMAIL_SIGN_IN_UNAVAILABLE");
    return service;
  };
  const customer = async (
    request: FastifyRequest,
    required: boolean,
  ): Promise<ControlIdentity | undefined> => {
    const header = request.headers.authorization;
    if (!header && !required) return undefined;
    const actor = await verifier.verify(
      header?.startsWith("Bearer ") ? header.slice(7) : undefined,
    );
    if (actor.role === "operator" || !actor.tenant_id)
      throw new ControlRejected(403, "CUSTOMER_REQUIRED");
    return actor;
  };
  app.post(
    root + "/start",
    schema({ email, language, intent: { enum: ["login", "signup"] } }),
    async (request, reply) => {
      const service = enabled();
      await customer(request, false);
      const result = await service.start(
        request.body as {
          email: string;
          language: "en" | "fr";
          intent: "login" | "signup";
        },
        request.raw.socket.remoteAddress ?? "unknown",
      );
      return reply.code(202).send(result);
    },
  );
  app.post(root + "/verify", schema(verification), async (request, reply) => {
    const service = enabled();
    await customer(request, false);
    const result = await service.redeem(
      request.body as { challenge_id: string; code: string },
      request.raw.socket.remoteAddress ?? "unknown",
    );
    if (typeof result.token === "string")
      await browserSessions?.issue(request, reply, result.token, "customer");
    return result;
  });
  app.post(
    root + "/link/start",
    schema({ email, language }),
    async (request, reply) => {
      const service = enabled();
      const actor = await customer(request, true);
      return reply
        .code(202)
        .send(
          await service.start(
            request.body as { email: string; language: "en" | "fr" },
            request.raw.socket.remoteAddress ?? "unknown",
            actor,
          ),
        );
    },
  );
  app.post(root + "/link/verify", schema(verification), async (request) => {
    const service = enabled();
    const actor = await customer(request, true);
    return service.redeem(
      request.body as { challenge_id: string; code: string },
      request.raw.socket.remoteAddress ?? "unknown",
      actor,
    );
  });
}
