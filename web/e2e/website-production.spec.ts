import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import type {
  ChannelBinding,
  ProductionStatus,
  StudioApplication,
  StudioDraft,
  StudioVersion,
} from "@servinexa/contracts";

const fixture = JSON.parse(process.env.SERVINEXA_WEBSITE_FIXTURE ?? "{}") as {
  api: string;
  port: number;
  tokens: { customer: string; operator: string };
  fixtureKey: string;
};
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(fixture.api ?? ""))
  throw new Error("Owned production website fixture required");
const host = (name: string) => `https://${name}.website.test:${fixture.port}`;

test("exact-origin independent approval, embedded anonymous replay/recovery and revocation on actual PostgreSQL", async ({
  page,
  context,
  request,
}, info) => {
  const language = info.project.name === "mobile" ? "fr" : "en";
  const text =
    language === "fr"
      ? {
          open: "Discuter avec nous",
          start: "Démarrer une discussion",
          choice: "Continuer",
          prompt: "Indiquez une demande fictive.",
          input: "Votre message",
          send: "Envoyer",
          complete: "Discussion terminée",
          again: "Nouvelle discussion",
          retry: "Réessayer la demande",
          expired: "Cette discussion a expiré. Démarrez-en une nouvelle.",
        }
      : {
          open: "Chat with us",
          start: "Start a conversation",
          choice: "Continue",
          prompt: "Enter a synthetic request.",
          input: "Your message",
          send: "Send",
          complete: "Conversation complete",
          again: "Start a new conversation",
          retry: "Retry request",
          expired: "This conversation has expired. Start a new one.",
        };
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (
      url.protocol === "https:" &&
      /^(servinexa|company|second|denied)\.website\.test$/.test(url.hostname) &&
      url.port === String(fixture.port)
    )
      return route.continue();
    return route.abort("blockedbyclient");
  });
  async function api<T>(
    path: string,
    data?: object,
    operator = false,
    method?: string,
  ): Promise<T> {
    const response = await request.fetch(fixture.api + "/control/api" + path, {
      method: method ?? (data ? "POST" : "GET"),
      headers: {
        authorization:
          "Bearer " + fixture.tokens[operator ? "operator" : "customer"],
      },
      ...(data ? { data } : {}),
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json() as Promise<T>;
  }
  const customer = await api<{
    development: boolean;
    role: string;
    tenant_id: string;
  }>("/platform/me");
  const operator = await api<{
    development: boolean;
    role: string;
    tenant_id: null;
  }>("/platform/me", undefined, true);
  expect(customer).toMatchObject({
    development: false,
    role: "admin",
    tenant_id: "default",
  });
  expect(operator).toMatchObject({
    development: false,
    role: "operator",
    tenant_id: null,
  });
  const onboarding = await api<{
    workspace_approval_current: boolean;
    documents_configured: boolean;
  }>("/platform/onboarding");
  expect(onboarding.documents_configured).toBe(false);
  if (!onboarding.workspace_approval_current) {
    await api(
      "/platform/tenants/default/workspace-approval",
      {
        revision: 0,
        state: "approved",
        reference: "synthetic-website-external",
        reason: "Synthetic external verification decision",
        expires_at: Math.floor(Date.now() / 1000) + 3600,
      },
      true,
    );
    const approval = await api<ProductionStatus>("/platform/tenants/default/production");
    expect(approval.workspace_approval_current).toBe(true);
    expect(approval.production_allowed).toBe(false);
  }
  const application = await api<StudioApplication>("/studio/apps", {
    name: "Website qualification " + info.project.name,
    description: "Synthetic only",
    environment: "production",
  });
  const definition = {
    schema_version: "1.1",
    id: "synthetic.website",
    name: "Synthetic website",
    entry: "start",
    default_locale: language,
    messages: {
      start:
        language === "fr"
          ? "Choisissez une demande fictive."
          : "Choose a synthetic request.",
      collect: text.prompt,
      end:
        language === "fr"
          ? "Demande fictive enregistrée."
          : "Synthetic request recorded.",
    },
    variables: {
      request: {
        type: "string",
        min_length: 1,
        max_length: 80,
        sensitivity: "internal",
        persistence: "conversation",
      },
    },
    capability_refs: {},
    nodes: {
      start: {
        type: "menu",
        message: "start",
        choices: [{ id: "continue", label: text.choice, target: "collect" }],
      },
      collect: {
        type: "collect",
        message: "collect",
        variable: "request",
        next: "end",
      },
      end: { type: "end", message: "end", display: ["request"] },
    },
  };
  const draft = await api<StudioDraft>(
    `/studio/apps/${application.id}/drafts`,
    {
      definition: JSON.stringify(definition),
      capabilities: "[]",
      canvas: { positions: {}, names: {} },
      title: "Synthetic website",
      base_version: 0,
    },
  );
  const version = await api<StudioVersion>(
    `/studio/apps/${application.id}/drafts/${draft.id}/publish`,
    { revision: draft.revision },
  );
  const settings = {
    enabled: true,
    title: "Synthetic company",
    origins: [host("company"), host("second")],
    privacy_url: host("company") + "/privacy",
  };
  let binding = await api<ChannelBinding>(
    `/connect/apps/${application.id}/website-chat`,
    { revision: 0, version_id: version.id, settings },
  );
  const activationPath = "/platform/tenants/default/production";
  const approve = async () => {
    const status = await api<ProductionStatus>("/platform/production");
    return api<ProductionStatus>(
      activationPath,
      {
        revision: status.revision,
        state: "active",
        reason: "Synthetic independent publication/origin review",
        evidence_ref: "synthetic-website-" + info.project.name,
        expires_at: Math.floor(Date.now() / 1000) + 3500,
        grants: [{ binding_id: binding.id, version_id: version.id }],
      },
      true,
    );
  };
  const deniedApproval = await request.post(
    fixture.api + "/control/api" + activationPath,
    {
      headers: { authorization: "Bearer " + fixture.tokens.customer },
      data: {
        revision: 0,
        state: "active",
        reason: "Customer cannot self-approve",
      },
    },
  );
  expect(deniedApproval.status()).toBe(403);
  const root = `/servinexa-public/${binding.id}/conversations`;
  const rawPublic = (
    path: string,
    data: object,
    origin = host("company"),
    token?: string,
  ) =>
    request.post(
      fixture.api + `/public/web-chat/${binding.id}/conversations` + path,
      {
        headers: {
          Origin: origin,
          ...(token ? { Authorization: "Bearer " + token } : {}),
        },
        data,
      },
    );
  const website = (name = "company") =>
    host(name) + `/?binding=${binding.id}&language=${language}`;
  await page.goto(website());
  const publicPost = (path: string, data: object, token?: string) =>
    page.evaluate(
      async ({ url, data, token }) => {
        try {
          const response = await fetch(url, {
            method: "POST",
            credentials: "omit",
            headers: {
              "Content-Type": "application/json",
              ...(token ? { Authorization: "Bearer " + token } : {}),
            },
            body: JSON.stringify(data),
          });
          return { status: response.status, body: await response.json() };
        } catch {
          return { status: 0, body: null };
        }
      },
      { url: host("servinexa") + root + path, data, token },
    );
  expect(
    (await publicPost("", { client_nonce: "a".repeat(64), locale: language }))
      .status,
  ).not.toBe(200);
  expect(
    (
      await rawPublic("", { client_nonce: "a".repeat(64), locale: language })
    ).status(),
  ).toBe(403);
  const approved = await approve();
  const candidate = approved.candidates.find(
    (item) => item.binding_id === binding.id,
  )!;
  expect(candidate).toMatchObject({
    audience: "website_visitors",
    origins: settings.origins,
  });
  expect(approved.grants).toContainEqual({
    binding_id: binding.id,
    version_id: version.id,
    fingerprint: candidate.fingerprint,
  });
  await page.getByRole("button", { name: text.open, exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByRole("dialog").evaluate(async (panel) => {
    await Promise.all(
      panel.getAnimations().map((animation) => animation.finished),
    );
  });
  expect(
    (
      await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze()
    ).violations,
  ).toEqual([]);
  await page.evaluate(
    async ({ url, key }) => {
      await fetch(url + "/__fixture/drop-next", {
        headers: { authorization: "Bearer " + key },
      });
    },
    { url: host("servinexa"), key: fixture.fixtureKey },
  );
  await page.getByRole("button", { name: text.start, exact: true }).click();
  await expect(
    page.getByRole("button", { name: text.retry, exact: true }),
  ).toBeFocused();
  const openedResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith(root) &&
      response.request().method() === "POST" &&
      response.status() === 200,
  );
  await page.getByRole("button", { name: text.retry, exact: true }).click();
  const opened = (await (await openedResponse).json()) as {
    token: string;
    view: { id: string; sequence: number };
  };
  const lost = await page.evaluate(
    async ({ url, key }) =>
      (
        await fetch(url + "/__fixture/status", {
          headers: { authorization: "Bearer " + key },
        })
      ).json(),
    { url: host("servinexa"), key: fixture.fixtureKey },
  );
  expect(opened.view.id).toBe(lost.lostSession);
  await expect(
    page.getByRole("button", { name: text.choice, exact: true }),
  ).toBeFocused();
  const selection = {
    message_id: "c".repeat(32),
    sequence: 1,
    input: { type: "selection", choice_id: "continue" },
  };
  const first = await publicPost(
    `/${opened.view.id}/messages`,
    selection,
    opened.token,
  );
  expect(first.status).toBe(200);
  expect(
    await publicPost(`/${opened.view.id}/messages`, selection, opened.token),
  ).toEqual(first);
  expect(
    (
      await publicPost(
        `/${opened.view.id}/messages`,
        { ...selection, input: { type: "selection", choice_id: "changed" } },
        opened.token,
      )
    ).status,
  ).toBe(409);
  await page.goto(website("second"));
  expect(
    (await publicPost(`/${opened.view.id}/messages`, selection, opened.token))
      .status,
  ).toBe(401);
  await page.goto(website("denied"));
  expect(
    (await publicPost("", { client_nonce: "b".repeat(64), locale: language }))
      .status,
  ).not.toBe(200);
  expect(
    (
      await rawPublic(
        "",
        { client_nonce: "b".repeat(64), locale: language },
        host("denied"),
      )
    ).status(),
  ).toBe(403);
  await page.goto(website());
  await page.getByRole("button", { name: text.open, exact: true }).click();
  const freshResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith(root) &&
      response.request().method() === "POST" &&
      response.status() === 200,
  );
  await page.getByRole("button", { name: text.start, exact: true }).click();
  const fresh = (await (await freshResponse).json()) as typeof opened;
  await page.getByRole("button", { name: text.choice, exact: true }).click();
  await page
    .getByRole("textbox", { name: text.input, exact: true })
    .fill("Synthetic visitor " + info.project.name);
  await page.getByRole("button", { name: text.send, exact: true }).click();
  await expect(
    page.getByText("✓ " + text.complete, { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: text.again, exact: true }),
  ).toBeFocused();
  expect(
    (
      await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
        .analyze()
    ).violations,
  ).toEqual([]);
  await page.screenshot({
    path: info.outputPath("owned-website-complete-" + language + ".png"),
  });
  await page.getByRole("button", { name: text.again, exact: true }).click();
  const expiringResponse = page.waitForResponse(
    (response) =>
      response.url().endsWith(root) &&
      response.request().method() === "POST" &&
      response.status() === 200,
  );
  await page.getByRole("button", { name: text.start, exact: true }).click();
  const expiring = (await (await expiringResponse).json()) as typeof opened;
  await page.getByRole("button", { name: text.choice, exact: true }).click();
  await page
    .getByRole("textbox", { name: text.input, exact: true })
    .fill("Synthetic expired draft");
  await page.evaluate(
    async ({ url, key }) => {
      await fetch(url, { headers: { authorization: "Bearer " + key } });
    },
    {
      url: host("servinexa") + "/__fixture/expire?id=" + expiring.view.id,
      key: fixture.fixtureKey,
    },
  );
  await page.getByRole("button", { name: text.send, exact: true }).click();
  await expect(page.getByText(text.expired, { exact: true })).toBeVisible();
  await page.evaluate(
    async ({ url, key }) => {
      await fetch(url, { headers: { authorization: "Bearer " + key } });
    },
    {
      url: host("servinexa") + "/__fixture/reset-clock",
      key: fixture.fixtureKey,
    },
  );
  await page.getByRole("button", { name: text.again, exact: true }).click();
  await expect(
    page.getByRole("button", { name: text.start, exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: text.open, exact: true }),
  ).toBeFocused();
  expect(
    await page.evaluate(() => ({
      local: Object.keys(localStorage),
      session: Object.keys(sessionStorage),
    })),
  ).toEqual({ local: [], session: [] });
  binding = await api<ChannelBinding>(
    `/connect/apps/${application.id}/website-chat`,
    {
      binding_id: binding.id,
      revision: binding.website_chat!.revision,
      version_id: version.id,
      settings: { ...settings, title: "Changed approval fingerprint" },
    },
  );
  const changed = await api<ProductionStatus>("/platform/production");
  expect(
    changed.candidates.find((item) => item.binding_id === binding.id)!
      .fingerprint,
  ).not.toBe(candidate.fingerprint);
  expect(
    (await publicPost(`/${fresh.view.id}/messages`, selection, fresh.token))
      .status,
  ).toBe(409);
  expect(
    (
      await rawPublic(
        `/${fresh.view.id}/messages`,
        selection,
        host("company"),
        fresh.token,
      )
    ).status(),
  ).toBe(409);
  await approve();
  binding = await api<ChannelBinding>(
    `/connect/apps/${application.id}/website-chat`,
    {
      binding_id: binding.id,
      revision: binding.website_chat!.revision,
      version_id: version.id,
      settings: { ...settings, enabled: false },
    },
  );
  expect(
    (await publicPost("", { client_nonce: "d".repeat(64), locale: language }))
      .status,
  ).not.toBe(200);
  expect(
    (
      await rawPublic("", { client_nonce: "d".repeat(64), locale: language })
    ).status(),
  ).toBe(403);
  binding = await api<ChannelBinding>(
    `/connect/apps/${application.id}/website-chat`,
    {
      binding_id: binding.id,
      revision: binding.website_chat!.revision,
      version_id: version.id,
      settings,
    },
  );
  await approve();
  const active = await api<ProductionStatus>("/platform/production");
  await api(
    activationPath,
    {
      revision: active.revision,
      state: "suspended",
      reason: "Synthetic revocation",
    },
    true,
  );
  expect(
    (await publicPost("", { client_nonce: "e".repeat(64), locale: language }))
      .status,
  ).not.toBe(200);
  expect(
    (
      await rawPublic("", { client_nonce: "e".repeat(64), locale: language })
    ).status(),
  ).toBe(403);
});
