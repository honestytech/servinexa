import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ControlClient } from "@servinexa/api-client";
import type { MetaStockUpdate } from "@servinexa/contracts";
import { MetaAvailability, SellerStockCheck } from "../components/meta-stock";
import { render } from "./render";
import { languagePreference } from "../lib/locale";

const root = "/connect/apps/owned/providers/connection/commerce";
const product = {
  id: "67890",
  retailerId: "dress-red-M",
  name: "Red dress",
  price: "19.9900",
  currency: "USD",
  availability: "in stock",
};
const accepted = (): MetaStockUpdate => ({
  revision: 2,
  operation_id: "a".repeat(32),
  availability: "out of stock",
  state: "accepted",
});
describe("direct Meta stock controls", () => {
  it.each(["en", "fr"])(
    "formats observation and physical-check epoch seconds in %s",
    (language) => {
      localStorage.setItem(languagePreference, language);
      const client = { request: vi.fn() } as unknown as ControlClient;
      render(
        <>
          <MetaAvailability
            client={client}
            root={root}
            product={{
              ...product,
              stock_update: {
                ...accepted(),
                observed_availability: "in stock",
                observed_at: 1000,
              },
            }}
            enabled
            editable={false}
          />
          <SellerStockCheck
            client={client}
            root={root}
            reference="owned"
            initial={{ checked_at: 2000 }}
            enabled
            editable={false}
          />
        </>,
      );
      const locale = language === "fr" ? "fr-CD" : "en-US";
      expect(
        screen.getByText(
          new Date("1970-01-01T00:16:40Z").toLocaleString(locale),
          { exact: false },
        ),
      ).toBeVisible();
      expect(
        screen.getByText(
          new Date("1970-01-01T00:33:20Z").toLocaleString(locale),
          { exact: false },
        ),
      ).toBeVisible();
    },
  );
  it.each(["en", "fr"])(
    "requires individual confirmations and reports acceptance without inventing reservation or payment in %s",
    async (language) => {
      localStorage.setItem(languagePreference, language);
      const request = vi.fn(async () => accepted()),
        confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
      try {
        render(
          <MetaAvailability
            client={{ request } as unknown as ControlClient}
            root={root}
            product={product}
            enabled
            editable
          />,
        );
        expect(request).not.toHaveBeenCalled();
        const update = screen.getByRole("button", {
          name:
            language === "fr"
              ? "Marquer Red dress comme indisponible"
              : "Mark Red dress as unavailable",
        });
        fireEvent.click(update);
        expect(request).not.toHaveBeenCalled();
        confirm.mockReturnValue(true);
        fireEvent.click(update);
        await screen.findByText(
          language === "fr" ? /Meta a accepté/ : /Meta accepted/,
        );
        expect(request).toHaveBeenCalledWith(
          root + "/products/67890/availability",
          {
            request_id: expect.stringMatching(/^[a-f0-9]{32}$/),
            expected_revision: 0,
            expected_availability: "in stock",
            retailer_id: "dress-red-M",
            availability: "out of stock",
            confirmProviderCalls: true,
          },
        );
        expect(screen.queryByText("Payment verified")).not.toBeInTheDocument();
        expect(
          screen.queryByRole("button", { name: /^Mark |^Marquer / }),
        ).not.toBeInTheDocument();
      } finally {
        confirm.mockRestore();
      }
    },
  );
  it("keeps an unknown operation fenced after observing the desired availability", async () => {
    const unknown = { ...accepted(), state: "unknown" as const, revision: 1 };
    const request = vi.fn(async () => ({
      ...unknown,
      observed_availability: "out of stock",
      observed_at: 1000,
    }));
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    try {
      render(
        <MetaAvailability
          client={{ request } as unknown as ControlClient}
          root={root}
          product={{ ...product, stock_update: unknown }}
          enabled
          editable
        />,
      );
      fireEvent.click(
        screen.getByRole("button", {
          name: "Refresh Meta availability for Red dress",
        }),
      );
      await screen.findByText(/Meta last reported: out of stock/);
      expect(
        screen.queryByRole("button", { name: /^Mark / }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByText(/operator recovery is required/),
      ).toBeInTheDocument();
      expect(request).toHaveBeenCalledWith(
        root + "/products/67890/availability/observe",
        { confirmProviderCalls: true },
      );
    } finally {
      confirm.mockRestore();
    }
  });
  it("retains a newer unknown operation and revision when a stale catalog arrives", async () => {
    const unknown = { ...accepted(), state: "unknown" as const, revision: 4 };
    const request = vi.fn(async () => ({
      ...unknown,
      observed_availability: "out of stock",
      observed_at: 1000,
    }));
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    try {
      const client = { request } as unknown as ControlClient;
      const result = render(
        <MetaAvailability
          client={client}
          root={root}
          product={{ ...product, stock_update: unknown }}
          enabled
          editable
        />,
      );
      fireEvent.click(
        screen.getByRole("button", {
          name: "Refresh Meta availability for Red dress",
        }),
      );
      await screen.findByText(/Meta last reported: out of stock/);
      result.rerender(
        <MetaAvailability
          client={client}
          root={root}
          product={{
            ...product,
            availability: "out of stock",
            stock_update: accepted(),
          }}
          enabled
          editable
        />,
      );
      expect(
        screen.queryByRole("button", { name: /^Mark / }),
      ).not.toBeInTheDocument();
      expect(screen.getByText(/operator recovery is required/)).toBeVisible();
      expect(request).toHaveBeenCalledOnce();
    } finally {
      confirm.mockRestore();
    }
  });
  it("records physical checks without calling a payment provider and preserves read-only history", async () => {
    const request = vi.fn(async () => ({ checked_at: 1000 }));
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    try {
      const client = { request } as unknown as ControlClient;
      const result = render(
        <SellerStockCheck
          client={client}
          root={root}
          reference="owned"
          enabled
          editable
        />,
      );
      fireEvent.click(
        screen.getByRole("button", { name: "Record physical stock check" }),
      );
      await screen.findByText("Seller stock check recorded");
      expect(request).toHaveBeenCalledOnce();
      expect(request).toHaveBeenCalledWith(
        root + "/requests/owned/stock-check",
        {
          request_id: expect.stringMatching(/^[a-f0-9]{32}$/),
          confirmPhysicalAvailability: true,
        },
      );
      result.rerender(
        <SellerStockCheck
          client={client}
          root={root}
          reference="owned"
          initial={{ checked_at: 1000 }}
          enabled
          editable={false}
        />,
      );
      expect(
        screen.getByRole("button", { name: "Record physical stock check" }),
      ).toBeDisabled();
      expect(
        screen.getByText(/not a reservation, accepted order or payment/),
      ).toBeInTheDocument();
    } finally {
      confirm.mockRestore();
    }
  });
  it.each([1500, 3000])(
    "keeps a physical check active through a history reload at %i and retains the newest timestamp",
    async (historyAt) => {
      let resolve!: (check: { checked_at: number }) => void;
      const request = vi.fn(
        () =>
          new Promise<{ checked_at: number }>((done) => {
            resolve = done;
          }),
      );
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
      const client = { request } as unknown as ControlClient;
      try {
        const result = render(
          <SellerStockCheck
            client={client}
            root={root}
            reference="owned"
            initial={{ checked_at: 1000 }}
            historyRefresh={1}
            enabled
            editable
          />,
        );
        fireEvent.click(
          screen.getByRole("button", { name: "Record physical stock check" }),
        );
        result.rerender(
          <SellerStockCheck
            client={client}
            root={root}
            reference="owned"
            initial={{ checked_at: historyAt }}
            historyRefresh={2}
            enabled
            editable
          />,
        );
        expect(
          screen.getByRole("button", { name: "Record physical stock check" }),
        ).toBeDisabled();
        fireEvent.click(
          screen.getByRole("button", { name: "Record physical stock check" }),
        );
        expect(request).toHaveBeenCalledOnce();
        await act(async () => resolve({ checked_at: 2000 }));
        const newestDate = new Date(
          Math.max(historyAt, 2000) * 1000,
        ).toLocaleString("en-US");
        expect(screen.getByText(newestDate, { exact: false })).toBeVisible();
        expect(
          screen.getByRole("button", { name: "Record physical stock check" }),
        ).toBeEnabled();
        result.rerender(
          <SellerStockCheck
            client={client}
            root={root}
            reference="owned"
            initial={{ checked_at: 1000 }}
            historyRefresh={3}
            enabled
            editable
          />,
        );
        expect(screen.getByText(newestDate, { exact: false })).toBeVisible();
        expect(request).toHaveBeenCalledOnce();
      } finally {
        confirm.mockRestore();
      }
    },
  );
  it("discards a delayed result after switching the product", async () => {
    let resolve!: (view: MetaStockUpdate) => void;
    const request = vi.fn(
      () =>
        new Promise<MetaStockUpdate>((done) => {
          resolve = done;
        }),
    );
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    try {
      const client = { request } as unknown as ControlClient;
      const result = render(
        <MetaAvailability
          client={client}
          root={root}
          product={product}
          enabled
          editable
        />,
      );
      fireEvent.click(
        screen.getByRole("button", { name: "Mark Red dress as unavailable" }),
      );
      await waitFor(() => expect(resolve).toBeDefined());
      result.rerender(
        <MetaAvailability
          client={client}
          root={root}
          product={{ ...product, id: "98765", name: "Blue dress" }}
          enabled
          editable
        />,
      );
      await act(async () => resolve(accepted()));
      expect(screen.queryByText(/Meta accepted/)).not.toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Mark Blue dress as unavailable" }),
      ).toBeEnabled();
    } finally {
      confirm.mockRestore();
    }
  });
});
