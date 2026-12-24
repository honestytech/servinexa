import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  ApplicationEnvironment,
  ProductionStatus,
} from "@servinexa/contracts";
import type { ApplicationApi, DocumentApi } from "../lib/api";
import ProductionActivation from "../../admin-web/components/production-activation";
import WorkspaceApproval from "../../admin-web/components/workspace-approval";
import CanonicalChannelsPanel from "../components/canonical-channels";
import type { ControlClient } from "@servinexa/api-client";
import { render } from "./render";
import AppCatalogue from "../components/app-catalogue";
import LanguageSwitcher from "../components/language-switcher";
import WebsiteChatSettings from "../components/website-chat-settings";
import NativeWhatsAppCandidate from "../components/native-whatsapp-candidate";
import type { StudioVersion } from "@servinexa/contracts";
import { openAccountMenu } from "./account-menu";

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
describe("native Twilio candidate authoring", () => {
  const provider = {
    id: "5".repeat(32),
    name: "Owned Twilio",
    provider: "whatsapp_bsp",
    assets: { provider_id: "twilio" },
    environment: "production",
  };
  const versions = [{ id: "6".repeat(32), version: 1 }] as StudioVersion[];
  it("persists and reloads a candidate without claiming activation, including French", async () => {
    const items: unknown[] = [];
    const bindChannel = vi.fn(async () => {
      const saved = {
        id: "7".repeat(32),
        channel: "whatsapp",
        execution_mode: "production",
        account_id: provider.id,
        version_id: versions[0]!.id,
      };
      items.push(saved);
      return saved;
    });
    const client = {
      request: vi.fn(async () => ({ items: [provider] })),
      bindings: vi.fn(async () => ({ items })),
      bindChannel,
    } as unknown as ControlClient;
    const view = render(
      <NativeWhatsAppCandidate
        client={client}
        appId="owned"
        versions={versions}
        publisher
      />,
    );
    const save = await screen.findByRole("button", {
      name: "Save WhatsApp candidate",
    });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);
    await screen.findByRole("button", { name: "WhatsApp candidate saved" });
    expect(bindChannel).toHaveBeenCalledWith(
      "owned",
      "whatsapp",
      versions[0]!.id,
      {},
      provider.id,
      "Production WhatsApp Twilio",
    );
    expect(screen.getByText(/does not grant execution/)).toBeVisible();
    view.unmount();
    render(
      <>
        <LanguageSwitcher />
        <NativeWhatsAppCandidate
          client={client}
          appId="owned"
          versions={versions}
          publisher
        />
      </>,
    );
    expect(
      await screen.findByRole("button", { name: "WhatsApp candidate saved" }),
    ).toBeDisabled();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Français — Passer l’interface en français",
      }),
    );
    expect(
      screen.getByRole("heading", { name: "WhatsApp en production · Twilio" }),
    ).toBeVisible();
    expect(bindChannel).toHaveBeenCalledTimes(1);
  });
  it("does not allow read-only users or missing provider configuration to save", async () => {
    const bindChannel = vi.fn();
    const client = {
      request: vi.fn(async () => ({ items: [] })),
      bindings: vi.fn(async () => ({ items: [] })),
      bindChannel,
    } as unknown as ControlClient;
    render(
      <NativeWhatsAppCandidate
        client={client}
        appId="owned"
        versions={versions}
        publisher={false}
      />,
    );
    expect(
      await screen.findByRole("button", { name: "Save WhatsApp candidate" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("combobox", { name: "Twilio provider connection" }),
    ).toBeDisabled();
    expect(bindChannel).not.toHaveBeenCalled();
  });
});
afterEach(() => {
  vi.restoreAllMocks();
});
describe("native Meta candidate authoring", () => {
  const provider = {
    id: "8".repeat(32),
    name: "Owned Meta",
    provider: "meta_cloud",
    assets: {
      app_id: "123456789",
      waba_id: "234567890",
      phone_number_id: "345678901",
      graph_version: "v27.0",
    },
    environment: "production",
  };
  const versions = [
    { id: "6".repeat(32), version: 2 },
    { id: "9".repeat(32), version: 1 },
  ] as StudioVersion[];
  it("saves only the chosen immutable publication and Meta provider, without activation or credential gates, and reloads in French", async () => {
    const items: unknown[] = [];
    const bindChannel = vi.fn(
      async (_app, _channel, version_id, _mapping, account_id) => {
        const saved = {
          id: "7".repeat(32),
          channel: "whatsapp",
          execution_mode: "production",
          account_id,
          version_id,
        };
        items.push(saved);
        return saved;
      },
    );
    const request = vi.fn(async () => ({
      items: [
        {
          ...provider,
          id: "a".repeat(32),
          name: "Sandbox Meta",
          environment: "sandbox",
        },
        {
          ...provider,
          id: "b".repeat(32),
          name: "Owned Twilio",
          provider: "whatsapp_bsp",
          assets: { provider_id: "twilio" },
        },
        provider,
      ],
    }));
    const client = {
      request,
      bindings: vi.fn(async () => ({ items })),
      bindChannel,
    } as unknown as ControlClient;
    const view = render(
      <NativeWhatsAppCandidate
        client={client}
        appId="owned"
        versions={versions}
        publisher
        providerKind="meta_cloud"
      />,
    );
    const save = await screen.findByRole("button", {
      name: "Save WhatsApp candidate",
    });
    await waitFor(() => expect(save).toBeEnabled());
    expect(
      screen.queryByRole("option", { name: "Owned Twilio" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("option", { name: "Sandbox Meta" }),
    ).not.toBeInTheDocument();
    fireEvent.change(
      screen.getByRole("combobox", { name: "WhatsApp published version" }),
      { target: { value: versions[1]!.id } },
    );
    fireEvent.click(save);
    await screen.findByRole("button", { name: "WhatsApp candidate saved" });
    expect(bindChannel).toHaveBeenCalledWith(
      "owned",
      "whatsapp",
      versions[1]!.id,
      {},
      provider.id,
      "Production WhatsApp Meta",
    );
    expect(request).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenCalledWith("/connect/apps/owned/providers");
    expect(
      screen.getByText(
        /saved provider access token and separate Operator activation/,
      ),
    ).toBeVisible();
    view.unmount();
    render(
      <>
        <LanguageSwitcher />
        <NativeWhatsAppCandidate
          client={client}
          appId="owned"
          versions={[versions[1]!]}
          publisher
          providerKind="meta_cloud"
        />
      </>,
    );
    expect(
      await screen.findByRole("button", { name: "WhatsApp candidate saved" }),
    ).toBeDisabled();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Français — Passer l’interface en français",
      }),
    );
    expect(
      screen.getByRole("heading", { name: "WhatsApp en production · Meta" }),
    ).toBeVisible();
    expect(
      screen.getByText(
        /Le candidat enregistré n’accorde aucun droit d’exécution/,
      ),
    ).toBeVisible();
    expect(bindChannel).toHaveBeenCalledTimes(1);
  });
  it("blocks saving without a Production Meta provider or Developer permissions", async () => {
    const bindChannel = vi.fn();
    const client = {
      request: vi.fn(async () => ({ items: [] })),
      bindings: vi.fn(async () => ({ items: [] })),
      bindChannel,
    } as unknown as ControlClient;
    const view = render(
      <NativeWhatsAppCandidate
        client={client}
        appId="owned"
        versions={versions}
        publisher
        providerKind="meta_cloud"
      />,
    );
    expect(
      await screen.findByRole("button", { name: "Save WhatsApp candidate" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("option", {
        name: "Configure a Production Meta provider first",
      }),
    ).toBeInTheDocument();
    view.unmount();
    vi.mocked(client.request).mockResolvedValue({ items: [provider] });
    render(
      <NativeWhatsAppCandidate
        client={client}
        appId="owned"
        versions={versions}
        publisher={false}
        providerKind="meta_cloud"
      />,
    );
    await screen.findByRole("option", { name: "Owned Meta" });
    expect(
      screen.getByRole("combobox", { name: "Meta provider connection" }),
    ).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "Save WhatsApp candidate" }),
    ).toBeDisabled();
    expect(bindChannel).not.toHaveBeenCalled();
  });
});
describe("production activation controls", () => {
  it("explains independent commercial admission blockers in English and French", async () => {
    const request = vi.fn(async () => ({
      ...inactive,
      blockers: ["BILLING_ENTITLEMENT_REQUIRED"],
    }));
    render(
      <>
        <LanguageSwitcher />
        <ProductionActivation
          api={{ request } as unknown as DocumentApi}
          tenant="workspace"
          revision={1}
          busy={false}
          run={async (operation) => operation()}
          refresh={async () => {}}
        />
      </>,
    );
    await screen.findByText(
      /Separate commercial admission is required for Production/,
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "Français — Passer l’interface en français",
      }),
    );
    expect(
      screen.getByText(
        /Une admission commerciale distincte est requise pour la Production/,
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("BILLING_ENTITLEMENT_REQUIRED"),
    ).not.toBeInTheDocument();
  });
  it("refreshes a stale workspace decision without discarding pending operator edits", async () => {
    let updated = false;
    const request = vi.fn(async () => ({
      ...inactive,
      approval_mode: "external",
      workspace_approval_current: updated,
      workspace_approval: updated
        ? {
            revision: 4,
            state: "approved",
            reference: "competing-external-reference",
            approved_by: "trusted-operator",
            approved_at: 1700000000,
            expires_at: 4102444800,
            changed_by: "trusted-operator",
            changed_at: 1700000000,
            reason: "Other operator decision",
          }
        : null,
    }));
    render(
      <WorkspaceApproval
        api={{ request } as unknown as DocumentApi}
        tenant="workspace"
        busy={false}
        run={async (operation) => operation()}
        refresh={async () => {}}
      />,
    );
    await screen.findByText("Workspace approval required");
    fireEvent.change(screen.getByLabelText("External verification reference"), {
      target: { value: "my-pending-reference" },
    });
    fireEvent.change(screen.getByLabelText("Decision reason"), {
      target: { value: "My pending reason" },
    });
    updated = true;
    fireEvent.click(screen.getByRole("button", { name: "Refresh approval" }));
    await screen.findByText("competing-external-reference");
    expect(
      screen.getByLabelText("External verification reference"),
    ).toHaveValue("my-pending-reference");
    expect(screen.getByLabelText("Decision reason")).toHaveValue(
      "My pending reason",
    );
    expect(request).toHaveBeenLastCalledWith("/customers/workspace/production");
  });
  it("reloads exact technical release candidates without changing activation", async () => {
    let updated = false;
    const request = vi.fn(async () => ({
      ...inactive,
      candidates: updated ? inactive.candidates : [],
    }));
    render(
      <ProductionActivation
        api={{ request } as unknown as DocumentApi}
        tenant="workspace"
        revision={1}
        busy={false}
        run={async (operation) => operation()}
        refresh={async () => {}}
      />,
    );
    await screen.findByText("No eligible production publication");
    updated = true;
    fireEvent.click(
      screen.getByRole("button", { name: "Refresh production status" }),
    );
    await screen.findByRole("option", {
      name: /Synthetic approved publication/,
    });
    expect(request).toHaveBeenLastCalledWith("/customers/workspace/production");
  });
  it("records and revokes an external workspace decision independently of technical grants and preserves edits when switching language", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const now = Math.floor(Date.now() / 1000);
    let status: ProductionStatus = {
      ...inactive,
      approval_mode: "external",
      workspace_approval: null,
      workspace_approval_current: false,
      blockers: ["WORKSPACE_APPROVAL_REQUIRED"],
    };
    const request = vi.fn(async (_path: string, body?: unknown) => {
      if (body) {
        const source = body as {
          revision: number;
          state: "approved" | "revoked";
          reference?: string;
          expires_at?: number;
          reason: string;
        };
        expect(source.revision).toBe(status.workspace_approval?.revision ?? 0);
        const approval = {
          revision: source.revision + 1,
          state: source.state,
          reference: source.reference ?? status.workspace_approval!.reference,
          expires_at:
            source.expires_at ?? status.workspace_approval!.expires_at,
          approved_by: "trusted-operator",
          approved_at: now,
          changed_by: "trusted-operator",
          changed_at: now,
          reason: source.reason,
        };
        status = {
          ...status,
          workspace_approval: approval,
          workspace_approval_current: source.state === "approved",
          workspace_approval_events: [
            {
              id: String(approval.revision),
              actor: "trusted-operator",
              reason: source.reason,
              created_at: now,
              approval,
            },
          ],
        };
      }
      return status;
    });
    const refresh = vi.fn(async () => {});
    render(
      <>
        <LanguageSwitcher />
        <WorkspaceApproval
          api={{ request } as unknown as DocumentApi}
          tenant="workspace"
          busy={false}
          run={async (operation) => operation()}
          refresh={refresh}
        />
      </>,
    );
    await screen.findByText("Workspace approval required");
    fireEvent.change(screen.getByLabelText("External verification reference"), {
      target: { value: "external-case-27" },
    });
    fireEvent.change(screen.getByLabelText("Approval expiry"), {
      target: { value: "2030-01-02T03:04" },
    });
    fireEvent.change(screen.getByLabelText("Decision reason"), {
      target: { value: "Reviewed outside Servinexa" },
    });
    fireEvent.click(
      screen.getByRole("button", {
        name: "Français — Passer l’interface en français",
      }),
    );
    expect(screen.getByLabelText("Motif de la décision")).toHaveValue(
      "Reviewed outside Servinexa",
    );
    fireEvent.submit(
      screen
        .getByRole("button", { name: "Approuver l’espace" })
        .closest("form")!,
    );
    await screen.findByText("Espace approuvé");
    expect(request).toHaveBeenLastCalledWith(
      "/customers/workspace/workspace-approval",
      expect.objectContaining({
        revision: 0,
        state: "approved",
        reference: "external-case-27",
      }),
    );
    expect(status.grants).toEqual([]);
    expect(status.production_allowed).toBe(false);
    fireEvent.change(screen.getByLabelText("Motif de la décision"), {
      target: { value: "External approval withdrawn" },
    });
    fireEvent.click(
      screen.getByRole("button", {
        name: "Révoquer l’approbation de l’espace",
      }),
    );
    await screen.findByText("Approbation de l’espace révoquée");
    expect(request).toHaveBeenLastCalledWith(
      "/customers/workspace/workspace-approval",
      {
        revision: 1,
        state: "revoked",
        reason: "External approval withdrawn",
      },
    );
    expect(refresh).toHaveBeenCalledTimes(2);
  });
  it("does not claim a website is live when its current exact-settings fingerprint differs from the grant", async () => {
    const binding = {
      id: grant.binding_id,
      version_id: grant.version_id,
      enabled: true,
      name: "Synthetic website",
      website_chat: {
        revision: 2,
        title: "Synthetic",
        enabled: true,
        origins: ["https://changed.example.test"],
        privacy_url: "https://changed.example.test/privacy",
      },
    };
    const request = vi.fn(async (path: string) =>
      path === "/platform/production"
        ? {
            ...inactive,
            production_allowed: true,
            state: "active",
            grants: [grant],
            candidates: [
              { ...grant, fingerprint: "b".repeat(64), name: binding.name },
            ],
          }
        : { configured: true, bindings: [binding] },
    );
    render(
      <>
        <LanguageSwitcher />
        <WebsiteChatSettings
          client={{ request } as unknown as ControlClient}
          appId="synthetic"
          versions={[{ id: grant.version_id, version: 1 } as StudioVersion]}
          publisher={false}
        />
      </>,
    );
    fireEvent.change(await screen.findByLabelText("Website connection"), {
      target: { value: binding.id },
    });
    expect(
      screen.getByText("Awaiting production approval"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Live for approved websites"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Save website connection" }),
    ).toBeDisabled();
    expect(
      (screen.getByLabelText("Website embed code") as HTMLTextAreaElement)
        .value,
    ).toContain(`data-binding="${binding.id}"`);
    fireEvent.click(
      screen.getByRole("button", {
        name: "Français — Passer l’interface en français",
      }),
    );
    expect(
      screen.getByText(
        "La modification des connexions Web nécessite le compte développeur de cet espace.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Enregistrer la connexion Web" }),
    ).toBeDisabled();
  });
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
      "Connection saved. A platform operator must independently approve this exact website publication before visitors can chat.",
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
        screen.getByText("Build and test your apps in Sandbox"),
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
        within(dialog).getByText(/Build and test your apps in Sandbox/),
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
        screen.getByRole("button", { name: "Production access" }),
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
          "Only a Servinexa operator can make an app live in Production.",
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
      openAccountMenu();
      fireEvent.click(
        screen.getByRole("button", {
          name: "Français — Passer l’interface en français",
        }),
      );
      expect(
        screen.getByText(
          "Seul un opérateur Servinexa peut mettre une application en production.",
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
    fireEvent.change(screen.getByLabelText("Release review reference"), {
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
  it("retains an existing Web Chat binding beyond fifty newer channel candidates", async () => {
    const binding = {
      ...grant,
      id: grant.binding_id,
      channel: "web_chat",
      execution_mode: "production",
      enabled: true,
    };
    const items = [
      ...Array.from({ length: 50 }, (_, index) => ({
        id: String(index),
        channel: "whatsapp",
        execution_mode: "production",
        enabled: false,
      })),
      binding,
    ];
    const bindings = vi.fn(async (_app: string, offset = 0) => ({
      items: items.slice(offset, offset + 50),
      total: 51,
    }));
    const bindChannel = vi.fn();
    const client = {
      bindings,
      bindChannel,
      sandboxTestRouting: vi.fn(async () => ({
        available: false,
        bindings: [],
        versions: [],
        application_id: null,
      })),
      request: vi.fn(async (path: string) =>
        path.endsWith("/website-chat")
          ? { configured: false, bindings: [] }
          : {
              ...inactive,
              production_allowed: true,
              state: "active",
              grants: [grant],
            },
      ),
    } as unknown as ControlClient;
    render(
      <CanonicalChannelsPanel
        client={client}
        appId="synthetic"
        versions={[{ id: grant.version_id, version: 1 }] as StudioVersion[]}
        publisher
      />,
    );
    await screen.findByRole("heading", { name: "Production Web Chat" });
    await waitFor(() => expect(bindings).toHaveBeenCalledWith("synthetic", 50));
    expect(
      screen.getByRole("button", { name: "Bind production Web Chat" }),
    ).toBeDisabled();
    expect(bindChannel).not.toHaveBeenCalled();
  });
  it("keeps Web Chat binding disabled when a later binding page fails despite website status success", async () => {
    const bindChannel = vi.fn();
    const client = {
      bindings: vi.fn(async (_app: string, offset = 0) => {
        if (offset) throw new Error("Later page failed");
        return {
          items: Array.from({ length: 50 }, (_, id) => ({
            id: String(id),
            channel: "whatsapp",
          })),
          total: 51,
        };
      }),
      bindChannel,
      sandboxTestRouting: vi.fn(async () => ({
        available: false,
        bindings: [],
        versions: [],
        application_id: null,
      })),
      request: vi.fn(async (path) =>
        path.endsWith("/website-chat")
          ? { configured: false, bindings: [] }
          : { ...inactive, configured: true },
      ),
    } as unknown as ControlClient;
    render(
      <CanonicalChannelsPanel
        client={client}
        appId="synthetic"
        versions={[{ id: grant.version_id, version: 1 }] as StudioVersion[]}
        publisher
      />,
    );
    await screen.findByText("The control plane is unavailable.");
    await screen.findByRole("heading", { name: "Production Web Chat" });
    expect(
      screen.getByRole("button", { name: "Bind production Web Chat" }),
    ).toBeDisabled();
    expect(bindChannel).not.toHaveBeenCalled();
  });
  it("does not expose production chat for an ungranted publication or switch to mock bindings", async () => {
    const client = {
      sandboxTestRouting: vi.fn(async () => ({
        available: false,
        bindings: [],
        versions: [],
        application_id: null,
      })),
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
