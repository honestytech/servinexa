import { createHmac, timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { ControlRejected } from "../application/control-plane.js";
import {
  decodeMetaEnvelope,
  metaFail,
  metaObject,
  type MetaConnection,
  type MetaSecretResolver,
} from "../application/meta-whatsapp.js";
import type { PostgresMetaStore } from "../infrastructure/meta-whatsapp-store.js";

const equal = (left: string, right: string) => {
  const a = createHmac("sha256", "servinexa.meta.verification")
    .update(left)
    .digest();
  const b = createHmac("sha256", "servinexa.meta.verification")
    .update(right)
    .digest();
  return timingSafeEqual(a, b);
};
async function appSecret(
  connections: MetaConnection[],
  secrets: MetaSecretResolver,
  kind: "app_secret" | "verify_token",
) {
  const values = await Promise.all(
    connections.map((connection) =>
      secrets.resolve(connection, connection.secrets[kind]),
    ),
  );
  if (!values.length || values.some((value) => !equal(value, values[0]!)))
    return metaFail(503, "META_APP_CONFIGURATION_CONFLICT");
  return values[0]!;
}
export function registerNativeMeta(
  app: FastifyInstance,
  store: PostgresMetaStore,
  secrets: MetaSecretResolver,
) {
  void app.register(async (scoped) => {
    scoped.removeContentTypeParser("application/json");
    scoped.addContentTypeParser(
      "application/json",
      { parseAs: "buffer", bodyLimit: 256 * 1024 },
      (_request, body, done) => done(null, body),
    );
    scoped.setErrorHandler((error, _request, reply) => {
      if (error instanceof ControlRejected)
        return reply.code(error.status).send({ error: error.code });
      const code = (error as { statusCode?: number }).statusCode;
      return reply
        .code(code && code >= 400 && code < 500 ? code : 503)
        .send({ error: "META_WEBHOOK_REJECTED" });
    });
    const path = "/webhooks/meta/whatsapp/:appSlot";
    scoped.get<{ Params: { appSlot: string } }>(
      path,
      async (request, reply) => {
        const connections = await store.connections(request.params.appSlot);
        const query = metaObject(request.query);
        const token = query["hub.verify_token"],
          challenge = query["hub.challenge"];
        if (
          query["hub.mode"] !== "subscribe" ||
          typeof token !== "string" ||
          token.length > 4096 ||
          typeof challenge !== "string" ||
          !/^[A-Za-z0-9_-]{1,512}$/.test(challenge) ||
          !equal(token, await appSecret(connections, secrets, "verify_token"))
        )
          metaFail(403, "META_VERIFICATION_DENIED");
        return reply
          .header("cache-control", "no-store")
          .type("text/plain")
          .send(challenge);
      },
    );
    scoped.post<{ Params: { appSlot: string } }>(
      path,
      {
        bodyLimit: 256 * 1024,
      },
      async (request, reply) => {
        const connections = await store.connections(request.params.appSlot);
        const signature = request.headers["x-hub-signature-256"];
        if (
          !Buffer.isBuffer(request.body) ||
          request.headers["content-encoding"] ||
          typeof signature !== "string" ||
          !/^sha256=[a-f0-9]{64}$/.test(signature)
        )
          metaFail(401, "META_SIGNATURE_DENIED");
        const bytes = request.body as Buffer;
        const expected = createHmac(
          "sha256",
          await appSecret(connections, secrets, "app_secret"),
        )
          .update(bytes)
          .digest();
        if (
          !timingSafeEqual(
            expected,
            Buffer.from((signature as string).slice(7), "hex"),
          )
        )
          metaFail(401, "META_SIGNATURE_DENIED");
        let payload: unknown;
        try {
          payload = JSON.parse(
            new TextDecoder("utf-8", { fatal: true }).decode(bytes),
          );
        } catch {
          return metaFail(422, "META_INVALID_PAYLOAD");
        }
        const items = decodeMetaEnvelope(payload, connections);
        await store.accept(request.params.appSlot, bytes, items);
        return reply.code(200).send({ received: true });
      },
    );
  });
}
