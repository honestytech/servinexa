import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { controlApiPathname } from "./control-paths";

test("privacy is public, refresh-safe, bilingual and readable with a stable deletion anchor", async ({
  page,
}) => {
  const privateRequests: string[] = [];
  page.on("request", (request) => {
    if (controlApiPathname(new URL(request.url()).pathname) !== undefined)
      privateRequests.push(request.url());
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const response = await page.goto("/privacy");
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Privacy Policy",
  );
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    "https://www.servinexa.com/privacy",
  );
  await expect(page.getByText(/not ready for Meta App Review/)).toHaveCount(0);
  await expect(page.locator("main time")).toHaveAttribute(
    "datetime",
    /^\d{4}-\d{2}-\d{2}$/,
  );
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
    "content",
    "index, follow",
  );
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Privacy Policy",
  );
  await page.goto("/");
  await page
    .getByRole("contentinfo")
    .getByRole("link", { name: "Privacy Policy", exact: true })
    .click();
  await expect(page).toHaveURL(/\/privacy$/);
  await page
    .getByRole("navigation", { name: "Privacy policy contents" })
    .getByRole("link", { name: "7. Data Deletion Instructions", exact: true })
    .click();
  await expect(page).toHaveURL(/\/privacy#data-deletion$/);
  await expect(page.locator("#data-deletion h2")).toBeInViewport();
  await page.reload();
  await expect(page.locator("#data-deletion h2")).toBeInViewport();
  for (const language of ["en", "fr"]) {
    await page.evaluate(() => window.scrollTo(0, 0));
    const menu = page.getByRole("button", {
      name: "Open navigation",
      exact: true,
    });
    if (language === "fr") {
      if (await menu.isVisible()) await menu.click();
      await page
        .getByRole("button", {
          name: "Français — Passer l’interface en français",
        })
        .click();
      const close = page.getByRole("button", {
        name: "Fermer la navigation",
        exact: true,
      });
      if (await close.isVisible()) await close.click();
    }
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      language === "en" ? "Privacy Policy" : "Politique de confidentialité",
    );
    await expect(page.locator("main section")).toHaveCount(9);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    ).toBe(true);
    for (const dark of [false, true]) {
      const open = page.getByRole("button", {
        name: language === "en" ? "Open navigation" : "Ouvrir la navigation",
        exact: true,
      });
      if (await open.isVisible()) await open.click();
      const theme = page.getByRole("button", {
        name: language === "en" ? "Dark theme" : "Thème sombre",
        exact: true,
      });
      if ((await theme.getAttribute("aria-pressed")) !== String(dark))
        await theme.click();
      const close = page.getByRole("button", {
        name: language === "en" ? "Close navigation" : "Fermer la navigation",
        exact: true,
      });
      if (await close.isVisible()) await close.click();
      const result = await new AxeBuilder({ page })
        .withTags([
          "wcag2a",
          "wcag2aa",
          "wcag21aa",
          "wcag22aa",
          "best-practice",
        ])
        .analyze();
      expect(result.violations, `${language}, dark=${dark}`).toEqual([]);
    }
  }
  await page.goto("/privacy#data-deletion");
  await expect(page.locator("#data-deletion h2")).toHaveText(
    "7. Instructions de suppression des données",
  );
  await expect(page.locator("#data-deletion h2")).toBeInViewport();
  expect(privateRequests).toEqual([]);
});

test("the full policy and deletion section render without JavaScript", async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({
    javaScriptEnabled: false,
    baseURL,
  });
  try {
    const page = await context.newPage();
    const response = await page.goto("/privacy#data-deletion");
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Privacy Policy",
    );
    await expect(page.locator("main section")).toHaveCount(9);
    await expect(page.locator("#data-deletion h2")).toBeInViewport();
    await expect(
      page
        .getByRole("contentinfo")
        .getByRole("link", { name: "Privacy Policy" }),
    ).toHaveAttribute("href", "/privacy");
  } finally {
    await context.close();
  }
});
