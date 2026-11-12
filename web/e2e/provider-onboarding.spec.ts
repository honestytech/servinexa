import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { apiRequest, login } from "./approval-support";
import type {
  ProviderConnection,
  ProductionStatus,
  StudioApplication,
  StudioDraft,
  StudioVersion,
} from "@servinexa/contracts";

test("native Twilio candidate saves through the actual Production API and survives reload without execution", async ({
  page,
  request,
}, info) => {
  const french = info.project.name === "mobile";
  const l = (english: string, translated: string) =>
    french ? translated : english;
  const before = await apiRequest(
    info,
    request,
    "/platform/tenants/default/production",
    { actor: "operator" },
  );
  const status = (await before.json()) as ProductionStatus;
  if (!status.workspace_approval_current) {
    const approved = await apiRequest(
      info,
      request,
      "/platform/tenants/default/workspace-approval",
      {
        actor: "operator",
        data: {
          revision: status.workspace_approval?.revision ?? 0,
          state: "approved",
          reference: "owned-twilio-browser",
          reason: "Synthetic external workspace approval",
          expires_at: Math.floor(Date.now() / 1000) + 3600,
        },
      },
    );
    expect(approved.ok(), await approved.text()).toBe(true);
  }
  const created = await apiRequest(info, request, "/studio/apps", {
    data: {
      name: "Owned Twilio candidate",
      description: "",
      environment: "production",
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const application = (await created.json()) as StudioApplication;
  const saved = await apiRequest(
    info,
    request,
    `/studio/apps/${application.id}/drafts`,
    {
      data: {
        title: "Owned Twilio publication",
        base_version: 0,
        definition: JSON.stringify({
          schema_version: "1.1",
          id: "synthetic.twilio",
          name: "Owned Twilio",
          entry: "end",
          default_locale: "en",
          messages: { end: "Synthetic only" },
          variables: {},
          capability_refs: {},
          nodes: { end: { type: "end", message: "end" } },
        }),
        capabilities: "[]",
        canvas: { positions: {}, names: {} },
      },
    },
  );
  expect(saved.ok(), await saved.text()).toBe(true);
  const draft = (await saved.json()) as StudioDraft;
  const published = await apiRequest(
    info,
    request,
    `/studio/apps/${application.id}/drafts/${draft.id}/publish`,
    {
      data: { revision: draft.revision },
    },
  );
  expect(published.ok(), await published.text()).toBe(true);
  const version = (await published.json()) as StudioVersion;
  const connection = crypto.randomUUID().replaceAll("-", "");
  const provider = await apiRequest(
    info,
    request,
    `/connect/apps/${application.id}/providers/${connection}`,
    {
      method: "PUT",
      data: {
        revision: 0,
        name: "Owned Twilio",
        provider: "whatsapp_bsp",
        assets: { provider_id: "twilio", account_id: "AC" + "5".repeat(32) },
        provider_reference: "owned-twilio-browser",
        provider_approved: true,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
      },
    },
  );
  expect(provider.ok(), await provider.text()).toBe(true);
  const me = await apiRequest(info, request, "/platform/me");
  expect(await me.json()).toMatchObject({
    development: false,
    native_whatsapp_configured: true,
  });
  const onboarding = await apiRequest(info, request, "/platform/onboarding");
  expect(await onboarding.json()).toMatchObject({
    production_configured: true,
  });
  async function open() {
    await login(page, info);
    await page
      .getByRole("combobox", {
        name: /^(Environment|Environnement)$/,
        exact: true,
      })
      .selectOption("production");
    await page
      .getByRole("button", { name: /Owned Twilio candidate$/, exact: false })
      .click();
    if (french)
      await page
        .getByRole("button", {
          name: "Français — Passer l’interface en français",
          exact: true,
        })
        .click();
    const navigation = page.getByRole("button", {
      name: l("Open navigation", "Ouvrir la navigation"),
      exact: true,
    });
    if (info.project.name === "mobile") {
      await expect(navigation).toBeVisible();
      await navigation.click();
    }
    await page
      .getByRole("button", {
        name: l("Applications & Actions", "Applications et actions"),
        exact: true,
      })
      .click();
  }
  await open();
  const panel = page.getByRole("region", {
    name: l("Production WhatsApp · Twilio", "WhatsApp en production · Twilio"),
    exact: true,
  });
  await expect(panel).toBeVisible();
  await expect(
    panel.getByRole("combobox", {
      name: l("Twilio provider connection", "Connexion fournisseur Twilio"),
      exact: true,
    }),
  ).toHaveValue(connection);
  const response = page.waitForResponse(
    (item) =>
      item.request().method() === "POST" &&
      item.url().endsWith("/channel-bindings"),
  );
  await panel
    .getByRole("button", {
      name: l("Save WhatsApp candidate", "Enregistrer le candidat WhatsApp"),
      exact: true,
    })
    .click();
  const bound = await response;
  expect(bound.status(), await bound.text()).toBe(200);
  const binding = await bound.json();
  expect(binding).toMatchObject({
    execution_mode: "production",
    channel: "whatsapp",
    account_id: connection,
    version_id: version.id,
  });
  const stored = await apiRequest(
    info,
    request,
    `/connect/apps/${application.id}/bindings`,
  );
  expect((await stored.json()).items).toContainEqual(binding);
  await expect(
    panel.getByRole("button", {
      name: l("WhatsApp candidate saved", "Candidat WhatsApp enregistré"),
      exact: true,
    }),
  ).toBeDisabled();
  await open();
  await expect(
    panel.getByRole("button", {
      name: l("WhatsApp candidate saved", "Candidat WhatsApp enregistré"),
      exact: true,
    }),
  ).toBeDisabled();
  expect(await panel.getByRole("button").count()).toBe(1);
  const accessibility = await new AxeBuilder({ page })
    .include('[aria-labelledby="native-whatsapp-title-' + application.id + '"]')
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(accessibility.violations).toEqual([]);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("scoped provider assets and write-only rotation remain configuration-only", async ({
  page,
  request,
}, info) => {
  const french = info.project.name === "mobile";
  const l = (english: string, translated: string) =>
    french ? translated : english;
  const created = await apiRequest(info, request, "/studio/apps", {
    data: {
      name: "Owned provider app",
      description: "",
      environment: "sandbox",
    },
  });
  expect(created.status()).toBe(201);
  const application = (await created.json()) as StudioApplication;
  const savedDraft = await apiRequest(
    info,
    request,
    `/studio/apps/${application.id}/drafts`,
    {
      data: {
        title: "Owned provider draft",
        base_version: 0,
        definition: JSON.stringify({
          schema_version: "1.1",
          id: "synthetic.provider",
          name: "Owned provider workflow",
          entry: "end",
          default_locale: "en",
          messages: { end: "Synthetic only" },
          variables: {},
          capability_refs: {},
          nodes: { end: { type: "end", message: "end" } },
        }),
        capabilities: "[]",
        canvas: { positions: {}, names: {} },
      },
    },
  );
  expect(savedDraft.status(), await savedDraft.text()).toBe(201);
  const root = `/connect/apps/${application.id}/providers`;
  for (const actor of ["editor", "viewer", "operator", "outsider"] as const) {
    const denied = await apiRequest(
      info,
      request,
      root + "/" + "f".repeat(32),
      {
        actor,
        method: "PUT",
        data: {
          revision: 0,
          name: "Denied",
          provider: "ussd_xmlrpc",
          assets: { service_key: "123" },
          provider_reference: "owned-contract",
          provider_approved: true,
          expires_at: Math.floor(Date.now() / 1000) + 3600,
        },
      },
    );
    expect([403, 404]).toContain(denied.status());
  }
  await login(page, info);
  await page
    .getByRole("button", {
      name: "Open workspace for Owned provider app",
      exact: true,
    })
    .click();
  if (french)
    await page
      .getByRole("button", {
        name: "Français — Passer l’interface en français",
        exact: true,
      })
      .click();
  const navigation = page.getByRole("button", {
    name: l("Open navigation", "Ouvrir la navigation"),
    exact: true,
  });
  if (await navigation.isVisible()) await navigation.click();
  await page
    .getByRole("button", {
      name: l("Applications & Actions", "Applications et actions"),
      exact: true,
    })
    .click();
  const panel = page.getByRole("region", {
    name: l("Channel providers", "Fournisseurs de canaux"),
    exact: true,
  });
  await panel
    .getByLabel(l("Connection name", "Nom de la connexion"), { exact: true })
    .fill("Owned carrier");
  await panel.getByLabel("service_key", { exact: true }).fill("123");
  await panel
    .getByLabel(
      l("Provider agreement reference", "Référence de l’accord fournisseur"),
      { exact: true },
    )
    .fill("owned-contract");
  await panel
    .getByLabel(
      l("Provider access expiry", "Expiration de l’accès fournisseur"),
      { exact: true },
    )
    .fill(new Date(Date.now() + 86400000).toISOString().slice(0, 10));
  await panel
    .getByLabel(
      l(
        "The provider has approved these assets externally.",
        "Le fournisseur a approuvé ces ressources à l’extérieur de Servinexa.",
      ),
    )
    .check();
  const savedResponse = page.waitForResponse(
    (response) =>
      response.url().includes(root + "/") &&
      !response.url().endsWith("/credential") &&
      response.request().method() === "PUT",
  );
  await panel
    .getByRole("button", {
      name: l(
        "Save provider configuration",
        "Enregistrer la configuration du fournisseur",
      ),
      exact: true,
    })
    .click();
  const response = await savedResponse;
  expect(response.status(), await response.text()).toBe(200);
  const connection = (await response.json()) as ProviderConnection;
  expect(connection).toMatchObject({
    environment: "sandbox",
    execution_enabled: false,
    credential_slots: [],
  });
  await panel
    .getByRole("combobox", {
      name: l("Credential slot", "Emplacement d’identifiant"),
      exact: true,
    })
    .selectOption("gateway_secret");
  const secret = "owned-browser-provider-secret";
  await panel
    .getByLabel(
      l("New provider credential", "Nouvel identifiant fournisseur"),
      { exact: true },
    )
    .fill(secret);
  const credentialResponse = page.waitForResponse(
    (reply) =>
      reply.url().endsWith("/credential") && reply.request().method() === "PUT",
  );
  await panel
    .getByRole("button", {
      name: l(
        "Rotate provider credential",
        "Remplacer l’identifiant fournisseur",
      ),
      exact: true,
    })
    .click();
  const credential = await credentialResponse;
  expect(credential.status(), await credential.text()).toBe(200);
  expect(await credential.text()).not.toContain(secret);
  await expect(
    panel.getByLabel(
      l("New provider credential", "Nouvel identifiant fournisseur"),
      { exact: true },
    ),
  ).toHaveValue("");
  expect(await page.locator("body").innerText()).not.toContain(secret);
  const listing = await apiRequest(info, request, root);
  expect((await listing.json()).items[0]).toMatchObject({
    execution_enabled: false,
    credential_slots: ["gateway_secret"],
    revision: 2,
  });
  await panel
    .getByRole("combobox", {
      name: l("Credential slot", "Emplacement d’identifiant"),
      exact: true,
    })
    .selectOption("gateway_secret");
  const revokeResponse = page.waitForResponse(
    (reply) =>
      reply.url().endsWith("/credential") && reply.request().method() === "PUT",
  );
  await panel
    .getByRole("button", {
      name: l(
        "Revoke provider credential",
        "Révoquer l’identifiant fournisseur",
      ),
      exact: true,
    })
    .click();
  const revoked = await revokeResponse;
  expect(revoked.status(), await revoked.text()).toBe(200);
  expect(await revoked.json()).toMatchObject({
    credential_slots: [],
    revision: 3,
    execution_enabled: false,
  });
  const accessibility = await new AxeBuilder({ page })
    .include(
      "[aria-label='" + l("Channel providers", "Fournisseurs de canaux") + "']",
    )
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(accessibility.violations).toEqual([]);
  expect(
    await panel.evaluate(
      (element) => element.scrollWidth <= element.clientWidth + 1,
    ),
  ).toBe(true);
});
