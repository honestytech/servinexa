import { ApiError } from "@servinexa/api-client";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { JsonApi } from "@servinexa/api-client";
import {
  canonicalJson,
  parseExperience,
  parseJson,
  type ManagedMetaCommerceBindingView,
  type StudioTemplate,
} from "@servinexa/contracts";
import MetaCommerceBinding from "../components/meta-commerce-binding";
import { CreateAppDialog } from "../components/app-catalogue";
import LanguageSwitcher from "../components/language-switcher";
import {
  applyTemplateChoices,
  DraftNotSavedError,
  RecoveryEndedError,
} from "../lib/control-workspace";
import type { PendingDraftApp } from "../components/app-catalogue";
import { useState } from "react";
import type { ApplicationApi } from "../lib/api";
import type { Identity } from "../lib/menu";
import { languagePreference } from "../lib/locale";
import { render } from "./render";

const application = "a".repeat(32);
const connection = "b".repeat(32);
const target = { binding_id: "c".repeat(32), publication_id: "d".repeat(32) };
const context = {
  provider_revision: 3,
  app_id: "123",
  waba_id: "456",
  phone_number_id: "789",
  graph_version: "v27.0",
};
const root = `/connect/apps/${application}/providers/${connection}/commerce/binding`;
const ready: ManagedMetaCommerceBindingView = {
  configured: true,
  can_save: true,
  context,
  proposal: null,
  has_active_binding: false,
};
const discovered = {
  context,
  catalog: { id: "987654", name: "Synthetic Boutique" },
  observed_at: 1700000000,
};
const asApi = (request: ReturnType<typeof vi.fn>) =>
  ({ request }) as unknown as JsonApi;
const binding = (
  api: JsonApi,
  view = ready,
  editable = true,
  bindingTarget: typeof target | null = target,
) => (
  <MetaCommerceBinding
    api={api}
    application={application}
    connection={connection}
    initial={view}
    target={bindingTarget ?? undefined}
    editable={editable}
  />
);
const step = (name: string) =>
  screen.getByText(name, { selector: "strong" }).closest("li")!;

afterEach(() => {
  vi.restoreAllMocks();
  document.cookie = `${languagePreference}=; Max-Age=0; Path=/`;
});

describe("guided WhatsApp shop setup", () => {
  it("derives every step from server state and never claims activation, seller decisions or payments", () => {
    render(
      binding(
        asApi(vi.fn()),
        { ...ready, can_save: false, connection_ready: false },
        true,
        null,
      ),
    );
    expect(step("Connect your Meta business and number")).toHaveTextContent(
      "Done",
    );
    expect(step("Servinexa connection review")).toHaveTextContent("Not ready");
    expect(step("Servinexa connection review")).toHaveTextContent(
      /authorization may have expired or been revoked.*reconnect with Meta/,
    );
    expect(
      step("Publish a workflow and save it as the WhatsApp candidate"),
    ).toHaveTextContent("To do");
    expect(step("Find your connected Meta catalog")).toHaveTextContent("To do");
    expect(step("Save the commerce setup as a draft")).toHaveTextContent(
      "To do",
    );
    expect(step("Choose whether to collect sent carts")).toHaveTextContent(
      "To do",
    );
    expect(step("Request separate activation")).toHaveTextContent("To do");
    expect(
      screen.getByText(
        /Seller order decisions, shopper status messages and payments are not available/,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Promote it to a separate Production app/),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/the catalog is visible and the cart is enabled/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Find my connected catalog" }),
    ).toBeDisabled();
  });

  it("asks Meta only after explicit confirmation and saves the discovered catalog as a draft proposal", async () => {
    const request = vi.fn(
      async (path: string, body?: unknown, method?: string) => {
        if (path === root + "/catalog/discover") return discovered;
        if (path === root && method === "PUT") {
          expect(body).toMatchObject({
            expected_revision: 0,
            configuration: {
              catalog_id: "987654",
              accept_order_requests: false,
            },
            acknowledge_pause: true,
          });
          return {
            ...ready,
            proposal: {
              revision: 1,
              context: { ...context, ...target },
              configuration: {
                catalog_id: "987654",
                accept_order_requests: false,
              },
              digest: "e".repeat(64),
              changed_at: 1700000001,
              changed_by: "owned-developer",
            },
          };
        }
        if (path.startsWith(root + "/history")) return { items: [], total: 0 };
        throw new Error("Unexpected " + path);
      },
    );
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false);
    render(binding(asApi(request)));
    fireEvent.click(
      screen.getByRole("button", { name: "Save commerce setup" }),
    );
    expect(
      await screen.findByText("Find your connected catalog before saving."),
    ).toBeInTheDocument();
    expect(confirm).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "Find my connected catalog" }),
    );
    expect(confirm).toHaveBeenLastCalledWith(
      expect.stringContaining("one read-only Meta request"),
    );
    expect(
      request.mock.calls.some(([path]) => String(path).endsWith("/discover")),
    ).toBe(false);

    confirm.mockReturnValue(true);
    fireEvent.click(
      screen.getByRole("button", { name: "Find my connected catalog" }),
    );
    expect(await screen.findByText("Synthetic Boutique")).toBeInTheDocument();
    expect(request).toHaveBeenCalledWith(
      root + "/catalog/discover",
      { confirmProviderCalls: true },
      "POST",
    );
    expect(step("Find your connected Meta catalog")).toHaveTextContent("Done");
    expect(screen.getByRole("textbox", { name: "Catalog ID" })).toHaveValue(
      "987654",
    );
    expect(
      screen
        .getByText("Enter a catalog ID instead (advanced)")
        .closest("details"),
    ).not.toHaveAttribute("open");

    fireEvent.click(
      screen.getByRole("button", { name: "Save commerce setup" }),
    );
    expect(
      await screen.findByText(
        "Commerce setup saved, not activated. Request a separate activation decision.",
      ),
    ).toBeInTheDocument();
    expect(step("Save the commerce setup as a draft")).toHaveTextContent(
      "Done",
    );
    expect(step("Request separate activation")).toHaveTextContent(
      "Waiting for review",
    );
    expect(step("Request separate activation")).not.toHaveTextContent("Done");
  });

  it("reports review from connection readiness, not write permission, and never marks activation done", () => {
    const saved: ManagedMetaCommerceBindingView = {
      ...ready,
      can_save: false,
      connection_ready: true,
      has_active_binding: true,
      proposal: {
        revision: 2,
        context: { ...context, ...target },
        configuration: { catalog_id: "987654", accept_order_requests: true },
        digest: "e".repeat(64),
        changed_at: 1700000001,
        changed_by: "owned-developer",
      },
    };
    const { unmount } = render(binding(asApi(vi.fn()), saved, false));
    expect(step("Servinexa connection review")).toHaveTextContent("Done");
    // A saved ID that was not discovered in this session stays unverified.
    expect(step("Find your connected Meta catalog")).toHaveTextContent("To do");
    expect(step("Choose whether to collect sent carts")).toHaveTextContent(
      "Done",
    );
    expect(step("Save the commerce setup as a draft")).toHaveTextContent(
      "Done",
    );
    expect(step("Request separate activation")).toHaveTextContent(
      "Waiting for review",
    );
    unmount();
    // Without a saved candidate for this publication, the old setup is not shown as saved.
    render(binding(asApi(vi.fn()), saved, false, null));
    expect(step("Save the commerce setup as a draft")).toHaveTextContent(
      "To do",
    );
    expect(step("Request separate activation")).toHaveTextContent("To do");
  });

  it("does not verify a manually entered catalog ID", () => {
    render(binding(asApi(vi.fn(async () => ({ items: [], total: 0 })))));
    fireEvent.change(screen.getByLabelText("Existing Meta catalog ID"), {
      target: { value: "1234" },
    });
    expect(step("Find your connected Meta catalog")).toHaveTextContent("To do");
  });

  it("discards a discovery for a different connection context and asks for a reload", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const request = vi.fn(async (path: string) =>
      path.endsWith("/discover")
        ? { ...discovered, context: { ...context, provider_revision: 4 } }
        : { items: [], total: 0 },
    );
    render(binding(asApi(request)));
    fireEvent.click(
      screen.getByRole("button", { name: "Find my connected catalog" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Reload the saved commerce setup/,
    );
    expect(screen.queryByText("Synthetic Boutique")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Existing Meta catalog ID")).toHaveValue("");
  });

  it.each([
    [
      "META_CATALOG_NOT_LINKED",
      /Connect your existing catalog to this account in Meta Commerce Manager/,
    ],
    [
      "META_CATALOG_MULTIPLE_LINKED",
      /Keep only the catalog you want to sell from connected/,
    ],
    [
      "META_CATALOG_PERMISSION_DENIED",
      /expired or been revoked.*grant catalog access to the Servinexa app/,
    ],
    [
      "PROVIDER_RUNTIME_SCOPE_DENIED",
      /can no longer be used\. Reconnect with Meta/,
    ],
    [
      "PROVIDER_CREDENTIAL_UNAVAILABLE",
      /authorization for this connection is unavailable/,
    ],
    [
      "UNMAPPED_SYNTHETIC_FAILURE",
      /could not be found\. Nothing was saved or changed\.$/,
    ],
  ])(
    "explains %s as an actionable read-only failure without fencing saves",
    async (code, text) => {
      vi.spyOn(window, "confirm").mockReturnValue(true);
      const request = vi.fn(async (path: string) => {
        if (path.endsWith("/discover")) throw new Error(code);
        return { items: [], total: 0 };
      });
      render(binding(asApi(request)));
      fireEvent.click(
        screen.getByRole("button", { name: "Find my connected catalog" }),
      );
      expect(await screen.findByRole("alert")).toHaveTextContent(text);
      expect(
        screen.getByRole("button", { name: "Find my connected catalog" }),
      ).toBeEnabled();
      expect(
        screen.queryByText(/saved outcome is unconfirmed/),
      ).not.toBeInTheDocument();
    },
  );

  it("keeps read-only viewers out of provider discovery", () => {
    const request = vi.fn(async () => ({ items: [], total: 0 }));
    render(binding(asApi(request), ready, false));
    expect(
      screen.getByRole("button", { name: "Find my connected catalog" }),
    ).toBeDisabled();
    expect(
      screen.getByText(
        "Only the workspace Developer can save this commerce setup.",
      ),
    ).toBeInTheDocument();
  });

  it("localizes the guide in French while preserving the provider-authored catalog name", async () => {
    document.cookie = `${languagePreference}=fr; Path=/`;
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const request = vi.fn(async (path: string) =>
      path.endsWith("/discover") ? discovered : { items: [], total: 0 },
    );
    render(
      <>
        <LanguageSwitcher />
        {binding(asApi(request))}
      </>,
    );
    await waitFor(() =>
      expect(document.documentElement).toHaveAttribute("lang", "fr"),
    );
    expect(
      screen.getByText("Étapes de configuration de la boutique WhatsApp"),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Trouver mon catalogue connecté" }),
    );
    expect(await screen.findByText("Synthetic Boutique")).toBeInTheDocument();
    expect(
      screen.getByText("Meta indique ce catalogue connecté :"),
    ).toBeInTheDocument();
  });
});

describe("WhatsApp shop starter draft creation", () => {
  const text = (value: string) => ({
    type: "string" as const,
    max_length: 256,
    default: value,
    sensitivity: "public" as const,
    persistence: "conversation" as const,
  });
  // Synthetic guided template; the API's real starters are covered by API tests.
  const english: StudioTemplate = {
    name: "Synthetic shop (EN)",
    definition: canonicalJson(
      parseExperience({
        schema_version: "1.2",
        id: "synthetic-guided-shop",
        name: "Synthetic shop (EN)",
        default_locale: "en",
        entry: "start",
        messages: { start: "Welcome to {business_name}. {contact_details}" },
        variables: {
          business_name: text("Your business"),
          contact_details: text("Add contact details"),
          internal_note: text("Not a business choice"),
        },
        capability_refs: {},
        nodes: { start: { type: "end", message: "start" } },
      }),
    ),
    capabilities: "[]",
    canvas: { names: { start: "Welcome" }, positions: {} },
    responses: {},
    guide: {
      kind: "whatsapp_commerce",
      choices: ["business_name", "contact_details"],
    },
  };
  const identity: Identity = {
    role: "admin",
    can_edit: true,
    can_publish: true,
    ai_configured: false,
    customer: { id: "owned-customer", name: "Owned customer" },
  };

  it("applies only the template's listed business choices and validates them", () => {
    const applied = applyTemplateChoices(english, {
      business_name: "  Synthetic Shop  ",
      contact_details: "Synthetic contact line",
    });
    const definition = parseExperience(parseJson(applied.definition));
    expect(definition.variables.business_name!.default).toBe("Synthetic Shop");
    expect(definition.variables.contact_details!.default).toBe(
      "Synthetic contact line",
    );
    expect(
      parseExperience(parseJson(english.definition)).variables.business_name!
        .default,
    ).toBe("Your business");
    expect(applyTemplateChoices(english, undefined)).toBe(english);
    for (const choices of [
      { capability: "x" },
      { internal_note: "Changed" },
      { business_name: "" },
      { business_name: "bad\u0007value" },
      { business_name: "x".repeat(257) },
      { business_name: 3 },
      ["business_name"],
    ])
      expect(() => applyTemplateChoices(english, choices)).toThrow(
        "Check the business details for this starter.",
      );
    expect(() =>
      applyTemplateChoices(
        { ...english, guide: undefined },
        { business_name: "Shop" },
      ),
    ).toThrow();
  });

  it("requires reviewed business details and creates the starter as a draft without other calls", async () => {
    const templates = [
      { name: "Job alerts (EN)", definition: english.definition },
      english,
    ];
    const request = vi.fn(async (path: string, body?: unknown) => {
      if (path === "/templates") return { items: templates };
      if (path === "/apps")
        return {
          id: application,
          customer_id: "owned-customer",
          name: "Shop",
          ...(body as object),
        };
      throw new Error("Unexpected " + path);
    });
    const onCreated = vi.fn();
    render(
      <CreateAppDialog
        api={{ request } as unknown as ApplicationApi}
        identity={identity}
        apps={[]}
        canonical
        onClose={() => undefined}
        onCreated={onCreated}
      />,
    );
    await waitFor(() => expect(request).toHaveBeenCalledWith("/templates"));
    fireEvent.change(screen.getByRole("textbox", { name: /Name/i }), {
      target: { value: "Shop" },
    });
    fireEvent.change(
      screen.getByRole("combobox", { name: "Experience template" }),
      { target: { value: "0" } },
    );
    expect(screen.queryByText("Your business details")).not.toBeInTheDocument();
    fireEvent.change(
      screen.getByRole("combobox", { name: "Experience template" }),
      { target: { value: "1" } },
    );
    expect(screen.getByText("Your business details")).toBeInTheDocument();
    expect(
      screen.getByText(/advanced canvas editing is optional/),
    ).toBeInTheDocument();
    const create = screen.getByRole("button", { name: /Create/ });
    expect(create).toBeDisabled();
    fireEvent.change(
      screen.getByRole("textbox", { name: "Business name shown to shoppers" }),
      {
        target: { value: "Synthetic Shop" },
      },
    );
    expect(create).toBeDisabled();
    fireEvent.change(
      screen.getByRole("textbox", {
        name: "Contact details shown to shoppers",
      }),
      {
        target: { value: "Synthetic contact line" },
      },
    );
    expect(create).toBeEnabled();
    fireEvent.click(create);
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(request).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenLastCalledWith("/apps", {
      name: "Shop",
      description: "",
      template: 1,
      template_choices: {
        business_name: "Synthetic Shop",
        contact_details: "Synthetic contact line",
      },
    });
  });
});

describe("guided starter creation recovery", () => {
  it("resumes the same created app after closing, locks its metadata and localizes the reason at render time", async () => {
    const identity: Identity = {
      role: "admin",
      can_edit: true,
      can_publish: true,
      ai_configured: false,
      customer: { id: "owned-customer", name: "Owned customer" },
    };
    let attempts = 0;
    const request = vi.fn(async (path: string, body?: unknown) => {
      if (path === "/templates") return { items: [{ name: "Plain (EN)" }] };
      if (path === "/apps" && attempts++ === 0)
        throw new DraftNotSavedError(
          422,
          "Check the business details for this starter.",
          application,
        );
      return {
        id: application,
        customer_id: "owned-customer",
        ...(body as object),
      };
    });
    const onCreated = vi.fn();
    function Host() {
      const [open, setOpen] = useState(true);
      const [pending, setPending] = useState<PendingDraftApp>();
      return (
        <>
          <LanguageSwitcher />
          <button onClick={() => setOpen(true)}>Reopen</button>
          {open && (
            <CreateAppDialog
              api={{ request } as unknown as ApplicationApi}
              identity={identity}
              apps={[]}
              canonical
              pending={pending}
              onPending={setPending}
              onClose={() => setOpen(false)}
              onCreated={onCreated}
            />
          )}
          {open && <button onClick={() => setOpen(false)}>Close host</button>}
        </>
      );
    }
    render(<Host />);
    await waitFor(() => expect(request).toHaveBeenCalledWith("/templates"));
    fireEvent.change(screen.getByRole("textbox", { name: /App name/i }), {
      target: { value: "Shop" },
    });
    fireEvent.change(
      screen.getByRole("combobox", { name: "Experience template" }),
      { target: { value: "0" } },
    );
    fireEvent.click(screen.getByRole("button", { name: /^Create/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /draft was not confirmed: Check the business details for this starter\. .*No other app will be created/,
    );
    fireEvent.click(screen.getByRole("button", { name: "Close host" }));
    fireEvent.click(screen.getByRole("button", { name: "Reopen" }));
    const appName = await screen.findByRole("textbox", { name: /App name/i });
    expect(appName).toHaveValue("Shop");
    expect(appName).toHaveAttribute("readonly");
    fireEvent.click(
      screen.getByRole("button", {
        name: "Français — Passer l’interface en français",
        hidden: true,
      }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /brouillon n’a pas été confirmé : Vérifiez les informations de l’entreprise pour ce modèle\./,
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "English — Switch interface to English",
        hidden: true,
      }),
    );
    fireEvent.change(
      await screen.findByRole("combobox", { name: "Experience template" }),
      { target: { value: "0" } },
    );
    fireEvent.click(screen.getByRole("button", { name: /^Create/ }));
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    const appCalls = request.mock.calls.filter(([path]) => path === "/apps");
    expect(appCalls).toHaveLength(2);
    expect(appCalls[1]).toEqual([
      "/apps",
      {
        retry_application_id: application,
        retry_mode: "save",
        name: "Shop",
        description: "",
        template: 0,
      },
    ]);
  });

  it("locks an unconfirmed first draft, only checks it and lets the customer stop recovery", async () => {
    const identity: Identity = {
      role: "admin",
      can_edit: true,
      can_publish: true,
      ai_configured: false,
      customer: { id: "owned-customer", name: "Owned customer" },
    };
    const request = vi.fn(async (path: string, body?: unknown) => {
      if (path === "/templates") return { items: [{ name: "Plain (EN)" }] };
      if (path === `/apps/${application}`)
        return { id: application, customer_id: "owned-customer", name: "Shop" };
      if (path === "/apps" && (body as { retry_mode?: string }).retry_mode)
        throw new DraftNotSavedError(
          503,
          "No saved draft is visible in this app yet. Studio will not send the draft again because the first save may still complete. Check again later, or stop recovery and open the app to add its experience.",
          application,
          "unconfirmed",
        );
      throw new Error("Unexpected " + path);
    });
    const onPending = vi.fn();
    const onAbandoned = vi.fn();
    render(
      <CreateAppDialog
        api={{ request } as unknown as ApplicationApi}
        identity={identity}
        apps={[]}
        canonical
        pending={{
          id: application,
          name: "Shop",
          description: "",
          reason: "The draft outcome is unconfirmed.",
          outcome: "unconfirmed",
          attempt: "synthetic-attempt",
        }}
        onPending={onPending}
        onAbandoned={onAbandoned}
        onClose={() => undefined}
        onCreated={() => undefined}
      />,
    );
    expect(screen.getByRole("textbox", { name: /App name/i })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      /could not confirm its draft.*Nothing will be sent again/,
    );
    expect(screen.getByRole("alert")).not.toHaveTextContent(
      /Correct the details/,
    );
    fireEvent.click(screen.getByRole("button", { name: /Check saved draft/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /will not send the draft again/,
    );
    const appCalls = request.mock.calls.filter(([path]) => path === "/apps");
    expect(appCalls).toEqual([
      [
        "/apps",
        {
          retry_application_id: application,
          retry_mode: "reconcile",
          retry_attempt: "synthetic-attempt",
        },
      ],
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Stop recovery" }));
    await waitFor(() =>
      expect(onAbandoned).toHaveBeenCalledWith(
        expect.objectContaining({ id: application }),
        undefined,
      ),
    );
    expect(onPending).toHaveBeenLastCalledWith(undefined);
  });

  it("ends recovery only for the pending app's terminal state and shows the app first", async () => {
    const identity: Identity = {
      role: "admin",
      can_edit: true,
      can_publish: true,
      ai_configured: false,
      customer: { id: "owned-customer", name: "Owned customer" },
    };
    let terminal = false;
    const request = vi.fn(async (path: string) => {
      if (path === "/templates") return { items: [{ name: "Plain (EN)" }] };
      if (path === `/apps/${application}`)
        return { id: application, customer_id: "owned-customer", name: "Shop" };
      if (terminal)
        throw new RecoveryEndedError(
          409,
          "This app already has a saved draft. Open the app to review it.",
          application,
        );
      throw new ApiError(404, "Synthetic missing clone source.");
    });
    const onPending = vi.fn();
    const onAbandoned = vi.fn();
    render(
      <CreateAppDialog
        api={{ request } as unknown as ApplicationApi}
        identity={identity}
        apps={[]}
        canonical
        pending={{
          id: application,
          name: "Shop",
          description: "",
          reason: "Rejected.",
          outcome: "rejected",
        }}
        onPending={onPending}
        onAbandoned={onAbandoned}
        onClose={() => undefined}
        onCreated={() => undefined}
      />,
    );
    await waitFor(() => expect(request).toHaveBeenCalledWith("/templates"));
    fireEvent.change(
      screen.getByRole("combobox", { name: "Experience template" }),
      { target: { value: "0" } },
    );
    fireEvent.click(screen.getByRole("button", { name: /^Create/ }));
    expect(
      await screen.findByText("Synthetic missing clone source."),
    ).toBeInTheDocument();
    expect(onPending).not.toHaveBeenCalled();
    expect(onAbandoned).not.toHaveBeenCalled();
    terminal = true;
    fireEvent.click(screen.getByRole("button", { name: /^Create/ }));
    await waitFor(() =>
      expect(onAbandoned).toHaveBeenCalledWith(
        expect.objectContaining({ id: application }),
        "This app already has a saved draft. Open the app to review it.",
      ),
    );
    expect(onPending).toHaveBeenLastCalledWith(undefined);
  });
});
