import type { FastifyInstance, FastifyRequest } from "fastify";
import type {
  CommercialAcceptanceRequest,
  CommercialActivationRequest,
  CommercialOfferRequest,
  CommercialProfileChange,
  ControlIdentity,
} from "@servinexa/contracts";
import type { CommercialOnboardingService } from "../application/commercial-onboarding.js";
import { ControlRejected } from "../application/control-policy.js";

export async function registerCommercialOnboarding(
  app: FastifyInstance,
  service: CommercialOnboardingService,
  actor: (request: FastifyRequest) => ControlIdentity,
) {
  const root = "/control/api/commercial/tenants/:tenant";
  const params = (request: FastifyRequest) =>
    request.params as { tenant: string; id: string };
  app.get(root, (request) => {
    const query = request.query as Record<string, string>;
    if (
      Object.keys(query).some((key) => key !== "offset") ||
      (query.offset !== undefined && !/^[0-9]{1,10}$/.test(query.offset))
    )
      throw new ControlRejected(422, "INVALID_COMMERCIAL_INPUT");
    return service.status(
      actor(request),
      params(request).tenant,
      Number(query.offset ?? "0"),
    );
  });
  app.get(root + "/offers/:id", (request) =>
    service.offer(actor(request), params(request).tenant, params(request).id),
  );
  const options = { bodyLimit: 32768 };
  app.post(root + "/profile", options, (request) =>
    service.configure(
      actor(request),
      params(request).tenant,
      request.body as CommercialProfileChange,
    ),
  );
  app.post(root + "/offers", options, (request) =>
    service.publishOffer(
      actor(request),
      params(request).tenant,
      request.body as CommercialOfferRequest,
    ),
  );
  app.post(root + "/acceptances", options, (request) =>
    service.accept(
      actor(request),
      params(request).tenant,
      request.body as CommercialAcceptanceRequest,
    ),
  );
  app.post(root + "/activations", options, (request) =>
    service.activate(
      actor(request),
      params(request).tenant,
      request.body as CommercialActivationRequest,
    ),
  );
  app.post(root + "/activations/:id/reconcile", options, (request) => {
    if (
      request.body !== undefined &&
      (request.body === null ||
        typeof request.body !== "object" ||
        Array.isArray(request.body) ||
        Object.keys(request.body).length)
    )
      throw new ControlRejected(422, "INVALID_COMMERCIAL_INPUT");
    return service.reconcile(
      actor(request),
      params(request).tenant,
      params(request).id,
    );
  });
}
