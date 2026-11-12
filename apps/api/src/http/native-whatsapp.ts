import type { FastifyInstance } from "fastify";
import { ControlRejected } from "../application/control-plane.js";

export interface NativeWhatsAppIngress {
  receive(
    connection: string,
    signature: unknown,
    bytes: Buffer,
  ): Promise<string>;
}
export async function registerNativeWhatsApp(
  app: FastifyInstance,
  ingress: NativeWhatsAppIngress,
) {
  await app.register(async (scoped) => {
    scoped.addContentTypeParser(
      "application/x-www-form-urlencoded",
      { parseAs: "buffer", bodyLimit: 65536 },
      (_request, body, done) => done(null, body),
    );
    scoped.post<{ Params: { connectionId: string } }>(
      "/channels/whatsapp/twilio/:connectionId/webhook",
      { bodyLimit: 65536 },
      async (request, reply) => {
        reply.header("Cache-Control", "no-store");
        if (
          !/^[a-f0-9]{32}$/.test(request.params.connectionId) ||
          request.raw.url?.includes("?") ||
          !Buffer.isBuffer(request.body)
        )
          throw new ControlRejected(422, "INVALID_TWILIO_WEBHOOK");
        const response = await ingress.receive(
          request.params.connectionId,
          request.headers["x-twilio-signature"],
          request.body,
        );
        return reply.type("text/xml; charset=utf-8").send(response);
      },
    );
  });
}
