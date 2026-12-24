import type { Locator, Page } from "@playwright/test";

const labels = {
  en: "English — Switch interface to English",
  fr: "Français — Passer l’interface en français",
} as const;
const accountMenu =
  /^(Account: workspace, language|Compte : espace de travail, langue) – /;

/**
 * Switch the interface language. In the Studio workspace the switch sits in
 * the top bar account menu, so open it first and close it again afterwards.
 */
export async function chooseLanguage(
  scope: Page | Locator,
  language: keyof typeof labels,
) {
  const option = scope.getByRole("button", {
    name: labels[language],
    exact: true,
  });
  const toggle = scope.getByRole("button", { name: accountMenu });
  const opened = !(await option.isVisible()) && (await toggle.count()) > 0;
  if (opened) await toggle.click();
  await option.click();
  if (opened) await toggle.click();
}
