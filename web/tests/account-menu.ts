import { fireEvent, screen } from "@testing-library/react";

const toggleName =
  /^(Account: workspace, language, sign out|Compte : espace de travail, langue, déconnexion) – /;

/**
 * Open the top bar account menu (language, Studio guide, Sign out) when the
 * page has one. Operator pages keep their own controls and have no menu.
 */
export function openAccountMenu() {
  const toggle = screen.queryByRole("button", { name: toggleName });
  if (toggle && toggle.getAttribute("aria-expanded") !== "true")
    fireEvent.click(toggle);
}
