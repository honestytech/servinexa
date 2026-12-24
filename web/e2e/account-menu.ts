import type { Locator, Page } from "@playwright/test";

const labels = {
  en: "English — Switch interface to English",
  fr: "Français — Passer l’interface en français",
} as const;
const accountMenu =
  /^(Account: workspace, language, sign out|Compte : espace de travail, langue, déconnexion) – /;

/**
 * Click a control that the Studio workspace keeps in the top bar account
 * menu: open the menu first when the control is not on screen, and close it
 * again afterwards if the page is still there.
 */
async function throughAccountMenu(
  scope: Page | Locator,
  control: Locator,
  closeAfter: boolean,
) {
  const toggle = scope.getByRole("button", { name: accountMenu });
  const opened = !(await control.isVisible()) && (await toggle.count()) > 0;
  if (opened) await toggle.click();
  await control.click();
  if (opened && closeAfter) await toggle.click();
}

/** Switch the interface language. */
export async function chooseLanguage(
  scope: Page | Locator,
  language: keyof typeof labels,
) {
  await throughAccountMenu(
    scope,
    scope.getByRole("button", { name: labels[language], exact: true }),
    true,
  );
}

/** Sign out from the Studio workspace, My apps or the operator console. */
export async function signOut(
  scope: Page | Locator,
  name: string | RegExp = "Sign out",
) {
  await throughAccountMenu(
    scope,
    scope.getByRole("button", { name, exact: typeof name === "string" }),
    false,
  );
}
