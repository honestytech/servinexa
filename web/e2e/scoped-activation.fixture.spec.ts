import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

async function captureSetup(page: Page, viewport: string) {
  const directory = process.env.SERVINEXA_UI_CAPTURE;
  const baseline = process.env.SERVINEXA_UI_CAPTURE_BASELINE === "true";
  if (directory) await mkdir(directory, { recursive: true });
  const capture = async (name: string) => {
    if (directory)
      await page.screenshot({
        path: join(directory, `${viewport}-${name}.png`),
      });
  };
  for (const language of ["en", "fr"] as const) {
    if (language === "fr") {
      await page
        .getByRole("button", {
          name: "Français — Passer l’interface en français",
        })
        .click();
    }
    await page.evaluate(() => window.scrollTo(0, 0));
    await capture(`${language}-overview`);
    const apis = page.getByRole("tab", { name: /^(API actions|Actions API)$/ });
    if (!baseline) await expect(apis).toBeVisible();
    if (await apis.count()) await apis.click();
    await page
      .getByRole("heading", { name: /^(API Studio|Studio API)$/ })
      .evaluate((element) => element.scrollIntoView({ block: "start" }));
    if (!baseline) {
      await auditEditableControls(page);
      const method = await page
        .locator(".api-request-address .fui-Select")
        .boundingBox();
      const endpoint = await page
        .locator(".api-request-address .fui-Input")
        .boundingBox();
      expect(method).not.toBeNull();
      expect(endpoint).not.toBeNull();
      expect(Math.abs(method!.height - endpoint!.height)).toBeLessThan(2);
      expect(
        Math.abs(method!.y + method!.height - endpoint!.y - endpoint!.height),
      ).toBeLessThan(2);
      if (page.viewportSize()!.width > 640) {
        const save = await page.locator(".api-request-save").boundingBox();
        expect(save).not.toBeNull();
        expect(
          Math.abs(save!.y + save!.height - endpoint!.y - endpoint!.height),
        ).toBeLessThan(2);
      }
    }
    await capture(`${language}-apis`);
    if (!baseline) {
      await audit(page, "main");
      const viewportSize = page.viewportSize()!;
      await page.setViewportSize({ width: 320, height: 900 });
      await audit(page, "main");
      await page.setViewportSize(viewportSize);
    }
    const channels = page.getByRole("tab", { name: /^(Channels|Canaux)$/ });
    if (await channels.count()) await channels.click();
    await page
      .getByRole("heading", {
        name: /^(Production WhatsApp · Meta|WhatsApp en production · Meta)$/,
      })
      .evaluate((element) => element.scrollIntoView({ block: "start" }));
    await capture(`${language}-whatsapp`);
    await page
      .locator('label[for="native-whatsapp-provider-owned-app"]')
      .evaluate((element) => element.scrollIntoView({ block: "start" }));
    await capture(`${language}-fields`);
    if (!baseline) {
      await auditEditableControls(page);
      await audit(page, "main");
      await page.emulateMedia({ forcedColors: "active" });
      await audit(page, "main");
      await page.emulateMedia({ forcedColors: "none" });
    }
  }
  await page
    .getByRole("button", {
      name: "English — Switch interface to English",
    })
    .click();
}

async function auditEditableControls(page: Page) {
  const sizes = await page
    .getByRole("tabpanel", {
      name: /^(API actions|Actions API|Channels|Canaux)$/,
    })
    .locator(
      ".fui-Input__input, .fui-Textarea__textarea, .fui-Select__select, .fui-Dropdown__button",
    )
    .evaluateAll((elements) =>
      elements
        .filter((element) => !element.hasAttribute("readonly"))
        .map((element) =>
          Number.parseFloat(getComputedStyle(element).fontSize),
        ),
    );
  expect(sizes.length).toBeGreaterThan(0);
  for (const size of sizes) expect(size).toBeGreaterThanOrEqual(16);
}

const app = {
  id: "owned-app",
  tenant_id: "owned-workspace",
  name: "Synthetic Meta app",
  description: "",
  environment: "production",
  status: "active",
  version: 1,
  created_at: 1700000000,
};
const fixtureDocument = {
  definition: JSON.stringify({
    schema_version: "1.1",
    id: "owned-experience",
    name: "Synthetic only",
    entry: "end",
    default_locale: "en",
    messages: { end: "Synthetic fixture" },
    variables: {},
    capability_refs: {},
    nodes: { end: { type: "end", message: "end" } },
  }),
  capabilities: "[]",
  canvas: { positions: {}, names: {} },
};
const publication = {
  ...fixtureDocument,
  id: "owned-publication",
  version: 1,
  published_at: 1700000000,
};
const binding = {
  id: "owned-binding",
  application_id: app.id,
  tenant_id: app.tenant_id,
  account_id: "owned-provider",
  version_id: publication.id,
  channel: "whatsapp",
  execution_mode: "production",
  enabled: false,
};
const market = {
  country: "CD",
  sector: "synthetic",
  channel: "whatsapp",
  provider: "meta_cloud",
  runtime_placement: "managed_gcp",
  processing_region: "synthetic-region",
};
const grant = {
  tenant_id: app.tenant_id,
  application_id: app.id,
  binding_id: binding.id,
  publication_id: publication.id,
  market,
  market_profile_id: "owned-profile",
  revision: 1,
  state: "denied",
  authorization: "operator",
  expires_at: 4102444800,
  reason: "Synthetic only",
};
const onboarding = {
  profile: { name: "Synthetic workspace", country: "CD" },
  revision: 1,
  status: "approved",
  production_configured: true,
  production_allowed: false,
  documents_configured: false,
  requirements: [],
  documents: [],
  members: [],
  review_due_at: null,
};
const pageOf = (items: unknown[]) => ({
  items,
  total: items.length,
  limit: 50,
  offset: 0,
});

async function audit(page: Page, selector: string) {
  const result = await new AxeBuilder({ page })
    .include(selector)
    .exclude("i[data-tabster-dummy]")
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(result.violations).toEqual([]);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
}

test("customer explicitly authorizes Meta and requests only an existing publication; desktop/mobile accessibility", async ({
  page,
}, info) => {
  const writes: string[] = [];
  let activated = false;
  let connected = false;
  await page.addInitScript(() => {
    window.FB = {
      init() {},
      login(callback, options) {
        callback({
          authResponse: {
            code: "synthetic-fixture-code",
            state: String(options.state),
          },
        });
      },
    };
  });
  await page.route("https://**", (route) => route.abort());
  await page.route("**/backend/admin/api/auth/config", (route) =>
    route.fulfill({ json: { configured: false, development: true } }),
  );
  await page.route("**/servinexa-api/control/api/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace("/servinexa-api/control/api", "");
    const method = route.request().method();
    if (method !== "GET") writes.push(path);
    let response: unknown;
    if (path === "/platform/me")
      response = {
        role: "admin",
        actor_id: "owned-developer",
        tenant_id: app.tenant_id,
        native_meta_whatsapp_configured: true,
        scoped_production_configured: true,
        meta_onboarding_configured: true,
      };
    else if (path === "/platform/onboarding") response = onboarding;
    else if (path === "/studio/apps")
      response = pageOf(
        url.searchParams.get("environment") === "production" ? [app] : [],
      );
    else if (path === `/studio/apps/${app.id}`) response = app;
    else if (path.endsWith("/versions")) response = pageOf([publication]);
    else if (path.endsWith("/drafts") || path.endsWith("/audit"))
      response = pageOf([]);
    else if (path.endsWith("/usage")) response = { configured: false };
    else if (path.endsWith("/bindings")) response = { items: [binding] };
    else if (path.endsWith("/providers"))
      response = {
        items: [
          {
            id: "owned-provider",
            name: "Synthetic Meta connection",
            provider: "meta_cloud",
            environment: "production",
            provider_approved: false,
          },
        ],
      };
    else if (path === "/platform/production")
      response = {
        configured: true,
        state: "inactive",
        revision: 0,
        production_allowed: false,
        blockers: [],
        grants: [],
        candidates: [],
        expires_at: null,
      };
    else if (path.endsWith("/meta-onboarding") && method === "POST")
      response = {
        id: "owned-signup",
        status: "pending",
        expiresAt: 4102444800,
        state: "s".repeat(43),
        appId: "synthetic-meta",
        configurationId: "synthetic-config",
        graphVersion: "v27.0",
        embeddedSignupVersion: "v4",
      };
    else if (path.endsWith("/owned-signup/complete")) {
      expect(route.request().postDataJSON()).toMatchObject({
        state: "s".repeat(43),
        code: "synthetic-fixture-code",
        confirmProviderCalls: true,
      });
      connected = true;
      response = {
        id: "owned-signup",
        status: "connected",
        expiresAt: 4102444800,
      };
    } else if (path.endsWith("/request")) {
      activated = true;
      response = {
        outcome: "active",
        blockers: [],
        grant: { ...grant, state: "active" },
      };
    } else if (path.includes("/production-grants/bindings/"))
      response = {
        grant: { ...grant, state: activated ? "active" : "denied" },
        admission: activated ? "allowed" : "denied",
      };
    else
      return route.fulfill({
        status: 404,
        json: { error: "FIXTURE_NOT_CONFIGURED" },
      });
    await route.fulfill({ json: response });
  });
  await page.goto("/studio?local_auth=manual");
  await page
    .getByLabel("Customer-service bearer token")
    .fill("synthetic-browser-token");
  await page
    .getByRole("button", { name: "Connect workspace", exact: true })
    .click();
  await page
    .getByRole("combobox", { name: "Environment", exact: true })
    .selectOption("production");
  await page
    .getByRole("button", {
      name: "Open workspace for Synthetic Meta app",
      exact: true,
    })
    .click();
  const navigation = page.getByRole("button", {
    name: "Open navigation",
    exact: true,
  });
  if (info.project.name === "mobile") await navigation.click();
  await page
    .getByRole("button", { name: "Applications & Actions", exact: true })
    .click();
  const panel = page.getByRole("region", {
    name: /^(Production WhatsApp · Meta|WhatsApp en production · Meta)$/,
    exact: true,
  });
  await expect(panel.getByText("Scoped grant denied")).toBeVisible();
  expect(writes).toEqual([]);
  await captureSetup(page, info.project.name);
  expect(writes).toEqual([]);
  await panel
    .getByRole("textbox", { name: "Reason", exact: true })
    .fill("Synthetic authored reason");
  const apiTab = page.getByRole("tab", { name: "API actions", exact: true });
  if (await apiTab.count()) {
    await apiTab.click();
    await expect(panel).not.toBeVisible();
    await page.getByRole("tab", { name: "Channels", exact: true }).click();
    await expect(
      panel.getByRole("textbox", { name: "Reason", exact: true }),
    ).toHaveValue("Synthetic authored reason");
    expect(writes).toEqual([]);
  }
  if (info.project.name === "mobile") {
    await page
      .getByRole("button", {
        name: "Français — Passer l’interface en français",
      })
      .click();
    await expect(
      panel.getByRole("textbox", { name: "Motif", exact: true }),
    ).toHaveValue("Synthetic authored reason");
    await page
      .getByRole("button", { name: "English — Switch interface to English" })
      .click();
  }
  page.on("dialog", (dialog) => dialog.accept());
  await panel
    .getByRole("button", { name: "Prepare Meta signup", exact: true })
    .click();
  await panel
    .getByRole("button", { name: "Launch Meta signup", exact: true })
    .click();
  expect(connected).toBe(false);
  await panel
    .getByRole("button", {
      name: "Confirm Meta verification and subscription",
      exact: true,
    })
    .click();
  await expect(panel.getByText(/Receive-only connection saved/)).toBeVisible();
  await expect(
    panel.getByRole("textbox", { name: "Reason", exact: true }),
  ).toHaveValue("Synthetic authored reason");
  expect(activated).toBe(false);
  await panel
    .getByLabel("Activation expiry", { exact: true })
    .fill(new Date(Date.now() + 86400000).toISOString().slice(0, 16));
  await panel
    .getByRole("button", {
      name: "Request activation for Version 1",
      exact: true,
    })
    .click();
  await expect(panel.getByText("Scoped grant active")).toBeVisible();
  expect(writes).toHaveLength(3);
  await audit(page, '[aria-labelledby="native-whatsapp-title-owned-app"]');
});

test("Operator keeps global rules, qualification, publication grants and suspension separate", async ({
  page,
}) => {
  const writes: string[] = [];
  const snapshot = { ...onboarding, workspace_approval: null };
  await page.route("**/admin/servinexa-api/control/api/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace("/admin/servinexa-api/control/api", "");
    if (route.request().method() !== "GET") writes.push(path);
    let response: unknown;
    if (path === "/auth/config")
      response = {
        configured: false,
        development: true,
        local_credential: "fixture-studio-operator-" + "a".repeat(40),
      };
    else if (path === "/platform/me")
      response = { role: "operator", scoped_production_configured: true };
    else if (path === "/platform/tenants")
      response = {
        items: [{ id: app.tenant_id, name: "Synthetic workspace" }],
      };
    else if (path === `/platform/tenants/${app.tenant_id}/onboarding`)
      response = snapshot;
    else if (path === `/platform/tenants/${app.tenant_id}/workspace-approval`)
      response = { approval: null };
    else if (path === "/operator/production-market-profiles")
      response = {
        items: [
          {
            id: "owned-profile",
            approval_ref: "synthetic-approval",
            approved_at: 1700000000,
            expires_at: 4102444800,
            scopes: [market],
          },
        ],
      };
    else if (path.endsWith("/production-market-qualification"))
      response = { qualification: null };
    else if (path.endsWith("/production-suspension"))
      response = { suspension: null };
    else if (path === "/operator/production-standing-rule")
      response = { rule: null };
    else if (path.endsWith("/production-grants"))
      response = { grants: [grant], next_cursor: null };
    else
      return route.fulfill({
        status: 404,
        json: { error: "FIXTURE_NOT_CONFIGURED" },
      });
    await route.fulfill({ json: response });
  });
  await page.goto("http://127.0.0.1:3462/admin");
  await page
    .getByRole("button", { name: /Review Synthetic workspace/ })
    .click();
  await expect(
    page.getByRole("heading", { name: "Independent Production decisions" }),
  ).toBeVisible();
  await page.getByLabel("Existing app ID", { exact: true }).fill(app.id);
  await page
    .getByRole("button", { name: "Load app publication grants", exact: true })
    .click();
  await expect(
    page.getByRole("button", {
      name: "Approve activation for Publication record 1",
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", {
      name: "Workspace market qualification",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", {
      name: "Independent workspace suspension",
      exact: true,
    }),
  ).toBeVisible();
  const policy = page.getByRole("region", {
    name: "Reusable global Production policy",
  });
  await policy
    .getByRole("combobox", { name: "Approved market profile", exact: true })
    .selectOption("owned-profile");
  await expect(
    policy.getByText("No global standing rule approved"),
  ).toBeVisible();
  expect(writes).toEqual([]);
  await audit(page, "main");
});
