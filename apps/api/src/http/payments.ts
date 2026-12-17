import { isIP } from "node:net";
import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  MAKUTA_UAT_CALLBACK_PATH,
  MAKUTA_UAT_RETURN_PATH,
  type ControlIdentity,
} from "@servinexa/contracts";
import { ControlRejected, requireRole } from "../application/control-policy.js";
import type { PaymentService } from "../application/payment-service.js";
import { paymentOpaque } from "../application/payments.js";

export interface PaymentCallbacks {
  addresses: readonly string[];
  proxy_addresses: readonly string[];
  record: (id: string) => Promise<void>;
}
export function registerPayments(
  app: FastifyInstance,
  actor: (request: FastifyRequest) => ControlIdentity,
  service?: PaymentService,
) {
  const root = "/control/api/payments/apps/:appId";
  const params = {
    type: "object",
    additionalProperties: false,
    required: ["appId"],
    properties: { appId: { type: "string", pattern: "^[a-f0-9]{32}$" } },
  };
  app.get(root + "/status", { schema: { params } }, (request) => {
    const identity = actor(request),
      { appId } = request.params as { appId: string };
    requireRole(identity);
    return service
      ? service.status(identity, appId)
      : { enabled: false, connections: [] };
  });
  if (!service) return;
  const connectionParams = {
    ...params,
    required: ["appId", "connectionId"],
    properties: {
      ...params.properties,
      connectionId: { type: "string", pattern: "^[a-f0-9]{32}$" },
    },
  };
  const payments = root + "/connections/:connectionId/payments";
  app.get(payments, { schema: { params: connectionParams } }, (request) => {
    const { appId, connectionId } = request.params as {
      appId: string;
      connectionId: string;
    };
    const query = request.query as Record<string, unknown>;
    if (
      Object.keys(query).some((key) => key !== "cursor") ||
      (query.cursor !== undefined &&
        (typeof query.cursor !== "string" || query.cursor.length > 256))
    )
      throw new ControlRejected(422, "INVALID_PAGINATION");
    return service.page(
      actor(request),
      appId,
      connectionId,
      query.cursor as string | undefined,
    );
  });
  app.post(
    payments,
    { bodyLimit: 4096, schema: { params: connectionParams } },
    (request) => {
      const { appId, connectionId } = request.params as {
        appId: string;
        connectionId: string;
      };
      return service.create(actor(request), appId, connectionId, request.body);
    },
  );
  app.post(
    payments + "/:paymentId/verify",
    {
      bodyLimit: 1024,
      schema: {
        params: {
          ...connectionParams,
          required: [...connectionParams.required, "paymentId"],
          properties: {
            ...connectionParams.properties,
            paymentId: { type: "string", pattern: "^[a-f0-9]{32}$" },
          },
        },
      },
    },
    (request) => {
      const { appId, connectionId, paymentId } = request.params as {
        appId: string;
        connectionId: string;
        paymentId: string;
      };
      return service.verify(
        actor(request),
        appId,
        connectionId,
        paymentId,
        request.body,
      );
    },
  );
}
const normalizedAddress = (value: string) =>
  value.startsWith("::ffff:") ? value.slice(7) : value;
export function registerPaymentPublicRoutes(
  app: FastifyInstance,
  callbacks?: PaymentCallbacks,
) {
  app.get(MAKUTA_UAT_RETURN_PATH, (request, reply) => {
    const french = /^fr\b/i.test(request.headers["accept-language"] ?? "");
    const title = french
      ? "Paiement à vérifier"
      : "Payment requires verification";
    const message = french
      ? "Ce retour du navigateur ne confirme pas le paiement. Revenez dans votre conversation ; le statut doit être vérifié auprès du prestataire."
      : "This browser return does not confirm payment. Return to your conversation; the status must be verified with the payment provider.";
    return reply
      .type("text/html; charset=utf-8")
      .header("Cache-Control", "no-store")
      .header(
        "Content-Security-Policy",
        "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      )
      .header("Referrer-Policy", "no-referrer")
      .send(
        `<!doctype html><html lang="${french ? "fr" : "en"}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><main><h1>${title}</h1><p>${message}</p></main></html>`,
      );
  });
  if (!callbacks?.addresses.length) return;
  app.post(MAKUTA_UAT_CALLBACK_PATH, { bodyLimit: 2048 }, async (request) => {
    const peer = normalizedAddress(request.raw.socket.remoteAddress ?? "");
    let source = peer;
    if (callbacks.proxy_addresses.includes(peer)) {
      const forwarded = request.headers["x-servinexa-payment-source-ip"];
      source =
        typeof forwarded === "string" && isIP(forwarded) ? forwarded : "";
    }
    if (!callbacks.addresses.includes(source)) return { acknowledged: true };
    const body = request.body as Record<string, unknown> | null;
    if (
      body &&
      typeof body === "object" &&
      !Array.isArray(body) &&
      paymentOpaque(body.txnId)
    )
      await callbacks.record(body.txnId);
    return { acknowledged: true };
  });
}
