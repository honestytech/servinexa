import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  ApplicationEnvironment,
  ProductionStatus,
} from "@servinexa/contracts";
import type { ApplicationApi, DocumentApi } from "../lib/api";
import ProductionActivation from "../../admin-web/components/production-activation";
import CanonicalChannelsPanel from "../components/canonical-channels";
import type { ControlClient } from "@servinexa/api-client";
import { render } from "./render";
import AppCatalogue from "../components/app-catalogue";
import LanguageSwitcher from "../components/language-switcher";
import WebsiteChatSettings from "../components/website-chat-settings";
import type { StudioVersion } from "@servinexa/contracts";

const grant = {
  binding_id: "1".repeat(32),
  version_id: "2".repeat(32),
  fingerprint: "a".repeat(64),
};
const inactive: ProductionStatus = {
  configured: true,
  production_allowed: false,
  state: "inactive",
  revision: 0,
  expires_at: null,
  blockers: [],
  grants: [],
  candidates: [{ ...grant, name: "Synthetic approved publication" }],
};
afterEach(() => {
  vi.restoreAllMocks();
});
describe("production activation controls", () => {
  it("does not display active or mock access when approval refresh fails after a website change", async () => {
    const binding = {
      id: grant.binding_id,
      version_id: grant.version_id,
      channel: "web_chat",
      enabled: true,
      name: "Synthetic website",
      website_chat: {
        revision: 1,
        title: "Synthetic",
        enabled: true,
        origins: ["https://company.example.test"],
        privacy_url: "https://company.example.test/privacy",
      },
    };
    let checks = 0;
    const request = vi.fn(async (path: string, body?: unknown) => {
      if (path === "/platform/production") {
        if (++checks > 1) throw new Error("CONTROL_PLANE_UNAVAILABLE");
        return {
          ...inactive,
          state: "active",
          production_allowed: true,
          grants: [grant],
        };
      }
      return body
        ? { ...binding, website_chat: { ...binding.website_chat, revision: 2 } }
        : { configured: true, bindings: [binding] };
    });
    const onStatus = vi.fn();
    render(
      <WebsiteChatSettings
        client={{ request } as unknown as ControlClient}
        appId="synthetic"
        versions={[{ id: grant.version_id, version: 1 } as StudioVersion]}
        publisher
        onStatus={onStatus}
      />,
    );
    expect(
      await screen.findByRole("combobox", { name: "Published flow" }),
    ).toHaveValue(grant.version_id);
    await screen.findByRole("heading", { name: "Website chat" });
    fireEvent.change(screen.getByLabelText("Website connection"), {
      target: { value: binding.id },
    });
    expect(screen.getByText("Live for approved websites")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Chat title"), {
      target: { value: "Updated" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Save website connection" }),
    );
    await screen.findByText("The control plane is unavailable.");
    expect(onStatus).toHaveBeenLastCalledWith(
      expect.objectContaining({
        configured: true,
        production_allowed: false,
        state: "blocked",
        grants: [],
      }),
    );
    expect(
      screen.queryByText("Live for approved websites"),
    ).not.toBeInTheDocument();
  });
  it("saves exact website origins and exposes a public embed without implying production approval", async () => {
    const binding = {
      id: grant.binding_id,
      version_id: grant.version_id,
      channel: "web_chat",
      execution_mode: "production",
      enabled: true,
      name: "Anonymous website chat: Synthetic help",
      website_chat: {
        revision: 1,
        enabled: true,
        title: "Synthetic help",
        origins: ["https://company.example.test"],
        privacy_url: "https://company.example.test/privacy",
      },
    };
    const request = vi.fn(async (path: string, body?: unknown) => {
      if (path === "/platform/production") return inactive;
      if (path === "/connect/apps/synthetic/website-chat")
        return body ? binding : { configured: true, bindings: [] };
      throw new Error("Unexpected route");
    });
    render(
      <WebsiteChatSettings
        client={{ request } as unknown as ControlClient}
        appId="synthetic"
        versions={[{ id: grant.version_id, version: 1 } as StudioVersion]}
        publisher
      />,
    );
    await screen.findByRole("heading", { name: "Website chat" });
    fireEvent.change(screen.getByLabelText("Chat title"), {
      target: { value: "Synthetic help" },
    });
    fireEvent.change(screen.getByLabelText("Allowed website origins"), {
      target: { value: "https://company.example.test" },
    });
    fireEvent.change(screen.getByLabelText("Company privacy notice URL"), {
      target: { value: "https://company.example.test/privacy" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Save website connection" }),
    );
    await screen.findByText(
      "Connection saved. Admin must approve this exact website publication before visitors can chat.",
    );
    expect(request).toHaveBeenCalledWith(
      "/connect/apps/synthetic/website-chat",
      {
        revision: 0,
        version_id: grant.version_id,
        settings: {
          enabled: true,
          title: "Synthetic help",
          origins: ["https://company.example.test"],
          privacy_url: "https://company.example.test/privacy",
        },
      },
    );
    expect(
      (screen.getByLabelText("Website embed code") as HTMLTextAreaElement)
        .value,
    ).toContain(`data-binding="${grant.binding_id}"`);
    expect(
      screen.getByText("Awaiting production approval"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Live for approved websites"),
    ).not.toBeInTheDocument();
    expect(
      request.mock.calls.some(([path]) =>
        /backend|\/apps\/synthetic\/production/.test(path),
      ),
    ).toBe(false);
  });
  it.each([false, true])(
    "keeps Sandbox document-free and Production gated regardless of deployment configuration (%s)",
    async (configured) => {
      vi.stubGlobal("matchMedia", (media: string) => ({
        matches: false,
        media,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
      }));
      const app = {
        id: "synthetic-app",
        customer_id: "synthetic-tenant",
        name: "Synthetic app",
        short_code: "",
        description: "",
        status: "draft" as const,
        created_at: 1,
        updated_at: 1,
        published_version: 0,
      };
      const sandboxApp = {
        ...app,
        id: "synthetic-sandbox",
        name: "Synthetic sandbox",
        environment: "sandbox" as const,
      };
      const request = vi.fn(async (path: string) => ({
        items:
          path === "/apps?environment=sandbox"
            ? [sandboxApp]
            : path === "/apps?environment=production"
              ? [app]
              : [],
      }));
      function Catalogue() {
        const [environment, setEnvironment] =
          useState<ApplicationEnvironment>("sandbox");
        return (
          <AppCatalogue
            api={{ request } as unknown as ApplicationApi}
            identity={{
              role: "admin",
              can_edit: true,
              can_publish: true,
              ai_configured: false,
              customer: { id: app.customer_id, name: "Synthetic tenant" },
              production_configured: configured,
              production_allowed: false,
            }}
            apps={[sandboxApp, app]}
            onApps={vi.fn()}
            onSelect={vi.fn()}
            onLogout={vi.fn()}
            busy={false}
            error=""
            languageControl={<LanguageSwitcher />}
            environment={environment}
            onEnvironment={setEnvironment}
            onOnboarding={vi.fn()}
            canonical
          />
        );
      }
      render(<Catalogue />);
      expect(screen.getByRole("combobox", { name: "Environment" })).toHaveValue(
        "sandbox",
      );
      expect(
        screen.getByText("No business documents required for sandbox testing"),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Business verification" }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", {
          name: "Open workspace for Synthetic app",
        }),
      ).not.toBeInTheDocument();
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Create app" }),
        ).toBeEnabled(),
      );
      fireEvent.click(screen.getByRole("button", { name: "Create app" }));
      const dialog = await screen.findByRole("dialog");
      expect(
        within(dialog).getByText(
          /No business documents required for sandbox testing/,
        ),
      ).toBeInTheDocument();
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Close create app" }),
      );
      await waitFor(() =>
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
      );
      fireEvent.change(screen.getByRole("combobox", { name: "Environment" }), {
        target: { value: "production" },
      });
      expect(screen.getByRole("button", { name: "Create app" })).toBeDisabled();
      expect(
        screen.getByRole("button", { name: "Business verification" }),
      ).toBeEnabled();
      expect(
        screen.getByRole("button", {
          name: "Open workspace for Synthetic app",
        }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("button", {
          name: "Open workspace for Synthetic sandbox",
        }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByText(
          /Verify once per workspace, not per app, version or channel/,
        ),
      ).toBeInTheDocument();
      expect(
        screen.getByText(
          "Only explicitly approved Web Chat publications can run in production.",
        ),
      ).toBeInTheDocument();
      expect(
        screen.queryByText("production access enabled"),
      ).not.toBeInTheDocument();
      fireEvent.click(
        screen.getByRole("button", {
          name: "Français — Passer l’interface en français",
        }),
      );
      expect(
        screen.getByText(
          /La vérification est unique par espace client, et non par application, version ou canal/,
        ),
      ).toBeInTheDocument();
      expect(
        screen.getByText(
          /Effectuez les démarches d’adhésion et les contrats directement auprès de votre fournisseur de canal/,
        ),
      ).toBeInTheDocument();
      await waitFor(() => expect(request).toHaveBeenCalledWith("/templates"));
      expect(
        request.mock.calls.every(([path]) =>
          [
            "/apps?environment=sandbox",
            "/apps?environment=production",
            "/templates",
          ].includes(path),
        ),
      ).toBe(true);
    },
  );

  it("records scoped approval with CAS and attestation, then suspends with the returned revision", async () => {
    const active: ProductionStatus = {
      ...inactive,
      state: "active",
      revision: 1,
      production_allowed: true,
      grants: [grant],
      expires_at: 4102444800,
    };
    const request = vi
      .fn()
      .mockResolvedValueOnce(inactive)
      .mockResolvedValueOnce(active)
      .mockResolvedValueOnce({
        ...active,
        revision: 2,
        state: "suspended",
        production_allowed: false,
      });
    const api = { request } as unknown as DocumentApi,
      refresh = vi.fn(async () => undefined);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(
      <ProductionActivation
        api={api}
        tenant="synthetic"
        revision={7}
        busy={false}
        run={async (work) => work()}
        refresh={refresh}
      />,
    );
    await screen.findByText("Production inactive");
    fireEvent.change(screen.getByLabelText("External verification reference"), {
      target: { value: "synthetic-case-01" },
    });
    fireEvent.change(screen.getByLabelText("Activation expiry"), {
      target: { value: "2026-11-15T12:00" },
    });
    fireEvent.change(screen.getByLabelText("Reason"), {
      target: { value: "Original evidence and publication reviewed" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Activate selected publication" }),
    );
    await screen.findByText("Production active");
    expect(request).toHaveBeenNthCalledWith(
      2,
      "/customers/synthetic/production",
      {
        revision: 0,
        state: "active",
        reason: "Original evidence and publication reviewed",
        evidence_ref: "synthetic-case-01",
        expires_at: new Date("2026-11-15T12:00").getTime() / 1000,
        grants: [
          { binding_id: grant.binding_id, version_id: grant.version_id },
        ],
      },
    );
    fireEvent.change(screen.getByLabelText("Reason"), {
      target: { value: "Synthetic suspension" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Suspend production" }));
    await screen.findByText("Production suspended");
    expect(request).toHaveBeenLastCalledWith(
      "/customers/synthetic/production",
      {
        revision: 1,
        state: "suspended",
        reason: "Synthetic suspension",
      },
    );
    expect(refresh).toHaveBeenCalledTimes(2);
  });
  it("offers no activation when production is unconfigured and ignores stale tenant status", async () => {
    let resolve!: (value: ProductionStatus) => void;
    const request = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<ProductionStatus>((done) => {
            resolve = done;
          }),
      )
      .mockResolvedValueOnce({
        ...inactive,
        configured: false,
        candidates: [],
      });
    const api = { request } as unknown as DocumentApi;
    const props = {
      api,
      revision: 7,
      busy: false,
      run: async (work: () => Promise<void>) => work(),
      refresh: async () => undefined,
    };
    const rendered = render(<ProductionActivation {...props} tenant="old" />);
    rendered.rerender(<ProductionActivation {...props} tenant="new" />);
    await screen.findByText(
      "Production composition is not configured. Activation is unavailable.",
    );
    resolve({ ...inactive, production_allowed: true, state: "active" });
    await waitFor(() =>
      expect(screen.queryByText("Production active")).not.toBeInTheDocument(),
    );
    expect(
      screen.queryByRole("button", { name: "Activate selected publication" }),
    ).not.toBeInTheDocument();
  });
  it("does not expose production chat for an ungranted publication or switch to mock bindings", async () => {
    const client = {
      bindings: vi.fn(async () => ({
        items: [
          {
            id: "mock",
            channel: "web_chat",
            local_active: true,
            enabled: false,
          },
          {
            id: grant.binding_id,
            version_id: grant.version_id,
            channel: "web_chat",
            execution_mode: "production",
            enabled: true,
          },
        ],
      })),
      request: vi.fn(async (path: string) =>
        path.endsWith("/website-chat")
          ? { configured: false, bindings: [] }
          : {
              ...inactive,
              production_allowed: true,
              state: "active",
              grants: [{ ...grant, binding_id: "other" }],
            },
      ),
    } as unknown as ControlClient;
    render(
      <CanonicalChannelsPanel
        client={client}
        appId="synthetic"
        versions={[]}
        publisher={true}
      />,
    );
    await screen.findByRole("heading", { name: "Production Web Chat" });
    expect(
      screen.queryByRole("button", { name: "Start chat" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Bind production Web Chat" }),
    ).toBeDisabled();
  });
});
