import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ControlClient } from "@servinexa/api-client";
import type {
  MetaCommerceSettingsHistoryEntry,
  MetaCommerceSettingsView,
} from "@servinexa/contracts";
import MetaCommerceSettingsPanel from "../components/meta-commerce-settings";
import MetaCommerce from "../components/meta-commerce";
import { languagePreference } from "../lib/locale";
import { render } from "./render";

const root = "/connect/apps/owned/providers/connection/commerce";
const observed: MetaCommerceSettingsView = {
  context: { phone_number_id: "789", provider_revision: 1 },
  revision: 1,
  observed: { is_cart_enabled: false, is_catalog_visible: true },
  observed_at: 1000,
};
const update = {
  operation_id: "a".repeat(32),
  state: "accepted" as const,
  is_cart_enabled: true,
  is_catalog_visible: true,
};
const clientFor = (request: ReturnType<typeof vi.fn>) =>
  ({ request }) as unknown as ControlClient;

afterEach(() => vi.restoreAllMocks());

describe("confirmed native WhatsApp settings", () => {
  it.each(["en", "fr"])(
    "requires separate read/write confirmation without inventing unknown values in %s",
    async (language) => {
      localStorage.setItem(languagePreference, language);
      const request = vi.fn(async (path: string) =>
        path.endsWith("/read")
          ? observed
          : { ...observed, revision: 3, read_required: true, update },
      );
      const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
      render(
        <MetaCommerceSettingsPanel
          client={clientFor(request)}
          root={root}
          editable
          readable
          writable
        />,
      );
      const read = screen.getByRole("button", {
        name:
          language === "fr"
            ? "Lire les paramètres WhatsApp"
            : "Read WhatsApp settings",
      });
      expect(request).not.toHaveBeenCalled();
      expect(
        screen.queryByRole("button", { name: /Enable cart|Activer le panier/ }),
      ).not.toBeInTheDocument();
      fireEvent.click(read);
      expect(request).not.toHaveBeenCalled();
      confirm.mockReturnValue(true);
      fireEvent.click(read);
      const enable = await screen.findByRole("button", {
        name:
          language === "fr"
            ? "Activer le panier dans WhatsApp"
            : "Enable cart in WhatsApp",
      });
      await waitFor(() => expect(enable).toBeEnabled());
      expect(request).toHaveBeenLastCalledWith(root + "/settings/read", {
        confirmProviderCalls: true,
      });
      expect(
        screen.getByText(language === "fr" ? "Désactivé" : "Disabled"),
      ).toBeVisible();
      expect(
        screen.getByText(
          new Date("1970-01-01T00:16:40Z").toLocaleString(
            language === "fr" ? "fr-CD" : "en-US",
          ),
          { exact: false },
        ),
      ).toBeVisible();
      confirm.mockReturnValue(false);
      fireEvent.click(enable);
      expect(request).toHaveBeenCalledTimes(1);
      confirm.mockReturnValue(true);
      fireEvent.click(enable);
      await screen.findByText(
        language === "fr"
          ? /Meta a accepté la modification/
          : /Meta accepted the settings/,
      );
      expect(request).toHaveBeenLastCalledWith(root + "/settings", {
        request_id: expect.stringMatching(/^[a-f0-9]{32}$/),
        expected_revision: 1,
        context: observed.context,
        is_cart_enabled: true,
        confirmProviderCalls: true,
      });
      expect(enable).toBeDisabled();
      expect(request).toHaveBeenCalledTimes(2);
      expect(
        screen.getByText(language === "fr" ? "Désactivé" : "Disabled"),
      ).toBeVisible();
    },
  );

  it("changes catalog visibility without rewriting a stale cart value", async () => {
    const request = vi.fn(async () => ({
      ...observed,
      revision: 3,
      read_required: true,
    }));
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(
      <MetaCommerceSettingsPanel
        client={clientFor(request)}
        root={root}
        initial={observed}
        editable
        readable
        writable
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Hide catalog in WhatsApp" }),
    );
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(root + "/settings", {
        request_id: expect.any(String),
        expected_revision: 1,
        context: observed.context,
        is_catalog_visible: false,
        confirmProviderCalls: true,
      }),
    );
  });

  it("uses embedded durable status without a provider call and keeps viewers read-only", async () => {
    const request = vi.fn(async () => ({
      configured: true,
      has_requests: false,
      catalog_id: "12345",
      accepts_order_requests: true,
      settings_configured: true,
      settings_write_configured: true,
      settings: observed,
    }));
    render(
      <MetaCommerce
        client={clientFor(request)}
        application="owned"
        connection="connection"
        editable={false}
      />,
    );
    expect(
      await screen.findByRole("button", { name: "Read WhatsApp settings" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Enable cart in WhatsApp" }),
    ).toBeDisabled();
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenLastCalledWith(root);
    expect(
      screen.getByText(
        "Only the workspace Developer can read or change WhatsApp settings.",
      ),
    ).toBeVisible();
  });

  it("keeps an unknown update blocked after matching reads and stale status reloads", async () => {
    const unknown: MetaCommerceSettingsView = {
      ...observed,
      revision: 3,
      read_required: true,
      update: { ...update, state: "unknown" },
    };
    const request = vi.fn(async (path: string) =>
      path.endsWith("/read")
        ? {
            ...unknown,
            revision: 4,
            observed: { is_cart_enabled: true, is_catalog_visible: true },
          }
        : { settings: { ...observed, revision: 2, update } },
    );
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(
      <MetaCommerceSettingsPanel
        client={clientFor(request)}
        root={root}
        initial={unknown}
        editable
        readable
        writable
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Read WhatsApp settings" }),
    );
    const disable = await screen.findByRole("button", {
      name: "Disable cart in WhatsApp",
    });

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Reload settings status" }),
      ).toBeEnabled(),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Reload settings status" }),
    );
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Reload settings status" }),
      ).toBeEnabled(),
    );
    expect(disable).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent(
      "no automatic recovery is available",
    );
    expect(request.mock.calls.map(([path]) => path)).toEqual([
      root + "/settings/read",
      root,
    ]);
  });

  it("retains settings history when the protected commerce mapping is removed", async () => {
    const request = vi.fn(async () => ({
      configured: false,
      has_requests: false,
      catalog_id: null,
      accepts_order_requests: false,
      settings_configured: false,
      settings_write_configured: false,
      settings: {
        ...observed,
        revision: 3,
        read_required: true,
        update: { ...update, state: "unknown" },
      },
    }));
    render(
      <MetaCommerce
        client={clientFor(request)}
        application="owned"
        connection="connection"
        editable
      />,
    );
    expect(
      await screen.findByText(/no automatic recovery is available/),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Read WhatsApp settings" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Enable cart in WhatsApp" }),
    ).toBeDisabled();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("retains scoped, paged operation history for read-only users after phone and mapping changes", async () => {
    const entry: MetaCommerceSettingsHistoryEntry = {
      operation_id: "b".repeat(32),
      phone_number_id: "987654321",
      provider_revision: 1,
      actor_id: "owned-developer",
      created_at: 1000,
      state: "unknown",
      command: {
        context: { phone_number_id: "987654321", provider_revision: 1 },
        request_id: "b".repeat(32),
        expected_revision: 1,
        is_cart_enabled: true,
        confirmProviderCalls: true,
      },
    };
    const request = vi.fn(async (path: string) =>
      path.includes("/settings/history?")
        ? {
            items: [{ ...entry, operation_id: "c".repeat(32), command: null }],
            total: 11,
          }
        : {
            configured: false,
            has_requests: false,
            catalog_id: null,
            accepts_order_requests: false,
            settings_history: { items: [entry], total: 11 },
          },
    );
    render(
      <MetaCommerce
        client={clientFor(request)}
        application="owned"
        connection="connection"
        editable={false}
      />,
    );
    fireEvent.click(
      await screen.findByText("Settings change history", {
        selector: "summary",
      }),
    );
    expect(screen.getByText("Enabled")).toBeVisible();
    expect(screen.getByText("Unchanged")).toBeVisible();
    expect(screen.getByText("Outcome unknown")).toBeVisible();
    fireEvent.click(
      screen.getByLabelText(
        `Technical details for Operation ID: ${entry.operation_id}`,
      ),
    );
    expect(screen.getByDisplayValue(entry.phone_number_id)).toBeVisible();
    expect(screen.getByDisplayValue(entry.actor_id)).toBeVisible();
    expect(request).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByRole("button", { name: "Read WhatsApp settings" }),
    ).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Settings change history: next page",
      }),
    );
    await screen.findAllByText(
      "Requested values unavailable for this older operation.",
    );
    expect(request).toHaveBeenLastCalledWith(
      root + "/settings/history?limit=10&offset=10&sort=created_at&order=desc",
    );
    expect(request).toHaveBeenCalledTimes(2);
  });

  it.each(["en", "fr"])(
    "keeps earlier read-only phone observations inspectable in %s",
    async (language) => {
      localStorage.setItem(languagePreference, language);
      const request = vi.fn(async () => ({
        configured: false,
        has_requests: false,
        catalog_id: null,
        accepts_order_requests: false,
        settings_observations: {
          items: [
            {
              phone_number_id: "987654321",
              provider_revision: 1,
              revision: 4,
              observed_revision: 4,
              observed: { is_cart_enabled: true, is_catalog_visible: false },
              observed_at: 1000,
              read_required: false,
              update: null,
            },
          ],
          total: 1,
        },
      }));
      render(
        <MetaCommerce
          client={clientFor(request)}
          application="owned"
          connection="connection"
          editable={false}
        />,
      );
      fireEvent.click(
        await screen.findByText(
          language === "fr"
            ? "Observations des numéros sauvegardées"
            : "Saved phone observations",
          { selector: "summary" },
        ),
      );
      expect(
        screen.getByText(language === "fr" ? "Activé" : "Enabled"),
      ).toBeVisible();
      expect(
        screen.getByText(language === "fr" ? "Masqué" : "Hidden"),
      ).toBeVisible();
      expect(
        screen.getByText(
          language === "fr" ? "Observation sauvegardée" : "Saved observation",
        ),
      ).toBeVisible();
      expect(request).toHaveBeenCalledTimes(1);
      expect(
        screen.queryByRole("button", {
          name: /Read WhatsApp settings|Lire les paramètres WhatsApp/,
        }),
      ).not.toBeInTheDocument();
    },
  );

  it("does not unlock an unconfirmed write from an unchanged local snapshot or a read alone", async () => {
    let revision = 1;
    const request = vi.fn(async (path: string) => {
      if (path.endsWith("/settings")) throw new Error("Response lost");
      if (path.endsWith("/read")) revision++;
      const view = { ...observed, revision };
      return path.endsWith("/read") ? view : { settings: view };
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(
      <MetaCommerceSettingsPanel
        client={clientFor(request)}
        root={root}
        initial={observed}
        editable
        readable
        writable
      />,
    );
    const enable = screen.getByRole("button", {
      name: "Enable cart in WhatsApp",
    });
    fireEvent.click(enable);
    await screen.findByRole("alert");
    expect(enable).toBeDisabled();
    fireEvent.click(
      screen.getByRole("button", { name: "Reload settings status" }),
    );
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Read WhatsApp settings" }),
      ).toBeEnabled(),
    );
    expect(enable).toBeDisabled();
    fireEvent.click(
      screen.getByRole("button", { name: "Read WhatsApp settings" }),
    );
    await waitFor(() => expect(request).toHaveBeenCalledTimes(3));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Reload settings status" }),
      ).toBeEnabled(),
    );
    expect(enable).toBeDisabled();
    fireEvent.click(
      screen.getByRole("button", { name: "Reload settings status" }),
    );
    await waitFor(() => expect(enable).toBeEnabled());
    expect(
      request.mock.calls.filter(([path]) => path.endsWith("/settings")),
    ).toHaveLength(1);
  });

  it("requires a fresh read after a failed provider read even when local status later reloads", async () => {
    let fail = true;
    const request = vi.fn(async (path: string) => {
      if (fail) throw new Error("Unavailable");
      return path.endsWith("/read")
        ? { ...observed, revision: 2 }
        : { settings: observed };
    });

    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(
      <MetaCommerceSettingsPanel
        client={clientFor(request)}
        root={root}
        initial={observed}
        editable
        readable
        writable
      />,
    );
    const read = screen.getByRole("button", { name: "Read WhatsApp settings" });
    fireEvent.click(read);
    await screen.findByRole("alert");
    fireEvent.click(
      screen.getByRole("button", { name: "Reload settings status" }),
    );
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(read).toBeEnabled());
    fail = false;
    fireEvent.click(
      screen.getByRole("button", { name: "Reload settings status" }),
    );
    await waitFor(() => expect(request).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(read).toBeEnabled());
    expect(
      screen.getByRole("button", { name: "Enable cart in WhatsApp" }),
    ).toBeDisabled();
    fireEvent.click(read);
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Enable cart in WhatsApp" }),
      ).toBeEnabled(),
    );
  });

  it("recovers a lost write response after a failed and then successful read", async () => {
    let reads = 0;
    const request = vi.fn(async (path: string) => {
      if (path.endsWith("/settings")) throw new Error("Response lost");
      if (path.endsWith("/read")) {
        if (++reads === 1) throw new Error("Read unavailable");
        return { ...observed, revision: 2 };
      }
      return { settings: { ...observed, revision: 2 } };
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(
      <MetaCommerceSettingsPanel
        client={clientFor(request)}
        root={root}
        initial={observed}
        editable
        readable
        writable
      />,
    );
    const enable = screen.getByRole("button", {
      name: "Enable cart in WhatsApp",
    });
    const read = screen.getByRole("button", { name: "Read WhatsApp settings" });
    fireEvent.click(enable);
    await screen.findByText(/Settings result unavailable/);
    fireEvent.click(read);
    await screen.findByText(/Settings could not be read/);
    fireEvent.click(read);
    await screen.findByText(/Settings result unavailable/);
    expect(enable).toBeDisabled();
    fireEvent.click(
      screen.getByRole("button", { name: "Reload settings status" }),
    );
    await waitFor(() => expect(enable).toBeEnabled());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("ignores an old connection response without unlocking a newer pending read", async () => {
    let resolveOld!: (view: MetaCommerceSettingsView) => void;
    let resolveNew!: (view: MetaCommerceSettingsView) => void;
    const request = vi.fn(
      (path: string) =>
        new Promise<MetaCommerceSettingsView>((resolve) => {
          if (path.startsWith(root + "/")) resolveOld = resolve;
          else resolveNew = resolve;
        }),
    );
    const client = clientFor(request);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const result = render(
      <MetaCommerceSettingsPanel
        client={client}
        root={root}
        editable
        readable
        writable
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Read WhatsApp settings" }),
    );
    result.rerender(
      <MetaCommerceSettingsPanel
        client={client}
        root={root + "-other"}
        editable
        readable
        writable
      />,
    );
    const read = screen.getByRole("button", { name: "Read WhatsApp settings" });
    fireEvent.click(read);
    await act(async () => resolveOld(observed));
    expect(read).toBeDisabled();
    expect(
      screen.queryByRole("button", { name: "Enable cart in WhatsApp" }),
    ).not.toBeInTheDocument();
    await act(async () =>
      resolveNew({
        ...observed,
        observed: { is_cart_enabled: true, is_catalog_visible: false },
      }),
    );
    expect(read).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "Disable cart in WhatsApp" }),
    ).toBeEnabled();
  });

  it.each([
    { phone_number_id: "888", provider_revision: 1 },
    { phone_number_id: "789", provider_revision: 2 },
  ])(
    "resets per-phone revisions and fences old results for context %j",
    async (context) => {
      let resolveOld!: (value: MetaCommerceSettingsView) => void;
      let resolveNew!: (value: MetaCommerceSettingsView) => void;
      const request = vi
        .fn()
        .mockImplementationOnce(
          () =>
            new Promise<MetaCommerceSettingsView>((resolve) => {
              resolveOld = resolve;
            }),
        )
        .mockImplementationOnce(
          () =>
            new Promise<MetaCommerceSettingsView>((resolve) => {
              resolveNew = resolve;
            }),
        );
      const client = clientFor(request);
      vi.spyOn(window, "confirm").mockReturnValue(true);
      const result = render(
        <MetaCommerceSettingsPanel
          client={client}
          root={root}
          initial={{ ...observed, revision: 50 }}
          editable
          readable
          writable
        />,
      );
      fireEvent.click(
        screen.getByRole("button", { name: "Read WhatsApp settings" }),
      );
      const current: MetaCommerceSettingsView = {
        ...observed,
        context,
        observed: { is_cart_enabled: true, is_catalog_visible: false },
        update: { ...update, state: "unknown" },
        read_required: true,
      };
      result.rerender(
        <MetaCommerceSettingsPanel
          client={client}
          root={root}
          initial={current}
          context={context}
          editable
          readable
          writable
        />,
      );
      const read = screen.getByRole("button", {
        name: "Read WhatsApp settings",
      });
      expect(screen.getByRole("status")).toHaveTextContent(
        "no automatic recovery",
      );
      fireEvent.click(read);
      await act(async () => resolveOld({ ...observed, revision: 51 }));
      expect(read).toBeDisabled();
      expect(
        screen.queryByRole("button", { name: "Enable cart in WhatsApp" }),
      ).not.toBeInTheDocument();
      await act(async () => resolveNew({ ...current, revision: 2 }));
      expect(read).toBeEnabled();
      expect(
        screen.getByRole("button", { name: "Disable cart in WhatsApp" }),
      ).toBeDisabled();
      expect(screen.getByRole("status")).toHaveTextContent(
        "no automatic recovery",
      );
    },
  );

  it("does not dispatch duplicate confirmed actions before the busy render", async () => {
    const request = vi.fn(
      () => new Promise<MetaCommerceSettingsView>(() => {}),
    );
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(
      <MetaCommerceSettingsPanel
        client={clientFor(request)}
        root={root}
        initial={observed}
        editable
        readable
        writable
      />,
    );
    const enable = screen.getByRole("button", {
      name: "Enable cart in WhatsApp",
    });
    act(() => {
      fireEvent.click(enable);
      fireEvent.click(enable);
    });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("blocks writes when the protected write opt-in is absent", () => {
    const request = vi.fn();
    render(
      <MetaCommerceSettingsPanel
        client={clientFor(request)}
        root={root}
        initial={observed}
        editable
        readable
        writable={false}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Enable cart in WhatsApp" }),
    ).toBeDisabled();
    expect(
      screen.getByText(
        "Changes to WhatsApp settings are not enabled for this connection.",
      ),
    ).toBeVisible();
    expect(request).not.toHaveBeenCalled();
  });
});
