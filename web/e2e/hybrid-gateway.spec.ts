import { expect, test } from "@playwright/test";

for (const locale of ["en", "fr"] as const) {
  test(`${locale} public peer confirms, verifies and executes in the customer Runtime`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    const publicResponses: Promise<string>[] = [];
    page.on("response", response => {
      if (response.url().endsWith("/operation"))
        publicResponses.push(response.text());
    });
    await page.goto("/");
    await page.getByRole("button", { name: locale === "fr" ? "Français" : "English", exact: true }).click();
    await expect(page.getByRole("heading", { name: locale === "fr" ? "Conversation client" : "Customer WebChat", exact: true })).toBeVisible();
    await page.getByRole("button", { name: locale === "fr" ? "Démarrer la conversation" : "Start conversation", exact: true }).click();
    await expect(page.locator("#controls button").first()).toBeEnabled();
    await page.locator("#controls button").first().click();
    await page.getByRole("button", { name: locale === "fr" ? "Confirmer l’action" : "Confirm action", exact: true }).click();
    const phone = "+447700900" + (test.info().project.name === "mobile" ? "23" : "22") + (locale === "fr" ? "1" : "0");
    await page.getByLabel(locale === "fr" ? "Votre numéro de téléphone" : "Your phone number", { exact: true }).fill(phone);
    await page.getByRole("button", { name: locale === "fr" ? "Envoyer le code de vérification" : "Send verification code", exact: true }).click();
    const code = page.getByLabel(locale === "fr" ? "Code de vérification" : "Verification code", { exact: true });
    await code.fill("000000");
    await page.getByRole("button", { name: locale === "fr" ? "Vérifier le code" : "Verify code", exact: true }).click();
    await expect(page.getByRole("status")).toContainText(locale === "fr" ? "n’a pas été acceptée" : "was not accepted");
    await code.fill("123456");
    await page.getByRole("button", { name: locale === "fr" ? "Vérifier le code" : "Verify code", exact: true }).click();
    const execute = page.getByRole("button", { name: locale === "fr" ? "Exécuter l’action vérifiée" : "Execute verified action", exact: true });
    const refresh = page.getByRole("button", { name: locale === "fr" ? "Actualiser l’état" : "Refresh status", exact: true });
    await expect(execute).toBeVisible();
    await page.route("**/operation", route => route.fulfill({
      status: 503, contentType: "application/json",
      body: JSON.stringify({ error: "OWNED_TRANSIENT", sequence: route.request().postDataJSON().sequence - 1 }),
    }), { times: 1 });
    await refresh.click();
    await expect(page.getByRole("status")).toContainText(locale === "fr" ? "a été refusée" : "was refused");
    await expect(execute).toBeHidden();
    await refresh.click();
    await execute.click();
    await expect(page.locator("#controls")).toContainText("owned-business-action");
    await refresh.click();
    await expect(refresh).toBeEnabled();
    await expect(page.locator("#controls")).toContainText("owned-business-action");
    await expect(page.locator("body")).not.toContainText("private-session-secret");
    expect((await Promise.all(publicResponses)).join("\n")).not.toMatch(/sessionSecret|inputDigest|runtimePid|machineKeyFile|localConfigurationFile/);
    const cookies = await page.context().cookies();
    expect(cookies.find(cookie => cookie.name === "__Host-svxpeer")).toMatchObject({
      secure: true, httpOnly: true, sameSite: "Strict",
    });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: test.info().outputPath(`gateway-${locale}-${test.info().project.name}.png`), fullPage: true });
    expect(errors).toEqual([]);
  });
}
