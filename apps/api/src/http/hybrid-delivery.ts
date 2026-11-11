import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { canonicalJson, type ControlIdentity } from "@servinexa/contracts";
import type {
  HybridDeliveryRequest,
  HybridEnvelope,
  HybridScope,
} from "@servinexa/runtime";
import { ControlRejected } from "../application/control-policy.js";
import type {
  HybridDeliveryService,
  HybridEnrollmentInput,
  HybridIssueInput,
} from "../application/hybrid-delivery.js";

export async function registerHybridDelivery(
  app: FastifyInstance,
  service: HybridDeliveryService,
  actor: (request: FastifyRequest) => Promise<ControlIdentity>,
) {
  const options = { bodyLimit: 8192 };
  const scope = (request: FastifyRequest): HybridScope => {
    const params = request.params as {
      tenant: string;
      application: string;
      runtime: string;
    };
    return {
      tenantId: params.tenant,
      applicationId: params.application,
      runtimeId: params.runtime,
      environment: "production",
    };
  };
  const send = async (reply: FastifyReply, work: () => Promise<unknown>) => {
    reply
      .header("Cache-Control", "no-store")
      .header("X-Content-Type-Options", "nosniff");
    try {
      return reply
        .type("application/json")
        .send(canonicalJson(await work(), false));
    } catch (error) {
      if (!(error instanceof ControlRejected)) throw error;
      return reply.code(error.status).send({ error: error.code });
    }
  };
  app.post("/control/api/hybrid/enrollments", options, (request, reply) =>
    send(reply, async () =>
      service.enroll(
        await actor(request),
        request.body as HybridEnrollmentInput,
      ),
    ),
  );
  const root =
    "/control/api/hybrid/tenants/:tenant/applications/:application/runtimes/:runtime";
  app.get(root, (request, reply) =>
    send(reply, async () =>
      service.status(await actor(request), scope(request)),
    ),
  );
  app.post(root + "/releases", options, (request, reply) =>
    send(reply, async () =>
      service.issue(
        await actor(request),
        scope(request),
        request.body as HybridIssueInput,
      ),
    ),
  );
  app.post(root + "/revocations", options, (request, reply) =>
    send(reply, async () =>
      service.revoke(
        await actor(request),
        scope(request),
        request.body as { revision: number; reason: string },
      ),
    ),
  );
  app.post(root + "/renewals", options, (request, reply) =>
    send(reply, async () =>
      service.renew(
        await actor(request),
        scope(request),
        request.body as { revision: number; reason: string },
      ),
    ),
  );
  app.post("/runtime/api/hybrid/delivery", options, (request, reply) =>
    send(reply, async () => {
      // Do not trust caller-controlled X-Forwarded-Proto as Runtime transport authentication.
      if (
        !("encrypted" in request.raw.socket) ||
        request.raw.socket.encrypted !== true
      )
        throw new ControlRejected(403, "HYBRID_TLS_REQUIRED");
      return service.retrieve(
        request.body as HybridEnvelope<HybridDeliveryRequest>,
      );
    }),
  );
}
