import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { controlApiPathname } from "./control-paths";

async function openMobileNavigation(page: Page) {
  await page.waitForLoadState("load");
  const menu = page.getByRole("button", {
    name: /^(Open navigation|Ouvrir la navigation)$/,
  });
  if (await menu.isVisible()) await menu.click();
}
async function selectFrench(page: Page) {
  const french = page.getByRole("button", {
    name: "Français — Passer l’interface en français",
  });
  // Hard navigation can expose the switch before hydration.
  await expect(async () => {
    await french.click();
    await expect(french).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("html")).toHaveAttribute("lang", "fr");
  }).toPass({ timeout: 15000 });
}

test("rollout copy keeps workspace verification, provider consent and publication activation separate in EN and FR", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const unexpectedRequests: string[] = [];
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (
      url.hostname !== "127.0.0.1" ||
      /^\/(?:backend|servinexa-api|control\/api)(?:\/|$)/.test(url.pathname)
    ) {
      unexpectedRequests.push(route.request().url());
      return route.abort();
    }
    return route.continue();
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const language of ["en", "fr"] as const) {
    const french = language === "fr";
    await page.goto("/platform");
    if (french) {
      await openMobileNavigation(page);
      await selectFrench(page);
      const close = page.getByRole("button", {
        name: "Fermer la navigation",
        exact: true,
      });
      if (await close.isVisible()) await close.click();
    }
    const journey = page.locator("#journey");
    await expect(journey.getByRole("heading", { level: 3 })).toHaveText(
      french
        ? [
            "Créer votre service",
            "Tester dans le bac à sable",
            "Connecter vos systèmes",
            "Lancer avec Servinexa",
          ]
        : [
            "Build your service",
            "Test in Sandbox",
            "Connect your systems",
            "Launch with Servinexa",
          ],
    );
    await expect(journey).toContainText(
      french ? "version convenue du workflow" : "agreed workflow version",
    );
    for (const route of ["platform", "channels", "pricing", "faq", "privacy"]) {
      await page.goto(`/${route}`);
      await expect(page.locator("html")).toHaveAttribute("lang", language);
      if (route === "channels") {
        const whatsapp = page.getByRole("article", {
          name: "WhatsApp",
          exact: true,
        });
        await expect(whatsapp).toContainText(
          french ? "Préparation de la connexion" : "Connection planning",
        );
        await expect(whatsapp).toContainText(
          french
            ? "disponibilité en production sont confirmées"
            : "Production availability are confirmed",
        );
        await expect(whatsapp).toContainText(
          french ? "Meta Cloud API" : "Meta Cloud API",
        );
        await expect(whatsapp).not.toContainText(
          french ? "Déploiement limité approuvé" : "Limited approved rollout",
        );
      } else if (route === "pricing") {
        await expect(page.locator("#billing")).toContainText(
          french ? "qui le facture" : "who bills it",
        );
      } else if (route === "faq") {
        for (const summary of await page
          .locator("main details > summary")
          .all())
          await summary.click();
        await expect(page.locator("#provider-accounts")).toContainText(
          french
            ? "propriétaire de ses comptes fournisseurs"
            : "owns its provider accounts",
        );
        await expect(page.locator("#questions")).toContainText(
          french ? "publication exacte" : "that exact publication",
        );
        await expect(page.locator("#channel-availability")).toContainText(
          french
            ? "Les connexions WhatsApp utilisent Meta Cloud API"
            : "WhatsApp connections use Meta Cloud API",
        );
        await expect(page.locator("#channel-availability")).toContainText(
          french
            ? "disponibilité en production sont confirmées"
            : "Production availability confirmed",
        );
        await expect(page.locator("#questions")).toContainText(
          french
            ? "réutilisée pour les applications et canaux"
            : "reused across apps and channels",
        );
        await expect(page.locator("#questions")).toContainText(
          french ? "crédits IA commencent à zéro" : "AI credits start at zero",
        );
        await expect(
          page.getByRole("link", {
            name: french
              ? "Lire la politique de confidentialité"
              : "Read the Privacy Policy",
            exact: true,
          }),
        ).toHaveAttribute("href", "/privacy");
      } else if (route === "privacy") {
        await expect(page.locator("#our-role")).toContainText(
          french
            ? "politique commune à la plateforme"
            : "shared platform policy",
        );
        await expect(page.locator("#our-role")).toContainText(
          french ? "notice destinée à ses clients" : "customer-facing notice",
        );
        await page.locator('a[href="#data-deletion"]').click();
        await expect(page.locator("#data-deletion")).toBeInViewport();
      }
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
        `${route} ${language} horizontal overflow`,
      ).toBe(true);
      const results = await new AxeBuilder({ page })
        .withTags([
          "wcag2a",
          "wcag2aa",
          "wcag21aa",
          "wcag22aa",
          "best-practice",
        ])
        .analyze();
      expect(results.violations, `${route} ${language}`).toEqual([]);
      await page.addStyleTag({
        content:
          "html { font-size: 200%; } main * { line-height: 1.5 !important; letter-spacing: .12em !important; word-spacing: .16em !important; } main p { margin-bottom: 2em !important; }",
      });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
        `${route} ${language} enlarged text and spacing overflow`,
      ).toBe(true);
    }
  }
  expect(unexpectedRequests).toEqual([]);
  expect(errors).toEqual([]);
});

test("public Studio guide is bilingual, linked and usable without signing in", async ({
  page,
}) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const privateRequests: string[] = [];
  page.on("request", (request) => {
    if (controlApiPathname(new URL(request.url()).pathname) !== undefined)
      privateRequests.push(request.url());
  });
  await page.goto("/");
  await page
    .getByRole("contentinfo", { name: "Site footer" })
    .getByRole("link", { name: "Studio guide", exact: true })
    .click();
  await expect(page).toHaveURL(/\/docs\/menu-studio$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Menu Studio guide",
  );
  await expect(page.locator("main img")).toHaveCount(4);
  for (const image of await page.locator("main img").all()) {
    await image.scrollIntoViewIfNeeded();
    await expect
      .poll(() =>
        image.evaluate(
          (element) =>
            element instanceof HTMLImageElement &&
            element.complete &&
            element.naturalWidth > 0,
        ),
      )
      .toBe(true);
  }
  const contract = await page.request.get(
    "/docs/examples/order-status.openapi.json",
  );
  expect(contract.status()).toBe(200);
  expect(
    (await contract.json()).paths["/orders/{reference}"].get.operationId,
  ).toBe("lookup_order_status");
  await page
    .getByRole("button", { name: "Copy code: Example HTTP request" })
    .click();
  await expect(page.getByText("Code copied.")).toBeVisible();
  for (const language of ["en", "fr"]) {
    if (language === "fr") {
      await openMobileNavigation(page);
      await selectFrench(page);
      const close = page.getByRole("button", {
        name: "Fermer la navigation",
        exact: true,
      });
      if (await close.isVisible()) await close.click();
    }
    const contents = page.getByRole("navigation", {
      name: language === "en" ? "Guide contents" : "Sommaire du guide",
    });
    const example = contents.locator('a[href="#example"]');
    await example.click();
    await expect(page.locator("#example h2")).toBeInViewport();
    await expect(
      contents.locator('a[aria-current="location"]'),
    ).toHaveAttribute("href", "#example");
    await page
      .locator("#variables")
      .evaluate((element) => element.scrollIntoView({ behavior: "instant" }));
    await expect(
      contents.locator('a[aria-current="location"]'),
    ).toHaveAttribute("href", "#variables");
    await expect(page.locator("#example")).toContainText("offer_1_name");
    const anchors = await contents
      .getByRole("link")
      .evaluateAll((links) =>
        links.every(
          (link) =>
            !!document.getElementById(
              (link as HTMLAnchorElement).hash.slice(1),
            ),
        ),
      );
    expect(anchors).toBe(true);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    ).toBe(true);
    for (const dark of [false, true]) {
      await openMobileNavigation(page);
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
      const audit = await new AxeBuilder({ page })
        .withTags([
          "wcag2a",
          "wcag2aa",
          "wcag21aa",
          "wcag22aa",
          "best-practice",
        ])
        .analyze();
      expect(
        audit.violations,
        `guide ${language} ${dark ? "dark" : "light"}`,
      ).toEqual([]);
    }
  }
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Guide de conception des menus",
  );
  expect(privateRequests).toEqual([]);
});

test("dedicated public pages are bilingual, accessible and honest about channel availability", async ({
  page,
}, info) => {
  const privateRequests: string[] = [];
  page.on("request", (request) => {
    if (controlApiPathname(new URL(request.url()).pathname) !== undefined)
      privateRequests.push(request.url());
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const language of ["en", "fr"]) {
    await page.goto("/");
    if (language === "fr") {
      await openMobileNavigation(page);
      await selectFrench(page);
    }
    for (const route of [
      "use-cases",
      "platform",
      "channels",
      "pricing",
      "faq",
      "credits",
      "contact",
    ]) {
      await page.goto(`/${route}`);
      await expect(page.locator("html")).toHaveAttribute("lang", language);
      await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
      await openMobileNavigation(page);
      if (route !== "credits" && route !== "contact") {
        await expect(
          page.locator('#public-navigation a[aria-current="page"]'),
        ).toHaveAttribute("href", `/${route}`);
      }
      const close = page.getByRole("button", {
        name: language === "en" ? "Close navigation" : "Fermer la navigation",
        exact: true,
      });
      if (await close.isVisible()) await close.click();
      if (route === "contact") {
        await expect(
          page.getByRole("link", { name: "sales@servinexa.com" }),
        ).toHaveAttribute("href", /^mailto:sales@servinexa\.com\?/);
        await expect(page.getByRole("textbox")).toHaveCount(0);
      }
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      ).toBe(true);
      const results = await new AxeBuilder({ page })
        .withTags([
          "wcag2a",
          "wcag2aa",
          "wcag21aa",
          "wcag22aa",
          "best-practice",
        ])
        .analyze();
      expect(results.violations, `${route} ${language}`).toEqual([]);
      if (route === "channels") {
        await expect(page.locator("#channels article")).toHaveCount(3);
        const roadmap = page.locator("#channel-roadmap");
        await expect(roadmap).not.toHaveAttribute("open", "");
        await roadmap.locator("summary").click();
        await expect(roadmap.getByRole("article")).toHaveCount(18);
        await expect(
          roadmap.getByRole("article", { name: "Telegram", exact: true }),
        ).toContainText(
          language === "en" ? "Planned adapter" : "Adaptateur prévu",
        );
        await expect(
          roadmap.getByText(
            language === "en" ? "Roadmap candidate" : "Piste d’intégration",
            { exact: true },
          ),
        ).toHaveCount(14);
        for (const channel of [
          "instagram",
          "telegram",
          "rcs",
          "teams",
          "push",
          "agents",
        ])
          await expect(
            roadmap.locator(`[data-channel-icon="${channel}"]`),
          ).toHaveCount(1);
        for (const channel of ["whatsapp"])
          await expect(
            page.locator(`#channels article [data-channel-icon="${channel}"]`),
          ).toHaveCount(1);
        for (const channel of ["messenger", "phone", "sms"])
          await expect(
            roadmap.locator(`article [data-channel-icon="${channel}"]`),
          ).toHaveCount(1);
        await expect(
          page
            .locator("#channel-roadmap")
            .getByText(language === "en" ? "Not available" : "Non disponible", {
              exact: true,
            }),
        ).toHaveCount(3);
      }
      await page.screenshot({
        path: info.outputPath(`${route}-${language}.png`),
        fullPage: true,
      });
    }
  }
  expect(privateRequests).toEqual([]);
});

test("top navigation stays organized in English and French across desktop, tablet and mobile", async ({
  page,
}, testInfo) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.emulateMedia({ reducedMotion: "reduce" });
  const widths =
    testInfo.project.name === "desktop"
      ? [1600, 1473, 1440, 1345, 1344, 1280, 1210, 1024]
      : [768, 390, 320];
  for (const language of ["en", "fr"]) {
    await page.goto("/");
    if (language === "fr") {
      await openMobileNavigation(page);
      await selectFrench(page);
    }
    for (const width of widths) {
      await page.setViewportSize({ width, height: 1000 });
      await expect(page.locator("html")).toHaveAttribute("lang", language);
      const header = page.locator("header");
      const navigation = header.getByRole("navigation");
      const toggle = header.getByRole("button", {
        name: language === "en" ? "Open navigation" : "Ouvrir la navigation",
        exact: true,
      });
      const close = header.getByRole("button", {
        name: language === "en" ? "Close navigation" : "Fermer la navigation",
        exact: true,
      });
      if (width === 1600) await expect(toggle).not.toBeVisible();
      if (await close.isVisible()) await close.click();
      if (width === 1344) await expect(toggle).toBeVisible();
      const collapsed = await toggle.isVisible();
      if (collapsed) {
        await expect(navigation).not.toBeVisible();
        await toggle.press("Enter");
        await expect(close).toHaveAttribute("aria-expanded", "true");
      }
      await expect(navigation.getByRole("link")).toHaveCount(6);
      await expect(navigation).toBeVisible();
      const positioning = await header.evaluate((element) => {
        const controls = Array.from(
          element.querySelectorAll<HTMLElement>("a, button"),
        )
          .map((control) => ({
            name: control.getAttribute("aria-label") || control.textContent,
            rect: control.getBoundingClientRect(),
          }))
          .filter(({ rect }) => rect.width > 0 && rect.height > 0);
        const problems: string[] = [];
        for (const [index, control] of controls.entries()) {
          if (control.rect.left < -1 || control.rect.right > innerWidth + 1)
            problems.push(`clipped: ${control.name}`);
          for (const other of controls.slice(index + 1)) {
            const overlapX =
              Math.min(control.rect.right, other.rect.right) -
              Math.max(control.rect.left, other.rect.left);
            const overlapY =
              Math.min(control.rect.bottom, other.rect.bottom) -
              Math.max(control.rect.top, other.rect.top);
            if (overlapX > 1 && overlapY > 1)
              problems.push(`overlap: ${control.name} / ${other.name}`);
          }
        }
        return problems;
      });
      expect(positioning, `${language}, ${width}px`).toEqual([]);
      if (!collapsed)
        expect((await header.boundingBox())!.height).toBeLessThan(100);
      if (collapsed) {
        await page.keyboard.press("Escape");
        await expect(toggle).toBeFocused();
        await expect(navigation).not.toBeVisible();
        await toggle.press("Enter");
        await navigation.getByRole("link").last().click();
        await expect(navigation).not.toBeVisible();
        await expect(page).toHaveURL(/\/faq$/);
      }
    }
  }
  expect(pageErrors).toEqual([]);
});

test("light and dark themes remain accessible and the selected theme persists", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await page.goto("/");
  await openMobileNavigation(page);
  const theme = page.getByRole("button", { name: "Dark theme", exact: true });
  await expect(theme).toHaveAttribute("aria-pressed", "false");
  for (const mode of ["light", "dark"]) {
    if (mode === "dark") await theme.click();
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa", "best-practice"])
      .analyze();
    expect(results.violations, mode).toEqual([]);
  }
  await page.reload();
  await openMobileNavigation(page);
  await expect(theme).toHaveAttribute("aria-pressed", "true");
  const close = page.getByRole("button", {
    name: "Close navigation",
    exact: true,
  });
  if (await close.isVisible()) await close.click();
  const footer = page.getByRole("contentinfo", { name: "Site footer" });
  await footer
    .getByRole("link", { name: "Data & access", exact: true })
    .click();
  await expect(page.locator("#data-and-access")).toHaveAttribute("open", "");
  await footer.scrollIntoViewIfNeeded();
  await page.getByRole("button", { name: "Back to top", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toBeInViewport();
});

test("professional layout reflows from desktop to narrow mobile, enlarged text and forced colors", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const width of [1440, 1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
      `width ${width}`,
    ).toBe(true);
    const header = page.locator("header");
    const brand = await header
      .getByRole("link", { name: "Servinexa homepage" })
      .boundingBox();
    const signup = await header
      .getByRole("link", { name: "Sign up", exact: true })
      .boundingBox();
    expect(brand).not.toBeNull();
    expect(signup).not.toBeNull();
    if (brand && signup) {
      const overlapX =
        brand.x < signup.x + signup.width && signup.x < brand.x + brand.width;
      const overlapY =
        brand.y < signup.y + signup.height && signup.y < brand.y + brand.height;
      expect(overlapX && overlapY, `header overlap at ${width}`).toBe(false);
    }
  }
  await page.addStyleTag({ content: "html { font-size: 200%; }" });
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa", "best-practice"])
    .analyze();
  expect(results.violations).toEqual([]);
});

test("workflow loops continuously, supports pause and respects reduced-motion preferences", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/");
  const preview = page.getByRole("figure", {
    name: "Illustrative workflow preview",
  });
  await expect(preview).toBeVisible();
  await preview.scrollIntoViewIfNeeded();
  const animationCount = () =>
    preview
      .locator(':scope > div[aria-hidden="true"]')
      .evaluate((element) => element.getAnimations({ subtree: true }).length);
  await expect.poll(animationCount).toBeGreaterThanOrEqual(5);
  const canvas = preview.locator(':scope > div[aria-hidden="true"]');
  expect(
    await canvas.evaluate((element) =>
      element
        .getAnimations({ subtree: true })
        .every(
          (animation) => animation.effect?.getTiming().iterations === Infinity,
        ),
    ),
  ).toBe(true);
  await expect(
    preview.getByRole("button", { name: "Replay", exact: true }),
  ).toHaveCount(0);
  const before = await canvas.evaluate((element) =>
    Number(element.getAnimations({ subtree: true })[0]?.currentTime ?? 0),
  );
  await expect
    .poll(() =>
      canvas.evaluate((element) =>
        Number(element.getAnimations({ subtree: true })[0]?.currentTime ?? 0),
      ),
    )
    .toBeGreaterThan(before + 100);
  await preview
    .getByRole("button", { name: "Pause workflow animation", exact: true })
    .focus();
  await page.keyboard.press("Enter");
  const resume = preview.getByRole("button", {
    name: "Resume workflow animation",
    exact: true,
  });
  await expect(resume).toBeFocused();
  expect(
    await canvas.evaluate((element) =>
      element
        .getAnimations({ subtree: true })
        .every((animation) => animation.playState === "paused"),
    ),
  ).toBe(true);
  await resume.click();
  expect(
    await canvas.evaluate((element) =>
      element
        .getAnimations({ subtree: true })
        .every((animation) => animation.playState === "running"),
    ),
  ).toBe(true);
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(
    await preview.evaluate(
      (element) => getComputedStyle(element).animationName,
    ),
  ).toBe("none");
  await expect(
    preview.getByRole("button", {
      name: "Pause workflow animation",
      exact: true,
    }),
  ).not.toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Sign up", exact: true }),
  ).toBeVisible();
});

test("French typography reflows at 200% and with WCAG text-spacing overrides", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await openMobileNavigation(page);
  await selectFrench(page);
  for (const style of [
    "html {font-size:200% !important}",
    "* {line-height:1.5 !important;letter-spacing:.12em !important;word-spacing:.16em !important} p {margin-bottom:2em !important}",
  ]) {
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("lang", "fr");
    await page.addStyleTag({ content: style });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    ).toBe(true);
    const overlaps = await page.locator("header").evaluate((element) => {
      const boxes = Array.from(
        element.querySelectorAll("a,button"),
        (control) => control.getBoundingClientRect(),
      ).filter((box) => box.width && box.height);
      return boxes.some((a, index) =>
        boxes
          .slice(index + 1)
          .some(
            (b) =>
              Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
              Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1,
          ),
      );
    });
    expect(overlaps).toBe(false);
    const menu = page.getByRole("button", {
      name: "Ouvrir la navigation",
      exact: true,
    });
    if (await menu.isVisible()) await menu.click();
    const pricing = page.locator('#public-navigation a[href="/pricing"]');
    await expect(pricing).toBeVisible();
    await pricing.focus();
    await expect(pricing).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(pricing).toHaveAttribute("aria-current", "page");
    await page.goto("/");
    await page.addStyleTag({ content: style });
    await page
      .getByRole("button", { name: "Essayer l’USSD", exact: true })
      .click();
    const phone = page.getByRole("dialog", { name: "Démo USSD sur téléphone" });
    expect(
      await phone.evaluate(
        (element) => element.scrollWidth <= element.clientWidth + 1,
      ),
    ).toBe(true);
    await phone.getByRole("button", { name: "Appeler", exact: true }).click();
    await expect(phone.getByRole("status")).toContainText(
      "Bienvenue chez Servinexa",
    );
    await phone
      .getByRole("button", {
        name: "Fermer la démo sur téléphone",
        exact: true,
      })
      .click();
    await expect(phone).toHaveCount(0);
  }
});

test("navigation identifies real pages and preserves legacy homepage deep links", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const current = page.locator("#public-navigation a[aria-current='page']");
  await expect(current).toHaveCount(0);
  await openMobileNavigation(page);
  await page.locator('#public-navigation a[href="/use-cases"]').click();
  await expect(current).toHaveAttribute("href", "/use-cases");
  for (const route of ["platform", "channels", "pricing", "faq"]) {
    await openMobileNavigation(page);
    await page.locator(`#public-navigation a[href="/${route}"]`).click();
    await expect(page).toHaveURL(new RegExp(`/${route}$`));
    await expect(
      page.locator('#public-navigation a[aria-current="page"]'),
    ).toHaveAttribute("href", `/${route}`);
  }
  await page.goto("/#deployment");
  await expect(page).toHaveURL(/\/platform#deployment$/);
  await expect(page.locator("#deployment")).toBeInViewport();
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await expect(
    page.locator('#public-navigation a[aria-current="page"]'),
  ).toHaveAttribute("href", "/platform");
});

test("service examples, real Studio capture and Production planning work in both languages", async ({
  page,
}, testInfo) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  for (const language of ["en", "fr"]) {
    await page.goto("/");
    if (language === "fr") {
      await openMobileNavigation(page);
      await selectFrench(page);
      const close = page.getByRole("button", {
        name: "Fermer la navigation",
        exact: true,
      });
      if (await close.isVisible()) await close.click();
    }
    await page
      .getByRole("link", {
        name:
          language === "en" ? "Explore use cases" : "Découvrir les cas d’usage",
        exact: true,
      })
      .click();
    await expect(page).toHaveURL(/\/use-cases$/);
    await expect(page.locator("#use-cases article")).toHaveCount(6);
    await page.locator('footer a[href="/channels"]').click();
    const channels = page.locator("#channels");
    await expect(channels.getByRole("article")).toHaveCount(3);
    await expect(channels).toContainText(
      language === "en"
        ? "Mobile operator or USSD gateway"
        : "Opérateur mobile ou passerelle USSD",
    );
    await expect(
      channels.getByText(
        language === "en"
          ? "Production qualification pending"
          : "Qualification de production en attente",
        { exact: true },
      ),
    ).toHaveCount(1);
    await channels
      .getByRole("link", {
        name:
          language === "en"
            ? "Plan a provider connection"
            : "Préparer une connexion fournisseur",
        exact: true,
      })
      .click();
    await expect(page).toHaveURL(/\/contact$/);
    await expect(
      page.getByRole("link", { name: "sales@servinexa.com" }),
    ).toHaveAttribute("href", /^mailto:sales@servinexa\.com\?/);
    await page.locator('footer a[href="/platform"]').click();
    const images = page.locator("#platform img");
    await expect(images).toHaveCount(2);
    for (const image of await images.all()) {
      await image.scrollIntoViewIfNeeded();
      await expect
        .poll(() =>
          image.evaluate(
            (element) =>
              element instanceof HTMLImageElement &&
              element.complete &&
              element.naturalWidth > 0,
          ),
        )
        .toBe(true);
    }
    await page.goto("/faq#channel-availability");
    await expect(page.locator("#channel-availability")).toHaveAttribute(
      "open",
      "",
    );
    await expect(page.locator("#channel-availability")).toContainText(
      language === "en"
        ? "approved Web Chat releases"
        : "versions Web Chat approuvées",
    );
    await page.goto("/");
    await page
      .getByRole("link", {
        name:
          language === "en"
            ? "Planning a Production launch?"
            : "Vous préparez une mise en production ?",
        exact: true,
      })
      .click();
    await expect(page).toHaveURL(/#production-planning$/);
    await page
      .getByRole("link", {
        name:
          language === "en"
            ? "Plan your Production launch"
            : "Préparer votre mise en production",
        exact: true,
      })
      .click();
    await expect(page).toHaveURL(/\/contact$/);
    await page.goto("/");
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await page.screenshot({
      path: testInfo.outputPath(
        `homepage-storytelling-${language}-${testInfo.project.name}.png`,
      ),
      fullPage: true,
    });
  }
});

test("deployment marketing prioritizes managed cloud and keeps future delivery secondary", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/#deployment");
  const deployment = page.locator("#deployment");
  await expect(deployment.getByRole("heading", { level: 2 })).toHaveText(
    "One Studio. Built around your infrastructure.",
  );
  await expect(
    deployment.getByText("Available today", { exact: true }),
  ).toBeVisible();
  const future = deployment.locator("details");
  await expect(future).not.toHaveAttribute("open", "");
  await future.locator("summary").click();
  await expect(future).toContainText(
    "planned option, not an available installation",
  );
  await expect(
    deployment.getByRole("link", { name: "Start in Sandbox", exact: true }),
  ).toHaveAttribute("href", "/signup");
  await deployment
    .getByRole("link", { name: "Discuss your project", exact: true })
    .click();
  await expect(page).toHaveURL(/\/contact$/);
});

test("grouped FAQs support keyboard disclosure, footer deep links and both languages", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/#questions");
  const questions = page.locator("#questions");
  for (const name of [
    "Getting started",
    "Integrations & data",
    "Going live & support",
  ]) {
    const group = questions.getByRole("group", { name, exact: true });
    const first = group.locator("summary").first();
    await first.focus();
    await page.keyboard.press("Enter");
    await expect(group.locator("details").first()).toHaveAttribute("open", "");
    await page.keyboard.press("Space");
    await expect(group.locator("details").first()).not.toHaveAttribute(
      "open",
      "",
    );
  }
  const footer = page.getByRole("contentinfo", { name: "Site footer" });
  for (const id of [
    "provider-accounts",
    "data-and-access",
    "support-and-rollout",
  ]) {
    await footer.locator(`a[href="/faq#${id}"]`).click();
    await expect(questions.locator(`#${id}`)).toHaveAttribute("open", "");
  }
  await questions.locator("details").evaluateAll((items) =>
    items.forEach((item) => {
      if (item instanceof HTMLDetailsElement) item.open = true;
    }),
  );
  for (const language of ["en", "fr"]) {
    if (language === "fr") {
      await openMobileNavigation(page);
      await selectFrench(page);
      await expect(
        questions.getByRole("group", { name: "Intégrations et données" }),
      ).toBeVisible();
    }
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa", "best-practice"])
      .analyze();
    expect(results.violations, language).toEqual([]);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth + 1,
      ),
    ).toBe(true);
  }
});

test("interactive USSD phone dials, validates menu choices and shows responses without API requests", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const requests: string[] = [];
  page.on("request", (request) => {
    if (["fetch", "xhr"].includes(request.resourceType()))
      requests.push(request.url());
  });
  const trigger = page.getByRole("button", {
    name: "Try USSD",
    exact: true,
  });
  await trigger.click();
  const dialog = page.getByRole("dialog", {
    name: "USSD phone demo",
  });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("heading")).toHaveCount(0);
  const input = dialog.getByRole("textbox", { name: "USSD input" });
  const screen = dialog.getByRole("status", { name: "USSD demo screen" });
  const keypad = dialog.getByRole("group", { name: "Phone keypad" });
  await input.fill("*999#");
  await dialog.getByRole("button", { name: "Call", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveText(
    "Use the demo code *123#.",
  );
  await input.fill("");
  for (const digit of ["*", "1", "2", "3", "#"])
    await keypad.getByRole("button", { name: digit, exact: true }).click();
  await input.press("Enter");
  await expect(screen).toContainText("Welcome to Servinexa");
  await keypad.getByRole("button", { name: "9", exact: true }).click();
  await dialog.getByRole("button", { name: "Send", exact: true }).click();
  await expect(dialog.getByRole("alert")).toHaveText(
    "Choose 1, 2 or 3, then press Send.",
  );
  await dialog.getByRole("button", { name: "Delete last digit" }).click();
  for (const [digit, answer] of [
    ["1", /No payment details required/],
    ["2", /isolated Sandbox credentials/],
    ["3", /Servinexa operator activates/],
  ] as const) {
    await keypad.getByRole("button", { name: digit, exact: true }).click();
    await dialog.getByRole("button", { name: "Send", exact: true }).click();
    await expect(screen).toContainText(answer);
    await keypad.getByRole("button", { name: "0", exact: true }).click();
    await input.press("Enter");
    await expect(screen).toContainText("Welcome to Servinexa");
  }
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa", "best-practice"])
    .analyze();
  expect(results.violations).toEqual([]);
  await dialog.getByRole("button", { name: "End", exact: true }).click();
  await expect(screen).toHaveText("Phone");
  await expect(input).toHaveValue("*123#");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  expect(requests).toEqual([]);
});

test("phone clock follows local computer time and updates across minute changes", async ({
  page,
}) => {
  await page.clock.install({ time: new Date("2026-11-10T18:59:30Z") });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.getByRole("button", { name: "Try USSD", exact: true }).click();
  const phone = page.getByRole("dialog", { name: "USSD phone demo" });
  const localTime = () =>
    page.evaluate(() => {
      const now = new Date();
      return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    });
  await expect(phone.locator("time")).toHaveText(await localTime());
  const before = await phone.locator("time").textContent();
  await page.clock.fastForward(31000);
  await expect(phone.locator("time")).toHaveText(await localTime());
  expect(await phone.locator("time").textContent()).not.toBe(before);
  await page.keyboard.press("Escape");
  await page.clock.fastForward(60000);
  await page.getByRole("button", { name: "Try USSD", exact: true }).click();
  await expect(phone.locator("time")).toHaveText(await localTime());
});

test("USSD phone is usable in French dark mode and fits narrow screens", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.goto("/");
  await openMobileNavigation(page);
  await selectFrench(page);
  const closeMenu = page.getByRole("button", {
    name: "Fermer la navigation",
    exact: true,
  });
  if (await closeMenu.isVisible()) await closeMenu.click();
  await page
    .getByRole("button", { name: "Essayer l’USSD", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Démo USSD sur téléphone",
  });
  await dialog.getByRole("button", { name: "Appeler", exact: true }).click();
  const screen = dialog.getByRole("status", { name: "Écran de la démo USSD" });
  await expect(screen).toContainText("Bienvenue chez Servinexa");
  await dialog
    .getByRole("group", { name: "Clavier du téléphone" })
    .getByRole("button", { name: "3", exact: true })
    .click();
  await dialog.getByRole("button", { name: "Envoyer", exact: true }).click();
  await expect(screen).toContainText("opérateur Servinexa");
  const box = await dialog.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa", "best-practice"])
    .analyze();
  expect(results.violations).toEqual([]);
  await dialog
    .getByRole("button", { name: "Fermer la démo sur téléphone", exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
});

test("back-to-top appears only after scrolling, stays fixed and restores keyboard focus", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const button = page.getByRole("button", { name: "Back to top", exact: true });
  await expect(button).toHaveCount(0);
  await page.evaluate(() =>
    window.scrollTo({ top: innerHeight + 200, behavior: "instant" }),
  );
  await expect(button).toBeVisible();
  expect(
    await button.evaluate((element) => getComputedStyle(element).position),
  ).toBe("fixed");
  const first = await button.boundingBox();
  await page
    .getByRole("contentinfo", { name: "Site footer" })
    .scrollIntoViewIfNeeded();
  await expect(button).toBeVisible();
  const last = await button.boundingBox();
  expect(last?.y).toBeCloseTo(first!.y, 0);
  expect(last?.x).toBeCloseTo(first!.x, 0);
  await button.focus();
  await page.keyboard.press("Enter");
  await expect(button).toHaveCount(0);
  await expect(page.locator("main")).toBeFocused();
  expect(await page.evaluate(() => scrollY)).toBe(0);
});

test("public website explains signup, Sandbox, Production and billing in both languages", async ({
  page,
}) => {
  const privateRequests: string[] = [];
  page.on("request", (request) => {
    if (/\/(platform|studio)\/(me|apps|onboarding)/.test(request.url()))
      privateRequests.push(request.url());
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Build connected customer services — visually.",
  );
  const menu = page.getByRole("button", {
    name: "Open navigation",
    exact: true,
  });
  if (await menu.isVisible()) {
    await menu.click();
    const close = page.getByRole("button", {
      name: "Close navigation",
      exact: true,
    });
    await expect(close).toHaveAttribute("aria-expanded", "true");
    await close.press("Escape");
    await expect(menu).toHaveAttribute("aria-expanded", "false");
    await expect(menu).toBeFocused();
    await menu.click();
  }
  await page
    .getByRole("navigation", { name: "Platform navigation" })
    .getByRole("link", { name: "Pricing", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Know what you pay for." }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/pricing$/);
  await page.goto("/faq");
  await page.getByText("Can anyone create a Sandbox?", { exact: true }).click();
  await expect(
    page.getByText(/A company email or Servinexa invitation is not required/),
  ).toBeVisible();
  expect(privateRequests).toEqual([]);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "best-practice"])
    .analyze();
  expect(results.violations).toEqual([]);
  await openMobileNavigation(page);
  await selectFrench(page);
  await page.goto("/pricing");
  await expect(
    page.getByRole("heading", { name: "Sachez ce que vous payez." }),
  ).toBeVisible();
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Créez des services connectés pour vos clients — visuellement.",
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
  ).toBe(true);
  await openMobileNavigation(page);
  await page.getByRole("link", { name: "S’inscrire", exact: true }).click();
  await expect(page).toHaveURL(/\/signup$/);
  await expect(
    page.getByRole("heading", { name: "Créer votre compte développeur" }),
  ).toBeVisible();
  await expect(
    page.getByText(
      "L’aperçu local utilise des comptes de test. L’inscription Google n’est pas activée ici.",
    ),
  ).toBeVisible();
});

test("language choice survives the website and account origin boundary without signing in", async ({
  page,
  baseURL,
}) => {
  if (!baseURL || !/^http:\/\/127\.0\.0\.1:\d+$/.test(baseURL))
    throw new Error("An owned loopback fixture is required");
  const unexpected: string[] = [];
  await page.routeWebSocket("**/*", (socket) => {
    const url = new URL(socket.url());
    if (!["www.servinexa.com", "servinexa.com"].includes(url.hostname)) {
      unexpected.push(socket.url());
      return void socket.close();
    }
    // Development hydration needs HMR; keep that transport on the owned fixture.
    const upstreamUrl = new URL(`${url.pathname}${url.search}`, baseURL);
    upstreamUrl.protocol = "ws:";
    const upstream = new WebSocket(upstreamUrl, socket.protocols());
    upstream.binaryType = "arraybuffer";
    const pending: (string | Buffer)[] = [];
    let closed = false;
    socket.onMessage((message) => {
      if (upstream.readyState === WebSocket.OPEN) upstream.send(message);
      else pending.push(message);
    });
    upstream.addEventListener("open", () => {
      for (const message of pending) upstream.send(message);
    });
    upstream.addEventListener("message", ({ data }) => {
      if (!closed)
        socket.send(typeof data === "string" ? data : Buffer.from(data));
    });
    socket.onClose(() => {
      closed = true;
      upstream.close();
    });
    upstream.addEventListener("close", () => {
      void socket.close();
    });
    upstream.addEventListener("error", () => {
      void socket.close();
    });
  });
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === baseURL) return route.continue();
    if (!["www.servinexa.com", "servinexa.com"].includes(url.hostname)) {
      unexpected.push(request.url());
      return route.abort();
    }
    if (url.pathname.endsWith("/auth/config")) {
      return route.fulfill({
        json: {
          configured: true,
          development: false,
          provider: "google",
          signup_enabled: true,
          session_restore: false,
        },
      });
    }
    if (url.pathname.endsWith("/auth/session")) {
      return route.fulfill({
        status: 401,
        json: { error: "SESSION_REQUIRED" },
      });
    }
    if (request.method() !== "GET") {
      unexpected.push(`${request.method()} ${request.url()}`);
      return route.abort();
    }
    return route.fulfill({
      response: await route.fetch({
        url: `${baseURL}${url.pathname}${url.search}`,
      }),
    });
  });
  await page.goto("https://www.servinexa.com/");
  await openMobileNavigation(page);
  await selectFrench(page);
  await page.goto("https://servinexa.com/signup");
  await expect(page.locator("html")).toHaveAttribute("lang", "fr");
  await expect(
    page.getByRole("button", { name: "S’inscrire avec Google" }),
  ).toBeEnabled();
  await page.goto("https://www.servinexa.com/pricing");
  await expect(page.locator("html")).toHaveAttribute("lang", "fr");
  await openMobileNavigation(page);
  await page
    .getByRole("button", { name: "English — Switch interface to English" })
    .click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await page.goto("https://servinexa.com/login");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(
    page.getByRole("button", { name: "Sign in with Google" }),
  ).toBeEnabled();
  expect(unexpected).toEqual([]);
});

test("signup does not mistake a local fixture for a new developer account and login still opens Studio", async ({
  page,
}) => {
  await page.goto("/signup");
  await expect(
    page.getByRole("heading", { name: "Create your Developer account" }),
  ).toBeVisible();
  await expect(
    page.getByText(
      "Local preview uses synthetic accounts. Google signup is not enabled here.",
    ),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: /^My apps/ })).toHaveCount(0);
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "best-practice"])
    .analyze();
  expect(results.violations).toEqual([]);
  await page.getByRole("link", { name: "Log in", exact: true }).click();
  await expect(page.getByRole("heading", { name: /^My apps/ })).toBeVisible();
  await expect(
    page.getByText("Build and test your apps in Sandbox", { exact: true }),
  ).toBeVisible();
});
