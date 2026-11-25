import type { WhatsAppReviewResult } from "@servinexa/contracts";
import type { WhatsAppReviewConfiguration } from "../config/whatsapp-review.js";
import type { WhatsAppReviewSender } from "../application/whatsapp-review.js";
import { whatsAppReviewDiagnostic } from "../application/whatsapp-review.js";
import {
  EgressPolicy,
  PinnedTransport,
  assertPrivateTransport,
} from "./http-egress.js";

export class MetaReviewSender implements WhatsAppReviewSender {
  readonly #config: WhatsAppReviewConfiguration;
  constructor(
    config: WhatsAppReviewConfiguration,
    private readonly transport = new PinnedTransport(),
  ) {
    this.#config = structuredClone(config);
  }
  async send(): Promise<WhatsAppReviewResult> {
    try {
      assertPrivateTransport();
      const config = this.#config;
      const reply = await this.transport.request(
        new EgressPolicy({
          origin: "https://graph.facebook.com",
          addresses: config.graphAddresses,
        }),
        {
          url: `https://graph.facebook.com/${config.graphVersion}/${config.phoneNumberId}/messages`,
          method: "POST",
          headers: {
            authorization: "Bearer " + config.accessToken,
            "content-type": "application/json",
            accept: "application/json",
          },
          body: Buffer.from(
            JSON.stringify({
              messaging_product: "whatsapp",
              to: config.recipient,
              type: "template",
              template: {
                name: config.template,
                language: { code: config.language },
                ...(config.templateBodyParameters
                  ? {
                      components: [
                        {
                          type: "body",
                          parameters: config.templateBodyParameters.map(
                            (text) => ({ type: "text", text }),
                          ),
                        },
                      ],
                    }
                  : {}),
              },
            }),
          ),
        },
        16384,
        AbortSignal.timeout(10000),
        undefined,
        [200, 400, 401, 403, 404, 429],
      );
      if (
        !/^application\/json(?:\s*;|$)/i.test(
          reply.headers["content-type"] ?? "",
        )
      )
        return { outcome: "unknown" };
      const body: unknown = JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(reply.payload),
      );
      if (!body || typeof body !== "object" || Array.isArray(body))
        return { outcome: "unknown" };
      const result = body as Record<string, unknown>;
      if (
        reply.status === 200 &&
        !result.error &&
        result.messaging_product === "whatsapp" &&
        Array.isArray(result.messages) &&
        result.messages.length === 1 &&
        typeof result.messages[0]?.id === "string" &&
        /^wamid\.[A-Za-z0-9+/=_-]{1,2048}$/.test(result.messages[0].id)
      )
        return { outcome: "accepted" };
      if (
        [400, 401, 403, 404, 429].includes(reply.status) &&
        !result.messages &&
        result.error &&
        typeof result.error === "object" &&
        !Array.isArray(result.error) &&
        Number.isSafeInteger((result.error as Record<string, unknown>).code)
      ) {
        const diagnostic = whatsAppReviewDiagnostic(
          (result.error as Record<string, unknown>).code,
        );
        return diagnostic
          ? { outcome: "rejected", diagnostic }
          : { outcome: "rejected" };
      }
      return { outcome: "unknown" };
    } catch {
      return { outcome: "unknown" };
    }
  }
}
