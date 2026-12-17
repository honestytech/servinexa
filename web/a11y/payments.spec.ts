import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";

const app = {
  id: "synthetic-uat-app",
  tenant_id: "synthetic-workspace",
  name: "Synthetic UAT app",
  description: "",
  environment: "sandbox",
  status: "active",
  version: 1,
  created_at: 1700000000,
};
const document = {
  definition: JSON.stringify({
    schema_version: "1.1",
    id: "synthetic-uat-flow",
    name: "Synthetic test",
    entry: "end",
    default_locale: "en",
    messages: { end: "Synthetic only" },
    variables: {},
    capability_refs: {},
    nodes: { end: { type: "end", message: "end" } },
  }),
  capabilities: "[]",
  canvas: { positions: {}, names: {} },
};
const connection = {
  id: "c".repeat(32),
  name: "Synthetic Servinexa UAT account",
  environment: "uat",
  mode: "servinexa_makuta",
  operators: ["DRC_MPESA", "DRC_VISA_CNP"],
  currencies: [{ code: "USD", minor_unit_exponent: 2 }],
  expires_at: 4000000000,
};
const payment = {
  id: "a".repeat(32),
  connection_id: connection.id,
  mode: "servinexa_makuta",
  business_reference: "Synthetic-UAT-Order",
  provider_reference: "synthetic-reference",
  provider_transaction_id: null,
  operator: "DRC_MPESA",
  state: "unknown",
  checkout_url: "https://checkout.example.test/uat",
  created_at: 1700000000,
  checked_at: null,
  callback_received: false,
  amount_minor: "123",
  currency: "USD",
  minor_unit_exponent: 2,
};
const pageOf = (items: unknown[]) => ({
  items,
  total: items.length,
  limit: 50,
  offset: 0,
});

async function open(page: Page, role = "admin") {
  const writes: string[] = [];
  await page.route("https://**", (route) => route.abort());
  await page.route("**/backend/admin/api/auth/config", (route) =>
    route.fulfill({ json: { configured: false, development: true } }),
  );
  await page.route("**/servinexa-api/control/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname.replace(
      "/servinexa-api/control/api",
      "",
    );
    if (route.request().method() !== "GET") writes.push(path);
    let response: unknown;
    if (path === "/platform/me")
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
    else if (path === "/studio/apps") response = pageOf([app]);
    else if (path === `/studio/apps/${app.id}`) response = app;
    else if (path.endsWith("/versions"))
      response = pageOf([
        {
          ...document,
          id: "synthetic-publication",
          version: 1,
          published_at: 1700000000,
        },
      ]);
    else if (path.endsWith("/drafts") || path.endsWith("/audit"))
      response = pageOf([]);
    else if (path.endsWith("/usage")) response = { configured: false };
    else if (path.endsWith("/bindings") || path.endsWith("/providers"))
      response = { items: [] };
    else if (path.endsWith("/status") && path.startsWith("/payments/"))
      response = {
        enabled: true,
        connections: [
          connection,
          {
            ...connection,
            id: "d".repeat(32),
            name: "Synthetic merchant API",
            mode: "merchant_api",
            operators: ["Merchant_Authored_Route"],
          },
        ],
      };
    else if (path.endsWith("/payments"))
      response = { items: [payment], total: 5, next_cursor: null };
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
    .getByRole("button", { name: "Open workspace for Synthetic UAT app" })
    .click();
  const navigation = page.getByRole("button", {
    name: "Open navigation",
    exact: true,
  });
  if ((page.viewportSize()?.width ?? 1440) < 900) await navigation.click();
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Applications & Actions", exact: true })
    .click();
  const panel = page.getByRole("region", {
    name: /^(Payments · UAT \/ test only|Paiements · UAT \/ test uniquement)$/,
  });
  await expect(
    panel.getByRole("article", { name: "UAT payment Synthetic-UAT-Order" }),
  ).toBeVisible();
  return { panel, writes };
}

async function audit(page: Page, panel: Locator) {
  const label = await panel.getAttribute("aria-labelledby");
  const selector =
    (await panel.getAttribute("role")) === "dialog"
      ? '[role="dialog"]'
      : `section[aria-labelledby="${label}"]`;
  const result = await new AxeBuilder({ page })
    .include(selector)
    .exclude("i[data-tabster-dummy]")
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    result.violations.map(({ id, nodes }) => ({
      id,
      nodes: nodes.map(({ target, failureSummary }) => ({
        target,
        failureSummary,
      })),
    })),
  ).toEqual([]);
}

test("UAT payment form, confirmation and merchant labels are accessible in English and French", async ({
  page,
}) => {
  const { panel, writes } = await open(page);
  await expect(panel.getByText("Total recorded payments: 5")).toBeVisible();
  await audit(page, panel);
  await panel
    .getByRole("button", { name: "Add UAT payment", exact: true })
    .click();
  await expect(panel.getByLabel("Business reference")).toBeFocused();
  await panel.getByLabel("Business reference").fill("Synthetic-Draft");
  await panel
    .getByLabel("Amount (decimal, no grouping)", { exact: true })
    .fill("1.23");
  await panel
    .getByLabel("Test phone number (not a card number / PAN or PIN)", {
      exact: true,
    })
    .fill("+15555550123");
  await panel.getByLabel("Payment reason").fill("Synthetic authorized UAT");
  await expect(
    panel.getByRole("option", { name: "M-Pesa", exact: true }),
  ).toHaveAttribute("value", "DRC_MPESA");
  await expect(
    panel.getByRole("option", { name: "Visa (card not present)", exact: true }),
  ).toHaveAttribute("value", "DRC_VISA_CNP");
  await audit(page, panel);
  const review = panel.getByRole("button", {
    name: "Review UAT payment",
    exact: true,
  });
  await review.click();
  await audit(page, page.getByRole("dialog"));
  await page.keyboard.press("Escape");
  await expect(review).toBeFocused();
  await page
    .getByRole("button", {
      name: "Français — Passer l’interface en français",
      exact: true,
    })
    .click();
  await expect(panel.getByLabel("Référence métier")).toHaveValue(
    "Synthetic-Draft",
  );
  await expect(
    panel.getByRole("option", {
      name: "Visa (paiement à distance)",
      exact: true,
    }),
  ).toHaveAttribute("value", "DRC_VISA_CNP");
  await audit(page, panel);
  await panel
    .getByRole("button", { name: "Examiner le paiement UAT", exact: true })
    .click();
  await expect(
    page.getByRole("dialog", {
      name: "Confirmer l’appel réel au prestataire UAT",
    }),
  ).toBeVisible();
  await audit(page, page.getByRole("dialog"));
  await page.keyboard.press("Escape");
  await panel
    .getByRole("button", { name: "Annuler le paiement", exact: true })
    .click();
  await panel
    .getByLabel("Connexion de paiement UAT", { exact: true })
    .selectOption("d".repeat(32));
  await panel
    .getByRole("button", { name: "Ajouter un paiement UAT", exact: true })
    .click();
  await expect(
    panel.getByRole("option", { name: "Merchant_Authored_Route", exact: true }),
  ).toHaveAttribute("value", "Merchant_Authored_Route");
  const targets = await panel
    .locator("button:visible, select:visible, input:visible, summary:visible")
    .evaluateAll((elements) =>
      elements.map((element) => ({
        name: element.getAttribute("aria-label") || element.textContent,
        height: element.getBoundingClientRect().height,
      })),
    );
  expect(targets.filter(({ height }) => height < 44)).toEqual([]);
  await page.addStyleTag({ content: "html { font-size: 200%; }" });
  const reflow = await panel.evaluate((element) => ({
    width: element.clientWidth,
    scroll: element.scrollWidth,
    overflowing: Array.from(element.querySelectorAll("*"))
      .filter(
        (child) =>
          child.getBoundingClientRect().right >
          element.getBoundingClientRect().right + 1,
      )
      .map((child) => ({
        tag: child.tagName,
        text: child.textContent?.slice(0, 60),
        width: child.getBoundingClientRect().width,
        className: child.className,
      }))
      .slice(0, 15),
  }));
  expect(reflow.scroll, JSON.stringify(reflow)).toBeLessThanOrEqual(
    reflow.width + 1,
  );
  await page.emulateMedia({ forcedColors: "active" });
  await audit(page, panel);
  expect(writes).toEqual([]);
});

test("read-only UAT history retains keyboard-accessible technical IDs and provider restrictions", async ({
  page,
}) => {
  const { panel, writes } = await open(page, "viewer");
  await expect(
    panel.getByRole("button", { name: "Add UAT payment", exact: true }),
  ).toBeDisabled();
  await expect(
    panel.getByRole("button", {
      name: "Verify status with provider · Synthetic-UAT-Order",
      exact: true,
    }),
  ).toBeDisabled();
  const technical = panel.getByText("Payment technical details", {
    exact: true,
  });
  await technical.focus();
  await page.keyboard.press("Enter");
  await expect(
    panel.getByRole("button", {
      name: "Copy ID · Payment ID · Synthetic-UAT-Order",
      exact: true,
    }),
  ).toBeEnabled();
  await expect(panel.getByText(payment.id, { exact: true })).toBeVisible();
  const recovery = panel.getByText("Manual transaction recovery", {
    exact: true,
  });
  await recovery.focus();
  await page.keyboard.press("Enter");
  await expect(
    panel.getByLabel("Candidate provider transaction ID", { exact: true }),
  ).toBeDisabled();
  await audit(page, panel);
  await page
    .getByRole("button", {
      name: "Français — Passer l’interface en français",
      exact: true,
    })
    .click();
  await audit(page, panel);
  expect(writes).toEqual([]);
});
