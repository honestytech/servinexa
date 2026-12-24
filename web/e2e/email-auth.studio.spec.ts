import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { controlApiRoute } from "./control-paths";
import { signOut } from "./account-menu";

for (const language of ["en", "fr"] as const) {
  test(`email code and Google sign-in are accessible in ${language}`, async ({
    page,
  }, info) => {
    const french = language === "fr";
    const l = (english: string, frenchText: string) =>
      french ? frenchText : english;
    await page.addInitScript((value) => {
      localStorage.setItem("servinexa-language", value);
    }, language);
    const token = "svx_email_session_" + "e".repeat(43);
    const challenge = "c".repeat(43);
    const codes: unknown[] = [];
    let signedIn = false;
    const expires = Math.floor(Date.now() / 1000) + 3600;
    await page.route(controlApiRoute(), async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      const fulfill = (body: unknown, status = 200) =>
        route.fulfill({ status, json: body });
      if (path.endsWith("/auth/config"))
        return fulfill({
          configured: true,
          development: false,
          provider: "google",
          signup_enabled: true,
          email_code: { configured: true, code_length: 8 },
          session_restore: true,
        });
      if (path.endsWith("/auth/session")) {
        expect(request.postDataJSON()).toEqual({ portal: "customer" });
        return signedIn
          ? fulfill({ token, expires_at: expires })
          : fulfill({ error: "AUTH_REQUIRED" }, 401);
      }
      if (path.endsWith("/auth/email/start")) {
        expect(request.postDataJSON()).toEqual({
          email: "developer@example.test",
          intent: "login",
          language,
        });
        return fulfill(
          {
            challenge_id: challenge,
            expires_in: 600,
            retry_after: 60,
          },
          202,
        );
      }
      if (path.endsWith("/auth/email/verify")) {
        codes.push(request.postDataJSON());
        signedIn = true;
        return fulfill({ token });
      }
      expect(request.headers().authorization).toBe("Bearer " + token);
      if (path.endsWith("/platform/me"))
        return fulfill({
          role: "admin",
          actor_id: "member.synthetic-email",
          tenant_id: "synthetic-email",
          session_expires_at: expires,
        });
      if (path.endsWith("/platform/onboarding"))
        return fulfill({ profile: { name: "Synthetic email workspace" } });
      if (path.endsWith("/studio/apps"))
        return fulfill({ items: [], total: 0, limit: 50, offset: 0 });
      if (path.endsWith("/auth/logout")) {
        signedIn = false;
        return fulfill({ signed_out: true });
      }
      return route.abort("blockedbyclient");
    });
    await page.goto("/login");
    await expect(page.locator("html")).toHaveAttribute("lang", language);
    const google = page.getByRole("button", {
      name: l("Sign in with Google", "Se connecter avec Google"),
      exact: true,
    });
    await expect(google).toBeVisible();
    await expect
      .poll(() =>
        google
          .locator("img")
          .evaluate((image) => (image as HTMLImageElement).naturalWidth),
      )
      .toBe(80);
    await page
      .getByRole("button", {
        name: l("Continue with email", "Continuer avec une adresse e-mail"),
        exact: true,
      })
      .click();
    await page
      .getByRole("textbox", {
        name: l("Email address", "Adresse e-mail"),
        exact: true,
      })
      .fill("Developer@Example.test");
    await page
      .getByRole("button", {
        name: l("Send verification code", "Envoyer le code de vérification"),
        exact: true,
      })
      .click();
    const code = page.getByRole("textbox", {
      name: l("Verification code", "Code de vérification"),
      exact: true,
    });
    await expect(code).toBeFocused();
    await expect(code).toHaveAttribute("autocomplete", "one-time-code");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.screenshot({
      path: info.outputPath(`email-code-${language}.png`),
      fullPage: true,
    });
    await code.fill("00123456");
    await code.press("Enter");
    await expect(
      page.getByRole("button", {
        name: l("Sign out", "Déconnexion"),
        exact: true,
        includeHidden: true,
      }),
    ).toBeAttached();
    expect(codes).toEqual([{ challenge_id: challenge, code: "00123456" }]);
    await page.reload();
    await expect(
      page.getByRole("button", {
        name: l("Sign out", "Déconnexion"),
        exact: true,
        includeHidden: true,
      }),
    ).toBeAttached();
    await expect(google).not.toBeVisible();
    expect(codes).toHaveLength(1);
    expect(
      await page.evaluate(
        (credential) =>
          [
            ...Object.values(localStorage),
            ...Object.values(sessionStorage),
          ].some((value) => value.includes(credential)),
        token,
      ),
    ).toBe(false);
    await signOut(page, l("Sign out", "Déconnexion"));
    await expect(google).toBeVisible();
    await page.reload();
    await expect(google).toBeVisible();
    await expect(
      page.getByRole("button", {
        name: l("Sign out", "Déconnexion"),
        exact: true,
      }),
    ).not.toBeVisible();
  });
}
