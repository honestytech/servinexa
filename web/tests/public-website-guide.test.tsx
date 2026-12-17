import { fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import PublicWebsiteGuide from "../components/public-website-guide";
import { render } from "./render";

afterEach(() => vi.restoreAllMocks());

function openGuide() {
  fireEvent.click(screen.getByRole("button", { name: "Servinexa guide" }));
  return screen.getByRole("dialog", { name: "Servinexa guide" });
}

describe("public website guide", () => {
  it("opens only on request and offers the four approved topics", () => {
    render(<PublicWebsiteGuide />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Servinexa guide" }),
    ).toHaveAttribute("aria-expanded", "false");
    const dialog = openGuide();
    expect(within(dialog).getByText(/not live support/)).toBeVisible();
    expect(
      within(dialog).getByRole("group", { name: "Guide topics" }),
    ).toHaveTextContent(
      "Explore ServinexaStart freePlan a launchContact sales",
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Explore Servinexa" }),
    );
    expect(
      within(dialog).getByRole("link", { name: "Explore the platform" }),
    ).toHaveAttribute("href", "/platform");
    expect(
      within(dialog).getByRole("heading", { name: "Explore Servinexa" }),
    ).toHaveFocus();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Back to topics" }),
    );
    expect(
      within(dialog).getByRole("button", { name: "Explore Servinexa" }),
    ).toHaveFocus();
  });

  it("uses approved destinations without chat requests, text entry or saved history", () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    const storage = vi.spyOn(Storage.prototype, "setItem");
    render(<PublicWebsiteGuide />);
    const initialWrites = storage.mock.calls.length;
    const dialog = openGuide();
    for (const [topic, label, href] of [
      ["Start free", "Create a Developer account", "/signup"],
      ["Plan a launch", "Billing & usage", "/pricing"],
      ["Contact sales", "Discuss your project", "/contact"],
    ]) {
      fireEvent.click(within(dialog).getByRole("button", { name: topic }));
      expect(within(dialog).getByRole("link", { name: label })).toHaveAttribute(
        "href",
        href,
      );
      if (topic === "Contact sales") {
        expect(
          within(dialog).getByRole("link", { name: "Email sales" }),
        ).toHaveAttribute(
          "href",
          "mailto:sales@servinexa.com?subject=Planning%20a%20service%20with%20Servinexa",
        );
        expect(
          within(dialog).getByText(/keep credentials, identity documents/),
        ).toBeVisible();
      }
      expect(within(dialog).queryByRole("textbox")).not.toBeInTheDocument();
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Back to topics" }),
      );
    }
    expect(fetcher).not.toHaveBeenCalled();
    expect(storage).toHaveBeenCalledTimes(initialWrites);
  });

  it("preserves the selected topic and open state when the shared language changes", () => {
    render(<PublicWebsiteGuide />);
    const dialog = openGuide();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Plan a launch" }),
    );
    fireEvent.click(
      within(dialog).getByRole("button", {
        name: "Français — Passer l’interface en français",
      }),
    );
    expect(
      screen.getByRole("dialog", { name: "Guide Servinexa" }),
    ).toBeVisible();
    expect(
      within(dialog).getByRole("heading", { name: "Préparer un lancement" }),
    ).toBeVisible();
    expect(
      within(dialog).getByText(
        /frais des fournisseurs de canaux sont distincts/,
      ),
    ).toBeVisible();
    expect(
      within(dialog).getByRole("link", { name: "Facturation et consommation" }),
    ).toHaveAttribute("href", "/pricing");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Fermer le guide" }),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Guide Servinexa" }));
    expect(
      screen.getByRole("heading", { name: "Préparer un lancement" }),
    ).toBeVisible();
  });
});
