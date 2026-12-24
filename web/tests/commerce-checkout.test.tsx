import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useLayoutEffect } from "react";
import type { ControlClient } from "@servinexa/api-client";
import type { CommerceCheckoutView } from "@servinexa/contracts";
import CommerceCheckout from "../components/commerce-checkout";
import { render } from "./render";
import { languagePreference } from "../lib/locale";
import { checkoutSnapshotFixture } from "../../tests/fixtures/commerce-checkout";

const initial = (): CommerceCheckoutView => ({
  revision: 2,
  snapshot: { ...checkoutSnapshotFixture(), expires_at: 4102444800 },
  operation: {
    id: "a".repeat(32),
    command: "checkout.create",
    state: "succeeded",
  },
});
const root = "/connect/apps/owned/providers/connection/commerce";
describe("hosted checkout controls", () => {
  it("does not discard a command begun before passive mount effects finish", async () => {
    let reject!: (error: Error) => void;
    const request = vi.fn(
      () =>
        new Promise<CommerceCheckoutView>((_, fail) => {
          reject = fail;
        }),
    );
    const client = { request } as unknown as ControlClient;
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    function ActivateOnCommit() {
      useLayoutEffect(() => {
        screen.getByRole("button", { name: "Create checkout" }).click();
      }, []);
      return (
        <CommerceCheckout
          client={client}
          root={root}
          reference="owned"
          historyRefresh={1}
          enabled
          editable
        />
      );
    }
    try {
      render(<ActivateOnCommit />);
      expect(request).toHaveBeenCalledOnce();
      await act(async () => reject(new Error("Rejected before intent")));
      expect(screen.getByRole("alert")).toBeVisible();
      expect(
        screen.getByRole("button", { name: "Create checkout" }),
      ).toBeDisabled();
    } finally {
      confirm.mockRestore();
    }
  });
  it.each(["en", "fr"])(
    "identifies every selected action and request in its own provider confirmation in %s",
    async (language) => {
      localStorage.setItem(languagePreference, language);
      const requestLabel =
        language === "fr" ? "Demande reçue 2" : "Request received 2";
      const actions = [
        ["checkout.create", "Create checkout", "Créer le paiement"],
        ["payment.verify", "Verify payment", "Vérifier le paiement"],
        ["stock.commit", "Commit reserved stock", "Déduire le stock réservé"],
        [
          "checkout.cancel",
          "Cancel checkout and release stock",
          "Annuler le paiement et libérer le stock",
        ],
        ["stock.sync", "Sync Meta stock", "Synchroniser le stock Meta"],
        ["reconcile", "Reconcile operation", "Rapprocher l’opération"],
      ] as const;
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
      try {
        for (const [command, english, french] of actions) {
          const view = command === "checkout.create" ? undefined : initial();
          if (view) {
            if (command === "stock.commit" || command === "stock.sync")
              view.snapshot!.payment = "paid";
            if (command === "stock.sync") {
              view.snapshot!.stock = "committed";
              view.snapshot!.catalog = "pending";
            }
            if (command === "reconcile") view.operation.state = "unknown";
          }
          const request = vi.fn(async () => initial());
          const result = render(
            <CommerceCheckout
              client={{ request } as unknown as ControlClient}
              root={root}
              reference="owned-request"
              requestLabel={requestLabel}
              initial={view}
              enabled
              editable
            />,
          );
          try {
            confirm.mockClear();
            confirm.mockReturnValue(false);
            const action = language === "fr" ? french : english;
            const button = screen.getByRole("button", { name: action });
            fireEvent.click(button);
            const message =
              language === "fr"
                ? `Confirmer « ${action} » pour « ${requestLabel} » ? Cette action appelle le fournisseur commercial approuvé et peut modifier le paiement ou le stock. Servinexa ne traite aucune donnée de carte.`
                : `Confirm "${action}" for "${requestLabel}"? This calls the approved commerce provider and may change payment or stock. No card details are handled by Servinexa.`;
            expect(confirm).toHaveBeenLastCalledWith(message);
            expect(request).not.toHaveBeenCalled();
            confirm.mockReturnValue(true);
            await act(async () => fireEvent.click(button));
            expect(confirm).toHaveBeenCalledTimes(2);
            expect(confirm).toHaveBeenLastCalledWith(message);
            expect(request).toHaveBeenCalledOnce();
            expect(request).toHaveBeenCalledWith(
              root +
                "/requests/owned-request/checkout" +
                (command === "reconcile" ? "/reconcile" : ""),
              command === "reconcile"
                ? { confirmProviderCalls: true }
                : expect.objectContaining({
                    command,
                    expected_revision: view?.revision ?? 0,
                    confirmProviderCalls: true,
                  }),
            );
          } finally {
            result.unmount();
          }
        }
      } finally {
        confirm.mockRestore();
      }
    },
  );
  it.each(["en", "fr"])(
    "requires explicit confirmation and never equates checkout with paid in %s",
    async (language) => {
      localStorage.setItem(languagePreference, language);
      const request = vi.fn(async () => initial());
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
      try {
        render(
          <CommerceCheckout
            client={{ request } as unknown as ControlClient}
            root={root}
            reference="owned-request"
            enabled
            editable
          />,
        );
        const create = screen.getByRole("button", {
          name: language === "fr" ? "Créer le paiement" : "Create checkout",
        });
        fireEvent.click(create);
        expect(request).not.toHaveBeenCalled();
        confirm.mockReturnValue(true);
        fireEvent.click(create);
        await screen.findByText(
          language === "fr" ? "Paiement non vérifié" : "Payment not verified",
        );
        expect(request).toHaveBeenCalledWith(
          root + "/requests/owned-request/checkout",
          expect.objectContaining({
            command: "checkout.create",
            expected_revision: 0,
            confirmProviderCalls: true,
            request_id: expect.stringMatching(/^[a-f0-9]{32}$/),
          }),
        );
        expect(screen.getByRole("link")).toHaveAttribute(
          "href",
          "https://pay.example/checkout/synthetic",
        );
        expect(
          screen.getByText(
            new Date("2100-01-01T00:00:00Z").toLocaleString(
              language === "fr" ? "fr-CD" : "en-US",
            ),
            { exact: false },
          ),
        ).toBeInTheDocument();
        expect(
          screen.queryByRole("button", {
            name:
              language === "fr"
                ? "Déduire le stock réservé"
                : "Commit reserved stock",
          }),
        ).not.toBeInTheDocument();
      } finally {
        confirm.mockRestore();
      }
    },
  );
  it("only offers reconciliation for an unknown write and keeps read-only history inspectable", async () => {
    const view = initial();
    view.operation.state = "unknown";
    view.snapshot = null;
    const request = vi.fn(async () => ({ ...initial(), revision: 3 })),
      confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    try {
      const client = { request } as unknown as ControlClient;
      const result = render(
        <CommerceCheckout
          client={client}
          root={root}
          reference="owned-request"
          initial={view}
          enabled
          editable
        />,
      );
      expect(
        screen.queryByRole("button", { name: "Create checkout" }),
      ).not.toBeInTheDocument();
      fireEvent.click(
        screen.getByRole("button", { name: "Reconcile operation" }),
      );
      await screen.findByText("Payment not verified");
      expect(request).toHaveBeenCalledWith(
        root + "/requests/owned-request/checkout/reconcile",
        { confirmProviderCalls: true },
      );
      result.rerender(
        <CommerceCheckout
          client={client}
          root={root}
          reference="owned-request"
          initial={initial()}
          enabled
          editable={false}
        />,
      );
      expect(
        screen.getByRole("button", { name: "Verify payment" }),
      ).toBeDisabled();
      expect(
        screen.getByRole("button", {
          name: "Cancel checkout and release stock",
        }),
      ).toBeDisabled();
    } finally {
      confirm.mockRestore();
    }
  });
  it("discards delayed payment results after switching the request", async () => {
    let resolve!: (value: CommerceCheckoutView) => void;
    const request = vi.fn(
      async () =>
        new Promise<CommerceCheckoutView>((done) => {
          resolve = done;
        }),
    );
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    try {
      const client = { request } as unknown as ControlClient;
      const result = render(
        <CommerceCheckout
          client={client}
          root={root}
          reference="first"
          initial={initial()}
          enabled
          editable
        />,
      );
      fireEvent.click(screen.getByRole("button", { name: "Verify payment" }));
      await waitFor(() => expect(resolve).toBeDefined());
      result.rerender(
        <CommerceCheckout
          client={client}
          root={root}
          reference="second"
          enabled
          editable
        />,
      );
      const paid = initial();
      paid.snapshot!.payment = "paid";
      await act(async () => resolve(paid));
      expect(screen.queryByText("Payment verified")).not.toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Create checkout" }),
      ).toBeEnabled();
    } finally {
      confirm.mockRestore();
    }
  });
  it.each(["paid", "unknown"] as const)(
    "keeps an active command busy through history refresh and preserves its newer %s result",
    async (outcome) => {
      let resolve!: (value: CommerceCheckoutView) => void;
      const request = vi.fn(
        () =>
          new Promise<CommerceCheckoutView>((done) => {
            resolve = done;
          }),
      );
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
      const client = { request } as unknown as ControlClient;
      try {
        const result = render(
          <CommerceCheckout
            client={client}
            root={root}
            reference="owned"
            initial={initial()}
            historyRefresh={1}
            enabled
            editable
          />,
        );
        fireEvent.click(screen.getByRole("button", { name: "Verify payment" }));
        result.rerender(
          <CommerceCheckout
            client={client}
            root={root}
            reference="owned"
            initial={initial()}
            historyRefresh={2}
            enabled
            editable
          />,
        );
        expect(
          screen.getByRole("button", { name: "Verify payment" }),
        ).toBeDisabled();
        fireEvent.click(screen.getByRole("button", { name: "Verify payment" }));
        expect(request).toHaveBeenCalledOnce();
        const settled = initial();
        settled.revision = 4;
        if (outcome === "paid") settled.snapshot!.payment = "paid";
        else settled.operation.state = "unknown";
        await act(async () => resolve(settled));
        result.rerender(
          <CommerceCheckout
            client={client}
            root={root}
            reference="owned"
            initial={initial()}
            historyRefresh={3}
            enabled
            editable
          />,
        );
        if (outcome === "paid") {
          expect(screen.getByText("Payment verified")).toBeVisible();
          expect(
            screen.getByRole("button", { name: "Commit reserved stock" }),
          ).toBeEnabled();
        } else {
          expect(screen.getByText(/Outcome unknown/)).toBeVisible();
          expect(
            screen.getByRole("button", { name: "Reconcile operation" }),
          ).toBeEnabled();
          expect(
            screen.queryByRole("button", { name: "Verify payment" }),
          ).not.toBeInTheDocument();
        }
        expect(request).toHaveBeenCalledOnce();
      } finally {
        confirm.mockRestore();
      }
    },
  );
  it("does not replace a newer unknown history revision with a delayed paid command result", async () => {
    let resolve!: (value: CommerceCheckoutView) => void;
    const request = vi.fn(
      () =>
        new Promise<CommerceCheckoutView>((done) => {
          resolve = done;
        }),
    );
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const client = { request } as unknown as ControlClient;
    try {
      const result = render(
        <CommerceCheckout
          client={client}
          root={root}
          reference="owned"
          initial={initial()}
          historyRefresh={1}
          enabled
          editable
        />,
      );
      fireEvent.click(screen.getByRole("button", { name: "Verify payment" }));
      const unknown = initial();
      unknown.revision = 5;
      unknown.operation.state = "unknown";
      result.rerender(
        <CommerceCheckout
          client={client}
          root={root}
          reference="owned"
          initial={unknown}
          historyRefresh={2}
          enabled
          editable
        />,
      );
      expect(
        screen.getByRole("button", { name: "Reconcile operation" }),
      ).toBeDisabled();
      const paid = initial();
      paid.revision = 4;
      paid.snapshot!.payment = "paid";
      await act(async () => resolve(paid));
      expect(screen.getByText(/Outcome unknown/)).toBeVisible();
      expect(
        screen.getByRole("button", { name: "Reconcile operation" }),
      ).toBeEnabled();
      expect(
        screen.queryByRole("button", { name: "Commit reserved stock" }),
      ).not.toBeInTheDocument();
      result.rerender(
        <CommerceCheckout
          client={client}
          root={root}
          reference="owned"
          initial={initial()}
          historyRefresh={3}
          enabled
          editable
        />,
      );
      expect(screen.getByText(/Outcome unknown/)).toBeVisible();
    } finally {
      confirm.mockRestore();
    }
  });
  it("hides expired checkout links without hiding payment verification or reservation release", () => {
    const view = initial();
    view.snapshot!.expires_at = 1000;
    render(
      <CommerceCheckout
        client={{ request: vi.fn() } as unknown as ControlClient}
        root={root}
        reference="expired"
        initial={view}
        enabled
        editable
      />,
    );
    expect(screen.getByText("Checkout expired")).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Verify payment" }),
    ).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "Cancel checkout and release stock" }),
    ).toBeEnabled();
  });
  it.each([1_000, 2_147_484_647])(
    "expires an open checkout after %i ms, including delays beyond the timer limit",
    async (delay) => {
      vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
      vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
      const view = initial();
      view.snapshot!.expires_at = (Date.now() + delay) / 1000;
      const request = vi.fn();
      const result = render(
        <CommerceCheckout
          client={{ request } as unknown as ControlClient}
          root={root}
          reference="live"
          initial={view}
          enabled
          editable
        />,
      );
      try {
        expect(screen.getByRole("link")).toBeVisible();
        await act(async () => vi.advanceTimersByTime(delay - 1));
        expect(screen.getByRole("link")).toBeVisible();
        expect(screen.queryByText("Checkout expired")).not.toBeInTheDocument();
        await act(async () => vi.advanceTimersByTime(1));
        expect(screen.queryByRole("link")).not.toBeInTheDocument();
        expect(screen.getByText("Checkout expired")).toBeVisible();
        expect(
          screen.getByRole("button", { name: "Verify payment" }),
        ).toBeEnabled();
        expect(
          screen.getByRole("button", {
            name: "Cancel checkout and release stock",
          }),
        ).toBeEnabled();
        expect(request).not.toHaveBeenCalled();
      } finally {
        result.unmount();
        vi.useRealTimers();
      }
    },
  );
  it("cleans up expiration timers when switching scope and unmounting", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const client = { request: vi.fn() } as unknown as ControlClient;
    const first = initial();
    first.snapshot!.expires_at = Date.now() / 1000 + 1;
    const second = initial();
    second.snapshot!.expires_at = Date.now() / 1000 + 10;
    const schedule = vi.spyOn(globalThis, "setTimeout");
    const clear = vi.spyOn(globalThis, "clearTimeout");
    const result = render(
      <CommerceCheckout
        client={client}
        root={root}
        reference="first"
        initial={first}
        enabled
        editable
      />,
    );
    try {
      const firstTimer =
        schedule.mock.results[
          schedule.mock.calls.findIndex(([, delay]) => delay === 1000)
        ].value;
      result.rerender(
        <CommerceCheckout
          client={client}
          root={root}
          reference="second"
          initial={second}
          enabled
          editable
        />,
      );
      expect(clear).toHaveBeenCalledWith(firstTimer);
      await act(async () => vi.advanceTimersByTime(1000));
      expect(screen.getByRole("link")).toBeVisible();
      expect(screen.queryByText("Checkout expired")).not.toBeInTheDocument();
      const secondTimer =
        schedule.mock.results[
          schedule.mock.calls.findLastIndex(([, delay]) => delay === 10000)
        ].value;
      clear.mockClear();
      result.unmount();
      expect(clear).toHaveBeenCalledWith(secondTimer);
    } finally {
      result.unmount();
      schedule.mockRestore();
      clear.mockRestore();
      vi.useRealTimers();
    }
  });
});
