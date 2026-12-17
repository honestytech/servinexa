import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ControlClient } from "@servinexa/api-client";
import type { MetaStockUpdate } from "@servinexa/contracts";
import MetaCommerce from "../components/meta-commerce";
import { render } from "./render";
import { languagePreference } from "../lib/locale";

function fixture() {
  const request = vi.fn<(path: string, body?: unknown) => Promise<unknown>>(
    async (path) => {
      if (path.endsWith("/commerce"))
        return {
          configured: true,
          catalog_id: "12345",
          accepts_order_requests: true,
          availability_configured: true,
        };
      if (path.endsWith("/catalog"))
        return {
          products: [
            {
              id: "67890",
              retailerId: "dress-red-M",
              name: "Red dress",
              price: "19.9900",
              currency: "USD",
              availability: "in stock",
            },
          ],
          hasMore: false,
        };
      return {
        items: [
          {
            reference: "a".repeat(32),
            received_at: 1000,
            status: "request_received",
            catalog_id: "12345",
            text: "Size M please",
            items: [
              {
                retailer_id: "dress-red-M",
                quantity: 2,
                submitted_price: "19.9900",
                currency: "USD",
              },
            ],
          },
        ],
        next_cursor: null,
      };
    },
  );
  return { request, client: { request } as unknown as ControlClient };
}
describe("Meta catalog and request presentation", () => {
  it.each(["en", "fr"])(
    "requires confirmation for each real catalog read and preserves provider values in %s",
    async (language) => {
      localStorage.setItem(languagePreference, language);
      const { client, request } = fixture();
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
      try {
        render(
          <MetaCommerce
            client={client}
            application="owned"
            connection="connection"
            editable
          />,
        );
        const read = await screen.findByRole("button", {
          name:
            language === "fr" ? "Lire le catalogue Meta" : "Read Meta catalog",
        });
        expect(request).toHaveBeenCalledTimes(1);
        fireEvent.click(read);
        expect(request).toHaveBeenCalledTimes(1);
        confirm.mockReturnValue(true);
        fireEvent.click(read);
        await screen.findByText("Red dress");
        expect(request.mock.calls[1]).toEqual([
          "/connect/apps/owned/providers/connection/commerce/catalog",
          { confirmProviderCalls: true },
        ]);
        expect(screen.getByText(/19\.9900 USD/)).toBeInTheDocument();
        expect(
          screen.getByText(
            language === "fr" ? /Les paniers envoyés/ : /Submitted carts/,
          ),
        ).toBeInTheDocument();
      } finally {
        confirm.mockRestore();
      }
    },
  );
  it("allows read-only users to inspect requests without enabling provider calls", async () => {
    const { client, request } = fixture();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      render(
        <MetaCommerce
          client={client}
          application="owned"
          connection="connection"
          editable={false}
        />,
      );
      expect(
        await screen.findByRole("button", { name: "Read Meta catalog" }),
      ).toBeDisabled();
      fireEvent.click(
        screen.getByRole("button", { name: "Load order requests" }),
      );
      await screen.findByText("Size M please");
      expect(
        request.mock.calls.every(([path]) => !path.endsWith("/catalog")),
      ).toBe(true);
      expect(screen.getByText("Request received")).toBeInTheDocument();
      expect(
        screen.getByText(
          new Date("1970-01-01T00:16:40Z").toLocaleString("en-US"),
        ),
      ).toBeVisible();
      expect(
        screen.getByText(
          "Only a Developer can record stock checks or update Meta availability.",
        ),
      ).toBeVisible();
      expect(errors).not.toHaveBeenCalled();
    } finally {
      errors.mockRestore();
    }
  });
  it.each(["en", "fr"])(
    "keeps a failed initial status visible and retries without making provider calls in %s",
    async (language) => {
      localStorage.setItem(languagePreference, language);
      const { client, request } = fixture();
      request.mockRejectedValueOnce(new Error("Unavailable"));
      request.mockRejectedValueOnce(new Error("Still unavailable"));
      render(
        <MetaCommerce
          client={client}
          application="owned"
          connection="connection"
          editable={false}
        />,
      );
      const retryName =
        language === "fr"
          ? "Réessayer de charger les informations commerciales"
          : "Retry loading commerce information";
      await screen.findByRole("alert");
      await act(async () => {});
      expect(screen.getByRole("alert")).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: retryName }));
      await screen.findByRole("alert");
      fireEvent.click(screen.getByRole("button", { name: retryName }));
      expect(
        await screen.findByRole("button", {
          name:
            language === "fr" ? "Lire le catalogue Meta" : "Read Meta catalog",
        }),
      ).toBeDisabled();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(request).toHaveBeenCalledTimes(3);
      expect(
        request.mock.calls.every(([path]) => path.endsWith("/commerce")),
      ).toBe(true);
      fireEvent.click(
        screen.getByRole("button", {
          name:
            language === "fr"
              ? "Charger les demandes de commande"
              : "Load order requests",
        }),
      );
      await screen.findByText("Size M please");
      expect(
        screen.getByText(
          new Date("1970-01-01T00:16:40Z").toLocaleString(
            language === "fr" ? "fr-CD" : "en-US",
          ),
        ),
      ).toBeVisible();
    },
  );
  it("uses fresh catalog availability and shares an explicit observation with the row and next write", async () => {
    const { client, request } = fixture();
    const historical: MetaStockUpdate = {
      revision: 2,
      operation_id: "b".repeat(32),
      state: "not_sent",
      availability: "out of stock",
      observed_availability: "out of stock",
      observed_at: 1000,
    };
    const baseRequest = request.getMockImplementation()!;
    request.mockImplementation(async (path, body) => {
      if (path.endsWith("/catalog"))
        return {
          products: [
            {
              id: "67890",
              retailerId: "dress-red-M",
              name: "Red dress",
              price: "19.9900",
              currency: "USD",
              availability: "in stock",
              stock_update: historical,
            },
          ],
          hasMore: false,
        };
      if (path.endsWith("/observe"))
        return { ...historical, revision: 3, observed_at: 2000 };
      if (path.endsWith("/availability"))
        return {
          ...historical,
          revision:
            (body as { expected_revision: number }).expected_revision + 1,
          observed_availability: undefined,
          observed_at: undefined,
        };
      return baseRequest(path, body);
    });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    try {
      render(
        <MetaCommerce
          client={client}
          application="owned"
          connection="connection"
          editable
        />,
      );
      const read = await screen.findByRole("button", {
        name: "Read Meta catalog",
      });
      fireEvent.click(read);
      await screen.findByText("Red dress");
      const row = screen.getByText("Red dress").closest("li")!;
      expect(row).toHaveTextContent("19.9900 USD — in stock");
      fireEvent.click(
        screen.getByRole("button", { name: "Mark Red dress as unavailable" }),
      );
      await waitFor(() =>
        expect(request).toHaveBeenLastCalledWith(
          expect.stringContaining("/availability"),
          expect.objectContaining({
            expected_revision: 2,
            expected_availability: "in stock",
          }),
        ),
      );
      await waitFor(() =>
        expect(
          screen.getByRole("button", {
            name: "Refresh Meta availability for Red dress",
          }),
        ).toBeEnabled(),
      );
      fireEvent.click(
        screen.getByRole("button", {
          name: "Refresh Meta availability for Red dress",
        }),
      );
      await waitFor(() =>
        expect(row).toHaveTextContent("19.9900 USD — out of stock"),
      );
      fireEvent.click(
        screen.getByRole("button", { name: "Mark Red dress as available" }),
      );
      await waitFor(() =>
        expect(request).toHaveBeenLastCalledWith(
          expect.stringContaining("/availability"),
          expect.objectContaining({
            expected_revision: 3,
            expected_availability: "out of stock",
          }),
        ),
      );
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Mark Red dress as available" }),
        ).toBeEnabled(),
      );
      fireEvent.click(read);
      await waitFor(() =>
        expect(row).toHaveTextContent("19.9900 USD — in stock"),
      );
      fireEvent.click(
        screen.getByRole("button", { name: "Mark Red dress as unavailable" }),
      );
      await waitFor(() =>
        expect(request).toHaveBeenLastCalledWith(
          expect.stringContaining("/availability"),
          expect.objectContaining({
            expected_revision: 4,
            expected_availability: "in stock",
          }),
        ),
      );
    } finally {
      confirm.mockRestore();
    }
  });
  it("discards a delayed status failure after switching the connection", async () => {
    const { client, request } = fixture();
    let reject!: (error: Error) => void;
    request.mockImplementationOnce(
      () =>
        new Promise((_, fail) => {
          reject = fail;
        }),
    );
    const result = render(
      <MetaCommerce
        client={client}
        application="owned"
        connection="first"
        editable
      />,
    );
    result.rerender(
      <MetaCommerce
        client={client}
        application="owned"
        connection="second"
        editable
      />,
    );
    await screen.findByRole("button", { name: "Read Meta catalog" });
    await act(async () => reject(new Error("Old connection failed")));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Read Meta catalog" }),
    ).toBeEnabled();
  });
  it("discards delayed requests and catalog data when the connection changes", async () => {
    const { client, request } = fixture();
    let resolve!: (value: unknown) => void;
    request.mockImplementation(async (path: string) =>
      path.endsWith("/requests")
        ? new Promise((done) => {
            resolve = done;
          })
        : {
            configured: true,
            catalog_id: "12345",
            accepts_order_requests: true,
          },
    );
    const result = render(
      <MetaCommerce
        client={client}
        application="owned"
        connection="first"
        editable
      />,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Load order requests" }),
    );
    await waitFor(() => expect(resolve).toBeDefined());
    result.rerender(
      <MetaCommerce
        client={client}
        application="owned"
        connection="second"
        editable
      />,
    );
    await act(async () =>
      resolve({
        items: [
          {
            reference: "old",
            received_at: 1000,
            text: "Stale shopper",
            items: [],
          },
        ],
        next_cursor: null,
      }),
    );
    expect(screen.queryByText("Stale shopper")).not.toBeInTheDocument();
  });
});
