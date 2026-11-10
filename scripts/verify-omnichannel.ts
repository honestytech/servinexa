import { createHmac, randomUUID } from "node:crypto";
import { ControlClient } from "@servinexa/api-client";
import type {
  UssdFields,
  WhatsAppInbound,
  WhatsAppStatus,
} from "@servinexa/contracts";
export async function verifyOmnichannel(api: string, credentials: {
  admin: string; account: string; webhookKey: Uint8Array;
}) {
  if (
    !/^http:\/\/127\.0\.0\.1:\d+$/.test(api) ||
    process.env.NODE_ENV === "production"
  )
    throw new Error("Owned loopback demo required");
  const client = new ControlClient(credentials.admin, api);
  const app = await client.createApplication("Local omnichannel demonstration");
  const template = (await client.templates()).items[1]!;
  const capabilities = JSON.parse(template.capabilities) as {
    id: string;
    contract_version: string;
  }[];
  for (const capability of capabilities)
    await client.configureMock(
      app.id,
      "Fixture",
      JSON.stringify(capability),
      template.responses[capability.id + ":" + capability.contract_version]!,
    );
  const draft = await client.saveDraft(app.id, template, "Three channels", 0);
  const version = await client.publish(app.id, draft);
  const ussd = await client.bindUssd(app.id, version.id, "777606");
  const chat = await client.bindChannel(app.id, "web_chat", version.id, {
    fr: {
      category: { message: "Saisissez une catégorie synthétique." },
      description: { message: "Décrivez la demande synthétique." },
      submit: { message: "Confirmez cette simulation. Aucun service externe ne sera contacté." },
      done: { message: "Référence simulée; aucune demande externe." },
      failed: { message: "Simulation annulée ou échouée." },
    },
  });
  await client.bindChannel(
    app.id,
    "whatsapp",
    version.id,
    {},
    credentials.account,
  );
  const external = "demo-" + randomUUID();
  async function webhook(event: WhatsAppInbound | WhatsAppStatus) {
    const body = JSON.stringify({ issued_at: Date.now() / 1000, event });
    const response = await fetch(
      api + "/channels/whatsapp/" + credentials.account + "/webhook",
      {
        method: "POST",
        body,
        headers: {
          "content-type": "application/json",
          "x-hub-signature-256":
            "sha256=" +
            createHmac("sha256", credentials.webhookKey)
              .update(body)
              .digest("hex"),
        },
      },
    );
    if (!response.ok)
      throw new Error(
        "Signed local webhook failed: " + (await response.text()),
      );
    return (await response.json()) as {
      outbound_id: string;
      conversation_id: string;
    };
  }
  let browser = await client.startChat(chat.id, external, "en");
  const fields: UssdFields = {
    SEQUENCE: "0",
    END_OF_SESSION: "FALSE",
    LANGUAGE: "ENG",
    SESSION_ID: external,
    SERVICE_KEY: ussd.service_key!,
    MOBILE_NUMBER: "243000000000",
    USSD_BODY: "",
  };
  let carrier = await client.ussd(app.id, fields);
  if (!carrier.response.USSD_BODY.includes(browser.interaction.message))
    throw new Error("Initial USSD/Chat interaction mismatch");
  let messaging = await webhook({
    kind: "message",
    event_id: external + "-0",
    message_id: external + "-0",
    conversation_id: external,
    sender: "synthetic-demo-sender",
    sent_at: Date.now() / 1000,
    locale: "en",
  });
  await client.dispatchWhatsApp(
    app.id,
    messaging.conversation_id,
    messaging.outbound_id,
  );
  for (const [index, text] of [
    "synthetic",
    "Synthetic omnichannel request",
  ].entries()) {
    browser = await client.chatInput(
      browser.id,
      external + "-chat-" + index,
      index + 1,
      { type: "text", text },
    );
    carrier = await client.ussd(app.id, {
      ...fields,
      SEQUENCE: String(index + 1),
      USSD_BODY: text,
    });
    if (!carrier.response.USSD_BODY.includes(browser.interaction.message))
      throw new Error("USSD/Chat transition mismatch");
    messaging = await webhook({
      kind: "message",
      event_id: external + "-" + (index + 1),
      message_id: external + "-" + (index + 1),
      conversation_id: external,
      sender: "synthetic-demo-sender",
      sent_at: Date.now() / 1000,
      locale: "en",
      input: { type: "text", text },
      reply_to: messaging.outbound_id,
    });
    await client.dispatchWhatsApp(
      app.id,
      messaging.conversation_id,
      messaging.outbound_id,
    );
  }
  browser = await client.chatInput(browser.id, external + "-chat-confirm", 3, {
    type: "confirmation",
    confirmed: true,
  });
  carrier = await client.ussd(app.id, {
    ...fields,
    SEQUENCE: "3",
    USSD_BODY: "1",
  });
  messaging = await webhook({
    kind: "message",
    event_id: external + "-3",
    message_id: external + "-3",
    conversation_id: external,
    sender: "synthetic-demo-sender",
    sent_at: Date.now() / 1000,
    locale: "en",
    input: { type: "confirmation", confirmed: true },
    reply_to: messaging.outbound_id,
  });
  const outbound = await client.dispatchWhatsApp(
    app.id,
    messaging.conversation_id,
    messaging.outbound_id,
  );
  await webhook({
    kind: "status",
    event_id: external + "-read",
    outbound_id: outbound.id,
    provider_id: outbound.provider_id!,
    status: "read",
  });
  const whatsapp = await client.whatsapp(app.id, messaging.conversation_id);
  if (
    browser.interaction.data?.reference !== "mock-reference-001" ||
    whatsapp.conversation.interaction.data?.reference !==
      "mock-reference-001" ||
    !carrier.response.USSD_BODY.includes("mock-reference-001") ||
    browser.fingerprint !== version.fingerprint ||
    whatsapp.conversation.fingerprint !== version.fingerprint
  )
    throw new Error("Cross-channel demonstration mismatch");
  let french = await client.startChat(chat.id, external + "-fr", "fr");
  if (french.interaction.message !== "Saisissez une catégorie synthétique.")
    throw new Error("French binding presentation mismatch");
  french = await client.chatInput(french.id, external + "-fr-1", 1, { type: "text", text: "synthetic" });
  french = await client.chatInput(french.id, external + "-fr-2", 2, { type: "text", text: "Synthetic French request" });
  french = await client.chatInput(french.id, external + "-fr-3", 3, { type: "confirmation", confirmed: true });
  if (french.interaction.data?.reference !== "mock-reference-001" || french.fingerprint !== version.fingerprint)
    throw new Error("French canonical execution mismatch");
  return {
        immutable_version: version.id,
        fingerprint: version.fingerprint,
        channels: ["ussd", "web_chat", "whatsapp"],
        reference: "mock-reference-001",
        whatsapp_delivery: whatsapp.outbound.find(
          (message) => message.id === outbound.id,
        )?.status,
        production_enabled: false,
        application_id: app.id, chat_conversation_id: browser.id,
        chat_confirmation_message_id: external + "-chat-confirm",
        french_conversation_id: french.id,
        whatsapp_conversation_id: messaging.conversation_id,
      };
}
