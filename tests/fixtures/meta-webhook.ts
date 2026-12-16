import { createHmac, randomBytes } from "node:crypto";
import { canonicalJson } from "@servinexa/contracts";
import type { MetaWebhookAccount } from "../../apps/api/src/application/meta-webhook-ingress.js";
import type { MetaWebhookIngressConfiguration } from "../../apps/api/src/config/meta-webhook.js";

const id = () => randomBytes(16).toString("hex");
const asset = () => BigInt("0x" + randomBytes(8).toString("hex")).toString();
export function metaWebhookFixture(): MetaWebhookIngressConfiguration {
  return {
    purpose: "meta-webhook-ingress",
    appSlot: "servinexa-connect",
    verifyToken: randomBytes(32).toString("hex"),
    appId: asset(),
    appSecret: id(),
    accounts: ["own", "partner"].map((kind) => ({
      tenantId: kind + "-" + id(),
      applicationId: id(),
      connectionId: id(),
      revision: 1,
      wabaId: asset(),
      phoneNumberId: asset(),
    })),
  };
}
export function metaWebhookBody(
  accounts: MetaWebhookAccount[],
  options: { id?: string; text?: string; status?: string } = {},
): Buffer {
  return Buffer.from(
    canonicalJson({
      object: "whatsapp_business_account",
      entry: accounts.map((account) => ({
        id: account.wabaId,
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { phone_number_id: account.phoneNumberId },
              ...(options.status
                ? {
                    statuses: [
                      {
                        id: options.id ?? "wamid.synthetic.same-id",
                        timestamp: "1000",
                        status: options.status,
                        recipient_id: "15550000123",
                      },
                    ],
                  }
                : {
                    messages: [
                      {
                        id: options.id ?? "wamid.synthetic.same-id",
                        timestamp: "1000",
                        from: "15550000123",
                        type: "text",
                        text: {
                          body: options.text ?? "Synthetic private message",
                        },
                      },
                    ],
                  }),
            },
          },
        ],
      })),
    }),
  );
}
export function metaWebhookSignature(
  config: MetaWebhookIngressConfiguration,
  bytes: Buffer,
) {
  return (
    "sha256=" +
    createHmac("sha256", config.appSecret).update(bytes).digest("hex")
  );
}
