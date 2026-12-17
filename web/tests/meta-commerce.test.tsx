import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ControlClient } from "@servinexa/api-client";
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
