import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { integrationFixture, returnFixture } from "../tests/fixtures";
import { chooseLanguage } from "../e2e/account-menu";

const app = {
  id: "test-app", customer_id: "test-customer", name: "Accessibility test app",
  short_code: "4308", description: "Test-only app", status: "active",
  created_at: 1700000000, updated_at: 1700000000, published_version: 1,
};

async function mockApi(page: Page, role = "admin") {
  let draftDeleted = false;
  await page.route("**/backend/admin/api/**", async route => {
    const path = new URL(route.request().url()).pathname.replace("/backend/admin/api", "");
    const menu = integrationFixture();
    let response: unknown;
    if (path === "/me") response = {
      role, can_edit: role !== "viewer", can_publish: role === "admin", ai_configured: true,
      customer: { id: app.customer_id, name: "Accessibility test customer" },
    };
    else if (path === "/apps") response = route.request().method() === "POST"
      ? { ...app, ...route.request().postDataJSON(), id: "created-app", status: "draft" }
      : { items: [app] };
    else if (path === "/menu") response = { version: 1, menu };
    else if (path === "/overview") response = {
      requests_total: 10, errors_total: 0, active_sessions: 1, published_version: 1,
      redis_enabled: false, database_kind: "sqlite", counter_scope: "current_worker_all_apps",
    };
    else if (path === "/drafts") response = { items: draftDeleted ? [] : [{
      id: "draft-one", title: "Test draft", base_version: 1, menu, created_by: "admin",
      created_at: 1700000000, status: "draft",
    }] };
    else if (path === "/drafts/draft-one" && route.request().method() === "DELETE") {
      draftDeleted = true;
      response = { deleted: "draft-one" };
    }
    else if (path === "/versions") response = { items: [
      { version: 1, published_at: 1700000000, actor: "admin" },
    ] };
    else if (path === "/audit") response = { items: [
      { id: 1, action: "menu.published", actor: "admin", version: 1, created_at: 1700000000 },
    ] };
    else if (path === "/outbox") response = { items: [
      { id: "delivery-one", status: "dead", attempts: 5, next_attempt_at: null, last_error: "Test failure" },
    ] };
    else if (path === "/ai/propose") {
      const proposed = structuredClone(menu);
      proposed.variables.rate = "3.00 X";
      response = { draft_id: "proposal-one", menu: proposed, explanation: "Test-only price proposal" };
    }
    else if (path.startsWith("/apps/")) response = { ...app, ...route.request().postDataJSON() };
    else if (path === "/preview") response = { USSD_BODY: "Test-only preview", END_OF_SESSION: "FALSE" };
    else response = {};
    if (["/drafts", "/versions", "/audit", "/outbox"].includes(path) && response && typeof response === "object" && "items" in response && Array.isArray(response.items)) response = { ...response, total: response.items.length };
    await route.fulfill({ json: response });
  });
}

async function login(page: Page, role = "admin") {
  await mockApi(page, role);
  await page.goto("/login");
  await page.getByLabel("Customer-service bearer token").fill("a11y-test-token");
  await page.getByRole("button", { name: "Connect workspace" }).click();
  await expect(page.getByRole("heading", { name: "My apps", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Open workspace for Accessibility test app" })).toBeEnabled();
}

async function openApp(page: Page) {
  await page.getByRole("button", { name: "Open workspace for Accessibility test app" }).click();
  await expect(page.getByRole("heading", { name: "Overview", exact: true })).toBeVisible();
  await expect(page.getByText("Version published", { exact: true })).toBeVisible();
}

async function navigate(page: Page, name: string) {
  const french = await page.locator("html").getAttribute("lang") === "fr";
  const open = page.getByRole("button", { name: french ? "Ouvrir la navigation" : "Open navigation", exact: true });
  if (await open.isVisible()) await open.click();
  await page.getByRole("navigation", { name: french ? "Navigation principale" : "Main navigation" }).getByRole("button", { name, exact: true }).click();
}

async function audit(page: Page, name: string) {
  const result = await new AxeBuilder({ page }).withTags([
    "wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice",
  ]).analyze();
  await test.info().attach(name + ".json", {
    body: Buffer.from(JSON.stringify(result.violations, null, 2)), contentType: "application/json",
  });
  expect.soft(result.violations.map(issue => ({
    id: issue.id, impact: issue.impact,
    nodes: issue.nodes.map(node => ({ target: node.target, reason: node.failureSummary })),
  })), name).toEqual([]);
}

test("flag-only language controls retain tooltips, keyboard access and responsive targets", async ({ page }) => {
  await mockApi(page);
  await page.goto("/login");
  const english = page.getByRole("button", { name: "English — Switch interface to English", exact: true });
  const french = page.getByRole("button", { name: "Français — Passer l’interface en français", exact: true });
  for (const button of [english, french]) {
    await expect(button.locator(".language-flag")).toBeVisible();
    await expect(button.locator(".action-button-label")).toHaveCount(0);
    await button.focus();
    await expect(page.getByRole("tooltip")).toContainText(await button.getAttribute("aria-label") ?? "");
  }
  await french.press("Enter");
  await expect(french).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("html")).toHaveAttribute("lang", "fr");
  await english.focus();
  await english.press("Space");
  await expect(english).toHaveAttribute("aria-pressed", "true");
  await page.emulateMedia({ forcedColors: "active" });
  await page.addStyleTag({ content: "html { font-size: 200%; }" });
  for (const button of [english, french]) {
    const bounds = await button.boundingBox();
    expect(bounds?.width).toBeGreaterThanOrEqual(44);
    expect(bounds?.height).toBeGreaterThanOrEqual(44);
    expect(await button.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await audit(page, "flag-language-controls");
});

test("Fluent badges distinguish status, keep unknown states neutral and wrap long labels", async ({ page }) => {
  await mockApi(page);
  const customerName = "Test customer " + "LongCustomerName".repeat(12);
  await page.route("**/backend/admin/api/me", route => route.fulfill({ json: {
    role: "admin", can_edit: true, can_publish: true, ai_configured: true,
    customer: { id: app.customer_id, name: customerName },
  } }));
  await page.route("**/backend/admin/api/outbox", route => route.fulfill({ json: { items: [
    { id: "waiting", status: "pending", attempts: 1, next_attempt_at: 1700000000, last_error: null },
    { id: "finished", status: "succeeded", attempts: 1, next_attempt_at: null, last_error: null },
    { id: "failed", status: "dead", attempts: 5, next_attempt_at: null, last_error: "Test failure" },
    { id: "unknown", status: "future_state", attempts: 0, next_attempt_at: null, last_error: null },
  ] } }));
  await page.goto("/login");
  await page.getByLabel("Customer-service bearer token").fill("a11y-test-token");
  await page.getByRole("button", { name: "Connect workspace" }).click();
  await expect(page.getByRole("button", { name: "Open workspace for Accessibility test app" })).toBeEnabled();
  await openApp(page);
  await navigate(page, "Delivery / Outbox");
  const records = page.getByRole("region", { name: "Completion delivery records" });
  const color = async (label: string) => records.getByText(label, { exact: true }).locator("..").evaluate(element => getComputedStyle(element).backgroundColor);
  const colors = await Promise.all(["pending", "succeeded", "dead"].map(color));
  expect(new Set(colors).size).toBe(3);
  const neutral = page.getByText("4 records", { exact: true }).evaluate(element => getComputedStyle(element.parentElement!).backgroundColor);
  expect(await color("future state")).toBe(await neutral);
  for (const badge of await records.locator(".status-badge").all()) {
    await expect(badge).toHaveClass(/fui-Badge/);
    await expect(badge.locator("svg")).toHaveAttribute("aria-hidden", "true");
  }
  await audit(page, "semantic-badges");
  await navigate(page, "App settings");
  const badge = page.locator(".studio-badge").filter({ hasText: customerName });
  await expect(badge).toContainText(customerName);
  const enlarged = await page.addStyleTag({ content: "html { font-size: 200%; }" });
  expect(await badge.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await audit(page, "long-badge-label");
  await enlarged.evaluate(element => element.parentNode?.removeChild(element));
});

test("record tables support server pagination and sorting on desktop and mobile", async ({ page }) => {
  await login(page);
  const requests: URL[] = [];
  const menu = integrationFixture();
  const records: Record<string, Record<string, unknown>[]> = {
    drafts: Array.from({ length: 123 }, (_, i) => ({
      id: `paged-draft-${i + 1}`, title: `Draft ${String(i + 1).padStart(3, "0")}`,
      base_version: 1, menu, created_by: "Test actor", created_at: 1700000000 + i, status: "draft",
    })),
    versions: Array.from({ length: 123 }, (_, i) => ({ version: i + 1, published_at: 1700000000 + i, actor: "Test actor" })),
    audit: Array.from({ length: 123 }, (_, i) => ({ id: i + 1, action: i === 122 ? "menu.published" : "test.record", actor: "Test actor", version: 1, created_at: 1700000000 + i })),
    outbox: Array.from({ length: 123 }, (_, i) => ({
      id: `delivery-${String(i + 1).padStart(3, "0")}`, status: "pending", attempts: i,
      next_attempt_at: 1700000000 + i, last_error: null,
    })),
  };
  const defaults: Record<string, string> = { drafts: "created_at", versions: "version", audit: "id", outbox: "next_attempt_at" };
  await page.route("**/backend/admin/api/**", async route => {
    const url = new URL(route.request().url()), name = url.pathname.split("/").at(-1)!;
    if (!records[name]) return route.fallback();
    expect(route.request().method()).toBe("GET");
    requests.push(url);
    const sort = url.searchParams.get("sort") || defaults[name], direction = url.searchParams.get("order") === "asc" ? 1 : -1;
    const ordered = [...records[name]].sort((a, b) => direction * (typeof a[sort] === "number"
      ? Number(a[sort]) - Number(b[sort]) : String(a[sort]).localeCompare(String(b[sort]))));
    const offset = Number(url.searchParams.get("offset") || 0), limit = Number(url.searchParams.get("limit") || 50);
    await route.fulfill({ json: { items: ordered.slice(offset, offset + limit), total: ordered.length, limit, offset } });
  });
  await openApp(page);
  await navigate(page, "Versions / Audit");
  for (const [name, regionName, caption, key, column] of [
    ["drafts", "Saved draft records", "Saved drafts", "title", "Title"],
    ["versions", "Published version records", "Published versions", "version", "Version"],
    ["audit", "Audit trail records", "Audit trail", "id", "Event"],
    ["outbox", "Completion delivery records", "Completion deliveries", "id", "Delivery"],
  ]) {
    if (name === "outbox") await navigate(page, "Delivery / Outbox");
    const region = page.getByRole("region", { name: regionName, exact: true });
    await expect(region.getByRole("button", { name: `${caption}: last page` })).toBeEnabled();
    await region.getByRole("button", { name: `${caption}: last page` }).click();
    await expect(region.getByRole("status")).toContainText("121–123 of 123 records");
    await expect(region.getByRole("button", { name: `${caption}: next page` })).toBeDisabled();
    const headerSort = region.getByRole("button", { name: `Sort ${caption} by ${column}`, exact: true });
    if (await headerSort.isVisible()) { await headerSort.focus(); await headerSort.press("Enter"); }
    else {
      const sortControl = region.getByRole("combobox", { name: `${caption}: sort by` });
      if (await sortControl.inputValue() === key) {
        await region.getByRole("combobox", { name: `${caption}: sort order` }).selectOption("asc");
      } else await sortControl.selectOption(key);
    }
    await expect(region.getByRole("status")).toContainText("Page 1 of 13");
    const header = region.getByRole("columnheader").filter({ hasText: new RegExp(`^${column}`) }).first();
    await expect(header).toHaveAttribute("aria-sort", "ascending");
    await region.getByRole("combobox", { name: `${caption}: rows per page` }).selectOption("25");
    await expect(region.getByRole("status")).toContainText("1–25 of 123 records");
    expect(requests.some(url => url.pathname.endsWith(`/${name}`) && url.searchParams.get("offset") === "120")).toBe(true);
    if (name === "drafts") {
      await region.getByRole("button", { name: "Load locally: Draft 001", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Menu Studio", exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Refresh data", exact: true }).click();
      await expect(page.getByRole("button", { name: "Refresh data", exact: true })).toBeEnabled();
      await expect(page.getByRole("combobox", { name: "Select saved draft" })).toHaveValue("paged-draft-1");
      await page.getByRole("button", { name: "Publish", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Publish this configuration?" });
      await expect(dialog).toContainText("Saved draft: Draft 001");
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await navigate(page, "Versions / Audit");
    }
    if (name === "audit") await audit(page, "paginated-history");
  }
  await audit(page, "paginated-outbox");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});

test("all workspace screens pass automated accessibility checks", async ({ page }) => {
  await mockApi(page);
  await page.goto("/login");
  await audit(page, "login");
  await page.getByLabel("Customer-service bearer token").fill("a11y-test-token");
  await page.getByRole("button", { name: "Connect workspace" }).click();
  await expect(page.getByRole("heading", { name: "My apps", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Open workspace for Accessibility test app" })).toBeEnabled();
  await audit(page, "catalogue");
  await openApp(page);
  for (const name of ["Overview", "Menu Studio", "AI Assistant", "Connections", "Delivery / Outbox", "Versions / Audit", "App settings"]) {
    await navigate(page, name);
    await audit(page, name.replaceAll("/", "-"));
    if (name === "Menu Studio") await test.info().attach("studio-layout", {
      body: await page.screenshot(), contentType: "image/png",
    });
  }
});

test("all customer screens localize in French and preserve menu edits and preference", async ({ page }) => {
  await mockApi(page);
  await page.goto("/login");
  await chooseLanguage(page, "fr");
  await expect(page.locator("html")).toHaveAttribute("lang", "fr");
  await audit(page, "french-login");
  await page.getByLabel("Jeton bearer du service client").fill("a11y-test-token");
  await page.getByRole("button", { name: "Connecter l’espace" }).click();
  await expect(page.getByRole("heading", { name: "Mes applications", exact: true })).toBeVisible();
  await audit(page, "french-catalogue");
  await page.getByRole("button", { name: "Ouvrir l’espace de travail de Accessibility test app" }).click();
  await expect(page.getByRole("heading", { name: "Vue d’ensemble", exact: true })).toBeVisible();
  for (const name of ["Vue d’ensemble", "Studio de menus", "Assistant IA", "Connexions", "Livraison / Outbox", "Versions / Journal", "Paramètres de l’app"]) {
    await navigate(page, name);
    await audit(page, "french-" + name.replaceAll("/", "-"));
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  }
  await navigate(page, "Studio de menus");
  await page.getByRole("textbox", { name: "Titre", exact: true }).fill("Cancel — exact customer-authored text");
  await chooseLanguage(page, "en");
  await expect(page.getByRole("textbox", { name: "Title", exact: true })).toHaveValue("Cancel — exact customer-authored text");
  await chooseLanguage(page, "fr");
  await expect(page.getByRole("textbox", { name: "Titre", exact: true })).toHaveValue("Cancel — exact customer-authored text");
  expect(await page.evaluate(() => localStorage.getItem("servinexa-language"))).toBe("fr");
  page.once("dialog", dialog => dialog.accept());
  await page.reload();
  await expect(page.getByRole("heading", { name: "Connexion à votre espace" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Français — Passer l’interface en français" })).toHaveAttribute("aria-pressed", "true");
});

test("record columns fit their content without equal fixed widths or mobile overflow", async ({ page }) => {
  await login(page);
  await openApp(page);
  await navigate(page, "Delivery / Outbox");
  const table = page.getByRole("region", { name: "Completion delivery records" }).getByRole("table");
  expect(await table.evaluate(element => getComputedStyle(element).tableLayout)).toBe("auto");
  if (test.info().project.name === "desktop") {
    const widths = await table.getByRole("columnheader").evaluateAll(elements => elements.map(element => element.getBoundingClientRect().width));
    expect(Math.max(...widths) - Math.min(...widths)).toBeGreaterThan(10);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

test("primary actions have labels, compact controls have icons, and tooltips work on hover and focus", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await login(page);
  const verifyIcons = async () => {
    expect(await page.locator("button.action-button").evaluateAll(buttons => buttons.filter(button =>
      !button.getAttribute("aria-label")?.trim() || !button.querySelector(".action-button-icon svg")
      || (button.classList.contains("action-button--icon") && !button.classList.contains("phone-dial-key") && button.textContent?.trim())
      || (!button.classList.contains("action-button--icon") && !button.querySelector(".action-button-label")?.textContent?.trim())
    ).map(button => button.getAttribute("aria-label")))).toEqual([]);
  };
  await verifyIcons();
  const refresh = page.getByRole("button", { name: "Refresh apps", exact: true });
  await refresh.hover();
  await expect(page.getByRole("tooltip")).toHaveText("Refresh apps");
  await page.mouse.move(0, 0);
  await expect(page.getByRole("tooltip")).toBeHidden();
  await refresh.focus();
  await expect(page.getByRole("tooltip")).toHaveText("Refresh apps");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("tooltip")).toBeHidden();
  await openApp(page);
  for (const name of ["Overview", "Menu Studio", "AI Assistant", "Connections", "Delivery / Outbox", "Versions / Audit", "App settings"]) {
    await navigate(page, name);
    await verifyIcons();
  }
  expect(errors).toEqual([]);
});

test("disabled actions retain permissions and offer hover tooltips", async ({ page }) => {
  await login(page, "viewer");
  const create = page.getByRole("button", { name: "Create app", exact: true });
  await expect(create).toBeDisabled();
  await create.locator("..").hover();
  await expect(page.getByRole("tooltip")).toHaveText("Create app");
  await expect(create).toBeDisabled();
  await audit(page, "disabled-icon-action");
});

test("workspace context and controls share a responsive header", async ({ page }) => {
  await login(page);
  await openApp(page);
  const header = page.getByRole("banner");
  await expect(header.getByRole("region", { name: "Selected app workspace" })).toBeVisible();
  await expect(header.getByRole("combobox", { name: "Switch app" })).toBeVisible();
  await header.getByRole("button", { name: /^Account: workspace, language/ }).click();
  await expect(header.getByText("Connected", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(header.locator(".breadcrumb")).toHaveCount(0);
  await expect(header.locator(".header-app-title")).toContainText(app.name);
  await expect(header.locator(".header-app-title")).toContainText("active");
  for (const language of ["English — Switch interface to English", "Français — Passer l’interface en français"]) {
    await chooseLanguage(header, language.startsWith("Français") ? "fr" : "en");
    if (test.info().project.name === "desktop") {
      const centers = await header.locator(".workspace-header-content > .selected-app-bar, .workspace-header-content > .topbar-right").evaluateAll(elements =>
        elements.map(element => { const bounds = element.getBoundingClientRect(); return bounds.y + bounds.height / 2; }),
      );
      expect(centers).toHaveLength(2);
      expect(Math.max(...centers) - Math.min(...centers)).toBeLessThan(2);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  }
});

test("expanded navigation shows translated labels in both interface languages", async ({ page }) => {
  await login(page);
  await openApp(page);
  for (const language of ["English — Switch interface to English", "Français — Passer l’interface en français"]) {
    await chooseLanguage(page.getByRole("banner"), language.startsWith("Français") ? "fr" : "en");
    const french = language.startsWith("Français");
    const open = page.getByRole("button", { name: french ? "Ouvrir la navigation" : "Open navigation", exact: true });
    const mobile = await open.isVisible();
    if (mobile) await open.click();
    const buttons = page.getByRole("navigation", { name: french ? "Navigation principale" : "Main navigation" }).getByRole("button");
    await expect(buttons).toHaveCount(7);
    for (const button of await buttons.all()) {
      await expect(button.locator("svg")).toBeVisible();
      await expect(button.locator(".action-button-label")).toBeVisible();
      expect(await button.textContent()).toBe(await button.getAttribute("aria-label"));
      expect(await button.getAttribute("aria-label")).toBeTruthy();
      await expect(button).toHaveAttribute("lang", french ? "fr" : "en");
    }
    if (mobile) await page.getByRole("button", { name: french ? "Fermer la navigation" : "Close navigation" }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  }
});

test("desktop navigation collapses and expands without losing workspace state", async ({ page }) => {
  test.skip(test.info().project.name !== "desktop", "Desktop rail; mobile drawer is tested separately.");
  await login(page);
  await openApp(page);
  await navigate(page, "Menu Studio");
  const title = page.getByRole("textbox", { name: "Title", exact: true });
  await title.fill("Retained while navigation collapses");
  const navigation = page.getByRole("navigation", { name: "Main navigation" });
  const expandedWidth = (await page.locator(".main-area").boundingBox())!.width;
  const collapse = page.getByRole("button", { name: "Collapse navigation", exact: true });
  await collapse.focus();
  await page.keyboard.press("Enter");
  const expand = page.getByRole("button", { name: "Expand navigation", exact: true });
  await expect(expand).toBeFocused();
  await expect(expand).toHaveAttribute("aria-expanded", "false");
  expect((await page.locator(".main-area").boundingBox())!.width).toBeGreaterThan(expandedWidth);
  await expect(navigation.getByRole("button")).toHaveCount(7);
  for (const icon of await navigation.locator(".action-button-icon svg").all()) await expect(icon).toBeVisible();
  await expect(navigation.getByRole("button", { name: "Menu Studio", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("button", { name: "Back to My apps", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Account: workspace, language, sign out/ })).toBeVisible();
  await expect(title).toHaveValue("Retained while navigation collapses");
  await audit(page, "collapsed-navigation");
  await navigate(page, "Overview");
  await navigate(page, "Menu Studio");
  await expect(title).toHaveValue("Retained while navigation collapses");
  await chooseLanguage(page.getByRole("banner"), "fr");
  const frenchNavigation = page.getByRole("navigation", { name: "Navigation principale" });
  await expect(frenchNavigation.getByRole("button", { name: "Studio de menus", exact: true })).toHaveAttribute("aria-current", "page");
  await page.emulateMedia({ forcedColors: "active" });
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  const frenchExpand = page.getByRole("button", { name: "Développer la navigation", exact: true });
  await expect(frenchExpand).toBeVisible();
  await frenchExpand.focus();
  await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: "Réduire la navigation", exact: true })).toHaveAttribute("aria-expanded", "true");
  await expect(frenchNavigation.locator(".nav-item > span").first()).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Titre", exact: true })).toHaveValue("Retained while navigation collapses");
  await page.getByRole("button", { name: "Réduire la navigation", exact: true }).click();
  await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
  await page.setViewportSize({ width: 375, height: 900 });
  await page.getByRole("button", { name: "Ouvrir la navigation", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Navigation de l’espace de travail" })).toBeVisible();
  await expect(frenchNavigation.locator(".nav-item > span").first()).toBeVisible();
  await expect(frenchExpand).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Ouvrir la navigation", exact: true })).toBeFocused();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(frenchExpand).toHaveAttribute("aria-expanded", "false");
});

test("phone dial pad composes input and submits only on Send", async ({ page }) => {
  await login(page);
  await openApp(page);
  await navigate(page, "Menu Studio");
  const phone = page.locator(".simulator-panel");
  const frame = phone.locator(".phone");
  const originalHeight = (await frame.boundingBox())!.height;
  const verifyHeight = async () => expect((await frame.boundingBox())!.height).toBeCloseTo(originalHeight, 1);
  const pad = phone.getByRole("group", { name: "Phone dial pad" });
  await expect(pad.getByRole("button")).toHaveCount(12);
  await expect(pad.getByRole("button", { name: "1", exact: true })).toBeDisabled();
  await phone.getByRole("button", { name: "Start preview" }).click();
  await verifyHeight();
  for (const name of ["2 ABC", "0 +", "* Star", "# Hash"]) await pad.getByRole("button", { name, exact: true }).click();
  await expect(phone.getByRole("textbox", { name: "USSD input" })).toHaveValue("20*#");
  await phone.getByRole("button", { name: "Delete last input character" }).click();
  await expect(phone.getByRole("textbox", { name: "USSD input" })).toHaveValue("20*");
  await expect(phone.getByText(/Invalid input/)).toHaveCount(0);
  await phone.getByRole("button", { name: "Send USSD input" }).click();
  await expect(phone.getByText(/Invalid input/)).toBeVisible();
  await verifyHeight();
  await expect(phone.getByRole("textbox", { name: "USSD input" })).toHaveValue("");
  await pad.getByRole("button", { name: "9 WXYZ", exact: true }).click();
  await phone.getByRole("button", { name: "Send USSD input" }).click();
  await expect(phone.getByText(/Unsupported local navigation/)).toBeVisible();
  await verifyHeight();
  expect(await phone.locator(".phone-screen").evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
  await pad.getByRole("button", { name: "1", exact: true }).focus();
  await page.keyboard.press("Space");
  await expect(phone.getByRole("textbox", { name: "USSD input" })).toHaveValue("1");
  await phone.getByRole("textbox", { name: "USSD input" }).press("Enter");
  await expect(phone.getByText("Fixture terminal", { exact: true })).toBeVisible();
  await verifyHeight();
  for (const key of await pad.getByRole("button").all()) {
    await expect(key).toBeDisabled();
    const bounds = await key.boundingBox();
    expect(bounds!.width).toBeGreaterThanOrEqual(44);
    expect(bounds!.height).toBeGreaterThanOrEqual(44);
  }
  await phone.getByRole("button", { name: "Reset simulator" }).click();
  await expect(phone.getByRole("button", { name: "Start preview" })).toBeVisible();
  await verifyHeight();
  await audit(page, "phone-dial-pad");
});

test("REST integration editors expose headers, repeated parameters and body formats without executing calls", async ({ page }) => {
  const mutations: string[] = [];
  page.on("request", request => {
    if (request.url().includes("/backend/admin/api/") && request.method() !== "GET") mutations.push(request.url());
  });
  await login(page);
  await openApp(page);
  await navigate(page, "Connections");
  await page.getByRole("combobox", { name: "Fixture app authentication", exact: true }).selectOption("bearer");
  await page.getByText("Default headers", { exact: true }).click();
  await page.getByRole("button", { name: "Add field to Fixture app default headers", exact: true }).click();
  await page.getByRole("textbox", { name: "Fixture app default headers field 1 name", exact: true }).fill("X-Tenant");
  await page.getByRole("textbox", { name: "Fixture app default headers field 1 value", exact: true }).fill("demo");
  await page.getByText("Request headers", { exact: true }).click();
  await page.getByRole("button", { name: "Add field to Fetch balance headers", exact: true }).click();
  await page.getByRole("textbox", { name: "Fetch balance headers field 1 name", exact: true }).fill("X-Account");
  await page.getByRole("textbox", { name: "Fetch balance headers field 1 value", exact: true }).fill("{mobile_number}");
  await page.getByText("Query parameters", { exact: true }).click();
  for (const [index, value] of ["first", "{input}"].entries()) {
    await page.getByRole("button", { name: "Add field to Fetch balance query parameters", exact: true }).click();
    await page.getByRole("textbox", { name: `Fetch balance query parameters field ${index + 1} name`, exact: true }).fill("tag");
    await page.getByRole("textbox", { name: `Fetch balance query parameters field ${index + 1} value`, exact: true }).fill(value);
  }
  const format = page.getByRole("combobox", { name: "Fetch balance body format", exact: true });
  await format.selectOption("raw");
  await page.getByRole("textbox", { name: "Fetch balance raw body", exact: true }).fill("<phone>{mobile_number}</phone>");
  await page.getByRole("textbox", { name: "Fetch balance content type", exact: true }).fill("application/xml");
  await format.selectOption("json");
  await page.getByRole("textbox", { name: "Fetch balance body JSON", exact: true }).fill('[{"phone":"{mobile_number}","token":"{secret:CONNECTOR_TEST_TOKEN}"}]');
  await chooseLanguage(page, "fr");
  await expect(page.getByRole("textbox", { name: "En-têtes de Fetch balance : valeur du champ 1", exact: true })).toHaveValue("{mobile_number}");
  await expect(page.getByRole("textbox", { name: "Paramètres de requête de Fetch balance : valeur du champ 2", exact: true })).toHaveValue("{input}");
  await page.getByRole("combobox", { name: "Format du corps de Fetch balance", exact: true }).selectOption("raw");
  await expect(page.getByRole("textbox", { name: "Corps brut de Fetch balance", exact: true })).toHaveValue("<phone>{mobile_number}</phone>");
  await page.addStyleTag({ content: "html { font-size: 200%; }" });
  expect(await page.locator(".integration-cards, .action-cards").evaluateAll(elements => elements.every(element => element.scrollWidth <= element.clientWidth + 1))).toBe(true);
  const fields = page.locator(".request-fields");
  expect(await fields.evaluateAll(elements => elements.every(element => element.scrollWidth <= element.clientWidth + 1))).toBe(true);
  await audit(page, "rest-integration-editors");
  expect(mutations).toEqual([]);
});

test("integration test controls confirm unsaved requests and show configuration-specific results", async ({ page }) => {
  await login(page);
  const calls: Record<string, any>[] = [];
  await page.route("**/backend/admin/api/integrations/test", route => {
    calls.push(route.request().postDataJSON());
    return route.fulfill({ json: { success: true, http_status: 200, elapsed_ms: 24, response_bytes: 48, mapping_types: { balance: "Number" } } });
  });
  await openApp(page);
  await navigate(page, "Connections");
  const connector = page.locator(".integration-item").filter({ has: page.getByRole("heading", { name: "Fixture app", exact: true }) });
  await connector.getByText("Test connector", { exact: true }).click();
  await connector.getByRole("textbox", { name: "Test path for Fixture app", exact: true }).fill("/health");
  page.once("dialog", dialog => dialog.dismiss());
  await connector.getByRole("button", { name: "Send test for Fixture app", exact: true }).click();
  expect(calls).toHaveLength(0);
  page.once("dialog", dialog => dialog.accept());
  await connector.getByRole("button", { name: "Send test for Fixture app", exact: true }).click();
  await expect(connector.getByRole("status")).toHaveText("Test succeeded for these settings.");
  expect(calls[0].action).toMatchObject({ method: "GET", path: "/health", body_type: "none" });
  const action = page.locator(".integration-item").filter({ has: page.getByRole("heading", { name: "Fetch balance", exact: true }) });
  await action.getByRole("textbox", { name: "Fetch balance path", exact: true }).fill("/unsaved-lookup");
  await action.getByText("Test action", { exact: true }).click();
  page.once("dialog", dialog => dialog.accept());
  await action.getByRole("button", { name: "Send test for Fetch balance", exact: true }).click();
  await expect(action.getByRole("status")).toHaveText("Test succeeded for these settings.");
  expect(calls).toHaveLength(2);
  expect(calls[1].action.path).toBe("/unsaved-lookup");
  expect(calls[1].variables.mobile_number).toBe("243000000000");
  await action.getByRole("textbox", { name: "Fetch balance path", exact: true }).fill("/changed");
  await expect(action.getByRole("status")).toHaveCount(0);
  await chooseLanguage(page, "fr");
  page.once("dialog", dialog => dialog.accept());
  await action.getByRole("button", { name: "Envoyer un test pour Fetch balance", exact: true }).click();
  await expect(action.getByRole("status")).toHaveText("Test réussi pour ces paramètres.");
  await audit(page, "integration-test-controls");
  expect(await action.locator(".integration-test").evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
});

test("connectors and actions share desktop columns and stack on mobile", async ({ page }) => {
  await login(page);
  await openApp(page);
  await navigate(page, "Connections");
  const connectors = await page.getByRole("region", { name: "Application connectors", exact: true }).boundingBox();
  const actions = await page.getByRole("region", { name: "Workflow actions", exact: true }).boundingBox();
  const completion = await page.getByRole("region", { name: "Session completion delivery", exact: true }).boundingBox();
  expect(connectors).not.toBeNull();
  expect(actions).not.toBeNull();
  expect(completion).not.toBeNull();
  if (!connectors || !actions || !completion) return;
  if (test.info().project.name === "desktop") {
    expect(Math.abs(connectors.y - actions.y)).toBeLessThan(2);
    expect(actions.x).toBeGreaterThanOrEqual(connectors.x + connectors.width);
    expect(Math.abs(connectors.width - actions.width)).toBeLessThan(2);
    expect(completion.width).toBeGreaterThan(connectors.width + actions.width);
  } else {
    expect(actions.y).toBeGreaterThanOrEqual(connectors.y + connectors.height);
    expect(Math.abs(connectors.x - actions.x)).toBeLessThan(2);
  }
  await audit(page, "integration-columns");
});

test("Fluent menu controls keep their polish and a single dropdown arrow", async ({ page }) => {
  await login(page);
  await openApp(page);
  await navigate(page, "Menu Studio");
  const selected = page.getByRole("combobox", { name: "Selected node", exact: true });
  for (const control of [selected, page.getByRole("combobox", { name: "Switch app", exact: true })]) {
    expect(await control.evaluate(element => getComputedStyle(element).backgroundImage)).toBe("none");
    await expect(control.locator("..").locator(".fui-Select__icon svg")).toHaveCount(1);
  }
  if (test.info().project.name === "desktop") {
    await expect(page.getByRole("button", { name: "Open navigation", exact: true })).toBeHidden();
    await expect(page.getByRole("button", { name: "Close navigation", exact: true })).toBeHidden();
    const active = page.getByRole("navigation", { name: "Main navigation" })
      .getByRole("button", { name: "Menu Studio", exact: true });
    await active.hover();
    expect(await active.evaluate(element => {
      const style = getComputedStyle(element);
      const icon = element.querySelector("svg");
      return {
        leftAligned: !!icon && icon.getBoundingClientRect().x - element.getBoundingClientRect().x <= 16,
        border: style.borderTopWidth,
      };
    })).toEqual({ leftAligned: true, border: "0px" });
  } else {
    await expect(page.getByRole("button", { name: "Open navigation", exact: true })).toBeVisible();
  }
  await selected.selectOption("done");
  await expect(page.getByRole("textbox", { name: "Title", exact: true })).toHaveValue("Fixture terminal");
  await page.emulateMedia({ forcedColors: "active" });
  expect(await selected.evaluate(element => {
    const style = getComputedStyle(element);
    return { arrow: style.backgroundImage, appearance: style.appearance };
  })).toEqual({ arrow: "none", appearance: "none" });
  await expect(selected.locator("..").locator(".fui-Select__icon svg")).toBeVisible();
});

test("connector forms and fields fill their container even on wide desktops", async ({ page }) => {
  if (test.info().project.name === "desktop") await page.setViewportSize({ width: 1920, height: 1080 });
  await login(page);
  await openApp(page);
  await navigate(page, "Connections");
  const connectors = page.getByRole("region", { name: "Application connectors", exact: true });
  await connectors.getByRole("button", { name: "Add connector", exact: true }).click();
  await expect(connectors.locator(".integration-item")).toHaveCount(2);
  for (const selector of [".integration-cards", ".add-integration"]) {
    const form = connectors.locator(selector);
    const bounds = await form.boundingBox();
    expect(bounds).not.toBeNull();
    for (const item of await form.locator(":scope > article, :scope > label, :scope > button").all()) {
      const field = await item.boundingBox();
      expect(field).not.toBeNull();
      expect(Math.abs(field!.width - bounds!.width)).toBeLessThan(2);
      expect(Math.abs(field!.x - bounds!.x)).toBeLessThan(2);
    }
  }
  const fieldsFillLabels = await connectors.locator("label").evaluateAll(labels => labels.every(label => {
    const input = label.querySelector(".fui-Input, .fui-Select, .fui-Textarea") || label.querySelector("input, select, textarea");
    return input && Math.abs(input.getBoundingClientRect().width - label.getBoundingClientRect().width) < 2;
  }));
  expect(fieldsFillLabels).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await audit(page, "full-width-connector-forms");
});

test("friendly integration names replace IDs in editors and menu assignments", async ({ page }) => {
  await login(page);
  await openApp(page);
  await navigate(page, "Connections");
  await page.getByRole("textbox", { name: "Fixture app friendly name", exact: true }).fill("Billing API");
  await page.getByRole("textbox", { name: "Fetch balance friendly name", exact: true }).fill("Check balance");
  await expect(page.getByRole("heading", { name: "Billing API", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Check balance", exact: true })).toBeVisible();
  await expect(page.getByRole("option", { name: "Billing API", exact: true })).toHaveAttribute("value", "fixture_app");
  const completion = page.getByRole("region", { name: "Session completion delivery", exact: true });
  await completion.getByRole("combobox", { name: "Session completion actions", exact: true }).click();
  await expect(page.getByRole("menuitemcheckbox", { name: "Check balance", exact: true })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await audit(page, "friendly-integration-names");
  await navigate(page, "Menu Studio");
  await page.getByText("Application workflow hooks", { exact: true }).click();
  const actions = page.getByRole("combobox", { name: "Node enter actions", exact: true });
  await actions.click();
  await page.getByRole("menuitemcheckbox", { name: "Check balance", exact: true }).click();
  await expect(page.getByRole("menuitemcheckbox", { name: "Check balance", exact: true })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Remove Check balance from Node enter actions" })).toBeVisible();
  await audit(page, "friendly-action-assignments");
});

test("read-only users can reveal and copy technical IDs without enabling edits", async ({ page }) => {
  await login(page, "viewer");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await openApp(page);
  await navigate(page, "Connections");
  const connector = page.locator(".integration-item").filter({ has: page.getByRole("heading", { name: "Fixture app", exact: true }) });
  await expect(connector.getByRole("textbox", { name: "Connector ID", exact: true })).toHaveCount(0);
  await expect(connector.getByRole("textbox", { name: "Fixture app base URL", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Add connector", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Add action", exact: true })).toBeDisabled();
  await expect(page.getByRole("combobox", { name: "Session completion actions", exact: true })).toBeDisabled();
  await connector.getByText("Technical details", { exact: true }).click();
  const connectorId = connector.getByRole("textbox", { name: "Connector ID", exact: true });
  await expect(connectorId).toHaveValue("fixture_app");
  await expect(connectorId).toBeEnabled();
  await expect(connectorId).toHaveAttribute("readonly", "");
  await connector.getByRole("button", { name: "Copy Connector ID for Fixture app", exact: true }).click();
  await expect(connector.getByRole("status")).toHaveText("ID copied.");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("fixture_app");
  await chooseLanguage(page, "fr");
  await connector.getByRole("button", { name: "Copier ID du connecteur pour Fixture app", exact: true }).click();
  await expect(connector.getByRole("status")).toHaveText("ID copié.");
  await chooseLanguage(page, "en");
  await audit(page, "read-only-technical-details");
  await navigate(page, "Menu Studio");
  await expect(page.getByRole("textbox", { name: "Node ID", exact: true })).toHaveCount(0);
  await expect(page.locator(".flow-id")).toHaveCount(0);
  await page.getByText("Technical details", { exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Node ID", exact: true })).toBeEnabled();
  await expect(page.getByRole("textbox", { name: "Title", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Copy Node ID for Entry", exact: true }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("entry");
  await navigate(page, "App settings");
  await expect(page.getByRole("textbox", { name: "App ID", exact: true })).toHaveCount(0);
  await page.locator('summary[aria-label="Technical details for App ID: Accessibility test app"]').click();
  await expect(page.getByRole("textbox", { name: "App ID", exact: true })).toHaveValue(app.id);
});

test("saved draft deletion confirms, preserves working changes and restores focus", async ({ page }) => {
  await login(page);
  await openApp(page);
  await navigate(page, "Menu Studio");
  await page.getByRole("combobox", { name: "Select saved draft", exact: true }).selectOption("draft-one");
  const opener = page.getByRole("button", { name: "Delete draft", exact: true });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Delete saved draft?", exact: true });
  await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  await audit(page, "delete-draft-dialog");
  await page.keyboard.press("Escape");
  await expect(opener).toBeFocused();
  await page.getByRole("textbox", { name: "Title", exact: true }).fill("Unsaved working text remains");
  await navigate(page, "Versions / Audit");
  await page.getByRole("button", { name: "Delete draft: Test draft", exact: true }).click();
  await dialog.getByRole("button", { name: "Delete draft", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("heading", { name: "Versions / Audit", exact: true })).toBeFocused();
  await expect(page.getByRole("button", { name: "Delete draft: Test draft", exact: true })).toHaveCount(0);
  await navigate(page, "Menu Studio");
  await expect(page.getByRole("textbox", { name: "Title", exact: true })).toHaveValue("Unsaved working text remains");
  await expect(page.getByRole("combobox", { name: "Select saved draft", exact: true })).toHaveValue("");
});

test("Versions / Audit wraps full records and keeps history actions safe on narrow screens", async ({ page }) => {
  await login(page);
  const menu = integrationFixture();
  const historical = structuredClone(menu);
  historical.nodes.entry.title = "Historical fixture screen";
  const title = "Detailed customer draft with a long descriptive title ".repeat(3).trim();
  const actor = "legacy:fixture:" + "a".repeat(90);
  const mutations: string[] = [];
  page.on("request", request => {
    if (request.method() !== "GET" && new URL(request.url()).pathname.startsWith("/backend/admin/api/")) mutations.push(request.url());
  });
  await page.route("**/backend/admin/api/menu", route => route.fulfill({ json: { version: 2, menu } }));
  await page.route("**/backend/admin/api/drafts", route => route.fulfill({ json: { items: [{
    id: "long-draft", title, base_version: 1, menu, created_by: actor, created_at: 1700000000, status: "draft",
  }] } }));
  await page.route("**/backend/admin/api/versions", route => route.fulfill({ json: { items: [
    { version: 2, published_at: 1700000001, actor }, { version: 1, published_at: 1700000000, actor },
  ] } }));
  await page.route("**/backend/admin/api/versions/1", route => route.fulfill({ json: { version: 1, menu: historical } }));
  await page.route("**/backend/admin/api/audit", route => route.fulfill({ json: { items: [
    { id: 21, action: "menu.draft.created", actor, version: null, created_at: 1700000001 },
    { id: 20, action: "menu.published", actor, version: 2, created_at: 1700000000 },
  ] } }));
  await openApp(page);
  await navigate(page, "Versions / Audit");
  const drafts = page.getByRole("region", { name: "Saved draft records", exact: true });
  const versions = page.getByRole("region", { name: "Published version records", exact: true });
  const events = page.getByRole("region", { name: "Audit trail records", exact: true });
  await expect(drafts.getByRole("columnheader")).toHaveCount(6);
  await expect(versions.getByRole("row")).toHaveCount(3);
  await expect(events.getByRole("row")).toHaveCount(3);
  await expect(drafts.getByText(title, { exact: true })).toBeVisible();
  await expect(drafts.getByText(actor, { exact: true })).toHaveText(actor);
  await expect(versions.getByText("Live", { exact: true })).toHaveCount(1);
  const load = drafts.getByRole("button", { name: `Load locally: ${title}`, exact: true });
  const restore = versions.getByRole("button", { name: "Restore into draft: version 1", exact: true });
  for (const action of await page.locator(".history-table button").all()) {
    await expect(action).toHaveClass(/action-button--icon/);
    expect(await action.textContent()).toBe("");
  }
  for (const width of test.info().project.name === "desktop" ? [1440, 1024] : [375, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    for (const records of [drafts, versions, events]) {
      expect(await records.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
      await expect(records.getByRole("table")).toHaveCount(1);
    }
    for (const button of [load, restore]) {
      await button.scrollIntoViewIfNeeded();
      const bounds = (await button.boundingBox())!;
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width + 1);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await audit(page, `history-records-${width}`);
  }
  await page.emulateMedia({ forcedColors: "active" });
  const enlarged = await page.addStyleTag({ content: ":root { font-size: 200% !important; }" });
  for (const records of [drafts, versions, events]) {
    expect(await records.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  }
  await audit(page, "history-enlarged-forced-colors");
  await enlarged.evaluate(element => element.parentNode?.removeChild(element));
  await page.emulateMedia({ forcedColors: "none" });
  await navigate(page, "Menu Studio");
  await page.getByRole("textbox", { name: "Title", exact: true }).fill("Unsaved working text");
  await navigate(page, "Versions / Audit");
  page.once("dialog", dialog => dialog.dismiss());
  await load.click();
  await expect(page.getByRole("heading", { name: "Versions / Audit", exact: true })).toBeVisible();
  page.once("dialog", dialog => dialog.dismiss());
  await restore.click();
  await expect(page.getByRole("heading", { name: "Versions / Audit", exact: true })).toBeVisible();
  page.once("dialog", dialog => dialog.accept());
  await restore.click();
  await expect(page.getByRole("textbox", { name: "Title", exact: true })).toHaveValue(historical.nodes.entry.title);
  await expect(page.getByText(/Version 1 restored into your local draft against current version 2/)).toBeVisible();
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  const saveDialog = page.getByRole("dialog", { name: "Save menu draft", exact: true });
  await expect(saveDialog.getByRole("textbox", { name: "Draft name", exact: true })).toHaveValue("Restored version 1");
  await saveDialog.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(mutations).toEqual([]);
});

test("Delivery records wrap full IDs and errors and do not show retries scheduled for finished deliveries", async ({ page }) => {
  await login(page);
  const id = "delivery_" + "a".repeat(32);
  const error = "Connected application unavailable: " + "b".repeat(90);
  await page.route("**/backend/admin/api/outbox", route => route.fulfill({ json: { items: [
    { id, status: "dead", attempts: 5, next_attempt_at: 1700000000, last_error: error },
    { id: "completed", status: "succeeded", attempts: 1, next_attempt_at: 1700000000, last_error: null },
  ] } }));
  await openApp(page);
  await navigate(page, "Delivery / Outbox");
  const records = page.getByRole("region", { name: "Completion delivery records", exact: true });
  await expect(records.getByRole("columnheader")).toHaveCount(6);
  await expect(records.getByText(error, { exact: true })).toHaveText(error);
  for (const action of await records.getByRole("button", { name: /^Request retry: delivery / }).all()) {
    await expect(action).toHaveClass(/action-button--icon/);
    expect(await action.textContent()).toBe("");
  }
  for (const row of await records.getByRole("row").all()) {
    if (await row.getByRole("cell").count()) await expect(row.getByRole("cell").nth(3).locator(".history-cell-content")).toHaveText("—");
  }
  await page.addStyleTag({ content: "html { font-size: 200%; }" });
  expect(await records.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await audit(page, "delivery-records-enlarged-text");
  for (const width of [test.info().project.name === "desktop" ? 1440 : 375, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    expect(await records.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    const retry = records.getByRole("button", { name: `Request retry: delivery ${id}`, exact: true });
    await retry.scrollIntoViewIfNeeded();
    const bounds = (await retry.boundingBox())!;
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width + 1);
    await audit(page, `delivery-records-${width}`);
  }
  page.once("dialog", dialog => dialog.dismiss());
  await records.getByRole("button", { name: `Request retry: delivery ${id}`, exact: true }).click();
  await expect(records.getByText("dead", { exact: true })).toBeVisible();
});

test("Versions / Audit allows viewer inspection but not restore or draft deletion", async ({ page }) => {
  await login(page, "viewer");
  await openApp(page);
  await navigate(page, "Versions / Audit");
  await expect(page.getByRole("button", { name: "Restore into draft: version 1", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Delete draft: Test draft", exact: true })).toBeDisabled();
  const load = page.getByRole("button", { name: "Load locally: Test draft", exact: true });
  await expect(load).toBeEnabled();
  await load.click();
  await expect(page.getByRole("textbox", { name: "Title", exact: true })).toBeDisabled();
  await expect(page.getByRole("combobox", { name: "Select saved draft", exact: true })).toHaveValue("draft-one");
});

test("inspector save stays outside scrolling content and saves a draft without publication", async ({ page }) => {
  await login(page);
  let draft: Record<string, unknown> | null = null;
  const publications: string[] = [];
  page.on("request", request => {
    if (request.method() !== "GET" && /\/(publish|menu)$/.test(new URL(request.url()).pathname)) publications.push(request.url());
  });
  await page.route("**/backend/admin/api/drafts", route => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON();
      draft = { id: "inspector-draft", title: body.title, menu: body.menu,
        base_version: 1, status: "draft", created_at: 1700000000, created_by: "admin" };
      return route.fulfill({ json: draft });
    }
    return route.fulfill({ json: { items: draft ? [draft] : [] } });
  });
  await openApp(page);
  await navigate(page, "Menu Studio");
  const inspector = page.getByRole("region", { name: "Menu inspector", exact: true });
  const save = inspector.getByRole("button", { name: "Save changes", exact: true });
  const toolbar = inspector.locator(".editor-toolbar");
  const centers = await toolbar.locator('[role="tab"], .editor-save-bar button, .editor-save-bar [role="status"]').evaluateAll(elements => elements.map(element => {
    const box = element.getBoundingClientRect();
    return box.y + box.height / 2;
  }));
  expect(Math.max(...centers) - Math.min(...centers)).toBeLessThan(2);
  await expect(save).toBeDisabled();
  await page.getByRole("textbox", { name: "Friendly name", exact: true }).fill("Currency");
  await expect(save).toBeEnabled();
  const panel = page.getByRole("tabpanel", { name: "Node", exact: true });
  const before = await save.evaluate(element => element.getBoundingClientRect().y + window.scrollY);
  await panel.evaluate(element => { element.scrollTop = element.scrollHeight; });
  expect(await save.evaluate(element => element.getBoundingClientRect().y + window.scrollY)).toBe(before);
  await save.click();
  const dialog = page.getByRole("dialog", { name: "Save menu draft", exact: true });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Save draft", exact: true })).toBeDisabled();
  await dialog.getByRole("textbox", { name: "Draft name", exact: true }).fill("Node changes");
  await audit(page, "inspector-save-dialog");
  await dialog.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(inspector.getByRole("status")).toContainText("Draft saved");
  await expect(inspector.locator(".editor-draft-status .fui-Badge")).toHaveText("Saved");
  await expect(page.getByRole("combobox", { name: "Select saved draft", exact: true })).toHaveValue("inspector-draft");
  expect(publications).toEqual([]);
  await expect(save).toBeDisabled();
  await page.getByRole("textbox", { name: "Friendly name", exact: true }).fill("Temporary edit");
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("combobox", { name: "Select saved draft", exact: true }).selectOption("inspector-draft");
  await expect(page.getByRole("textbox", { name: "Friendly name", exact: true })).toHaveValue("Currency");
});

test("inspector header uses compact Fluent tabs and grouped save status without broken labels", async ({ page }) => {
  await login(page);
  await openApp(page);
  await navigate(page, "Menu Studio");
  const toolbar = page.locator(".editor-toolbar");
  await expect(toolbar.getByRole("tablist", { name: "Inspector sections", exact: true })).toHaveCount(1);
  await expect(toolbar.getByRole("tab", { name: "Shared settings", exact: true })).toHaveText("Settings");
  await expect(toolbar.locator(".editor-draft-status .fui-Badge")).toHaveText("Draft");
  // Studio controls are compact (32 px) for fine pointers and 44 px for touch (DESIGN.md).
  const minimumTarget = await page.evaluate(() => matchMedia("(pointer: coarse)").matches ? 44 : 32);
  await toolbar.screenshot({ path: `/Users/cmbuyamba/.copilot/session-state/81db1475-7093-4782-a21d-a877138ff168/files/inspector-header-polished-${test.info().project.name}.png` });
  for (const language of ["en", "fr"]) {
    if (language === "fr") await chooseLanguage(page, "fr");
    for (const scale of [100, 200]) {
      await page.addStyleTag({ content: `html { font-size: ${scale}%; }` });
      expect(await toolbar.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
      const controls = toolbar.locator('[role="tab"], .editor-save-bar button');
      for (const control of await controls.all()) {
        expect(await control.evaluate(element => getComputedStyle(element).whiteSpace)).toBe("nowrap");
        const bounds = await control.boundingBox();
        expect(bounds!.width).toBeGreaterThanOrEqual(minimumTarget);
        expect(bounds!.height).toBeGreaterThanOrEqual(minimumTarget);
      }
      const saveRow = toolbar.locator(".editor-save-bar");
      if (scale === 100) expect(await saveRow.evaluate(element => {
        const button = element.querySelector("button")!.getBoundingClientRect();
        const badge = element.querySelector('[role="status"]')!.getBoundingClientRect();
        return Math.abs(button.y + button.height / 2 - badge.y - badge.height / 2) < 1;
      })).toBe(true);
    }
  }
  await page.emulateMedia({ forcedColors: "active" });
  await audit(page, "compact-inspector-header");
});

test("Add controls generate resource IDs without new-ID fields or generation buttons", async ({ page }) => {
  await login(page);
  await openApp(page);
  await navigate(page, "Menu Studio");
  await expect(page.getByRole("textbox", { name: /^New .* ID$/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Generate ID/ })).toHaveCount(0);
  await page.getByText("Technical details", { exact: true }).click();
  const idField = page.getByRole("textbox", { name: "Node ID", exact: true });
  await expect(idField).toHaveValue("entry");
  await expect(idField).toHaveAttribute("readonly", "");
  await page.getByRole("button", { name: "Add node", exact: true }).click();
  const firstNode = await idField.inputValue();
  expect(firstNode).toMatch(/^node_[a-f0-9]{32}$/);
  await expect(idField).toHaveAttribute("readonly", "");
  await page.getByRole("textbox", { name: "Friendly name", exact: true }).fill("Follow-up");
  await page.getByRole("textbox", { name: "Title", exact: true }).fill("Customer-defined follow-up");
  await page.getByRole("button", { name: "Add node", exact: true }).click();
  expect(await idField.inputValue()).not.toBe(firstNode);
  await expect(page.getByRole("region", { name: "Live menu graph", exact: true }).locator(`.react-flow__node[data-id="${firstNode}"] .flow-name`)).toHaveText("Follow-up");
  await page.getByRole("tab", { name: "Shared settings", exact: true }).click();
  await expect(page.getByRole("textbox", { name: /^New .* ID$/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Add variable", exact: true }).click();
  const variables = page.getByRole("textbox", { name: /^Variable \{variable_[a-f0-9]{32}\}$/ });
  await expect(variables).toHaveCount(1);
  await variables.fill("19.00");
  await page.getByRole("button", { name: "Add variable", exact: true }).click();
  await expect(variables).toHaveCount(2);
  await expect(page.getByRole("textbox", { name: "Variable {rate}", exact: true })).toHaveValue("2.00 X");
  await navigate(page, "Connections");
  await expect(page.getByRole("textbox", { name: /^New .* ID$/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Generate ID/ })).toHaveCount(0);
  await page.getByRole("textbox", { name: "New connector name", exact: true }).fill("Billing API");
  await page.getByRole("button", { name: "Add connector", exact: true }).click();
  const connector = page.locator(".integration-item").filter({ has: page.getByRole("heading", { name: "Billing API", exact: true }) });
  await connector.getByText("Technical details", { exact: true }).click();
  const connectorId = await connector.getByRole("textbox", { name: "Connector ID", exact: true }).inputValue();
  expect(connectorId).toMatch(/^connector_[a-f0-9]{32}$/);
  await page.getByRole("textbox", { name: "Billing API base URL", exact: true }).fill("https://billing.example.test");
  await page.getByRole("textbox", { name: "New connector name", exact: true }).fill("Another API");
  await page.getByRole("button", { name: "Add connector", exact: true }).click();
  const connectorIds = await page.locator(".connectors-panel .technical-details input").evaluateAll(inputs => inputs.map(input => (input as HTMLInputElement).value));
  expect(new Set(connectorIds).size).toBe(3);
  await page.getByRole("textbox", { name: "New action name", exact: true }).fill("Check balance");
  await page.getByRole("button", { name: "Add action", exact: true }).click();
  const action = page.locator(".integration-item").filter({ has: page.getByRole("heading", { name: "Check balance", exact: true }) });
  await action.getByText("Technical details", { exact: true }).click();
  const actionId = await action.getByRole("textbox", { name: "Action ID", exact: true }).inputValue();
  expect(actionId).toMatch(/^action_[a-f0-9]{32}$/);
  await page.getByRole("combobox", { name: "Check balance connector", exact: true }).selectOption("fixture_app");
  await page.getByRole("textbox", { name: "Check balance path", exact: true }).fill("/lookup");
  await page.getByRole("textbox", { name: "New action name", exact: true }).fill("Notify");
  await page.getByRole("button", { name: "Add action", exact: true }).click();
  const actionIds = await page.locator(".action-cards .technical-details input").evaluateAll(inputs => inputs.map(input => (input as HTMLInputElement).value));
  expect(new Set(actionIds).size).toBe(3);
  await expect(page.getByRole("combobox", { name: "Fetch balance connector", exact: true })).toHaveValue("fixture_app");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await audit(page, "automatic-resource-creation");
});

test("automatic return settings save without adding choices and navigate actual history", async ({ page }) => {
  await login(page);
  const menu = returnFixture();
  menu.nodes.return_only = { title: "Return-only branch", end_of_session: false, choices: [
    { input: "9", label: "Unverified", target: null, enabled: false },
  ] };
  menu.nodes.entry.choices.push({ input: "3", label: "Return-only branch", target: "return_only", enabled: true });
  menu.automatic_return = false;
  let draft: Record<string, unknown> | null = null;
  const publications: string[] = [];
  page.on("request", request => {
    if (request.method() !== "GET" && /\/(publish|menu)$/.test(new URL(request.url()).pathname)) publications.push(request.url());
  });
  await page.route("**/backend/admin/api/menu", route => route.fulfill({ json: { version: 1, menu } }));
  await page.route("**/backend/admin/api/drafts", route => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON();
      expect(body.menu.nodes).toEqual(menu.nodes);
      expect(body.menu.automatic_return).toBe(true);
      expect(body.menu.return_label).toBe("Back");
      draft = { id: "return-draft", title: body.title, menu: body.menu, base_version: 1,
        status: "draft", created_at: 1700000000, created_by: "admin" };
      return route.fulfill({ json: draft });
    }
    return route.fulfill({ json: { items: draft ? [draft] : [] } });
  });
  await openApp(page);
  await navigate(page, "Menu Studio");
  const graph = page.getByRole("region", { name: "Live menu graph", exact: true });
  const card = graph.locator('.react-flow__node[data-id="shared"]');
  await expect(card.getByText("History", { exact: true })).toHaveCount(0);
  await page.getByRole("tab", { name: "Shared settings", exact: true }).click();
  const enabled = page.getByRole("checkbox", { name: "Automatic 0. Return", exact: true });
  await expect(enabled).not.toBeChecked();
  await enabled.focus();
  await page.keyboard.press("Space");
  await expect(enabled).toBeChecked();
  const label = page.getByRole("textbox", { name: "Return label", exact: true });
  await label.fill("Back");
  await expect(card.getByText("History", { exact: true })).toBeVisible();
  await expect(card.locator(".flow-routes")).toContainText("0BackHistory");
  await expect(graph.locator('.react-flow__node[data-id="entry"] .flow-routes')).not.toContainText("History");
  await expect(graph.locator('.react-flow__node[data-id="done"] .flow-routes')).not.toContainText("History");
  await expect(graph.getByRole("button", { name: "Show return arrows", exact: true })).toHaveAttribute("aria-pressed", "false");
  await audit(page, "automatic-return-settings");
  const screen = page.getByRole("region", { name: "Simulated USSD response", exact: true });
  const returnChoice = screen.locator(".phone-choice").filter({ hasText: /0\s*Back/ });
  const send = async (value: string) => {
    await page.getByRole("textbox", { name: "USSD input", exact: true }).fill(value);
    await page.getByRole("button", { name: "Send USSD input", exact: true }).click();
  };
  for (const [input, parent] of [["1", "left"], ["2", "right"]]) {
    await page.getByRole("button", { name: "Reset simulator", exact: true }).click();
    await screen.getByRole("button", { name: "Start preview", exact: true }).click();
    await expect(returnChoice).toHaveCount(0);
    await send(input);
    await expect(returnChoice).toHaveCount(1);
    await send("1");
    await send("1");
    await expect(page.locator(".simulator-location")).toContainText("deep");
    await send("0");
    await expect(page.locator(".simulator-location")).toContainText("shared");
    await send("0");
    await expect(page.locator(".simulator-location")).toContainText(parent);
    await send("0");
    await expect(page.locator(".simulator-location")).toContainText("entry");
    await expect(returnChoice).toHaveCount(0);
  }
  await send("3");
  await expect(page.locator(".simulator-location")).toContainText("return_only");
  await expect(returnChoice).toHaveCount(1);
  await send("9");
  await expect(screen).toContainText("Unsupported local navigation");
  await send("0");
  await expect(page.locator(".simulator-location")).toContainText("entry");
  for (const input of ["1", "1", "1", "1"]) await send(input);
  await expect(page.locator(".simulator-location")).toContainText("done");
  await expect(returnChoice).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "USSD input", exact: true })).toBeDisabled();
  await page.getByRole("region", { name: "Menu inspector", exact: true }).getByRole("button", { name: "Save changes", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Save menu draft", exact: true });
  await dialog.getByRole("textbox", { name: "Draft name", exact: true }).fill("Automatic Return");
  await dialog.getByRole("button", { name: "Save draft", exact: true }).click();
  await expect(dialog).toBeHidden();
  await enabled.uncheck();
  page.once("dialog", dialog => dialog.accept());
  await page.getByRole("combobox", { name: "Select saved draft", exact: true }).selectOption("return-draft");
  await expect(enabled).toBeChecked();
  await expect(label).toHaveValue("Back");
  expect(publications).toEqual([]);
});

test("node friendly names appear on the canvas while technical IDs survive draft reload", async ({ page }) => {
  await login(page);
  const menu = integrationFixture();
  const id = `node_${"a".repeat(32)}`;
  menu.nodes[id] = menu.nodes.entry;
  delete menu.nodes.entry;
  menu.start = id;
  let draft: Record<string, unknown> | null = null;
  await page.route("**/backend/admin/api/menu", route => route.fulfill({ json: { version: 1, menu } }));
  await page.route("**/backend/admin/api/drafts", route => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON();
      draft = { id: "named-draft", title: body.title, base_version: 1, menu: body.menu,
        created_by: "admin", created_at: 1700000000, status: "draft" };
      return route.fulfill({ json: draft });
    }
    return route.fulfill({ json: { items: draft ? [draft] : [] } });
  });
  await openApp(page);
  await navigate(page, "Menu Studio");
  const graph = page.getByRole("region", { name: "Live menu graph", exact: true });
  const card = graph.locator(`.react-flow__node[data-id="${id}"]`);
  await expect(card.locator(".flow-name")).toHaveText("Unnamed node");
  await expect(card.locator(".flow-id")).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Node ID", exact: true })).toHaveCount(0);
  expect(await card.locator(".flow-name").evaluate(element => getComputedStyle(element).whiteSpace)).toBe("nowrap");
  await page.getByText("Technical details", { exact: true }).click();
  const idField = page.getByRole("textbox", { name: "Node ID", exact: true });
  await expect(idField).toHaveValue(id);
  await expect(idField).toHaveAttribute("readonly", "");
  const name = page.getByRole("textbox", { name: "Friendly name", exact: true });
  const title = page.getByRole("textbox", { name: "Title", exact: true });
  const originalTitle = await title.inputValue();
  const position = await card.evaluate(element => element.style.transform);
  await name.fill("Currency selector");
  await expect(card.locator(".flow-name")).toHaveText("Currency selector");
  await expect(card).toHaveAttribute("aria-label", "Currency selector");
  await expect(page.getByRole("option", { name: "Currency selector · entry", exact: true })).toHaveAttribute("value", id);
  expect(await card.evaluate(element => element.style.transform)).toBe(position);
  await expect(title).toHaveValue(originalTitle);
  await page.locator(".simulator-panel").getByRole("button", { name: "Start preview", exact: true }).click();
  await expect(page.getByRole("region", { name: "Simulated USSD response" })).not.toContainText("Currency selector");
  await page.getByRole("button", { name: "Save draft", exact: true }).click();
  const saveDialog = page.getByRole("dialog", { name: "Save menu draft", exact: true });
  await saveDialog.getByRole("textbox", { name: "Draft name", exact: true }).fill("Named nodes");
  await saveDialog.getByRole("button", { name: "Save draft", exact: true }).click();
  const savedDraft = page.getByRole("combobox", { name: "Select saved draft", exact: true });
  await expect(savedDraft).toHaveValue("named-draft");
  await name.fill("Temporary label");
  page.once("dialog", dialog => dialog.accept());
  await savedDraft.selectOption("named-draft");
  await expect(name).toHaveValue("Currency selector");
  await expect(card.locator(".flow-name")).toHaveText("Currency selector");
  await expect(idField).toHaveValue(id);
  await expect(title).toHaveValue(originalTitle);
  await audit(page, "named-canvas-nodes");
  await page.emulateMedia({ forcedColors: "active" });
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  await expect(card.locator(".flow-id")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

test("canvas cards keep names and type badges inline and expand choices without changing menus", async ({ page }) => {
  await login(page);
  const menu = integrationFixture();
  menu.nodes.entry.name = "Main menu";
  menu.nodes.entry.choices = Array.from({ length: 8 }, (_, index) => ({
    input: String(index + 1), label: `Readable option ${index + 1} with a longer wrapped description`,
    enabled: index < 7, target: index < 7 ? "done" : null,
  }));
  await page.route("**/backend/admin/api/menu", route => route.fulfill({ json: { version: 1, menu } }));
  const mutations: string[] = [];
  page.on("request", request => { if (request.url().includes("/backend/admin/api/") && request.method() !== "GET") mutations.push(request.url()); });
  await openApp(page);
  await navigate(page, "Menu Studio");
  const card = page.locator('.react-flow__node[data-id="entry"]');
  const centers = await card.locator(".flow-name, .flow-kind").evaluateAll(elements => elements.map(element => {
    const box = element.getBoundingClientRect();
    return box.y + box.height / 2;
  }));
  expect(Math.abs(centers[0] - centers[1])).toBeLessThan(1);
  await expect(card.locator(".flow-routes li")).toHaveCount(3);
  const before = await card.locator(".flow-card").evaluate(element => element.getBoundingClientRect().height);
  const expand = card.getByRole("button", { name: "Show 5 more choices for Main menu", exact: true });
  await expand.focus();
  await expand.press("Enter");
  await expect(card.locator(".flow-routes li")).toHaveCount(8);
  await expect(card.getByRole("button", { name: "Show fewer choices for Main menu", exact: true })).toHaveAttribute("aria-expanded", "true");
  expect(await card.locator(".flow-card").evaluate(element => element.getBoundingClientRect().height)).toBeGreaterThan(before);
  expect(await card.locator(".flow-routes").evaluate(element => getComputedStyle(element).overflowY)).toBe("visible");
  await expect(card.locator(".unsupported-route")).toContainText("Readable option 8");
  await card.getByRole("button", { name: "Show fewer choices for Main menu", exact: true }).press("Space");
  await expect(card.locator(".flow-routes li")).toHaveCount(3);
  await audit(page, "expandable-canvas-cards");
  expect(mutations).toEqual([]);
});

test("automatic Return without fixed links does not offer an empty arrow toggle", async ({ page }) => {
  await login(page);
  const menu = integrationFixture();
  menu.automatic_return = true;
  menu.nodes.entry.choices[0].target = "middle";
  menu.nodes.middle = { name: "Middle", title: "Middle screen", end_of_session: false, choices: [{ input: "1", label: "Finish", target: "done", enabled: true }] };
  await page.route("**/backend/admin/api/menu", route => route.fulfill({ json: { version: 1, menu } }));
  await openApp(page);
  await navigate(page, "Menu Studio");
  const graph = page.getByRole("region", { name: "Live menu graph", exact: true });
  await expect(graph.getByRole("button", { name: "Show return arrows", exact: true })).toHaveCount(0);
  await expect(graph.locator(".route-return")).toHaveCount(0);
  await expect(graph.getByText("0. Return goes back to the previous screen.", { exact: true })).toBeVisible();
  await expect(graph.locator('.react-flow__node[data-id="middle"] .flow-routes')).toContainText("Return");
});

test("canvas shows directed grouped routes and supports overview, focus and layout reset", async ({ page }) => {
  await login(page);
  const menu = integrationFixture();
  menu.nodes.middle = { title: "Navigation step", end_of_session: false, choices: [
    { input: "1", label: "Finish", target: "done", enabled: true },
    { input: "0", label: "Back to entry", target: "entry", enabled: true },
  ] };
  menu.nodes.entry.choices[0].target = "middle";
  menu.nodes.entry.choices[0].branches = [{ variable: "balance", equals: 0, target: "done" }];
  menu.nodes.middle.choices[0].branches = [{ variable: "balance", equals: 0, target: "entry" }];
  menu.nodes.entry.choices.push(
    { input: "2", label: "Same destination", target: "middle", enabled: true },
    { input: "0", label: "Reset entry", target: "entry", enabled: true },
  );
  menu.actions!.fetch_balance.on_error_target = "entry";
  menu.nodes.entry.on_enter = ["fetch_balance"];
  await page.route("**/backend/admin/api/menu", route => route.fulfill({ json: { version: 1, menu } }));
  await openApp(page);
  await navigate(page, "Menu Studio");
  const graph = page.getByRole("region", { name: "Live menu graph", exact: true });
  await expect(graph.locator(".react-flow__node")).toHaveCount(3);
  await expect(graph.locator(".route-forward")).toHaveCount(2);
  await expect(graph.locator(".route-return")).toHaveCount(0);
  await expect(graph.locator(".route-conditional")).toHaveCount(2);
  await expect(graph.locator(".route-error")).toHaveCount(1);
  await expect(graph.locator(".react-flow__edge-text").filter({ hasText: /^1, 2$/ })).toHaveCount(1);
  expect(await graph.locator(".react-flow__edge-path").evaluateAll(paths => paths.every(path => path.getAttribute("marker-end")?.includes("url(")))).toBe(true);
  const node = graph.locator('.react-flow__node[data-id="middle"]');
  const position = await node.evaluate(element => element.style.transform);
  await node.focus();
  await page.keyboard.press("Enter");
  await expect(node).toHaveClass(/selected/);
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => node.evaluate(element => element.style.transform)).not.toBe(position);
  const movedPosition = await node.evaluate(element => element.style.transform);
  const showReturns = graph.getByRole("button", { name: "Show return arrows", exact: true });
  await showReturns.focus();
  await page.keyboard.press("Enter");
  await expect(graph.locator(".route-return")).toHaveCount(2);
  await expect(graph.getByRole("button", { name: "Hide return arrows", exact: true })).toHaveAttribute("aria-pressed", "true");
  expect(await node.evaluate(element => element.style.transform)).toBe(movedPosition);
  await page.keyboard.press("Space");
  await expect(graph.locator(".route-return")).toHaveCount(0);
  await expect(showReturns).toHaveAttribute("aria-pressed", "false");
  await expect(graph.locator(".route-conditional")).toHaveCount(2);
  await expect(graph.locator(".route-error")).toHaveCount(1);
  expect(await node.evaluate(element => element.style.transform)).toBe(movedPosition);
  await graph.getByRole("button", { name: "Reset layout", exact: true }).click();
  await expect.poll(() => node.evaluate(element => element.style.transform)).toBe(position);
  await graph.getByRole("button", { name: "Focus selected routes", exact: true }).click();
  await expect(graph.getByRole("button", { name: "Focus selected routes", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("combobox", { name: "Selected node", exact: true }).selectOption("middle");
  await expect(node).toHaveClass(/selected/);
  await showReturns.click();
  await expect(graph.locator(".route-return")).toHaveCount(2);
  await graph.getByRole("button", { name: "Hide return arrows", exact: true }).click();
  await expect(graph.locator(".route-return")).toHaveCount(0);
  await graph.getByRole("button", { name: "Show all menus", exact: true }).click();
  await expect(graph.getByRole("button", { name: "Show all menus", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(graph.locator('.react-flow__node[data-id="entry"] .unsupported-route')).toContainText("Fixture unverified");
  await audit(page, "directed-navigation-canvas");
});

test("one-third full-height form sits beside a two-thirds canvas with previews below", async ({ page }) => {
  await login(page);
  await openApp(page);
  await navigate(page, "Menu Studio");
  const simulator = page.locator(".simulator-panel");
  const preview = page.locator(".trusted-preview");
  const verifyLayout = async () => {
    const phone = await simulator.boundingBox();
    const backend = await preview.boundingBox();
    const canvas = await page.getByRole("region", { name: "Menu canvas", exact: true }).boundingBox();
    const editor = await page.getByRole("region", { name: "Menu inspector", exact: true }).boundingBox();
    expect(phone).not.toBeNull();
    expect(backend).not.toBeNull();
    expect(canvas).not.toBeNull();
    expect(editor).not.toBeNull();
    if (!phone || !backend || !canvas || !editor) return;
    expect(phone.y).toBeGreaterThanOrEqual(canvas.y + canvas.height);
    if (test.info().project.name === "desktop") {
      expect(Math.abs(editor.y - canvas.y)).toBeLessThan(2);
      expect(canvas.x).toBeGreaterThanOrEqual(editor.x + editor.width);
      expect(Math.abs(canvas.width - editor.width * 2)).toBeLessThan(2);
      expect(Math.abs(phone.x - canvas.x)).toBeLessThan(2);
      expect(Math.abs(backend.x + backend.width - canvas.x - canvas.width)).toBeLessThan(2);
      expect(Math.abs(phone.y - backend.y)).toBeLessThan(2);
      expect(backend.x).toBeGreaterThanOrEqual(phone.x + phone.width);
      expect(Math.abs(phone.width - backend.width)).toBeLessThan(2);
      expect(Math.abs(editor.y + editor.height - Math.max(phone.y + phone.height, backend.y + backend.height))).toBeLessThan(2);
    } else {
      expect(canvas.y).toBeGreaterThanOrEqual(editor.y + editor.height);
      expect(backend.y).toBeGreaterThanOrEqual(phone.y + phone.height);
      expect(Math.abs(phone.x - backend.x)).toBeLessThan(2);
      expect(Math.abs(editor.width - phone.width)).toBeLessThan(2);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  };
  await verifyLayout();
  await preview.getByText("Trusted backend rendering preview", { exact: true }).click();
  await preview.getByRole("button", { name: "Render selected node" }).click();
  await expect(preview.locator("pre")).toContainText("Test-only preview");
  await verifyLayout();
  await audit(page, "studio-preview-columns");
});

test("one-third inspector scrolls expanded forms without changing its height", async ({ page }) => {
  await login(page);
  await openApp(page);
  await navigate(page, "Menu Studio");
  const grid = await page.locator(".studio-grid").boundingBox();
  const canvas = await page.getByRole("region", { name: "Menu canvas", exact: true }).boundingBox();
  const editor = await page.getByRole("region", { name: "Menu inspector", exact: true }).boundingBox();
  expect(grid).not.toBeNull();
  expect(canvas).not.toBeNull();
  expect(editor).not.toBeNull();
  if (!grid || !canvas || !editor) return;
  if (test.info().project.name === "desktop") {
    expect(Math.abs(canvas.width - editor.width * 2)).toBeLessThan(2);
  } else {
    expect(Math.abs(editor.width - grid.width)).toBeLessThan(2);
  }
  const layout = () => page.locator(".editor-panel, .graph-panel, .simulator-panel").evaluateAll(elements =>
    elements.map(element => {
      const box = element.getBoundingClientRect();
      return { y: box.y + window.scrollY, height: box.height };
    }),
  );
  const original = await layout();
  for (const name of ["Node", "Shared settings"]) {
    await page.getByRole("tab", { name, exact: true }).click();
    const panel = page.getByRole("tabpanel", { name, exact: true });
    const sizes = await panel.evaluate(element => ({
      scroll: element.scrollHeight, visible: element.clientHeight, overflow: getComputedStyle(element).overflowY,
    }));
    expect(sizes.overflow).toBe("auto");
    expect(await layout()).toEqual(original);
  }
  await page.getByRole("tab", { name: "Node", exact: true }).click();
  const panel = page.getByRole("tabpanel", { name: "Node", exact: true });
  const summary = page.locator(".choice-editor").first().locator(":scope > summary");
  await summary.click();
  await page.locator(".choice-editor").first().locator(".advanced-settings > summary").click();
  expect(await panel.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
  expect(await layout()).toEqual(original);
  await panel.focus();
  await panel.evaluate(element => { element.scrollTop = 0; });
  await page.keyboard.press("PageDown");
  await expect.poll(() => panel.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  await expect(page.getByRole("combobox", { name: "Selected node", exact: true })).toBeVisible();
  await summary.click();
  expect(await layout()).toEqual(original);
  await page.getByRole("combobox", { name: "Selected node", exact: true }).selectOption("done");
  await page.getByRole("textbox", { name: "Title", exact: true }).fill("Edited with the one-third inspector");
  await expect(page.locator('.react-flow__node[data-id="done"]')).toContainText("Edited with the one-third inspector");
});

test("laptop editing provides full-height fields and an accessible canvas in both languages", async ({ page }) => {
  test.skip(test.info().project.name !== "desktop", "Desktop editing layout");
  await page.setViewportSize({ width: 1366, height: 768 });
  await login(page);
  await openApp(page);
  await navigate(page, "Menu Studio");
  for (const language of ["English — Switch interface to English", "Français — Passer l’interface en français"]) {
    await chooseLanguage(page, language.startsWith("Français") ? "fr" : "en");
    const french = language.startsWith("Français");
    const canvas = page.getByRole("region", { name: french ? "Canevas du menu" : "Menu canvas", exact: true });
    const title = page.getByRole("textbox", { name: french ? "Titre" : "Title", exact: true });
    await title.scrollIntoViewIfNeeded();
    // Scrolling snaps to whole pixels; allow sub-pixel layout offsets at the viewport edge.
    await expect(title).toBeInViewport({ ratio: 0.99 });
    await canvas.scrollIntoViewIfNeeded();
    await expect(page.getByRole("button", { name: french ? "Ajuster la vue" : "Fit view", exact: true })).toBeInViewport({ ratio: 1 });
    await audit(page, "laptop-editing");
  }
});

test("choice forms expand exclusively, close by keyboard and preserve edits", async ({ page }) => {
  await login(page);
  await openApp(page);
  await navigate(page, "Menu Studio");
  const choices = page.locator(".choice-editor");
  const first = choices.nth(0).locator(":scope > summary");
  const second = choices.nth(1).locator(":scope > summary");
  await expect(page.locator(".choice-editor[open]")).toHaveCount(0);
  await first.click();
  await page.getByRole("textbox", { name: "Choice 1 label", exact: true }).fill("Preserved choice text");
  await second.click();
  await expect(page.locator(".choice-editor[open]")).toHaveCount(1);
  await expect(page.getByRole("textbox", { name: "Choice 1 label", exact: true })).toBeHidden();
  await expect(page.getByRole("textbox", { name: "Choice 2 label", exact: true })).toBeVisible();
  await second.focus();
  await expect(second).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator(".choice-editor[open]")).toHaveCount(0);
  await first.focus();
  await expect(first).toBeFocused();
  await page.keyboard.press("Space");
  await expect(page.locator(".choice-editor[open]")).toHaveCount(1);
  await expect(page.getByRole("textbox", { name: "Choice 1 label", exact: true })).toHaveValue("Preserved choice text");
  await expect(page.locator(".choice-editor[open]")).toHaveCount(1);
  await audit(page, "exclusive-choice-editor");
  await page.getByRole("combobox", { name: "Selected node", exact: true }).selectOption("done");
  await page.getByRole("combobox", { name: "Selected node", exact: true }).selectOption("entry");
  await expect(page.locator(".choice-editor[open]")).toHaveCount(0);
  await first.click();
  await expect(page.getByRole("textbox", { name: "Choice 1 label", exact: true })).toHaveValue("Preserved choice text");
});

test("creation, publication, AI review and expanded editors pass accessibility checks", async ({ page }) => {
  await login(page);
  await page.getByRole("button", { name: "Create app", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await audit(page, "create-clone");
  await page.getByLabel("Menu source").selectOption("starter");
  await audit(page, "create-starter");
  await page.getByRole("button", { name: "Close create app" }).click();
  await openApp(page);
  await navigate(page, "Menu Studio");
  await page.getByRole("tab", { name: "Shared settings" }).click();
  await audit(page, "shared-settings");
  await page.getByRole("tab", { name: "Node", exact: true }).click();
  await page.locator(".choice-editor").first().locator(":scope > summary").click();
  await page.getByText("Choice actions & conditional branches", { exact: true }).first().click();
  await page.getByText("Application workflow hooks", { exact: true }).click();
  await audit(page, "expanded-node");
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await audit(page, "publication-dialog");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await navigate(page, "AI Assistant");
  await page.getByLabel("Natural-language instructions").fill("Test-only change");
  await page.getByRole("button", { name: "Generate proposal" }).click();
  await expect(page.getByRole("heading", { name: "Review proposed changes" })).toBeVisible();
  await audit(page, "ai-proposal");
});

test("viewer screens pass accessibility checks", async ({ page }) => {
  await login(page, "viewer");
  await audit(page, "viewer-catalogue");
  await openApp(page);
  await navigate(page, "Menu Studio");
  await audit(page, "viewer-studio");
  await navigate(page, "App settings");
  await audit(page, "viewer-settings");
});

test("keyboard skip link, dialog return focus and inspector tabs work", async ({ page }) => {
  await mockApi(page);
  await page.goto("/login");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to main content" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#main-content")).toBeFocused();
  await page.keyboard.press("Tab");
  const token = page.getByLabel("Customer-service bearer token");
  await expect(token).toBeFocused();
  await token.fill("a11y-test-token");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "My apps", exact: true })).toBeFocused();
  const create = page.getByRole("button", { name: "Create app", exact: true });
  await expect(create).toBeEnabled();
  await create.click();
  await expect(page.getByRole("button", { name: "Close create app" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(page.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Close create app" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(create).toBeFocused();
  await openApp(page);
  await navigate(page, "Menu Studio");
  await expect(page.getByRole("heading", { name: "Menu Studio", exact: true })).toBeFocused();
  const node = page.getByRole("tab", { name: "Node", exact: true });
  const settings = page.getByRole("tab", { name: "Shared settings" });
  await node.focus();
  await page.keyboard.press("ArrowRight");
  await expect(settings).toBeFocused();
  await expect(settings).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Home");
  await expect(node).toBeFocused();
  const picker = page.getByLabel("Selected node", { exact: true });
  await picker.focus();
  await expect(picker).toBeFocused();
  // Native popup navigation is not exposed by headless Chromium on macOS.
  await page.keyboard.press("d");
  await page.keyboard.press("Tab");
  await expect(picker).toHaveValue("done");
  await expect(page.locator(".editor-panel .technical-details > summary")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("textbox", { name: "Friendly name", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("textbox", { name: "Title", exact: true })).toBeFocused();
  await picker.focus();
  await page.keyboard.press("e");
  await page.keyboard.press("Tab");
  await expect(picker).toHaveValue("entry");
  await expect(page.getByRole("button", { name: "Show all menus", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => page.locator(".react-flow__node").evaluateAll(elements => elements.every(element => {
    const bounds = element.getBoundingClientRect(), viewport = element.closest(".graph-viewport")!.getBoundingClientRect();
    return bounds.left >= viewport.left - 1 && bounds.right <= viewport.right + 1
      && bounds.top >= viewport.top - 1 && bounds.bottom <= viewport.bottom + 1;
  }))).toBe(true);
  await page.locator('.react-flow__node[data-id="done"]').focus();
  await page.keyboard.press("Enter");
  await expect(picker).toHaveValue("done");
  await page.getByRole("button", { name: /fit view/i }).click();
  await page.locator('.react-flow__node[data-id="entry"]').click();
  await expect(picker).toHaveValue("entry");
});

test("mobile navigation is modal, dismissible and restores focus", async ({ page }) => {
  test.skip(test.info().project.name !== "mobile", "Mobile-only drawer");
  await login(page);
  await openApp(page);
  const opener = page.locator('button[aria-label="Open navigation"]');
  await expect(page.getByRole("navigation", { name: "Main navigation" })).toBeHidden();
  await opener.click();
  const drawer = page.getByRole("dialog", { name: "Workspace navigation" });
  await expect(drawer).toBeVisible();
  await expect(opener).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("button", { name: "Close navigation", exact: true })).toBeFocused();
  await audit(page, "mobile-drawer");
  await page.keyboard.press("Shift+Tab");
  await expect(drawer.getByRole("button", { name: "App settings", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Close navigation", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(opener).toBeFocused();
  await expect(opener).toHaveAttribute("aria-expanded", "false");
});

test("validation errors have associated accessible descriptions", async ({ page }) => {
  await login(page);
  await openApp(page);
  await navigate(page, "Connections");
  const editor = page.getByLabel("Fetch balance body JSON", { exact: true });
  await editor.fill("{");
  await expect(editor).toHaveAttribute("aria-invalid", "true");
  const help = await editor.getAttribute("aria-describedby");
  expect(help).toBeTruthy();
  const message = page.locator(`[id="${help}"]`);
  await expect(message).toHaveAttribute("role", "alert");
  await expect(message).toContainText("JSON");
  await audit(page, "invalid-json");
  await editor.fill("{}");
  await expect(editor).toHaveAttribute("aria-invalid", "false");
});

test("content reflows at 320 CSS pixels without page-level horizontal scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await login(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await openApp(page);
  for (const name of ["Overview", "Menu Studio", "AI Assistant", "Connections", "Delivery / Outbox", "Versions / Audit", "App settings"]) {
    await navigate(page, name);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), name).toBe(true);
  }
});

test("reduced motion is respected", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await login(page);
  const animation = await page.evaluate(() => {
    const indicator = document.createElement("span");
    indicator.className = "spin";
    document.body.append(indicator);
    const value = getComputedStyle(indicator).animationName;
    indicator.remove();
    return value;
  });
  expect(animation).toBe("none");
});

test("readable text scales to 200% without clipping controls or overflowing pages", async ({ page }) => {
  await mockApi(page);
  await page.goto("/login");
  const token = page.getByLabel("Customer-service bearer token");
  const normalSize = await token.evaluate(element => parseFloat(getComputedStyle(element).fontSize));
  expect(normalSize).toBeGreaterThanOrEqual(16);
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
  expect(await token.evaluate(element => parseFloat(getComputedStyle(element).fontSize))).toBeGreaterThanOrEqual(normalSize * 2);
  const verifyLayout = async (screen: string) => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), screen).toBe(true);
    const clipped = await page.locator("main button, main summary, #workspace-navigation button, .topbar button").evaluateAll(elements => elements.filter(element =>
      element.getClientRects().length && !element.closest('[inert], [aria-hidden="true"], .table-scroll') &&
      element.scrollWidth > element.clientWidth + 1,
    ).map(element => element.getAttribute("aria-label") || element.textContent?.trim()));
    expect(clipped, screen).toEqual([]);
  };
  await verifyLayout("login");
  await token.fill("a11y-test-token");
  await page.getByRole("button", { name: "Connect workspace" }).click();
  await expect(page.getByRole("heading", { name: "My apps", exact: true })).toBeVisible();
  await verifyLayout("catalogue");
  await page.getByRole("button", { name: "Create app", exact: true }).click();
  await verifyLayout("create-dialog");
  await page.getByRole("button", { name: "Close create app" }).click();
  await openApp(page);
  for (const name of ["Overview", "Menu Studio", "AI Assistant", "Connections", "Delivery / Outbox", "Versions / Audit", "App settings"]) {
    await navigate(page, name);
    await verifyLayout(name);
  }
});

test("user text spacing preserves readable controls and responsive layout", async ({ page }) => {
  await login(page);
  await page.addStyleTag({ content: `
    * { line-height: 1.5 !important; letter-spacing: .12em !important; word-spacing: .16em !important; }
    p { margin-bottom: 2em !important; }
  ` });
  await openApp(page);
  for (const name of ["Overview", "Menu Studio", "AI Assistant", "Connections", "App settings"]) {
    await navigate(page, name);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), name).toBe(true);
    const smallControls = await page.locator('input:not([type="checkbox"]), select, textarea').evaluateAll(elements =>
      elements.filter(element => element.getClientRects().length && !element.closest('[inert], [aria-hidden="true"]') &&
        parseFloat(getComputedStyle(element).fontSize) < 16,
      ).map(element => element.getAttribute("aria-label") || element.tagName),
    );
    expect(smallControls, name).toEqual([]);
  }
});

test("translated interface text declares its language without mislabelling English content", async ({ page }) => {
  await login(page);
  await openApp(page);
  await chooseLanguage(page, "fr");
  await expect(page.locator("html")).toHaveAttribute("lang", "fr");
  await expect(page.getByRole("heading", { name: "Vue d’ensemble", exact: true })).toHaveAttribute("lang", "fr");
  await navigate(page, "Studio de menus");
  await audit(page, "french-interface");
});

test("forced-colors mode retains usable workspace controls", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active" });
  await login(page);
  await openApp(page);
  await navigate(page, "Menu Studio");
  await page.getByRole("tab", { name: "Node", exact: true }).focus();
  await expect(page.getByRole("tab", { name: "Node", exact: true })).toBeFocused();
  await audit(page, "forced-colors");
});

test("simulator unsupported and ended states remain accessible", async ({ page }) => {
  await login(page);
  await openApp(page);
  await navigate(page, "Menu Studio");
  const send = page.getByRole("button", { name: "Send USSD input" });
  const input = page.getByLabel("USSD input", { exact: true });
  await send.click();
  await input.fill("9");
  await send.click();
  await expect(page.getByRole("region", { name: "Simulated USSD response" })).toContainText("Unsupported local navigation");
  await audit(page, "unsupported-simulator");
  await page.getByRole("button", { name: "Reset simulator" }).click();
  await send.click();
  await input.fill("1");
  await send.click();
  await expect(input).toBeDisabled();
  await audit(page, "ended-simulator");
});

test("jump palette opens from the top bar and Ctrl+K, filters by keyboard and returns focus", async ({ page }) => {
  await login(page);
  await openApp(page);
  const trigger = page.getByRole("banner").getByRole("button", { name: /^Search/ });
  await trigger.click();
  const palette = page.getByRole("dialog", { name: "Jump to" });
  const search = palette.getByRole("combobox", { name: "Jump to an app, page or menu step" });
  await expect(search).toBeFocused();
  await audit(page, "jump-palette");
  await page.keyboard.type("deliv");
  await expect(palette.getByRole("option")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(palette).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Delivery / Outbox", exact: true })).toBeVisible();
  await page.keyboard.press("Control+K");
  await expect(search).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(palette).toHaveCount(0);
});
