import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import PrivacyPolicy from "../components/privacy-policy";
import { render } from "./render";

describe("public privacy policy", () => {
  it("shows policy and deletion instructions without authentication or provider calls", () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    render(<PrivacyPolicy />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Privacy Policy",
    );
    expect(screen.getByText(/Servinexa LLC operates/)).toBeVisible();
    expect(screen.queryByText(/not ready for Meta App Review/)).toBeNull();
    expect(screen.getByText("Last updated: December 16, 2026")).toHaveAttribute(
      "datetime",
      "2026-12-16",
    );
    expect(document.querySelector("#privacy-draft-title")).toBeNull();
    expect(
      screen.getByText(/This shared platform policy applies/),
    ).toHaveTextContent(
      "Each business is responsible for a customer-facing notice",
    );
    expect(
      screen.getByText(/Dedicated App Review access can use/),
    ).toBeVisible();
    expect(document.querySelector("main")).not.toHaveTextContent(
      /before (?:publication|this draft)|must be confirmed|final retention schedule/i,
    );
    const deletion = screen.getByRole("region", {
      name: "7. Data Deletion Instructions",
    });
    expect(deletion).toHaveAttribute("id", "data-deletion");
    expect(
      within(deletion).getByRole("link", { name: "admin@servinexa.com" }),
    ).toHaveAttribute("href", "mailto:admin@servinexa.com");
    expect(deletion).not.toHaveTextContent("contact: pending confirmation");
    expect(deletion).toHaveTextContent("Authorized business administrators:");
    expect(deletion).toHaveTextContent("Individuals:");
    expect(deletion).toHaveTextContent(
      "Disconnecting a WhatsApp account or deleting a stored credential is not the same",
    );
    expect(
      within(screen.getByRole("contentinfo")).getByRole("link", {
        name: "Privacy Policy",
      }),
    ).toHaveAttribute("href", "/privacy");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("localizes the full policy while preserving deletion links and authored identifiers", () => {
    render(<PrivacyPolicy />);
    fireEvent.click(
      screen.getByRole("button", {
        name: "Français — Passer l’interface en français",
      }),
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Politique de confidentialité",
    );
    expect(
      screen.getByText("Dernière mise à jour : 16 décembre 2026"),
    ).toHaveAttribute("datetime", "2026-12-16");
    expect(
      screen.getByText(/Cette politique commune à la plateforme/),
    ).toHaveTextContent(
      "Chaque entreprise est responsable d’une notice destinée à ses clients",
    );
    expect(screen.getByText(/L’accès dédié à l’examen Meta/)).toBeVisible();
    expect(document.querySelector("main")).not.toHaveTextContent(
      /avant de finaliser|avant publication|doivent être confirmés|Ce projet/,
    );
    const contents = screen.getByRole("navigation", {
      name: "Sommaire de la politique de confidentialité",
    });
    expect(
      within(contents).getByRole("link", {
        name: "7. Instructions de suppression des données",
      }),
    ).toHaveAttribute("href", "#data-deletion");
    expect(
      screen.getByRole("region", {
        name: "7. Instructions de suppression des données",
      }),
    ).toHaveAttribute("id", "data-deletion");
    expect(
      screen.getByRole("link", { name: "admin@servinexa.com" }),
    ).toHaveAttribute("href", "mailto:admin@servinexa.com");
    expect(
      screen.getByText(
        "Demandes de confidentialité et de suppression des données:",
      ),
    ).toBeVisible();
    expect(screen.getByText(/Servinexa LLC exploite/)).toHaveTextContent(
      "servinexa-connect",
    );
    expect(
      screen.getByRole("link", { name: "Site de Servinexa" }),
    ).toHaveAttribute("href", "https://www.servinexa.com");
    expect(
      within(screen.getByRole("contentinfo")).getByRole("link", {
        name: "Politique de confidentialité",
      }),
    ).toHaveAttribute("href", "/privacy");
  });
});
