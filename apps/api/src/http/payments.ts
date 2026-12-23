import { isIP } from "node:net";
import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  MAKUTA_UAT_CALLBACK_PATH,
  MAKUTA_UAT_RETURN_PATH,
  type ControlIdentity,
} from "@servinexa/contracts";
import { ControlRejected, requireRole } from "../application/control-policy.js";
import type { PaymentService } from "../application/payment-service.js";
import { paymentId, paymentOpaque } from "../application/payments.js";
import type { MakutaCallback } from "../application/payments.js";

export interface PaymentCallbacks {
  complete?: (result: MakutaCallback, source: string) => Promise<void>;
  proxy_addresses?: readonly string[];
  ip_filter?: {
    addresses: readonly string[];
    proxy_addresses: readonly string[];
  };
  record: (
    id: string,
    reference: string | undefined,
    source: string,
  ) => Promise<void>;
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
      Object.keys(query).some(
        (key) => !["cursor", "request_id"].includes(key),
      ) ||
      (query.request_id !== undefined &&
        (!paymentId(query.request_id) || query.cursor !== undefined)) ||
      (query.cursor !== undefined &&
        (typeof query.cursor !== "string" || query.cursor.length > 256))
    )
      throw new ControlRejected(422, "INVALID_PAGINATION");
    if (query.request_id !== undefined)
      return service.page(
        actor(request),
        appId,
        connectionId,
        undefined,
        query.request_id as string,
      );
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
  value.startsWith("::ffff:") && isIP(value.slice(7)) === 4
    ? value.slice(7)
    : value;
export function registerPaymentPublicRoutes(
  app: FastifyInstance,
  callbacks?: PaymentCallbacks,
) {
  app.get(MAKUTA_UAT_RETURN_PATH, (request, reply) => {
    const french = /^fr\b/i.test(request.headers["accept-language"] ?? "");
    const title = french ? "Paiement en cours" : "Payment processing";
    const message = french
      ? "Ce retour du navigateur ne confirme pas le paiement. Le résultat est transmis par le prestataire. Revenez dans votre conversation pour consulter le statut."
      : "This browser return does not confirm payment. The payment provider sends the result. Return to your conversation for the status.";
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
  if (!callbacks) return;
  app.post(MAKUTA_UAT_CALLBACK_PATH, { bodyLimit: 2048 }, async (request) => {
    const peer = normalizedAddress(request.raw.socket.remoteAddress ?? "");
    const proxy = (
      callbacks.proxy_addresses ??
      callbacks.ip_filter?.proxy_addresses ??
      []
    ).includes(peer);
    const forwarded = request.headers["x-servinexa-payment-source-ip"];
    const source =
      proxy && typeof forwarded === "string" && isIP(forwarded)
        ? normalizedAddress(forwarded)
        : peer;
    if (callbacks.ip_filter) {
      if (
        (proxy && !(typeof forwarded === "string" && isIP(forwarded))) ||
        !callbacks.ip_filter.addresses.includes(source)
      )
        throw new ControlRejected(403, "PAYMENT_CALLBACK_SOURCE_REJECTED");
    }
    const body = request.body as Record<string, unknown> | null;
    if (
      body &&
      typeof body === "object" &&
      !Array.isArray(body) &&
      paymentOpaque(body.txnId)
    ) {
      if (
        callbacks.complete &&
        body.status !== undefined &&
        body.scope !== undefined
      ) {
        if (
          body.scope !== "ctob" ||
          typeof body.status !== "string" ||
          !["TS", "TF", "TP"].includes(String(body.status)) ||
          (["message", "callbackReference"] as const).some((field) => {
            const value = body[field];
            return (
              value !== undefined &&
              (typeof value !== "string" ||
                !value.isWellFormed() ||
                Buffer.byteLength(value) > (field === "message" ? 1024 : 256))
            );
          })
        )
          throw new ControlRejected(422, "PAYMENT_CALLBACK_INVALID");
        await callbacks.complete(
          {
            txnId: body.txnId,
            scope: "ctob",
            status: body.status as MakutaCallback["status"],
            ...(body.message === undefined
              ? {}
              : { message: body.message as string }),
            ...(body.callbackReference === undefined
              ? {}
              : { callbackReference: body.callbackReference as string }),
          },
          source,
        );
      } else {
        await callbacks.record(
          body.txnId,
          paymentId(body.thirdPartyReference)
            ? body.thirdPartyReference
            : undefined,
          source,
        );
      }
    } else throw new ControlRejected(422, "PAYMENT_CALLBACK_INVALID");
    return { acknowledged: true };
  });
}
