import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

async function openGuide(page: Page) {
  const launcher = page.getByRole("button", {
    name: "Servinexa guide",
    exact: true,
  });
  await expect(async () => {
    await launcher.focus();
    await launcher.press("Enter");
    await expect(
      page.getByRole("dialog", { name: "Servinexa guide" }),
    ).toBeVisible();
  }).toPass({ timeout: 15000 });
  return page.getByRole("dialog", { name: "Servinexa guide" });
}

test("guided topics use approved links, follow the shared language and never call chat services", async ({
  page,
  baseURL,
}) => {
  const unexpected: string[] = [];
  await page.route("**/*", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (
      url.origin !== baseURL ||
      !["GET", "HEAD"].includes(request.method()) ||
      /^\/(?:backend|servinexa-api|public\/web-chat|control\/api)(?:\/|$)/.test(
        url.pathname,
      )
    ) {
      unexpected.push(request.url());
      return route.abort();
    }
    return route.continue();
  });
  await page.goto("/");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const dialog = await openGuide(page);
  await expect(
    dialog.getByRole("button", { name: "Explore Servinexa", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    dialog.getByRole("heading", { name: "Explore Servinexa" }),
  ).toBeFocused();
  await expect(
    dialog.getByRole("link", { name: "Explore the platform" }),
  ).toHaveAttribute("href", "/platform");
  await dialog.getByRole("button", { name: "Back to topics" }).click();
  await dialog.getByRole("button", { name: "Start free", exact: true }).click();
  await expect(
    dialog.getByRole("link", { name: "Create a Developer account" }),
  ).toHaveAttribute("href", "/signup");
  await dialog
    .getByRole("link", { name: "Create a Developer account" })
    .hover();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await dialog.getByRole("button", { name: "Back to topics" }).click();
  await dialog.getByRole("button", { name: "Plan a launch" }).click();
  await dialog
    .getByRole("button", { name: "Français — Passer l’interface en français" })
    .click();
  const french = page.getByRole("dialog", { name: "Guide Servinexa" });
  await expect(page.locator("html")).toHaveAttribute("lang", "fr");
  await expect(
    french.getByRole("heading", { name: "Préparer un lancement" }),
  ).toBeVisible();
  await expect(
    french.getByRole("link", { name: "Facturation et consommation" }),
  ).toHaveAttribute("href", "/pricing");
  await french.getByRole("button", { name: "Retour aux rubriques" }).click();
  await french
    .getByRole("button", { name: "Contacter l’équipe commerciale" })
    .click();
  const email = french.getByRole("link", {
    name: "Écrire à l’équipe commerciale",
  });
  await expect(email).toHaveAttribute(
    "href",
    /^mailto:sales@servinexa\.com\?subject=/,
  );
  await expect(french.locator("input,textarea,form")).toHaveCount(0);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await french.getByRole("button", { name: "Fermer le guide" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Guide Servinexa", exact: true }),
  ).toBeFocused();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  expect(unexpected).toEqual([]);
});

test("guide remains usable in dark theme and enlarged narrow layouts", async ({
  page,
}) => {
  test.setTimeout(120000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const menu = page.getByRole("button", {
    name: "Open navigation",
    exact: true,
  });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole("button", { name: "Dark theme", exact: true }).click();
  const closeMenu = page.getByRole("button", {
    name: "Close navigation",
    exact: true,
  });
  if (await closeMenu.isVisible()) await closeMenu.click();
  const dialog = await openGuide(page);
  await dialog.getByRole("button", { name: "Start free", exact: true }).click();
  await dialog
    .getByRole("link", { name: "Create a Developer account" })
    .hover();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await dialog.getByRole("button", { name: "Back to topics" }).click();
  await page.setViewportSize({ width: 320, height: 640 });
  await page.addStyleTag({
    content: `
    html { font-size: 200%; }
    * { letter-spacing: .12em !important; word-spacing: .16em !important; line-height: 1.5 !important; }
    p { margin-block-end: 2em !important; }
  `,
  });
  const bounds = await dialog.boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.y).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(321);
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(641);
  expect(
    await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
  ).toBe(true);
  for (const button of await dialog.getByRole("button").all()) {
    const box = await button.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
    expect(box!.width).toBeGreaterThanOrEqual(44);
  }
  const launcher = page.getByRole("button", {
    name: "Servinexa guide",
    exact: true,
  });
  const launcherBounds = await launcher.boundingBox();
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(launcherBounds!.y);
  await page.evaluate(() =>
    window.scrollTo(0, document.documentElement.scrollHeight),
  );
  const backToTop = page.getByRole("button", {
    name: "Back to top",
    exact: true,
  });
  await expect(backToTop).toBeVisible();
  const backBounds = await backToTop.boundingBox();
  expect(launcherBounds!.x + launcherBounds!.width).toBeLessThanOrEqual(
    backBounds!.x,
  );
  await dialog
    .getByRole("button", { name: "Français — Passer l’interface en français" })
    .click();
  const french = page.getByRole("dialog", { name: "Guide Servinexa" });
  expect(
    await french.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
  ).toBe(true);
  await french.getByRole("button", { name: "Préparer un lancement" }).click();
  await expect(
    french.getByRole("heading", { name: "Préparer un lancement" }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Guide Servinexa", exact: true }),
  ).toBeFocused();
});

test("guide is shared by public reference pages but not account or Studio pages", async ({
  page,
}) => {
  await page.route("**/servinexa-api/**", (route) => route.abort());
  for (const path of ["/privacy", "/credits", "/docs/menu-studio"]) {
    await page.goto(path);
    await expect(
      page.getByRole("button", { name: "Servinexa guide", exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  for (const path of ["/login", "/signup", "/studio"]) {
    await page.goto(path);
    await expect(
      page.getByRole("button", { name: "Servinexa guide", exact: true }),
    ).toHaveCount(0);
  }
});

test.describe("forced colors", () => {
  test.use({
    forcedColors: "active",
    colorScheme: "dark",
    reducedMotion: "reduce",
  });

  test("guide preserves its readable controls and keyboard exit", async ({
    page,
  }) => {
    await page.goto("/");
    const dialog = await openGuide(page);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await dialog
      .getByRole("button", { name: "Contact sales", exact: true })
      .click();
    await expect(
      dialog.getByRole("link", { name: "Email sales" }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Servinexa guide", exact: true }),
    ).toBeFocused();
  });
});
