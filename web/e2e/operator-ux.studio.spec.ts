import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("operator records stay readable, scoped and keyboard accessible across languages and narrow screens", async ({
  page,
  context,
}, info) => {
  const token = process.env.SERVINEXA_STUDIO_OPERATOR_TOKEN;
  if (!token?.startsWith("fixture-studio-operator-"))
    throw new Error("Owned synthetic operator fixture required");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/admin?local_auth=manual");
  await page
    .getByLabel("Development operator token", { exact: true })
    .fill(token);
  const main = page.getByRole("main");
  await expect(page.getByRole("banner")).toContainText("Administration");
  await expect(
    main.getByRole("navigation", { name: "Operator navigation" }),
  ).toHaveCount(0);
  const skip = page.getByRole("link", { name: "Skip to main content" });
  await skip.focus();
  await page.keyboard.press("Enter");
  await expect(main).toBeFocused();
  await page
    .getByRole("button", { name: "Connect operator portal", exact: true })
    .click();
  const queue = page.getByRole("table");
  await expect(queue).toBeVisible();
  await expect(queue).toHaveAccessibleName("Customer verification queue");
  const row = queue.locator("tbody tr").first();
  const name = await row.locator("strong").innerText();
  const details = row.locator("details");
  await expect(details).not.toHaveAttribute("open");
  await details.locator("summary").focus();
  await page.keyboard.press("Enter");
  await expect(details).toHaveAttribute("open", "");
  const id = await details.locator("code").innerText();
  await details.getByRole("button", { name: /Copy Customer ID/ }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe(id);
  await page.getByRole("button", { name: "Dismiss notification" }).click();
  await expect(page.getByText("ID copied.", { exact: true })).toHaveCount(0);
  await page
    .getByRole("button", { name: "Français — Passer l’interface en français" })
    .click();
  await expect(page.locator("html")).toHaveAttribute("lang", "fr");
  await expect(row.locator("strong")).toHaveText(name);
  await expect(details.locator("code")).toHaveText(id);
  await expect(
    queue.getByRole("columnheader", { name: "Client", exact: true }),
  ).toHaveCount(1);
  await page.screenshot({
    path: info.outputPath("operator-queue.png"),
    fullPage: true,
  });
  const audit = await new AxeBuilder({ page })
    .exclude("i[data-tabster-dummy]")
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa", "best-practice"])
    .analyze();
  expect(audit.violations).toEqual([]);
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
    page.getByRole("banner").getByText("servinexa", { exact: true }),
  ).toBeVisible();
  await expect(row.locator("strong")).toBeVisible();
});
