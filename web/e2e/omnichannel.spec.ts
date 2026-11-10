import { createHmac } from "node:crypto";
import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import type {
  ChannelBinding,
  ChannelConversation,
  StudioApplication,
  StudioDraft,
  StudioTemplate,
  StudioVersion,
  UssdSessionResponse,
} from "@servinexa/contracts";

test("one publication through USSD, desktop/mobile Web Chat and signed WhatsApp; French reconnection", async ({
  page,
}, info) => {
  const token = process.env.SERVINEXA_STUDIO_ADMIN_TOKEN!;
  const fixture = (
    JSON.parse(process.env.SERVINEXA_WHATSAPP_FIXTURES ?? "[]") as {
      id: string;
      ownership: string;
      key: string;
    }[]
  ).find(
    (item) =>
      item.ownership ===
      (info.project.name === "desktop" ? "business_owned" : "platform_managed"),
  );
  if (!fixture?.id.startsWith("fixture-"))
    throw new Error("Owned WhatsApp browser fixture required");
  const account = fixture.id;
  async function api<T>(path: string, data?: object): Promise<T> {
    const response = await page.request.fetch(
      "/servinexa-api/control/api" + path,
      {
        method: data ? "POST" : "GET",
        headers: { authorization: "Bearer " + token },
        ...(data ? { data } : {}),
      },
    );
    expect(response.ok(), await response.text()).toBe(true);
    return response.json() as Promise<T>;
  }
  const app = await api<StudioApplication>("/studio/apps", {
    name: "Omnichannel browser " + info.project.name,
    description: "",
    environment: "production",
  });
  const template = (await api<{ items: StudioTemplate[] }>("/studio/templates"))
    .items[1]!;
  const definition = JSON.parse(template.definition);
  definition.entry = "menu";
  definition.messages.menu = "Choose a synthetic request";
  definition.nodes.menu = {
    type: "menu",
    message: "menu",
    choices: [
      { id: "continue", label: "Continue", target: "category" },
      { id: "disabled", label: "Unavailable", enabled: false },
    ],
  };
  const translations = {
    fr: {
      menu: {
        message: "Choisissez une demande fictive",
        choices: { continue: "Continuer", disabled: "Indisponible" },
      },
      category: { message: "Indiquez une catégorie fictive." },
      description: { message: "Décrivez la demande fictive." },
      submit: { message: "Confirmez la demande simulée." },
      done: { message: "Référence simulée retournée." },
      failed: { message: "Demande annulée." },
    },
  };
  for (const capability of JSON.parse(template.capabilities)) {
    await api(`/connect/apps/${app.id}/integrations`, {
      name: "Mock",
      mode: "mock",
      configuration: "{}",
      capability: JSON.stringify(capability),
      response:
        template.responses[capability.id + ":" + capability.contract_version],
    });
  }
  const draft = await api<StudioDraft>(`/studio/apps/${app.id}/drafts`, {
    definition: JSON.stringify(definition),
    capabilities: template.capabilities,
    canvas: template.canvas,
    title: "Shared",
    base_version: 0,
  });
  const version = await api<StudioVersion>(
    `/studio/apps/${app.id}/drafts/${draft.id}/publish`,
    { revision: draft.revision },
  );
  const chat = await api<ChannelBinding>(
    `/connect/apps/${app.id}/channel-bindings`,
    {
      name: "Browser chat",
      channel: "web_chat",
      version_id: version.id,
      translations,
    },
  );
  await api(`/connect/apps/${app.id}/channel-bindings`, {
    name: "Browser WA",
    channel: "whatsapp",
    version_id: version.id,
    account_id: account,
    translations,
  });
  const binding = await api<ChannelBinding>(
    `/connect/apps/${app.id}/ussd-bindings`,
    {
      name: "Browser USSD",
      version_id: version.id,
      service_key: info.project.name === "desktop" ? "777611" : "777612",
    },
  );
  await page.goto("/chat");
  await page.getByLabel("Published Web Chat binding ID").fill(chat.id);
  await page
    .getByLabel("Development chat token", { exact: true })
    .fill(process.env.SERVINEXA_CHAT_CUSTOMER_TOKEN!);
  await page.getByRole("button", { name: "Connect chat", exact: true }).click();
  await page.getByRole("button", { name: "Start chat", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Unavailable", exact: true }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  for (const text of ["synthetic", "Synthetic browser request"]) {
    await page.getByLabel("Chat input", { exact: true }).fill(text);
    await page
      .getByRole("button", { name: "Send chat input", exact: true })
      .click();
  }
  await page.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(page.getByRole("log")).toContainText("mock-reference-001");
  await expect(
    page.getByText("Conversation complete", { exact: true }),
  ).toBeVisible();
  await page.reload();
  await page.getByLabel("Published Web Chat binding ID").fill(chat.id);
  await page
    .getByLabel("Development chat token", { exact: true })
    .fill(process.env.SERVINEXA_CHAT_CUSTOMER_TOKEN!);
  await page.getByRole("button", { name: "Connect chat", exact: true }).click();
  await expect(
    page.getByText("Conversation complete", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "New conversation", exact: true })
    .click();
  await page.getByLabel("Chat language", { exact: true }).selectOption("fr");
  await page
    .getByRole("button", { name: "Démarrer la discussion", exact: true })
    .click();
  await expect(page.getByRole("log")).toContainText(
    "Choisissez une demande fictive",
  );
  await page.getByRole("button", { name: "Continuer", exact: true }).click();
  for (const text of ["synthetic", "Description fictive du navigateur"]) {
    await page.getByLabel("Saisie de discussion", { exact: true }).fill(text);
    await page
      .getByRole("button", { name: "Envoyer la saisie", exact: true })
      .click();
  }
  await page.getByRole("button", { name: "Confirmer", exact: true }).click();
  await expect(page.getByRole("log")).toContainText("mock-reference-001");
  await expect(
    page.getByText("Discussion terminée", { exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  const accessibility = await new AxeBuilder({ page })
    .exclude("i[data-tabster-dummy]")
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(accessibility.violations).toEqual([]);
  const external = "browser-" + info.project.name;
  let carrier: UssdSessionResponse | undefined;
  for (const [sequence, text] of [
    "",
    "1",
    "synthetic",
    "Synthetic browser request",
    "1",
  ].entries())
    carrier = await api<UssdSessionResponse>(
      `/connect/apps/${app.id}/ussd-simulate`,
      {
        SEQUENCE: String(sequence),
        END_OF_SESSION: "FALSE",
        LANGUAGE: "ENG",
        SESSION_ID: external,
        SERVICE_KEY: binding.service_key,
        MOBILE_NUMBER: "24399903040",
        USSD_BODY: text,
      },
    );
  expect(carrier!.response.USSD_BODY).toContain("mock-reference-001");
  let outbound = "",
    conversation = "";
  const inputs = [
    undefined,
    { type: "selection", choice_id: "continue" },
    { type: "text", text: "synthetic" },
    { type: "text", text: "Synthetic browser request" },
    { type: "confirmation", confirmed: true },
  ];
  for (const [sequence, input] of inputs.entries()) {
    const body = JSON.stringify({
      issued_at: Date.now() / 1000,
      event: {
        kind: "message",
        event_id: external + "-event-" + sequence,
        message_id: external + "-message-" + sequence,
        conversation_id: external,
        sender: "synthetic-browser",
        sent_at: Date.now() / 1000,
        locale: "en",
        ...(input ? { input } : {}),
        ...(sequence > 0 ? { reply_to: outbound } : {}),
      },
    });
    const response = await page.request.post(
      "/servinexa-api/channels/whatsapp/" + account + "/webhook",
      {
        data: body,
        headers: {
          "content-type": "application/json",
          "x-hub-signature-256":
            "sha256=" +
            createHmac("sha256", Buffer.from(fixture.key, "hex"))
              .update(body)
              .digest("hex"),
        },
      },
    );
    expect(response.ok(), await response.text()).toBe(true);
    const receipt = (await response.json()) as {
      outbound_id: string;
      conversation_id: string;
    };
    outbound = receipt.outbound_id;
    conversation = receipt.conversation_id;
    await api(
      `/connect/apps/${app.id}/whatsapp-conversations/${conversation}/dispatch`,
      { outbound_id: outbound },
    );
  }
  const messaging = await api<{ conversation: ChannelConversation }>(
    `/connect/apps/${app.id}/whatsapp-conversations/${conversation}`,
  );
  expect(messaging.conversation.interaction.data).toEqual({
    reference: "mock-reference-001",
  });
  expect(messaging.conversation.fingerprint).toBe(version.fingerprint);
});
