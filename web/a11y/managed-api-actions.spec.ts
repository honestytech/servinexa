import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import type { ExperienceDocument } from "@servinexa/contracts";
import { controlApiPathname, controlApiRoute } from "../e2e/control-paths";

const document: ExperienceDocument = JSON.parse(
  readFileSync("../demos/rent-service.studio.json", "utf8"),
);
const app = {
  id: "a".repeat(32),
  tenant_id: "synthetic-workspace",
  name: "Managed API fixture",
  description: "",
  environment: "sandbox",
  status: "active",
  version: 1,
  created_at: 1700000000,
};
const pageOf = (items: unknown[]) => ({
  items,
  total: items.length,
  limit: 50,
  offset: 0,
});

async function open(page: Page, role: "admin" | "viewer") {
  const writes: string[] = [];
  await page.route("https://**", (route) => route.abort());
  await page.route("**/backend/admin/api/auth/config", (route) =>
    route.fulfill({ json: { configured: false, development: true } }),
  );
  await page.route(controlApiRoute(), async (route) => {
    const url = new URL(route.request().url());
    const path = controlApiPathname(url.pathname) ?? "";
    if (route.request().method() !== "GET") writes.push(path);
    let response: unknown;
    if (path === "/auth/config")
      response = { configured: false, development: true };
    else if (path === "/platform/me")
      response = { role, actor_id: "synthetic-user", tenant_id: app.tenant_id };
    else if (path === "/platform/onboarding")
      response = {
        profile: { name: "Synthetic workspace", country: "CD" },
        revision: 1,
        status: "approved",
        production_configured: false,
        production_allowed: false,
        documents_configured: false,
        requirements: [],
        documents: [],
        members: [],
        review_due_at: null,
      };
    else if (path === "/studio/apps")
      response = pageOf(
        url.searchParams.get("environment") === "sandbox" ? [app] : [],
      );
    else if (path === `/studio/apps/${app.id}`) response = app;
    else if (path.endsWith("/versions"))
      response = pageOf([
        {
          ...document,
          id: "synthetic-version",
          version: 1,
          published_at: 1700000000,
        },
      ]);
    else if (path.endsWith("/drafts") || path.endsWith("/audit"))
      response = pageOf([]);
    else if (path.endsWith("/usage")) response = { configured: false };
    else if (path.endsWith("/bindings") || path.endsWith("/providers"))
      response = { items: [] };
    else
      return route.fulfill({
        status: 404,
        json: { error: "SYNTHETIC_NOT_CONFIGURED" },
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
    .getByRole("button", { name: "Open workspace for Managed API fixture" })
    .click();
  await expect(page.locator("#page-title")).toBeVisible();
  if ((page.viewportSize()?.width ?? 1440) < 900)
    await page
      .getByRole("button", { name: "Open navigation", exact: true })
      .click();
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Connections", exact: true })
    .click();
  return writes;
}

for (const role of ["admin", "viewer"] as const) {
  test(`managed-only actions are accessible and inspectable as ${role} without provider execution`, async ({
    page,
  }) => {
    const writes = await open(page, role);
    await expect(
      page.getByRole("heading", { name: "Connections", exact: true }),
    ).toHaveCount(1);
    await expect(
      page.getByRole("heading", { name: "API Studio", exact: true }),
    ).toHaveCount(0);
    const library = page.getByRole("radiogroup", { name: "API action" });
    await expect(library.getByRole("radio")).toHaveCount(7);
    await library
      .getByRole("radio", {
        name: "Select API rent.tenant.enroll:1.0",
        exact: true,
      })
      .check();
    const details = page.getByRole("region", {
      name: "Managed action details",
    });
    await expect(
      details
        .getByRole("region", { name: "Inputs", exact: true })
        .getByText("invitation_code", { exact: true }),
    ).toBeVisible();
    await expect(
      details
        .getByRole("region", { name: "Outputs", exact: true })
        .getByText("result", { exact: true }),
    ).toBeVisible();
    await expect(
      details.getByRole("textbox", { name: "Action ID", exact: true }),
    ).toBeHidden();
    await expect(
      details.getByText(/Binding status is not verified here/),
    ).toBeVisible();
    await expect(page.getByText("Used in 1 step")).toBeVisible();
    await expect(
      page.getByRole("region", {
        name: "Payments · UAT / test only",
        exact: true,
      }),
    ).toBeHidden();
    await expect(
      page.getByRole("button", { name: "Mock response settings", exact: true }),
    ).toBeHidden();
    await expect(
      page.getByRole("button", { name: "Update API specification" }),
    ).toHaveCount(0);
    await expect(details.getByText("Operation version 1.0")).not.toBeVisible();
    await expect(
      details.getByText(/Deployment-managed connection:/),
    ).toHaveCount(0);
    await details.getByText("Technical details", { exact: true }).click();
    await expect(
      details.getByText(/Configuration: protected operation/),
    ).toBeVisible();
    await details.getByText("Input and output contracts (read-only)").click();
    await expect(
      details.getByText(/Changing inputs or outputs requires/),
    ).toBeVisible();
    await expect(details.locator("pre").first()).toContainText(
      "invitation_code",
    );
    const search = page.getByRole("textbox", { name: "Search APIs" });
    await search.fill("rent.tenant.enroll");
    await expect(library.getByRole("radio")).toHaveCount(1);
    await search.fill("");
    await library
      .getByRole("radio", {
        name: "Select API rent.tenant.enroll:1.0",
        exact: true,
      })
      .focus();
    await page.keyboard.press("ArrowDown");
    await expect(
      library.getByRole("radio", { checked: true }),
    ).not.toHaveAttribute("value", "rent.tenant.enroll:1.0");
    await page.emulateMedia({ forcedColors: "active" });
    await page.addStyleTag({ content: "html { font-size: 200%; }" });
    expect(
      await page
        .locator(".api-integrations")
        .evaluate((root) => root.scrollWidth <= root.clientWidth + 1),
    ).toBe(true);
    const results = await new AxeBuilder({ page })
      .include(".api-integrations")
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(results.violations).toEqual([]);
    expect(writes).toEqual([]);
  });
}
