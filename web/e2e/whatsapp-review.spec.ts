import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { controlApiRoute } from "./control-paths";

for (const language of ["en", "fr"] as const) {
  test(`operator Meta review confirmations, safe rejection diagnostics/replay, unknown fencing and accessible reflow (${language})`, async ({
    page,
  }, info) => {
    const text = (en: string, fr: string) => (language === "fr" ? fr : en);
    await page.addInitScript(
      (value) => localStorage.setItem("servinexa-language", value),
      language,
    );
    const token = "svx_session_" + "f".repeat(43),
      expires = Math.floor(Date.now() / 1000) + 3600;
    let prepared = 0,
      sends = 0,
      statusReads = 0;
    let outcome: "accepted" | "rejected" | "unknown" | null = null;
    const secretSentinel = "synthetic-server-token-never-in-browser";
    const providerSentinel = "synthetic-provider-error-never-display";
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      return url.hostname === "127.0.0.1"
        ? route.continue()
        : route.abort("blockedbyclient");
    });
    await page.route(controlApiRoute(), (route) => {
      const request = route.request(),
        path = new URL(request.url()).pathname;
      const reply = (json: unknown) => route.fulfill({ json });
      if (path.endsWith("/auth/config"))
        return reply({
          configured: true,
          development: false,
          provider: "google",
          session_restore: true,
        });
      if (path.endsWith("/auth/session")) {
        expect(request.postDataJSON()).toEqual({ portal: "operator" });
        return reply({ token, expires_at: expires });
      }
      expect(request.headers().authorization).toBe("Bearer " + token);
      if (path.endsWith("/platform/me"))
        return reply({
          role: "operator",
          actor_id: "operator.synthetic",
          session_expires_at: expires,
        });
      if (path.endsWith("/platform/tenants"))
        return reply({ items: [], total: 0 });
      if (path.endsWith("/operator/whatsapp-review")) {
        statusReads++;
        return reply({
          configured: true,
          template: "review_fixture",
          language: "fr",
          masked_recipient: "••••••99",
          outcome,
        });
      }
      if (path.endsWith("/operator/whatsapp-review/confirmations")) {
        expect(request.postDataJSON()).toEqual({});
        prepared++;
        return reply({
          challenge: `00000000-0000-4000-8000-${String(prepared).padStart(12, "0")}`,
          expires_at: expires,
        });
      }
      if (path.endsWith("/operator/whatsapp-review/send")) {
        expect(request.postDataJSON()).toEqual({
          challenge: `00000000-0000-4000-8000-${String(prepared).padStart(12, "0")}`,
          confirmed: true,
        });
        sends++;
        outcome =
          sends === 1 ? "accepted" : sends === 2 ? "rejected" : "unknown";
        if (outcome === "rejected")
          return reply({
            outcome,
            diagnostic: {
              code: 190,
              message: providerSentinel,
              access_token: secretSentinel,
              phone_number: "12025550199",
            },
            error: { message: providerSentinel, error_subcode: 463 },
          });
        return reply({ outcome });
      }
      return route.abort("blockedbyclient");
    });
    await page.goto("/admin");
    await page
      .getByRole("navigation", {
        name: text("Administration sections", "Sections d’administration"),
      })
      .getByRole("button", {
        name: text("WhatsApp review", "Examen WhatsApp"),
        exact: true,
      })
      .click();
    const heading = page.getByRole("heading", {
      name: text(
        "WhatsApp App Review test",
        "Test WhatsApp pour l’examen Meta",
      ),
    });
    await expect(heading).toBeFocused();
    await expect(
      page.getByText("review_fixture", { exact: true }),
    ).toBeVisible();
    const send = page.getByRole("button", {
      name: text("Send test message", "Envoyer un message de test"),
      exact: true,
    });
    await send.click();
    await expect(page.getByRole("dialog")).toBeVisible();
    expect(sends).toBe(0);
    const confirm = page.getByRole("button", {
      name: text("Confirm and send once", "Confirmer et envoyer une fois"),
    });
    await expect(confirm).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).not.toBeVisible();
    await expect(send).toBeFocused();
    await send.press("Enter");
    await expect(page.getByRole("dialog")).toBeVisible();
    for (let index = 0; index < 4; index++) {
      await page.keyboard.press("Tab");
      await expect
        .poll(() =>
          page
            .getByRole("dialog")
            .evaluate((dialog) => dialog.contains(document.activeElement)),
        )
        .toBe(true);
    }
    await page.getByRole("dialog").evaluate(async (dialog) => {
      await Promise.all(
        dialog
          .getAnimations({ subtree: true })
          .filter(
            (animation) =>
              animation.effect?.getComputedTiming().iterations !== Infinity,
          )
          .map((animation) => animation.finished.catch(() => {})),
      );
    });
    const dialogAxe = await new AxeBuilder({ page }).analyze();
    expect(dialogAxe.violations).toEqual([]);
    await confirm.click();
    await expect(
      page
        .getByRole("status")
        .filter({ hasText: text("Meta accepted", "Meta a accepté") }),
    ).toBeVisible();
    expect(sends).toBe(1);
    await send.click();
    await confirm.click();
    const diagnostic = page.getByText(
      text("Meta error code 190.", "Code d’erreur Meta 190."),
      { exact: false },
    );
    await expect(diagnostic).toBeVisible();
    await expect(diagnostic).toContainText(
      text(
        "Meta reported an access-token authentication problem; this code alone does not establish the cause.",
        "Meta a signalé un problème d’authentification du jeton d’accès ; ce code seul ne permet pas d’en établir la cause.",
      ),
    );
    for (const hidden of [
      secretSentinel,
      providerSentinel,
      "12025550199",
      "463",
    ])
      expect(await page.locator("body").innerText()).not.toContain(hidden);
    await page.evaluate(async () => {
      await Promise.all(
        document
          .getAnimations()
          .filter(
            (animation) =>
              animation.effect?.getComputedTiming().iterations !== Infinity,
          )
          .map((animation) => animation.finished.catch(() => {})),
      );
    });
    expect(
      (
        await new AxeBuilder({ page })
          .exclude("i[data-tabster-dummy]")
          .analyze()
      ).violations,
    ).toEqual([]);
    await page
      .getByRole("button", {
        name: text(
          "Refresh status (does not send)",
          "Actualiser l’état (sans envoi)",
        ),
      })
      .click();
    await expect.poll(() => statusReads).toBe(2);
    await expect(diagnostic).toHaveCount(0);
    await expect(
      page.getByRole("status").filter({
        hasText: text(
          "Meta rejected the request.",
          "Meta a refusé la demande.",
        ),
      }),
    ).toBeVisible();
    expect(sends).toBe(2);
    await send.click();
    await confirm.click();
    await expect(
      page
        .getByRole("status")
        .filter({ hasText: text("Unknown outcome", "Résultat inconnu") }),
    ).toBeVisible();
    await expect(send).toBeDisabled();
    await page
      .getByRole("button", {
        name: text(
          "Refresh status (does not send)",
          "Actualiser l’état (sans envoi)",
        ),
      })
      .click();
    await expect(send).toBeDisabled();
    expect(sends).toBe(3);
    expect(prepared).toBe(4);
    expect(await page.locator("body").innerText()).not.toContain(
      secretSentinel,
    );
    expect(await page.locator("body").innerText()).not.toContain("12025550199");
    expect(await page.locator("body").innerText()).not.toContain(
      providerSentinel,
    );
    // Fluent/Tabster's hidden focus sentinels are audited by keyboard checks above.
    expect(
      (
        await new AxeBuilder({ page })
          .exclude("i[data-tabster-dummy]")
          .analyze()
      ).violations,
    ).toEqual([]);
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      )
      .toBe(true);
    await page.emulateMedia({ forcedColors: "active" });
    await expect(send).toBeVisible();
    await page.screenshot({
      path: info.outputPath("whatsapp-review-synthetic.png"),
      fullPage: true,
    });
  });
}
