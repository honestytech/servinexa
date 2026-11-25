import type { FastifyInstance, FastifyRequest } from "fastify";
import type { ControlIdentity } from "@servinexa/contracts";
import {
  requireReviewOperator,
  type WhatsAppReview,
} from "../application/whatsapp-review.js";
import { ControlRejected } from "../application/control-policy.js";

export function registerWhatsAppReview(
  app: FastifyInstance,
  actor: (request: FastifyRequest) => ControlIdentity,
  service?: WhatsAppReview,
) {
  const root = "/control/api/operator/whatsapp-review";
  app.get(root, async (request) => {
    requireReviewOperator(actor(request));
    return service ? service.status(actor(request)) : { configured: false };
  });
  const options = { bodyLimit: 512 };
  const enabled = (request: FastifyRequest) => {
    requireReviewOperator(actor(request));
    if (!service) throw new ControlRejected(404, "WHATSAPP_REVIEW_DISABLED");
    return service;
  };
  app.post(root + "/confirmations", options, (request) => {
    const current = enabled(request);
    if (
      !request.body ||
      typeof request.body !== "object" ||
      Array.isArray(request.body) ||
      Object.keys(request.body).length
    )
      throw new ControlRejected(422, "WHATSAPP_REVIEW_CONFIRMATION_REQUIRED");
    return current.prepare(actor(request));
  });
  app.post(root + "/send", options, (request) =>
    enabled(request).send(actor(request), request.body),
  );
}
