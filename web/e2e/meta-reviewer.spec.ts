import AxeBuilder from "@axe-core/playwright";
import { randomBytes } from "node:crypto";
import { expect, test } from "@playwright/test";
import { controlApiRoute } from "./control-paths";

for (const language of ["en", "fr"] as const) {
  test(`dedicated reviewer login, confirmation, logout and accessible reflow (${language})`, async ({
    page,
  }) => {
    const text = (en: string, fr: string) => (language === "fr" ? fr : en);
    const password = randomBytes(32).toString("hex");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(
      (value) => localStorage.setItem("servinexa-language", value),
      language,
    );
    let logged = false,
      sends = 0,
      outcome: "accepted" | "unknown" | null = null;
    await page.route("**/*", (route) =>
      new URL(route.request().url()).hostname === "127.0.0.1"
        ? route.continue()
        : route.abort("blockedbyclient"),
    );
    await page.route(controlApiRoute(), (route) => {
      const request = route.request(),
        path = new URL(request.url()).pathname;
      expect(path).toContain("/meta-review");
      expect(request.headers().authorization).toBeUndefined();
      const reply = (json: unknown) => route.fulfill({ json });
      if (path.endsWith("/login")) {
        expect(Object.keys(request.postDataJSON()).sort()).toEqual([
          "password",
          "username",
        ]);
        logged = true;
        return reply({ authenticated: true });
      }
      if (path.endsWith("/logout")) {
        logged = false;
        return reply({ authenticated: false });
      }
      if (!logged)
        return route.fulfill({
          status: 401,
          json: { error: "META_REVIEW_LOGIN_REQUIRED" },
        });
      if (path.endsWith("/session"))
        return reply({
          authenticated: true,
          sandbox: {
            label: "Synthetic Meta review sandbox",
            descriptor: {
              synthetic: true,
              read_only: true,
              record: "review-sample-001",
            },
          },
        });
      if (path.endsWith("/confirmations")) {
        expect(request.postDataJSON()).toEqual({});
        return reply({
          challenge: "00000000-0000-4000-8000-000000000001",
          expires_at: 500,
        });
      }
      if (path.endsWith("/send")) {
        expect(request.postDataJSON()).toEqual({
          challenge: "00000000-0000-4000-8000-000000000001",
          confirmed: true,
        });
        sends++;
        outcome = sends === 1 ? "accepted" : "unknown";
        return reply({ outcome });
      }
      return reply({
        configured: true,
        template: "review_fixture",
        language: "en_US",
        masked_recipient: "••••••99",
        outcome,
      });
    });
    await page.goto("/admin/meta-review");
    const username = page.getByRole("textbox", {
      name: text("Reviewer username", "Nom d’utilisateur de l’examinateur"),
    });
    await expect(username).toBeEnabled({ timeout: 30000 });
    await expect(username).toBeFocused();
    expect(
      (
        await new AxeBuilder({ page })
          .exclude("i[data-tabster-dummy]")
          .analyze()
      ).violations,
    ).toEqual([]);
    await username.fill("review_" + "a".repeat(32));
    await page
      .getByLabel(text("Reviewer password", "Mot de passe de l’examinateur"))
      .fill(password);
    await page
      .getByRole("button", {
        name: text(
          "Sign in to review sandbox",
          "Se connecter au bac à sable d’examen",
        ),
      })
      .click();
    await expect(
      page.getByText("review_fixture", { exact: true }),
    ).toBeVisible();
    const send = page.getByRole("button", {
      name: text("Send test message", "Envoyer un message de test"),
      exact: true,
    });
    await send.press("Enter");
    await expect(page.getByRole("dialog")).toBeVisible();
    expect(sends).toBe(0);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).not.toBeVisible();
    await expect(send).toBeFocused();
    await send.press("Enter");
    const confirm = page.getByRole("button", {
      name: text("Confirm and send once", "Confirmer et envoyer une fois"),
    });
    await confirm.click();
    await expect(
      page
        .getByRole("status")
        .filter({ hasText: text("Meta accepted", "Meta a accepté") }),
    ).toBeVisible();
    expect(sends).toBe(1);
    await send.click();
    await confirm.click();
    await expect(
      page
        .getByRole("status")
        .filter({ hasText: text("Unknown outcome", "Résultat inconnu") }),
    ).toBeVisible();
    await expect(page.getByRole("dialog")).not.toBeVisible();
    await expect(send).toBeDisabled();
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
    expect(await page.locator("body").innerText()).not.toContain(password);
    expect(await page.locator("body").innerText()).not.toContain("12025550199");
    await page
      .getByRole("button", {
        name: text(
          "Sign out of review sandbox",
          "Se déconnecter du bac à sable d’examen",
        ),
      })
      .click();
    await expect(username).toHaveValue("");
    await expect(
      page.getByLabel(
        text("Reviewer password", "Mot de passe de l’examinateur"),
      ),
    ).toHaveValue("");
    await expect(
      page.getByText("review_fixture", { exact: true }),
    ).not.toBeVisible();
    await expect(username).toBeFocused();
    expect(sends).toBe(2);
  });
}
