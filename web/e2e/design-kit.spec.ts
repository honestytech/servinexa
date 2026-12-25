import { expect, test } from "@playwright/test";

test("Nexus lockups follow the selected theme and preserve readable brand links", async ({
  page,
}) => {
  await page.goto("/");
  const brands = page.getByRole("link", { name: "Servinexa homepage" });
  await expect(brands).toHaveCount(2);
  // The header lockup follows the theme; the footer is dark navy in both
  // themes (approved canvas), so it always shows the dark-background lockup.
  const [header, footer] = await brands.all();
  for (const [brand, src] of [
    [header!, "/brand/servinexa-logo.svg"],
    [footer!, "/brand/servinexa-logo-dark.svg"],
  ] as const) {
    await brand.scrollIntoViewIfNeeded();
    const logo = brand.locator(`img[src="${src}"]`);
    await expect(logo).toBeVisible();
    await expect
      .poll(() =>
        logo.evaluate(
          (image) =>
            image instanceof HTMLImageElement &&
            image.complete &&
            image.naturalWidth > 0,
        ),
      )
      .toBe(true);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  const open = page.getByRole("button", {
    name: "Open navigation",
    exact: true,
  });
  if (await open.isVisible()) await open.click();
  await page.getByRole("button", { name: "Dark theme", exact: true }).click();
  const close = page.getByRole("button", {
    name: "Close navigation",
    exact: true,
  });
  if (await close.isVisible()) await close.click();
  for (const brand of await brands.all()) {
    await expect(
      brand.locator('img[src="/brand/servinexa-logo.svg"]'),
    ).toBeHidden();
    await expect(
      brand.locator('img[src="/brand/servinexa-logo-dark.svg"]'),
    ).toBeVisible();
  }
  await page.reload();
  await expect(
    brands.first().locator('img[src="/brand/servinexa-logo-dark.svg"]'),
  ).toBeVisible();
  await page.setViewportSize({ width: 320, height: 900 });
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
  await page.emulateMedia({ forcedColors: "active" });
  await expect(
    brands.first().getByText("servinexa", { exact: true }),
  ).toBeVisible();
  await expect(brands.first()).toHaveAttribute("href", "/");
});
