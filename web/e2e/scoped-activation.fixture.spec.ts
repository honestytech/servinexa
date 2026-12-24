import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { checkoutSnapshotFixture } from "../../tests/fixtures/commerce-checkout";
import { controlApiPathname, controlApiRoute } from "./control-paths";
import type {
  CommerceCheckoutView,
  MetaCommerceSettingsView,
  MetaStockUpdate,
  ManagedMetaCommerceBindingChange,
  ManagedMetaCommerceBindingView,
} from "@servinexa/contracts";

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
      .locator(".api-integrations")
      .evaluate((element) => element.scrollIntoView({ block: "start" }));
    if (!baseline) {
      await auditEditableControls(page);
      const methodText = await page
        .locator(".api-request-method select")
        .evaluate((element: HTMLSelectElement) => {
          const style = getComputedStyle(element);
          const context = document.createElement("canvas").getContext("2d")!;
          context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
          return {
            available:
              element.clientWidth -
              Number.parseFloat(style.paddingLeft) -
              Number.parseFloat(style.paddingRight),
            widest: Math.max(
              ...Array.from(
                element.options,
                (option) => context.measureText(option.label).width,
              ),
            ),
          };
        });
      expect(methodText.widest).toBeLessThanOrEqual(methodText.available);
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
  const reflow = await page.evaluate(() => ({
    viewport: innerWidth,
    document: document.documentElement.scrollWidth,
    overflowing: Array.from(document.querySelectorAll("main *"))
      .filter((element) => element.getBoundingClientRect().right > innerWidth)
      .slice(0, 10)
      .map((element) => ({
        tag: element.tagName,
        className: element.getAttribute("class"),
        width: element.getBoundingClientRect().width,
        text: element.textContent?.slice(0, 100),
        parent: element.parentElement?.getAttribute("class"),
        minWidth: getComputedStyle(element).minWidth,
        whiteSpace: getComputedStyle(element).whiteSpace,
      })),
  }));
  expect(
    reflow.document,
    JSON.stringify(reflow.overflowing),
  ).toBeLessThanOrEqual(reflow.viewport);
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
  await page.route(controlApiRoute(), async (route) => {
    const url = new URL(route.request().url());
    const path = controlApiPathname(url.pathname)!;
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
    else if (path.endsWith("/bindings")) response = pageOf([binding]);
    else if (path.endsWith("/production-grants/menu-selections"))
      response = {
        items: activated
          ? [
              {
                channel: "whatsapp",
                provider_connection_id: binding.account_id,
                binding_id: binding.id,
                publication_id: publication.id,
              },
            ]
          : [],
      };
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
  await page.getByRole("button", { name: "Connections", exact: true }).click();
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
  await expect(panel.getByText("Scoped grant eligible")).toBeVisible();
  await expect(panel.getByText("Selected channel publication")).toBeVisible();
  expect(writes).toHaveLength(3);
  await audit(page, '[aria-labelledby="native-whatsapp-title-owned-app"]');
});

test("Meta commerce requires confirmed catalog reads and exposes scoped requests accessibly", async ({
  page,
}, info) => {
  let catalogCalls = 0;
  let settingsReads = 0,
    settingsWrites = 0,
    unknownSettingsWrite = false;
  let cartEnabled = false,
    catalogVisible = true;
  let settings: MetaCommerceSettingsView = {
    revision: 0,
    context: { phone_number_id: "789", provider_revision: 1 },
  };
  const commerceCalls: string[] = [];
  let checkout: CommerceCheckoutView | undefined;
  let stockUpdate: MetaStockUpdate | undefined,
    stockChecks = 0,
    stockWrites = 0,
    stockReads = 0,
    currentAvailability = "in stock";
  const renderingErrors: string[] = [];
  page.on("console", (message) => {
    if (
      message.type() === "error" &&
      /hydration|cannot be a descendant|cannot contain a nested/i.test(
        message.text(),
      )
    )
      renderingErrors.push(message.text());
  });
  await page.route("https://**", (route) => route.abort());
  await page.route("**/backend/admin/api/auth/config", (route) =>
    route.fulfill({ json: { configured: false, development: true } }),
  );
  await page.route(controlApiRoute(), async (route) => {
    const url = new URL(route.request().url()),
      path = controlApiPathname(url.pathname)!;
    let response: unknown;
    if (path === "/auth/config")
      response = { configured: false, development: true };
    else if (path === "/platform/me")
      response = {
        role: "admin",
        actor_id: "owned-developer",
        tenant_id: app.tenant_id,
        native_meta_whatsapp_configured: true,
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
    else if (path.endsWith("/bindings")) response = { items: [] };
    else if (path === "/connect/providers/config")
      response = {
        configured: true,
        can_configure: true,
        providers: {
          meta_cloud: ["access_token"],
          ussd_xmlrpc: [],
          whatsapp_bsp: [],
        },
      };
    else if (path.endsWith("/providers"))
      response = {
        items: [
          {
            id: "owned-provider",
            name: "Synthetic shop connection",
            provider: "meta_cloud",
            environment: "production",
            revision: 1,
            provider_approved: true,
            provider_reference: "synthetic",
            expires_at: 4102444800,
            credential_slots: ["access_token"],
            assets: {
              app_id: "123",
              waba_id: "456",
              phone_number_id: "789",
              graph_version: "v27.0",
            },
          },
        ],
      };
    else if (path.endsWith("/readiness"))
      response = {
        revision: 1,
        configuration_ready: true,
        missing_credentials: [],
      };
    else if (path.endsWith("/commerce"))
      response = {
        configured: true,
        has_requests: true,
        catalog_id: "123456789",
        accepts_order_requests: true,
        checkout_configured: true,
        availability_configured: true,
        settings_configured: true,
        settings_write_configured: true,
        settings_context: settings.context,
        settings,
        settings_history: {
          items: [
            {
              operation_id: "9".repeat(32),
              phone_number_id: "987654321",
              provider_revision: 1,
              actor_id: "owned-developer",
              created_at: 1700000000,
              state: "accepted",
              command: {
                context: { phone_number_id: "987654321", provider_revision: 1 },
                request_id: "9".repeat(32),
                expected_revision: 1,
                is_cart_enabled: true,
                confirmProviderCalls: true,
              },
            },
          ],
          total: 1,
        },
        settings_observations: {
          items: [
            {
              phone_number_id: "987654321",
              provider_revision: 1,
              revision: 1,
              observed_revision: 1,
              observed: { is_cart_enabled: true, is_catalog_visible: false },
              observed_at: 1700000000,
              read_required: false,
              update: null,
            },
          ],
          total: 1,
        },
      };
    else if (path.endsWith("/commerce/settings/read")) {
      expect(route.request().method()).toBe("POST");
      expect(route.request().postDataJSON()).toEqual({
        confirmProviderCalls: true,
      });
      settingsReads++;
      settings = {
        ...settings,
        revision: settings.revision + 1,
        read_required: settings.update?.state === "unknown",
        observed: {
          is_cart_enabled: cartEnabled,
          is_catalog_visible: catalogVisible,
        },
        observed_at: 1700000000,
      };
      response = settings;
    } else if (path.endsWith("/commerce/settings")) {
      const input = route.request().postDataJSON();
      expect(input.confirmProviderCalls).toBe(true);
      expect(input.expected_revision).toBe(settings.revision);
      expect(input.context).toEqual(settings.context);
      expect(input.request_id).toMatch(/^[a-f0-9]{32}$/);
      expect(
        ["is_cart_enabled", "is_catalog_visible"].filter((key) => key in input),
      ).toHaveLength(1);
      settingsWrites++;
      if (typeof input.is_cart_enabled === "boolean")
        cartEnabled = input.is_cart_enabled;
      if (typeof input.is_catalog_visible === "boolean")
        catalogVisible = input.is_catalog_visible;
      settings = {
        ...settings,
        revision: settings.revision + 2,
        read_required: true,
        update: {
          operation_id: input.request_id,
          state: unknownSettingsWrite ? "unknown" : "accepted",
          is_cart_enabled: cartEnabled,
          is_catalog_visible: catalogVisible,
        },
      };
      response = settings;
    } else if (path.endsWith("/commerce/requests"))
      response = {
        items: [
          {
            reference: "a".repeat(32),
            received_at: 1700000000,
            status: "request_received",
            catalog_id: "123456789",
            text: "Synthetic shopper note",
            checkout,
            seller_stock_check: stockChecks
              ? { checked_at: 1700000000 }
              : undefined,
            items: [
              {
                retailer_id: "dress-red-M",
                quantity: 2,
                submitted_price: "19.9900",
                currency: "USD",
              },
            ],
          },
        ],
        next_cursor: null,
      };
    else if (path.endsWith("/availability/observe")) {
      expect(route.request().postDataJSON()).toEqual({
        confirmProviderCalls: true,
      });
      stockReads++;
      response = {
        ...stockUpdate,
        observed_availability: currentAvailability,
        observed_at: 1700000000,
      };
    } else if (path.endsWith("/availability")) {
      const input = route.request().postDataJSON();
      expect(input.confirmProviderCalls).toBe(true);
      expect(input.retailer_id).toBe("dress-red-M");
      expect(input.expected_availability).toBe(currentAvailability);
      stockWrites++;
      currentAvailability = input.availability;
      stockUpdate = {
        revision: 2,
        operation_id: input.request_id,
        availability: input.availability,
        state: "accepted",
      };
      response = stockUpdate;
    } else if (path.endsWith("/stock-check")) {
      expect(route.request().postDataJSON().confirmPhysicalAvailability).toBe(
        true,
      );
      stockChecks++;
      response = { checked_at: 1700000000 };
    } else if (path.endsWith("/checkout")) {
      const input = route.request().postDataJSON() as {
        command: string;
        confirmProviderCalls: boolean;
        request_id: string;
      };
      expect(input.confirmProviderCalls).toBe(true);
      commerceCalls.push(input.command);
      const snapshot = checkoutSnapshotFixture();
      snapshot.expires_at = 4102444800;
      if (input.command !== "checkout.create") snapshot.payment = "paid";
      if (input.command === "stock.commit" || input.command === "stock.sync") {
        snapshot.stock = "committed";
        snapshot.stock_revision = "stock.r1";
        snapshot.catalog =
          input.command === "stock.sync" ? "updated" : "pending";
      }
      checkout = {
        revision: (checkout?.revision ?? 0) + 2,
        snapshot,
        operation: {
          id: input.request_id,
          command:
            input.command as CommerceCheckoutView["operation"]["command"],
          state: "succeeded",
        },
      };
      response = checkout;
    } else if (path.endsWith("/commerce/catalog")) {
      expect(route.request().method()).toBe("POST");
      expect(route.request().postDataJSON()).toEqual({
        confirmProviderCalls: true,
      });
      catalogCalls++;
      response = {
        products: [
          {
            id: "987654321",
            retailerId: "dress-red-M",
            name: "Synthetic red dress",
            price: "19.9900",
            currency: "USD",
            availability: currentAvailability,
            stock_update: stockUpdate,
          },
        ],
        hasMore: false,
      };
    } else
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
  if (info.project.name === "mobile")
    await page
      .getByRole("button", { name: "Open navigation", exact: true })
      .click();
  await page.getByRole("button", { name: "Connections", exact: true }).click();
  const providers = page.getByRole("region", {
    name: "Production WhatsApp · Meta",
    exact: true,
  });
  await providers
    .getByRole("combobox", { name: "Meta provider connection", exact: true })
    .selectOption("owned-provider");
  const panel = page.getByRole("region", {
    name: "WhatsApp catalog and requests",
    exact: true,
  });
  await expect(panel).toBeVisible();
  const shopping = panel.getByRole("region", {
    name: "WhatsApp shopping settings",
    exact: true,
  });
  await expect(
    shopping.getByText("Not checked with Meta.", { exact: true }),
  ).toBeVisible();
  expect(settingsReads).toBe(0);
  expect(settingsWrites).toBe(0);
  page.once("dialog", (dialog) => dialog.dismiss());
  await shopping
    .getByRole("button", { name: "Read WhatsApp settings", exact: true })
    .click();
  expect(settingsReads).toBe(0);
  page.once("dialog", (dialog) => dialog.accept());
  await shopping
    .getByRole("button", { name: "Read WhatsApp settings", exact: true })
    .click();
  const enableCart = shopping.getByRole("button", {
    name: "Enable cart in WhatsApp",
    exact: true,
  });
  await expect(enableCart).toBeEnabled();
  expect(settingsReads).toBe(1);
  page.once("dialog", (dialog) => dialog.dismiss());
  await enableCart.click();
  expect(settingsWrites).toBe(0);
  page.once("dialog", (dialog) => dialog.accept());
  await enableCart.focus();
  await enableCart.press("Enter");
  await expect(
    shopping.getByText(
      "Meta accepted the settings update. Read the settings to verify their current values.",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(enableCart).toBeDisabled();
  expect(settingsWrites).toBe(1);
  expect(settingsReads).toBe(1);
  page.once("dialog", (dialog) => dialog.accept());
  await shopping
    .getByRole("button", { name: "Read WhatsApp settings", exact: true })
    .click();
  await expect(
    shopping.getByRole("button", {
      name: "Disable cart in WhatsApp",
      exact: true,
    }),
  ).toBeEnabled();
  expect(catalogCalls).toBe(0);
  page.once("dialog", (dialog) => dialog.dismiss());
  await panel
    .getByRole("button", { name: "Read Meta catalog", exact: true })
    .click();
  expect(catalogCalls).toBe(0);
  page.once("dialog", (dialog) => dialog.accept());
  await panel
    .getByRole("button", { name: "Read Meta catalog", exact: true })
    .click();
  await expect(
    panel.getByText("Synthetic red dress", { exact: true }),
  ).toBeVisible();
  expect(catalogCalls).toBe(1);
  expect(stockWrites).toBe(0);
  page.once("dialog", (dialog) => dialog.dismiss());
  await panel
    .getByRole("button", {
      name: "Mark Synthetic red dress as unavailable",
      exact: true,
    })
    .click();
  expect(stockWrites).toBe(0);
  page.once("dialog", (dialog) => dialog.accept());
  await panel
    .getByRole("button", {
      name: "Mark Synthetic red dress as unavailable",
      exact: true,
    })
    .click();
  await expect(
    panel.getByText(
      "Meta accepted the availability update. WhatsApp may refresh later.",
      { exact: true },
    ),
  ).toBeVisible();
  expect(stockWrites).toBe(1);
  expect(commerceCalls).toEqual([]);
  page.once("dialog", (dialog) => dialog.accept());
  await panel
    .getByRole("button", {
      name: "Refresh Meta availability for Synthetic red dress",
      exact: true,
    })
    .click();
  await expect(
    panel.getByText(/Meta last reported: out of stock/),
  ).toBeVisible();
  expect(stockReads).toBe(1);
  expect(stockWrites).toBe(1);
  await panel
    .getByRole("button", { name: "Load order requests", exact: true })
    .click();
  await expect(panel.getByText("Synthetic shopper note")).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await panel
    .getByRole("button", { name: "Record physical stock check", exact: true })
    .click();
  await expect(
    panel.getByText("Seller stock check recorded", { exact: true }),
  ).toBeVisible();
  expect(stockChecks).toBe(1);
  expect(commerceCalls).toEqual([]);
  page.once("dialog", (dialog) => dialog.dismiss());
  await panel
    .getByRole("button", { name: "Create checkout", exact: true })
    .click();
  expect(commerceCalls).toEqual([]);
  page.on("dialog", (dialog) => dialog.accept());
  await panel
    .getByRole("button", { name: "Create checkout", exact: true })
    .click();
  await expect(
    panel.getByText("Payment not verified", { exact: true }),
  ).toBeVisible();
  await expect(
    panel.getByRole("link", { name: "Open hosted checkout in a new tab" }),
  ).toHaveAttribute("href", "https://pay.example/checkout/synthetic");
  await panel
    .getByRole("button", { name: "Verify payment", exact: true })
    .click();
  await expect(
    panel.getByText("Payment verified", { exact: true }),
  ).toBeVisible();
  await panel
    .getByRole("button", { name: "Commit reserved stock", exact: true })
    .click();
  await expect(
    panel.getByText("Meta stock sync pending", { exact: true }),
  ).toBeVisible();
  await panel
    .getByRole("button", { name: "Sync Meta stock", exact: true })
    .click();
  await expect(
    panel.getByText("Meta stock updated", { exact: true }),
  ).toBeVisible();
  expect(commerceCalls).toEqual([
    "checkout.create",
    "payment.verify",
    "stock.commit",
    "stock.sync",
  ]);
  unknownSettingsWrite = true;
  await shopping
    .getByRole("button", { name: "Hide catalog in WhatsApp", exact: true })
    .click();
  await expect(
    shopping.getByText(/no automatic recovery is available/),
  ).toBeVisible();
  await shopping
    .getByRole("button", { name: "Read WhatsApp settings", exact: true })
    .click();
  await expect(
    shopping.getByRole("button", {
      name: "Show catalog in WhatsApp",
      exact: true,
    }),
  ).toBeDisabled();
  expect(settingsWrites).toBe(2);
  expect(settingsReads).toBe(3);
  await panel
    .locator("summary")
    .filter({ hasText: /^Settings change history$/ })
    .click();
  await panel
    .locator("summary")
    .filter({ hasText: /^Saved phone observations$/ })
    .click();
  await expect(panel.getByText("Unchanged", { exact: true })).toBeVisible();
  await expect(
    panel.getByText("Saved observation", { exact: true }),
  ).toBeVisible();
  if (info.project.name === "mobile") {
    await page
      .getByRole("button", {
        name: "Français — Passer l’interface en français",
      })
      .click();
    await expect(
      page.getByRole("region", {
        name: "Catalogue WhatsApp et demandes",
        exact: true,
      }),
    ).toBeVisible();
    const frenchSettings = page.getByRole("region", {
      name: "Paramètres d’achat WhatsApp",
      exact: true,
    });
    await expect(
      frenchSettings.getByRole("button", {
        name: "Afficher le catalogue dans WhatsApp",
        exact: true,
      }),
    ).toBeDisabled();
    await expect(
      frenchSettings.getByText(/aucune reprise automatique n’est disponible/),
    ).toBeVisible();
    await expect(
      page.getByText("Observation sauvegardée", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Synthetic shopper note")).toBeVisible();
    await expect(
      page.getByRole("button", {
        name: "Enregistrer la vérification du stock physique",
        exact: true,
      }),
    ).toBeVisible();
  }
  await audit(
    page,
    info.project.name === "mobile"
      ? '[aria-label="Catalogue WhatsApp et demandes"]'
      : '[aria-label="WhatsApp catalog and requests"]',
  );
  expect(renderingErrors).toEqual([]);
});

test("managed Meta commerce setup saves locally without activation and preserves accessible history", async ({
  page,
}, info) => {
  const otherPublication = {
    ...publication,
    id: "owned-other-publication",
    version: 2,
  };
  const context = {
    provider_revision: 1,
    app_id: "123",
    waba_id: "456",
    phone_number_id: "789",
    graph_version: "v27.0",
  };
  let view: ManagedMetaCommerceBindingView = {
    configured: true,
    can_save: true,
    context,
    proposal: null,
    has_active_binding: true,
  };
  let saves = 0;
  let discoveries = 0;
  const unexpected: string[] = [];
  await page.route("https://**", (route) => route.abort());
  await page.route("**/backend/admin/api/auth/config", (route) =>
    route.fulfill({ json: { configured: false, development: true } }),
  );
  await page.route(controlApiRoute(), async (route) => {
    const url = new URL(route.request().url()),
      path = controlApiPathname(url.pathname)!;
    let response: unknown;
    if (path === "/auth/config")
      response = { configured: false, development: true };
    else if (path === "/platform/me")
      response = {
        role: "admin",
        actor_id: "owned-developer",
        tenant_id: app.tenant_id,
        native_meta_whatsapp_configured: true,
        scoped_production_configured: true,
      };
    else if (path === "/platform/onboarding") response = onboarding;
    else if (path === "/studio/apps")
      response = pageOf(
        url.searchParams.get("environment") === "production" ? [app] : [],
      );
    else if (path === `/studio/apps/${app.id}`) response = app;
    else if (path.endsWith("/versions"))
      response = pageOf([publication, otherPublication]);
    else if (path.endsWith("/drafts") || path.endsWith("/audit"))
      response = pageOf([]);
    else if (path.endsWith("/usage")) response = { configured: false };
    else if (path.endsWith("/production-grants/menu-selections"))
      response = {
        items: [
          {
            channel: "whatsapp",
            provider_connection_id: "owned-provider",
            binding_id: "owned-commerce-binding",
            publication_id: publication.id,
          },
        ],
      };
    else if (path.includes("/production-grants/bindings/"))
      response = {
        grant: {
          ...grant,
          binding_id: "owned-commerce-binding",
          state: "active",
        },
        admission: view.has_active_binding ? "allowed" : "denied",
      };
    else if (path.endsWith("/bindings"))
      response = {
        items: [
          {
            id: "owned-commerce-binding",
            version_id: publication.id,
            account_id: "owned-provider",
            account_mode: "business_owned",
            execution_mode: "production",
            channel: "whatsapp",
            name: "Synthetic commerce workflow",
          },
        ],
      };
    else if (path === "/connect/providers/config")
      response = {
        configured: true,
        can_configure: true,
        providers: {
          meta_cloud: ["access_token"],
          ussd_xmlrpc: [],
          whatsapp_bsp: [],
        },
      };
    else if (path.endsWith("/providers"))
      response = {
        items: [
          {
            id: "owned-provider",
            name: "Synthetic merchant",
            provider: "meta_cloud",
            environment: "production",
            revision: 1,
            provider_approved: true,
            provider_reference: "synthetic",
            expires_at: 4102444800,
            credential_slots: ["access_token"],
            assets: {
              app_id: "123",
              waba_id: "456",
              phone_number_id: "789",
              graph_version: "v27.0",
            },
          },
        ],
      };
    else if (path.endsWith("/readiness"))
      response = {
        revision: 1,
        configuration_ready: true,
        missing_credentials: [],
      };
    else if (path.endsWith("/commerce"))
      response = {
        configured: false,
        has_requests: false,
        catalog_id: null,
        accepts_order_requests: false,
        binding: view,
      };
    else if (path.endsWith("/commerce/binding/history"))
      response = {
        items: view.proposal ? [view.proposal] : [],
        total: view.proposal ? 1 : 0,
      };
    else if (path.endsWith("/commerce/binding/catalog/discover")) {
      expect(route.request().method()).toBe("POST");
      expect(route.request().postDataJSON()).toEqual({
        confirmProviderCalls: true,
      });
      discoveries++;
      response = {
        context,
        catalog: { id: "123456789", name: "Synthetic owned catalog" },
        observed_at: 1700000000,
      };
    } else if (path.endsWith("/commerce/binding")) {
      if (route.request().method() === "PUT") {
        const input = route
          .request()
          .postDataJSON() as ManagedMetaCommerceBindingChange;
        expect(input.expected_revision).toBe(view.proposal?.revision ?? 0);
        expect(input.context).toEqual({
          ...context,
          binding_id: "owned-commerce-binding",
          publication_id: publication.id,
        });
        expect(input.acknowledge_pause).toBe(true);
        view = {
          ...view,
          has_active_binding: false,
          proposal: {
            revision: (view.proposal?.revision ?? 0) + 1,
            context: input.context,
            configuration: input.configuration,
            digest: "a".repeat(64),
            changed_at: 1700000000.25,
            changed_by: "owned-developer",
          },
        };
        saves++;
        return route.abort("failed");
      }
      response = view;
    } else {
      unexpected.push(path);
      return route.fulfill({
        status: 404,
        json: { error: "FIXTURE_NOT_CONFIGURED" },
      });
    }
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
  if (info.project.name === "mobile")
    await page
      .getByRole("button", { name: "Open navigation", exact: true })
      .click();
  await page.getByRole("button", { name: "Connections", exact: true }).click();
  const setup = page.getByRole("region", {
    name: "Managed WhatsApp commerce setup",
    exact: true,
  });
  await expect(setup).toBeVisible();
  await expect(
    page.getByText("Scoped grant eligible", { exact: true }),
  ).toBeVisible();
  await expect(
    setup.getByRole("region", {
      name: "WhatsApp shop setup steps",
      exact: true,
    }),
  ).toBeVisible();
  page.once("dialog", (dialog) => dialog.dismiss());
  await setup
    .getByRole("button", { name: "Find my connected catalog", exact: true })
    .click();
  expect(discoveries).toBe(0);
  page.once("dialog", (dialog) => dialog.accept());
  await setup
    .getByRole("button", { name: "Find my connected catalog", exact: true })
    .click();
  await expect(
    setup.getByText("Synthetic owned catalog", { exact: true }),
  ).toBeVisible();
  expect(discoveries).toBe(1);
  expect(saves).toBe(0);
  await expect(
    setup.getByLabel("Existing Meta catalog ID", { exact: true }),
  ).toBeHidden();
  await setup
    .getByRole("combobox", {
      name: "Collect submitted-cart requests",
      exact: true,
    })
    .selectOption("true");
  expect(saves).toBe(0);
  page.once("dialog", (dialog) => dialog.dismiss());
  await page
    .getByRole("combobox", { name: "WhatsApp published version", exact: true })
    .selectOption(otherPublication.id);
  await expect(
    page.getByRole("combobox", {
      name: "WhatsApp published version",
      exact: true,
    }),
  ).toHaveValue(publication.id);
  await expect(
    setup.getByLabel("Existing Meta catalog ID", { exact: true }),
  ).toHaveValue("123456789");
  if (info.project.name === "mobile")
    await page
      .getByRole("button", { name: "Open navigation", exact: true })
      .click();
  page.once("dialog", (dialog) => dialog.dismiss());
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  if (info.project.name === "mobile")
    await page
      .getByRole("button", { name: "Close navigation", exact: true })
      .click();
  await expect(setup).toBeVisible();
  await expect(
    setup.getByLabel("Existing Meta catalog ID", { exact: true }),
  ).toHaveValue("123456789");
  page.once("dialog", (dialog) => dialog.dismiss());
  await setup
    .getByRole("button", { name: "Save commerce setup", exact: true })
    .click();
  expect(saves).toBe(0);
  page.once("dialog", (dialog) => dialog.accept());
  await setup
    .getByRole("button", { name: "Save commerce setup", exact: true })
    .click();
  await expect.poll(() => saves).toBe(1);
  await expect(
    setup.getByText(
      "The saved outcome is unconfirmed. Reload the saved commerce setup before another change.",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(
    setup.getByRole("button", { name: "Save commerce setup", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByText("Scoped grant blocked", { exact: true }),
  ).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .getByRole("combobox", { name: "WhatsApp published version", exact: true })
    .selectOption(otherPublication.id);
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .getByRole("combobox", { name: "WhatsApp published version", exact: true })
    .selectOption(publication.id);
  await expect(
    setup.getByRole("button", { name: "Save commerce setup", exact: true }),
  ).toBeDisabled();
  await expect(
    setup.getByLabel("Existing Meta catalog ID", { exact: true }),
  ).toHaveValue("123456789");
  page.once("dialog", (dialog) => dialog.accept());
  await setup
    .getByRole("button", { name: "Reload saved commerce setup", exact: true })
    .click();
  await expect(
    page.getByText("Scoped grant blocked", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Scoped grant eligible", { exact: true }),
  ).toHaveCount(0);
  await expect(
    setup.getByText(
      "Saved setup only. Separate Operator approval is required.",
      { exact: true },
    ),
  ).toBeVisible();
  await setup
    .locator("summary")
    .filter({ hasText: /^Commerce setup history$/ })
    .click();
  await expect(
    setup.getByRole("table", { name: "Commerce setup history", exact: true }),
  ).toBeVisible();
  expect(saves).toBe(1);
  expect(discoveries).toBe(1);
  expect(
    unexpected.filter((path) =>
      /activate|approve|subscribe|catalog|settings|checkout|availability/.test(
        path,
      ),
    ),
  ).toEqual([]);
  await audit(page, '[aria-label="Managed WhatsApp commerce setup"]');
  await page
    .getByRole("button", { name: "Français — Passer l’interface en français" })
    .click();
  await expect(
    page.getByRole("region", {
      name: "Configuration du commerce WhatsApp géré",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: "Retirer la configuration commerciale",
      exact: true,
    }),
  ).toBeVisible();
  await audit(page, '[aria-label="Configuration du commerce WhatsApp géré"]');
});

test("Operator keeps global rules, qualification, publication grants and suspension separate", async ({
  page,
}) => {
  const writes: string[] = [];
  let inspections = 0,
    commerceReads = 0;
  const providerContext = {
    provider_revision: 1,
    app_id: "123",
    waba_id: "456",
    phone_number_id: "789",
    graph_version: "v27.0",
  };
  const commerceView: ManagedMetaCommerceBindingView = {
    configured: true,
    can_save: false,
    context: providerContext,
    has_active_binding: false,
    proposal: {
      revision: 1,
      context: {
        ...providerContext,
        binding_id: binding.id,
        publication_id: publication.id,
      },
      configuration: { catalog_id: "123456789", accept_order_requests: true },
      digest: "a".repeat(64),
      changed_at: 1700000000.25,
      changed_by: "owned-developer",
    },
  };
  const snapshot = { ...onboarding, workspace_approval: null };
  await page.route(controlApiRoute(), async (route) => {
    const url = new URL(route.request().url());
    const path = controlApiPathname(url.pathname)!;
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
    else if (path.includes("/production-grants/bindings/")) {
      inspections++;
      response = {
        grant,
        admission: "denied",
        approval_context: {
          eligibility_digest: "b".repeat(64),
          provider_connection_id: "owned-provider",
          configuration_revision: 1,
        },
      };
    } else if (path.endsWith("/commerce/binding/history"))
      response = { items: [commerceView.proposal], total: 1 };
    else if (path.endsWith("/commerce/binding")) {
      commerceReads++;
      response = commerceView;
    } else
      return route.fulfill({
        status: 404,
        json: { error: "FIXTURE_NOT_CONFIGURED" },
      });
    await route.fulfill({ json: response });
  });
  await page.goto(
    process.env.SERVINEXA_OPERATOR_FIXTURE_URL ?? "http://127.0.0.1:3462/admin",
  );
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
  const approve = page.getByRole("button", {
    name: "Approve activation for Publication record 1",
    exact: true,
  });
  await expect(approve).toBeDisabled();
  expect(inspections).toBe(0);
  expect(commerceReads).toBe(0);
  await page
    .getByText("Review activation details for Publication record 1", {
      exact: true,
    })
    .click();
  const reviewed = page.getByRole("checkbox", {
    name: "I reviewed this commerce setup and its exact workflow.",
    exact: true,
  });
  await expect(reviewed).toBeVisible();
  expect(inspections).toBe(1);
  expect(commerceReads).toBe(1);
  await page.getByText("Commerce setup history", { exact: true }).click();
  await expect(
    page.getByRole("table", { name: "Commerce setup history", exact: true }),
  ).toBeVisible();
  await reviewed.check();
  await expect(approve).toBeEnabled();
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
  await page
    .getByRole("button", { name: "Français — Passer l’interface en français" })
    .click();
  await expect(
    page.getByRole("checkbox", {
      name: "J’ai vérifié cette configuration commerciale et son parcours exact.",
      exact: true,
    }),
  ).toBeChecked();
  expect(inspections).toBe(1);
  expect(commerceReads).toBe(1);
  await audit(page, "main");
});
