import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ControlClient } from "@servinexa/api-client";
import type {
  CommerceCheckoutView,
  MetaCommerceRequestPage,
  MetaStockUpdate,
} from "@servinexa/contracts";
import MetaCommerce from "../components/meta-commerce";
import { render } from "./render";
import { languagePreference } from "../lib/locale";
import { checkoutSnapshotFixture } from "../../tests/fixtures/commerce-checkout";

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
      expect(
        screen.getByRole("heading", { name: "Request received 1" }),
      ).toBeInTheDocument();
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
    "clears first-attempt errors only after a successful history reload, without retrying either operation in %s",
    async (language) => {
      localStorage.setItem(languagePreference, language);
      const { client, request } = fixture();
      const base = request.getMockImplementation()!;
      let historyFails = false;
      request.mockImplementation(async (path, body) => {
        if (path.endsWith("/checkout") || path.endsWith("/stock-check"))
          throw new Error("Rejected before saving intent");
        if (path.endsWith("/requests") && historyFails)
          throw new Error("History unavailable");
        const value = await base(path, body);
        return path.endsWith("/commerce")
          ? { ...(value as object), checkout_configured: true }
          : value;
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
        const load = await screen.findByRole("button", {
          name:
            language === "fr"
              ? "Charger les demandes de commande"
              : "Load order requests",
        });
        fireEvent.click(load);
        const create = await screen.findByRole("button", {
          name: language === "fr" ? "Créer le paiement" : "Create checkout",
        });
        expect(create).toBeEnabled();
        fireEvent.click(create);
        expect(request).toHaveBeenLastCalledWith(
          expect.stringContaining("/checkout"),
          expect.objectContaining({ command: "checkout.create" }),
        );
        await screen.findByRole("alert");
        const record = screen.getByRole("button", {
          name:
            language === "fr"
              ? "Enregistrer la vérification du stock physique"
              : "Record physical stock check",
        });
        fireEvent.click(record);
        await waitFor(() =>
          expect(screen.getAllByRole("alert")).toHaveLength(2),
        );
        expect(create).toBeDisabled();
        expect(record).toBeDisabled();
        historyFails = true;
        fireEvent.click(load);
        await waitFor(() =>
          expect(screen.getAllByRole("alert")).toHaveLength(3),
        );
        expect(create).toBeDisabled();
        expect(record).toBeDisabled();
        fireEvent.click(
          screen.getByRole("button", {
            name:
              language === "fr"
                ? "Lire le catalogue Meta"
                : "Read Meta catalog",
          }),
        );
        await screen.findByText("Red dress");
        expect(create).toBeDisabled();
        expect(record).toBeDisabled();
        historyFails = false;
        fireEvent.click(load);
        await waitFor(() => {
          expect(create).toBeEnabled();
          expect(record).toBeEnabled();
        });
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
        expect(
          request.mock.calls.filter(([path]) => path.endsWith("/checkout")),
        ).toHaveLength(1);
        expect(
          request.mock.calls.filter(([path]) => path.endsWith("/stock-check")),
        ).toHaveLength(1);
      } finally {
        confirm.mockRestore();
      }
    },
  );
  it("does not let an already-running history load clear newer checkout or physical-check failures", async () => {
    const { client, request } = fixture();
    const base = request.getMockImplementation()!;
    let deferHistory = false;
    let resolveHistory!: (page: MetaCommerceRequestPage) => void;
    const history = (await base("/requests")) as MetaCommerceRequestPage;
    request.mockImplementation(async (path, body) => {
      if (path.endsWith("/checkout") || path.endsWith("/stock-check"))
        throw new Error("Rejected before intent");
      if (path.endsWith("/requests") && deferHistory)
        return new Promise<MetaCommerceRequestPage>((done) => {
          resolveHistory = done;
        });
      const value = await base(path, body);
      return path.endsWith("/commerce")
        ? { ...(value as object), checkout_configured: true }
        : value;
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
      const load = await screen.findByRole("button", {
        name: "Load order requests",
      });
      await act(async () => {
        fireEvent.click(load);
      });
      const create = screen.getByRole("button", { name: "Create checkout" });
      const record = screen.getByRole("button", {
        name: "Record physical stock check",
      });
      deferHistory = true;
      fireEvent.click(load);
      expect(resolveHistory).toBeDefined();
      await act(async () => {
        fireEvent.click(create);
        fireEvent.click(record);
      });
      expect(screen.getAllByRole("alert")).toHaveLength(2);
      await act(async () => resolveHistory(history));
      expect(screen.getAllByRole("alert")).toHaveLength(2);
      expect(create).toBeDisabled();
      expect(record).toBeDisabled();
      deferHistory = false;
      await act(async () => {
        fireEvent.click(load);
      });
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(create).toBeEnabled();
      expect(record).toBeEnabled();
      expect(
        request.mock.calls.filter(([path]) => path.endsWith("/checkout")),
      ).toHaveLength(1);
      expect(
        request.mock.calls.filter(([path]) => path.endsWith("/stock-check")),
      ).toHaveLength(1);
    } finally {
      confirm.mockRestore();
    }
  });
  it.each(["en", "fr"])(
    "distinguishes every request and both customer identifiers in its nested copy controls in %s",
    async (language) => {
      localStorage.setItem(languagePreference, language);
      const { client, request } = fixture();
      const base = request.getMockImplementation()!;
      request.mockImplementation(async (path, body) => {
        const value = await base(path, body);
        if (!path.endsWith("/requests")) return value;
        const page = value as MetaCommerceRequestPage;
        return {
          ...page,
          items: ["a", "b"].map((id, index) => ({
            ...page.items[0],
            reference: id.repeat(32),
            bsuid: "synthetic-customer-" + id,
            phone: "+1202555010" + index,
            checkout: {
              revision: 2,
              snapshot: {
                ...checkoutSnapshotFixture(),
                expires_at: 4102444800,
              },
              operation: {
                id: id.repeat(32),
                command: "checkout.create",
                state: "succeeded",
              },
            } satisfies CommerceCheckoutView,
          })),
        };
      });
      render(
        <MetaCommerce
          client={client}
          application="owned"
          connection="connection"
          editable={false}
        />,
      );
      fireEvent.click(
        await screen.findByRole("button", {
          name:
            language === "fr"
              ? "Charger les demandes de commande"
              : "Load order requests",
        }),
      );
      const articles = await screen.findAllByRole("article");
      expect(articles).toHaveLength(2);
      const copyNames: string[] = [];
      articles.forEach((article, index) => {
        const label =
          (language === "fr" ? "Demande reçue " : "Request received ") +
          (index + 1);
        expect(
          within(article).getByRole("heading", { level: 5, name: label }),
        ).toBeVisible();
        within(article)
          .getAllByText(
            language === "fr" ? "Détails techniques" : "Technical details",
          )
          .forEach((summary) => fireEvent.click(summary));
        const copies = within(article).getAllByRole("button", {
          name: language === "fr" ? /^Copier / : /^Copy /,
        });
        expect(copies).toHaveLength(7);
        expect(
          within(article).getByRole("textbox", {
            name:
              language === "fr"
                ? "Identifiant client propre à l’entreprise"
                : "Customer business-scoped ID",
          }),
        ).toHaveValue("synthetic-customer-" + ["a", "b"][index]);
        expect(
          within(article).getByRole("textbox", {
            name:
              language === "fr"
                ? "Numéro de téléphone du client"
                : "Customer phone number",
          }),
        ).toHaveValue("+1202555010" + index);
        copies.forEach((button) => {
          const name = button.getAttribute("aria-label")!;
          expect(name).toContain(label);
          copyNames.push(name);
        });
      });
      expect(new Set(copyNames).size).toBe(copyNames.length);
      expect(
        request.mock.calls.every(
          ([path]) => path.endsWith("/commerce") || path.endsWith("/requests"),
        ),
      ).toBe(true);
    },
  );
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
  it("discards a delayed observation older than a catalog's unknown revision in both row and stock controls", async () => {
    const { client, request } = fixture();
    const base = request.getMockImplementation()!;
    const accepted: MetaStockUpdate = {
      revision: 2,
      operation_id: "b".repeat(32),
      state: "accepted",
      availability: "in stock",
      observed_availability: "in stock",
      observed_at: 1000,
    };
    const unknown: MetaStockUpdate = {
      revision: 3,
      operation_id: "c".repeat(32),
      state: "unknown",
      availability: "out of stock",
    };
    let catalogReads = 0;
    let resolve!: (update: MetaStockUpdate) => void;
    request.mockImplementation(async (path, body) => {
      if (path.endsWith("/observe"))
        return new Promise<MetaStockUpdate>((done) => {
          resolve = done;
        });
      const value = await base(path, body);
      if (!path.endsWith("/catalog")) return value;
      catalogReads++;
      return {
        products: [
          {
            id: "67890",
            retailerId: "dress-red-M",
            name: "Red dress",
            price: "19.9900",
            currency: "USD",
            availability: catalogReads === 1 ? "in stock" : "out of stock",
            stock_update: catalogReads === 2 ? unknown : accepted,
          },
        ],
        hasMore: false,
      };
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
      fireEvent.click(
        screen.getByRole("button", {
          name: "Refresh Meta availability for Red dress",
        }),
      );
      fireEvent.click(read);
      await screen.findByText(/operator recovery is required/);
      await act(async () =>
        resolve({
          ...accepted,
          observed_availability: "in stock",
          observed_at: 9999,
        }),
      );
      const row = screen.getByText("Red dress").closest("li")!;
      expect(row).toHaveTextContent("19.9900 USD — out of stock");
      expect(screen.getByText(/operator recovery is required/)).toBeVisible();
      expect(
        screen.queryByRole("button", { name: /^Mark / }),
      ).not.toBeInTheDocument();
      fireEvent.click(read);
      await waitFor(() => expect(catalogReads).toBe(3));
      expect(screen.getByText(/operator recovery is required/)).toBeVisible();
      expect(
        screen.queryByRole("button", { name: /^Mark / }),
      ).not.toBeInTheDocument();
    } finally {
      confirm.mockRestore();
    }
  });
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
  it("uses a later catalog reading after an explicit observation at the same stock-head revision", async () => {
    const { client, request } = fixture();
    const base = request.getMockImplementation()!;
    const head: MetaStockUpdate = {
      revision: 2,
      operation_id: "b".repeat(32),
      state: "accepted",
      availability: "in stock",
    };
    let catalogReads = 0;
    request.mockImplementation(async (path, body) => {
      if (path.endsWith("/observe"))
        return {
          ...head,
          observed_availability: "in stock",
          observed_at: 2000,
        };
      if (path.endsWith("/availability"))
        return { ...head, revision: 3, state: "unknown" };
      const value = await base(path, body);
      if (!path.endsWith("/catalog")) return value;
      catalogReads++;
      return {
        products: [
          {
            id: "67890",
            retailerId: "dress-red-M",
            name: "Red dress",
            price: "19.9900",
            currency: "USD",
            availability: catalogReads === 1 ? "in stock" : "out of stock",
            stock_update: head,
          },
        ],
        hasMore: false,
      };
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
      fireEvent.click(
        screen.getByRole("button", {
          name: "Refresh Meta availability for Red dress",
        }),
      );
      await screen.findByText(/Meta last reported: in stock/);
      fireEvent.click(read);
      const row = screen.getByText("Red dress").closest("li")!;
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
            expected_revision: 2,
            expected_availability: "out of stock",
          }),
        ),
      );
      await screen.findByText(/operator recovery is required/);
      expect(
        screen.queryByRole("button", { name: /^Mark / }),
      ).not.toBeInTheDocument();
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
