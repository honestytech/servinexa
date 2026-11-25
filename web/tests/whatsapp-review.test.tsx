import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DocumentApi } from "@servinexa/api-client";
import WhatsAppReviewScreen from "../../admin-web/components/whatsapp-review";
import { render } from "./render";

const root = "/operator/whatsapp-review";
const status = {
  configured: true,
  template: "review_fixture",
  language: "fr",
  masked_recipient: "••••••99",
  outcome: null,
};
beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
function fixture(outcome = "accepted", failSend = false, diagnostic?: unknown) {
  let recorded: string | null = null;
  const request = vi.fn(async (path: string) => {
    if (path === root) return { ...status, outcome: recorded };
    if (path === root + "/confirmations")
      return {
        challenge: "fixture-challenge",
        expires_at: Date.now() / 1000 + 120,
      };
    if (path === root + "/send") {
      if (failSend) throw new Error("do not display transport details");
      recorded = outcome;
      return { outcome, diagnostic };
    }
    throw new Error("Unexpected request");
  });
  render(<WhatsAppReviewScreen api={{ request } as unknown as DocumentApi} />);
  return request;
}
describe("operator WhatsApp App Review screen", () => {
  it("shows safe metadata, does not send on load/dialog/cancel and confirms each real request", async () => {
    const request = fixture();
    await screen.findByText("review_fixture");
    expect(screen.getByText("••••••99")).toBeInTheDocument();
    expect(
      screen.getByText(/Customer Developer accounts cannot send/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Send test message" }));
    await screen.findByRole("dialog");
    expect(request.mock.calls.some(([path]) => path.endsWith("/send"))).toBe(
      false,
    );
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Send test message" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Confirm and send once" }),
    );
    await screen.findByText(
      "Meta accepted the request. Delivery is not confirmed.",
    );
    expect(request).toHaveBeenCalledWith(root + "/send", {
      challenge: "fixture-challenge",
      confirmed: true,
    });
    expect(
      request.mock.calls.filter(([path]) => path.endsWith("/send")),
    ).toHaveLength(1);
  });
  it.each([
    ["unknown", false],
    ["accepted", true],
  ])(
    "blocks ambiguous sends (%s, lost response %s) and offers read-only refresh",
    async (outcome, failure) => {
      const request = fixture(outcome, failure);
      fireEvent.click(
        await screen.findByRole("button", { name: "Send test message" }),
      );
      fireEvent.click(
        await screen.findByRole("button", { name: "Confirm and send once" }),
      );
      await screen.findByText(
        /Unknown outcome: the message may have been accepted/,
      );
      expect(
        screen.getByRole("button", { name: "Send test message" }),
      ).toBeDisabled();
      expect(
        screen.queryByText("do not display transport details"),
      ).not.toBeInTheDocument();
      fireEvent.click(
        screen.getByRole("button", { name: "Refresh status (does not send)" }),
      );
      await waitFor(() =>
        expect(
          request.mock.calls.filter(([path]) => path === root),
        ).toHaveLength(2),
      );
      expect(
        request.mock.calls.filter(([path]) => path.endsWith("/send")),
      ).toHaveLength(1);
    },
  );
  it("has a localized disabled state without send controls", async () => {
    window.localStorage.setItem("servinexa-language", "fr");
    const request = vi.fn(async () => ({ configured: false }));
    render(
      <WhatsAppReviewScreen api={{ request } as unknown as DocumentApi} />,
    );
    await screen.findByText(/Désactivé/);
    expect(
      screen.getByRole("heading", { name: "Test WhatsApp pour l’examen Meta" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Envoyer un message de test" }),
    ).not.toBeInTheDocument();
    expect(request).toHaveBeenCalledTimes(1);
  });
  it("renders a rejection without provider payloads or delivery claims", async () => {
    fixture("rejected");
    fireEvent.click(
      await screen.findByRole("button", { name: "Send test message" }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Confirm and send once" }),
    );
    await screen.findByText(/Meta rejected the request/);
    expect(
      screen.queryByText(/Meta accepted the request/),
    ).not.toBeInTheDocument();
  });
  it.each(["en", "fr"])(
    "localizes an immediate safe diagnostic in %s and clears it on generic refresh",
    async (language) => {
      window.localStorage.setItem("servinexa-language", language);
      const fr = language === "fr";
      fixture("rejected", false, {
        code: 190,
        message: "private-provider-message",
        error_subcode: 463,
      });
      fireEvent.click(
        await screen.findByRole("button", {
          name: fr ? "Envoyer un message de test" : "Send test message",
        }),
      );
      fireEvent.click(
        await screen.findByRole("button", {
          name: fr ? "Confirmer et envoyer une fois" : "Confirm and send once",
        }),
      );
      await screen.findByText(
        fr ? /Code d’erreur Meta 190/ : /Meta error code 190/,
      );
      expect(
        screen.getByText(
          fr
            ? /ce code seul ne permet pas d’en établir la cause/
            : /this code alone does not establish the cause/,
        ),
      ).toBeInTheDocument();
      expect(document.body).not.toHaveTextContent("private-provider-message");
      expect(document.body).not.toHaveTextContent("463");
      fireEvent.click(
        screen.getByRole("button", {
          name: fr
            ? "Actualiser l’état (sans envoi)"
            : "Refresh status (does not send)",
        }),
      );
      await waitFor(() =>
        expect(
          screen.queryByText(fr ? /Code d’erreur Meta/ : /Meta error code/),
        ).not.toBeInTheDocument(),
      );
      expect(
        screen.getByText(
          fr ? /Meta a refusé la demande/ : /Meta rejected the request/,
        ),
      ).toBeInTheDocument();
    },
  );
  it.each([
    ["rejected", 987654321],
    ["accepted", 190],
    ["unknown", 190],
  ])("omits diagnostics for %s with code %s", async (outcome, code) => {
    fixture(outcome, false, { code, message: "private-provider-message" });
    fireEvent.click(
      await screen.findByRole("button", { name: "Send test message" }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Confirm and send once" }),
    );
    await screen.findByText(
      outcome === "rejected"
        ? /Meta rejected the request/
        : outcome === "accepted"
          ? /Meta accepted the request/
          : /Unknown outcome: the message may have been accepted/,
    );
    expect(screen.queryByText(/Meta error code/)).not.toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("private-provider-message");
    expect(document.body).not.toHaveTextContent("987654321");
  });
});
