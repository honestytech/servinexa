import { expect, test, type Page } from "@playwright/test";
import { controlApiRoot } from "./control-paths";
import { chooseLanguage } from "./account-menu";

const api = controlApiRoot;
async function openCommercial(page: Page) {
  await page
    .locator("summary")
    .filter({ hasText: /^Billing & usage$/ })
    .click();
  return page.getByRole("region", { name: "Billing & usage", exact: true });
}

// Configured billing responses below are presentation stubs, not payment or real-identity proofs.
export function commercialCases(connect: (page: Page) => Promise<void>) {
  test("Sandbox usage displays the actual PostgreSQL-backed workspace policy", async ({
    page,
  }) => {
    const authoritative = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === `${api}/studio/sandbox-usage`,
    );
    await page.goto("/login");
    await connect(page);
    await openCommercial(page);
    const response = await authoritative;
    expect(response.status()).toBe(200);
    const usage = await response.json();
    expect(usage.limits).not.toBeNull();
    const numbers = new Intl.NumberFormat("en");
    const sandbox = page.getByRole("region", {
      name: "Sandbox usage & limits",
      exact: true,
    });
    await expect(
      sandbox.getByText(
        `${numbers.format(usage.applications)} / ${numbers.format(usage.limits.applications)}`,
        { exact: true },
      ),
    ).toBeVisible();
  });

  test("commercial billing disabled keeps AI credits separate without fictional prices or payment inputs", async ({
    page,
  }) => {
    await page.goto("/login");
    await connect(page);
    const billing = await openCommercial(page);
    await expect(
      billing.getByText(/Commercial billing is not configured/),
    ).toBeVisible();
    await expect(
      billing.getByText(/Individual AI credits are separate/),
    ).toBeVisible();
    await expect(billing.getByRole("textbox")).toHaveCount(0);
    await expect(
      billing.getByRole("button", { name: /pay|purchase|subscribe/i }),
    ).toHaveCount(0);
    await expect(
      billing.getByText("Current subscription", { exact: true }),
    ).toHaveCount(0);
  });

  test("commercial billing read stubs show lossless accepted currency and provisional invoices", async ({
    page,
  }) => {
    const plan = {
      id: "synthetic-accepted-plan",
      version: "v1",
      currency: "CDF",
      minor_unit_exponent: 2,
      subscription_minor: "900719925474099312345",
      included_usage_quantity: "1000",
      usage_unit_minor: "4",
      unit_divisor: "1000",
      rounding_policy: "period_half_up",
      overage_enabled: false,
      overage_spend_cap_minor: "0",
      subscription_owner: "customer",
      usage_owner: "sponsor",
      usage_metric: "conversation",
      terms: "Synthetic approved terms",
      tax_terms: "Tax review pending",
    };
    const period = {
      id: "synthetic-period",
      plan_id: plan.id,
      starts_at: 1700000000,
      ends_at: 4102444800,
    };
    const paths: string[] = [];
    await page.route(`**${api}/billing/**`, async (route) => {
      expect(route.request().method()).toBe("GET");
      const path = new URL(route.request().url()).pathname;
      paths.push(path);
      const data = path.endsWith("/config")
        ? { configured: true, collection_enabled: false }
        : path.includes("/records/plan/")
          ? { data: plan }
          : path.includes("/records/invoice")
            ? {
                items: [
                  {
                    id: "synthetic-draft",
                    created_at: 1700000000,
                    data: {
                      plan,
                      period,
                      status: "draft",
                      total_minor: plan.subscription_minor,
                      usage: {
                        quantity: "1002",
                        included_quantity: "1000",
                        overage_quantity: "2",
                      },
                    },
                  },
                ],
                offset: 0,
                limit: 10,
              }
            : {
                entitlement: { state: "active", period },
                production_allowed: true,
                blocker: null,
              };
      await route.fulfill({ json: data });
    });
    await page.goto("/login");
    await connect(page);
    const billing = await openCommercial(page);
    await expect(
      billing.getByText("9,007,199,254,740,993,123.45 CDF", { exact: true }),
    ).toHaveCount(2);
    await expect(
      billing.getByText("0.04 CDF per 1,000 conversations", { exact: true }),
    ).toBeVisible();
    await expect(
      billing.getByText("Draft · not collected", { exact: true }),
    ).toBeVisible();
    await expect(
      billing.getByText(
        "Tax not calculated. Not a legal invoice or proof of payment.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(billing.getByRole("textbox")).toHaveCount(0);
    await expect(
      billing.getByRole("button", { name: /pay|purchase|subscribe/i }),
    ).toHaveCount(0);
    expect(
      paths.some((path) =>
        path.endsWith("/records/plan/synthetic-accepted-plan"),
      ),
    ).toBe(true);
    await chooseLanguage(page, "fr");
    await expect(
      page.getByRole("heading", { name: "Facturation et consommation" }),
    ).toBeVisible();
    await expect(
      page.getByText(/0,04 CDF pour 1\s000 conversations/),
    ).toBeVisible();
  });

  test("Sandbox quota rejection refreshes authoritative usage and preserves the app form", async ({
    page,
  }) => {
    let quotaReached = false,
      usageReads = 0;
    await page.route(`**${api}/studio/sandbox-usage`, async (route) => {
      usageReads++;
      await route.fulfill({
        json: {
          limits: {
            applications: 3,
            preview_starts_per_day: 100,
            preview_requests_per_minute: 60,
            drafts_per_application: 20,
            storage_bytes: 20971520,
          },
          applications: quotaReached ? 3 : 2,
          preview_starts: 100,
          preview_requests: 60,
          storage_bytes: 2048,
          day_resets_at: 4102444800,
          minute_resets_at: 4102444860,
        },
      });
    });
    await page.route(`**${api}/studio/apps`, async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      quotaReached = true;
      await route.fulfill({
        status: 429,
        json: { error: "SANDBOX_APPLICATION_LIMIT" },
      });
    });
    await page.goto("/login");
    await connect(page);
    await openCommercial(page);
    const sandbox = page.getByRole("region", {
      name: "Sandbox usage & limits",
      exact: true,
    });
    await expect(sandbox.getByText("2 / 3", { exact: true })).toBeVisible();
    await expect(
      sandbox.getByText("Daily preview allowance resets", { exact: true }),
    ).toBeVisible();
    await expect(
      sandbox.getByText(/Admitted previews can continue/),
    ).toBeVisible();
    await page.getByRole("button", { name: "Create app", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog
      .getByLabel("App name", { exact: true })
      .fill("Unsaved quota example");
    await dialog
      .getByLabel("Experience template", { exact: true })
      .selectOption("0");
    await dialog
      .getByRole("button", { name: "Create draft app", exact: true })
      .click();
    await expect(dialog.getByRole("alert")).toContainText(
      "including archived apps",
    );
    await expect(dialog.getByLabel("App name", { exact: true })).toHaveValue(
      "Unsaved quota example",
    );
    await dialog
      .getByRole("button", { name: "Close create app", exact: true })
      .click();
    await expect(sandbox.getByText("3 / 3", { exact: true })).toBeVisible();
    expect(usageReads).toBeGreaterThan(1);
  });
}
