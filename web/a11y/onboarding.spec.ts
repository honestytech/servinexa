import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { emptyProfile } from "../lib/onboarding";

const operatorUrl = process.env.OPERATOR_TEST_URL || "http://127.0.0.1:3401";

async function forward(page: Page, port: number) {
  page.on("dialog", dialog => dialog.accept());
  await page.route("**/backend/admin/api/**", async route => {
    const path = new URL(route.request().url()).pathname.replace("/backend", "");
    const query = new URL(route.request().url()).search;
    const response = await route.fetch({ url: `http://127.0.0.1:${port}${path}${query}` });
    await route.fulfill({ response });
  });
}

async function accessible(page: Page) {
  const result = await new AxeBuilder({ page }).withTags([
    "wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa",
  ]).analyze();
  expect(result.violations).toEqual([]);
}

test("French operator UI preserves customer data, decision values and shared language preference", async ({ page, context }) => {
  const record = {
    customer_id: "localized-test-customer", profile: { ...emptyProfile, name: "Cancel", country: "CD" },
    revision: 1, status: "submitted", production_allowed: false, legacy: false, review_due_at: null,
    requirements: [{ id: "business_registration", label: "Business registration", required: true }],
    documents: [{ id: "localized-test-document", category: "business_registration", size: 1024, content_type: "application/pdf", expires_at: null }],
    events: [], members: [{ id: "localized-test-member", email: "localized@example.test", role: "editor" }],
  };
  await page.route("**/backend/admin/api/**", route => {
    const path = new URL(route.request().url()).pathname.replace("/backend/admin/api", "");
    const response = path === "/auth/config" ? { configured: false, development: true }
      : path === "/operator/me" ? { role: "operator" }
      : path === "/customers" ? { items: [{ customer_id: record.customer_id, name: record.profile.name, country: "CD", status: "submitted" }] }
        : path === `/customers/${record.customer_id}` ? record : {};
    return route.fulfill({ json: response });
  });
  await page.goto(operatorUrl);
  await page.getByRole("button", { name: "Français — Passer l’interface en français" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "fr");
  await accessible(page);
  await page.getByLabel("Jeton opérateur de développement").fill("mock-only-operator-token");
  await page.getByRole("button", { name: "Connecter le portail opérateur" }).click();
  await page.getByRole("button", { name: "Examiner Cancel" }).click();
  await expect(page.getByRole("heading", { name: "Cancel", exact: true })).toBeVisible();
  await expect(page.getByText("Immatriculation de l’entreprise", { exact: true })).toBeVisible();
  const decision = page.getByRole("combobox", { name: "Décision", exact: true });
  await expect(decision).toHaveValue("under_review");
  await expect(decision.locator('option[value="under_review"]')).toHaveText("en cours d’examen");
  await page.getByLabel("Motif de la décision").fill("Customer-authored reason");
  await accessible(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  const customer = await context.newPage();
  await customer.goto("/");
  await expect(customer.locator("html")).toHaveAttribute("lang", "fr");
  await expect(customer.getByRole("button", { name: "Français — Passer l’interface en français" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "English — Switch interface to English" }).click();
  await expect(page.getByLabel("Decision reason")).toHaveValue("Customer-authored reason");
  await expect(page.getByRole("combobox", { name: "Decision", exact: true })).toHaveValue("under_review");
});

test("French customer verification localizes forms and history without changing profile values", async ({ page }) => {
  await page.route("**/backend/admin/api/**", route => {
    const path = new URL(route.request().url()).pathname.replace("/backend/admin/api", "");
    const response = path === "/auth/config" ? { configured: false, development: true }
      : path === "/me" ? { role: "admin", can_edit: true, can_publish: true, customer: { id: "localized-test-customer", name: "Cancel" } }
        : path === "/apps" ? { items: [] }
          : path === "/onboarding" ? {
            customer_id: "localized-test-customer", profile: { ...emptyProfile, name: "Cancel", country: "CD" },
            revision: 1, status: "draft", production_allowed: false, legacy: false, review_due_at: null,
            requirements: [{ id: "business_registration", label: "Business registration", required: true }],
            documents: [], members: [],
            events: [{ id: 1, action: "onboarding.submitted", reason: "Customer-authored reason", created_at: 1700000000 }],
          } : {};
    return route.fulfill({ json: response });
  });
  await page.goto("/login");
  await page.getByRole("button", { name: "Français — Passer l’interface en français" }).click();
  await page.getByLabel("Jeton bearer du service client").fill("mock-only-customer-token");
  await page.getByRole("button", { name: "Connecter l’espace" }).click();
  await page.getByRole("button", { name: "Vérification de l’entreprise", exact: true }).click();
  await expect(page.getByLabel("Nom de l’entreprise")).toHaveValue("Cancel");
  await expect(page.getByText("Immatriculation de l’entreprise (obligatoire)")).toBeVisible();
  await expect(page.getByText("soumis", { exact: true })).toBeVisible();
  await expect(page.getByText("Customer-authored reason", { exact: true })).toBeVisible();
  await accessible(page);
  await page.getByLabel("Nom de l’entreprise").fill("Exact customer edit");
  await page.getByRole("button", { name: "English — Switch interface to English" }).click();
  await expect(page.getByLabel("Business name")).toHaveValue("Exact customer edit");
});

test("separate portals onboard, review and meter an individual user's AI usage", async ({ page, context }) => {
  const suffix = randomUUID().replace(/-/g, "").slice(0, 10);
  const name = `Browser verification ${suffix}`, email = `browser-${suffix}@example.test`;
  await forward(page, 8086);
  await page.goto(operatorUrl);
  await accessible(page);
  await page.getByLabel("Development operator token").fill("onboarding-operator-test");
  await page.getByRole("button", { name: "Connect operator portal" }).click();
  await page.getByRole("button", { name: "Onboard new customer" }).click();
  for (const [label, value] of [
    ["Business name", name], ["Country (two-letter code)", "CD"],
    ["Registration number", "TEST-REG"], ["Business address", "Test-only office"],
    ["Authorized representative", "Test representative"], ["Representative email", email],
    ["Intended USSD service", "Isolated browser verification"],
  ]) await page.getByLabel(label, { exact: true }).fill(value);
  await page.getByRole("button", { name: "Create customer and onboarding invitation" }).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  const credential = await page.getByLabel("Development customer token").inputValue();
  expect(credential.length).toBeGreaterThan(32);
  await expect(page.getByText("No verification documents uploaded.", { exact: true })).toBeVisible();
  await expect(page.getByText("User invitations become available after production approval.", { exact: true })).toBeVisible();
  await accessible(page);

  const customer = await context.newPage();
  await forward(customer, 8085);
  await customer.goto("/login");
  await customer.getByLabel("Customer-service bearer token").fill(credential);
  await customer.getByRole("button", { name: "Connect workspace" }).click();
  await expect(customer.getByRole("heading", { name: "My apps." })).toBeVisible();
  await customer.getByRole("button", { name: "Business verification", exact: true }).click();
  await expect(customer.getByLabel("Business name")).toHaveValue(name);
  await accessible(customer);
  for (const category of ["business_registration", "representative_authorization"]) {
    await customer.getByLabel("Document category").selectOption(category);
    await customer.getByLabel("Document file").setInputFiles({
      name: "test-only-document.pdf", mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4\nIsolated fixture, not an identity document\n%%EOF"),
    });
    await customer.getByRole("button", { name: "Upload private document" }).click();
    await expect(customer.getByLabel("Document file")).toHaveValue("");
  }
  await customer.getByRole("button", { name: "Submit for review", exact: true }).click();
  await expect(customer.getByText("Submitted for operator review.", { exact: true })).toBeVisible();
  await expect(customer.getByLabel("Business name")).toBeDisabled();
  await page.getByRole("button", { name: "Refresh customer", exact: true }).click();
  const documents = page.getByRole("button", { name: /^Download .*: / });
  await expect(documents).toHaveCount(2);
  expect(new Set(await documents.evaluateAll(elements => elements.map(element => element.getAttribute("aria-label")))).size).toBe(2);
  await expect(page.getByText("No verification documents uploaded.", { exact: true })).toHaveCount(0);
  await page.getByRole("combobox", { name: "Decision", exact: true }).selectOption("under_review");
  await page.getByLabel("Decision reason").fill("Test-only review started");
  await page.getByRole("button", { name: "Record decision" }).click();
  await expect(page.getByRole("combobox", { name: "Decision", exact: true })).toHaveValue("approved");
  await page.getByLabel("Decision reason").fill("Isolated test documents reviewed; not real KYC");
  await page.getByLabel("Next verification review").fill(new Date(Date.now() + 86400000).toISOString().slice(0, 10));
  await page.getByRole("button", { name: "Record decision" }).click();
  await expect(page.getByText(/Production allowed/)).toBeVisible();
  await page.getByLabel("Customer user").selectOption({ index: 1 });
  await page.getByLabel("Credits to grant").fill("100");
  await page.getByLabel("Payment reference or promotional reason").fill("Browser test allocation; no payment collected");
  await page.getByRole("button", { name: "Grant audited AI credits" }).click();
  await expect(page.getByText("Credits granted. Available balance: 100.")).toBeVisible();
  await expect(page.getByText("Available balance: 100 credits.", { exact: true })).toBeVisible();
  await accessible(page);

  await customer.getByRole("button", { name: "Refresh verification" }).click();
  await expect(customer.getByText(/Production access approved/)).toBeVisible();
  await customer.getByRole("button", { name: "Back to My apps" }).click();
  await customer.getByRole("button", { name: "Create app", exact: true }).click();
  const dialog = customer.getByRole("dialog");
  await dialog.getByLabel("App name", { exact: true }).fill("Test info service");
  await dialog.getByLabel("Assigned shortcode", { exact: true }).fill("9" + parseInt(suffix.slice(0, 7), 16));
  await dialog.getByLabel("Welcome menu text").fill("Test information");
  await dialog.getByLabel("Exit option input").fill("3");
  await dialog.getByLabel("Exit option label").fill("Exit");
  await dialog.getByLabel("Goodbye menu text").fill("Test goodbye");
  await dialog.getByLabel("Closing response").fill("Test ended");
  await dialog.getByLabel("Invalid-choice response").fill("Choose an available option");
  await dialog.getByLabel("I approve this exact starter menu for my new app.").check();
  await dialog.getByRole("button", { name: "Create draft app" }).click();
  await expect(dialog).toBeHidden();
  await expect(customer.locator(".fluent-app")).not.toHaveAttribute("aria-hidden", "true");
  await customer.getByRole("button", { name: "Open workspace for Test info service" }).click();
  await expect(customer.getByRole("region", { name: "Selected app workspace" })).toBeVisible();
  const navigation = customer.getByRole("button", { name: "Open navigation", exact: true });
  if (await navigation.isVisible()) await navigation.click();
  await customer.getByRole("navigation", { name: "Main navigation" }).getByRole("button", { name: "AI Assistant", exact: true }).click();
  await expect(customer.getByText("100 AI credits available")).toBeVisible();
  await customer.getByLabel("Question", { exact: true }).fill("Explain this test-only menu");
  await customer.getByRole("button", { name: "Explain menu", exact: true }).click();
  await expect(customer.getByText("Test-only menu explanation. No external AI call was made.")).toBeVisible();
  await expect(customer.getByText("98 AI credits available")).toBeVisible();
  await accessible(customer);
  await page.getByRole("button", { name: "View user credit ledger" }).click();
  await expect(page.getByText("2 credits charged.", { exact: true })).toBeVisible();
  await expect(page.locator(".card").filter({ has: page.getByRole("heading", { name: "Individual AI credits", exact: true }) }).getByText("Available balance: 98 credits.", { exact: true })).toBeVisible();
  await customer.close();
});

test("operator badges distinguish waiting, approved and rejected customers", async ({ page }) => {
  const customers = ["submitted", "approved", "rejected"].map((status, index) => ({
    customer_id: `badge-fixture-${index}`, name: `Test ${status} business`, country: "CD", status,
  }));
  const mutations: string[] = [];
  await page.route("**/backend/admin/api/**", async route => {
    const path = new URL(route.request().url()).pathname.replace("/backend/admin/api", "");
    if (route.request().method() !== "GET") mutations.push(path);
    await route.fulfill({ json: path === "/auth/config" ? { configured: false, development: true }
      : path === "/customers" ? { items: customers } : {} });
  });
  await page.goto(operatorUrl);
  await page.getByLabel("Development operator token").fill("operator-fixture-token");
  await page.getByRole("button", { name: "Connect operator portal", exact: true }).click();
  const queue = page.getByRole("region", { name: "Customer verification queue" });
  await expect(queue.locator(".status-badge")).toHaveCount(3);
  const colors = await queue.locator(".status-badge").evaluateAll(badges => badges.map(badge => getComputedStyle(badge).backgroundColor));
  expect(new Set(colors).size).toBe(3);
  for (const customer of customers) await expect(queue.getByText(customer.status, { exact: true })).toBeVisible();
  await accessible(page);
  expect(mutations).toEqual([]);
});

test("operator registration cancellation preserves unsaved details and explains an empty queue", async ({ page }) => {
  const mutations: string[] = [];
  await page.route("**/backend/admin/api/**", async route => {
    const path = new URL(route.request().url()).pathname.replace("/backend/admin/api", "");
    if (route.request().method() !== "GET") mutations.push(path);
    await route.fulfill({ json: path === "/auth/config" ? { configured: false, development: true } : { items: [] } });
  });
  await page.goto(operatorUrl);
  await page.getByLabel("Development operator token").fill("operator-fixture-token");
  await page.getByRole("button", { name: "Connect operator portal", exact: true }).click();
  await expect(page.getByText("No customers on this page.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Onboard new customer", exact: true }).click();
  await page.getByLabel("Business name", { exact: true }).fill("Unsaved fixture business");
  expect(await page.locator("button.action-button").evaluateAll(buttons => buttons.filter(button =>
    !button.getAttribute("aria-label")?.trim() || !button.querySelector(".action-button-icon svg")
    || (button.classList.contains("action-button--icon") && button.textContent?.trim())
    || (!button.classList.contains("action-button--icon") && !button.querySelector(".action-button-label")?.textContent?.trim())
  ).map(button => button.getAttribute("aria-label")))).toEqual([]);
  await expect(page.getByRole("button", { name: "Onboard new customer", exact: true })).toBeDisabled();
  page.once("dialog", dialog => dialog.dismiss());
  await page.getByRole("button", { name: "Cancel onboarding", exact: true }).click();
  await expect(page.getByLabel("Business name", { exact: true })).toHaveValue("Unsaved fixture business");
  page.once("dialog", dialog => dialog.dismiss());
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByLabel("Business name", { exact: true })).toHaveValue("Unsaved fixture business");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await accessible(page);
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("button", { name: "Cancel onboarding", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Customer onboarding", exact: true })).toBeVisible();
  await expect(page.getByLabel("Business name", { exact: true })).toHaveCount(0);
  expect(mutations).toEqual([]);
});
