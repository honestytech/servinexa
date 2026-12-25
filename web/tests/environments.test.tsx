import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  importLegacyMenu,
  type ExperienceDocument,
} from "@servinexa/contracts";
import Dashboard from "../components/dashboard";
import { fixtureMenu } from "./fixtures";
import { render } from "./render";
import { setDraftTitle } from "./draft-title";

vi.mock("../components/experience-canvas", () => ({
  default: ({
    document,
    onChange,
  }: {
    document: ExperienceDocument;
    onChange: (value: ExperienceDocument) => void;
  }) => (
    <>
      <button
        onClick={() => {
          const definition = JSON.parse(document.definition);
          definition.nodes.synthetic_disconnected = {
            ...definition.nodes[definition.entry],
          };
          onChange({
            ...document,
            definition: JSON.stringify(definition),
          });
        }}
      >
        Add synthetic disconnected step
      </button>
      <textarea
        aria-label="Synthetic canvas title"
        value={document.canvas.names.entry ?? ""}
        onChange={(event) =>
          onChange({
            ...document,
            canvas: {
              ...document.canvas,
              names: { ...document.canvas.names, entry: event.target.value },
            },
          })
        }
      />
    </>
  ),
}));

const appId = "a".repeat(32);
const productionId = "b".repeat(32);
const versionId = "c".repeat(32);
const draftId = "d".repeat(32);
const tenant = "synthetic-tenant";
const sourceMenu = fixtureMenu();
sourceMenu.invalid_choice_text = "";
const document = importLegacyMenu(
  sourceMenu,
  "experience-synthetic-sandbox",
  "en",
);
const sandbox = {
  id: appId,
  tenant_id: tenant,
  name: "Synthetic sandbox",
  description: "",
  status: "active",
  environment: "sandbox",
  version: 1,
  created_at: 1700000000,
};
const legacyProduction = {
  ...sandbox,
  id: productionId,
  name: "Legacy production",
  environment: undefined,
};
const published = {
  ...document,
  id: versionId,
  version: 1,
  application_id: appId,
  fingerprint: "synthetic-fingerprint",
  published_at: 1700000000,
  published_by: "Synthetic admin",
};
const page = (items: unknown[]) => ({
  items,
  total: items.length,
  limit: 100,
  offset: 0,
});

function backend({
  role = "admin",
  empty = false,
  promotionError = "",
  native = false,
  usageConfigured = true,
  validationError = "",
}: {
  role?: "admin" | "editor" | "viewer";
  empty?: boolean;
  promotionError?: string;
  native?: boolean;
  usageConfigured?: boolean;
  validationError?: string;
} = {}) {
  let promoted = false;
  const fetcher = vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith("/auth/config"))
      return new Response(
        JSON.stringify({ configured: false, development: true }),
      );
    const request = new URL(url, "https://fixture.invalid");
    const path = request.pathname.replace("/servinexa-api/api/v1/control", "");
    const method = init.method ?? "GET";
    let data: unknown;
    if (path === "/billing/config")
      data = { configured: false, collection_enabled: false };
    else if (path === "/studio/sandbox-usage") data = null;
    else if (path === "/platform/me")
      data = {
        tenant_id: tenant,
        role,
        ...(native ? { native_ussd_configured: true } : {}),
      };
    else if (path === "/platform/onboarding")
      data = {
        profile: { name: "Synthetic customer" },
        production_allowed: false,
        production_configured: true,
        status: "draft",
        revision: 0,
        review_due_at: null,
        documents_configured: false,
        requirements: [],
        documents: [],
        members: [],
        events: [],
      };
    else if (path === "/studio/apps" && method === "GET") {
      const environment = request.searchParams.get("environment");
      data = page(
        empty
          ? []
          : environment === "production"
            ? [legacyProduction]
            : [sandbox],
      );
    } else if (path === "/studio/apps" && method === "POST") {
      data = { ...sandbox, ...JSON.parse(init.body as string), version: 0 };
    } else if (path === "/studio/templates") data = { items: [] };
    else if (path === `/studio/apps/${appId}`) data = sandbox;
    else if (path === `/studio/apps/${productionId}`) data = legacyProduction;
    else if (path === `/connect/apps/${productionId}/bindings`) data = page([]);
    else if (path === `/studio/apps/${appId}/versions`)
      data = page([published]);
    else if (path === `/studio/apps/${productionId}/versions`)
      data = page([{ ...published, application_id: productionId }]);
    else if (path === `/studio/apps/${productionId}/drafts`) data = page([]);
    else if (path === `/studio/apps/${appId}/validate`) {
      if (validationError)
        return new Response(JSON.stringify({ error: validationError }), {
          status: 422,
        });
      data = { status: "EXPERIENCE_VALID" };
    } else if (path === `/studio/apps/${appId}/drafts`) {
      data =
        method === "POST"
          ? {
              ...JSON.parse(init.body as string),
              id: draftId,
              revision: 1,
              status: "draft",
              created_at: 1700000000,
            }
          : page([]);
    } else if (path === `/studio/apps/${appId}/usage`)
      data = usageConfigured
        ? { requests: "0", sessions: "0" }
        : { configured: false };
    else if (path === `/studio/apps/${productionId}/usage`)
      data = usageConfigured
        ? { requests: "0", sessions: "0" }
        : { configured: false };
    else if (path === `/studio/apps/${appId}/audit`) data = page([]);
    else if (path === `/studio/apps/${productionId}/audit`)
      data = page(
        promoted
          ? [
              {
                id: "synthetic-audit",
                action: "application.promoted",
                actor_id: "Synthetic admin",
                created_at: 1700000001,
                promotion: {
                  application_id: appId,
                  version_id: versionId,
                  fingerprint: published.fingerprint,
                  reason: "Reviewed synthetic version",
                  draft_id: draftId,
                },
              },
            ]
          : [],
      );
    else if (path === `/studio/apps/${appId}/promotions`) {
      if (promotionError)
        return new Response(JSON.stringify({ error: promotionError }), {
          status:
            promotionError === "PRODUCTION_DOCUMENTS_UNAVAILABLE" ? 503 : 403,
        });
      promoted = true;
      data = {
        application: {
          ...legacyProduction,
          environment: "production",
          source_application_id: appId,
          version: 0,
        },
        draft: {
          ...document,
          id: draftId,
          status: "draft",
          revision: 1,
          base_version: 0,
          created_at: 1700000001,
        },
        created: true,
      };
    } else throw new Error(`Unexpected environment request: ${method} ${path}`);
    return new Response(JSON.stringify(data));
  });
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

async function login() {
  render(<Dashboard canonical />);
  const token = await screen.findByLabelText("Customer-service bearer token");
  fireEvent.change(token, { target: { value: "synthetic-token" } });
  fireEvent.click(screen.getByRole("button", { name: "Connect workspace" }));
  await screen.findByRole("heading", { name: /^My apps/ });
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Refresh apps" })).toBeEnabled(),
  );
}

async function openSandbox() {
  fireEvent.click(
    screen.getByRole("button", {
      name: "Open workspace for Synthetic sandbox",
    }),
  );
  await screen.findByRole("navigation", { name: "Main navigation" });
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Refresh data" })).toBeEnabled(),
  );
}

function navigate(name: string) {
  fireEvent.click(
    within(
      screen.getByRole("navigation", { name: "Main navigation" }),
    ).getByRole("button", { name }),
  );
}

describe("canonical sandbox and production workspace", () => {
  it("reports current-flow validation errors before serializing an incomplete export", async () => {
    const fetcher = backend({ validationError: "INVALID_CONTRACT" });
    await login();
    await openSandbox();
    navigate("Menu Studio");
    fireEvent.click(
      screen.getByRole("button", {
        name: "Add synthetic disconnected step",
      }),
    );
    fireEvent.click(
      screen.getByLabelText("Saved drafts", {
        selector: "summary",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Export menu" }));
    const error = await screen.findByRole("alert");
    expect(error).toHaveTextContent("The canonical contract is invalid.");
    expect(error).not.toHaveTextContent("Choose a valid .studio.json");
    expect(
      fetcher.mock.calls
        .filter(([, init]) => init.method === "POST")
        .map(([url]) => url),
    ).toEqual([`/servinexa-api/api/v1/control/studio/apps/${appId}/validate`]);
  });
  it.each(["draft title", "API request"])(
    "requires import consent for unapplied %s edits",
    async (kind) => {
      const fetcher = backend();
      await login();
      await openSandbox();
      if (kind === "API request") {
        navigate("Connections");
        fireEvent.change(screen.getByLabelText("API action ID"), {
          target: { value: "unapplied_api" },
        });
      }
      navigate("Menu Studio");
      // A name typed in the Save draft dialog and cancelled stays in page
      // state, so it still counts as an unsaved change.
      if (kind === "draft title") setDraftTitle("An unsaved title");
      fireEvent.click(
        screen.getByLabelText("Saved drafts", {
          selector: "summary",
        }),
      );
      if (kind === "API request")
        expect(
          screen.getByRole("button", {
            name: "Export menu",
          }),
        ).toBeDisabled();
      fireEvent.click(screen.getByRole("button", { name: "Import menu" }));
      const dialog = within(
        screen.getByRole("dialog", {
          name: "Import menu",
        }),
      );
      const file = new File([JSON.stringify(document)], "menu.studio.json");
      Object.defineProperty(file, "arrayBuffer", {
        value: async () =>
          new TextEncoder().encode(JSON.stringify(document)).buffer,
      });
      fireEvent.change(dialog.getByLabelText("Studio file"), {
        target: { files: [file] },
      });
      const save = dialog.getByRole("button", {
        name: "Validate and save draft",
      });
      await waitFor(() =>
        expect(dialog.getByLabelText("Draft title")).toHaveValue(
          sourceMenu.name,
        ),
      );
      expect(save).toBeDisabled();
      fireEvent.click(dialog.getByRole("checkbox"));
      expect(save).toBeEnabled();
      expect(
        fetcher.mock.calls.filter(([, init]) => init.method === "POST"),
      ).toHaveLength(0);
    },
  );
  it("keeps the Overview usable and distinguishes unconfigured USSD from zero usage", async () => {
    backend({ usageConfigured: false });
    await login();
    await openSandbox();
    navigate("Overview");
    const metrics = screen.getByRole("region", {
      name: "Live service metrics",
    });
    expect(
      await within(metrics).findAllByText("USSD is not configured"),
    ).toHaveLength(2);
    for (const label of ["Local USSD requests", "USSD sessions"]) {
      const card = within(metrics).getByText(label).closest("article")!;
      expect(within(card).getByText("—")).toBeVisible();
    }
    const published = within(metrics)
      .getByText("Published version")
      .closest("article")!;
    expect(within(published).getByText("1")).toBeVisible();
    expect(
      within(
        screen.getByRole("navigation", { name: "Main navigation" }),
      ).getByRole("button", { name: "Menu Studio" }),
    ).toBeEnabled();
  });
  it.each([false, true])(
    "shows native candidate controls only for explicit API capability, never Production simulation (%s)",
    async (native) => {
      const fetcher = backend({ native });
      await login();
      fireEvent.change(screen.getByRole("combobox", { name: "Environment" }), {
        target: { value: "production" },
      });
      fireEvent.click(
        await screen.findByRole("button", {
          name: "Open workspace for Legacy production",
        }),
      );
      await screen.findByRole("navigation", { name: "Main navigation" });
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Refresh data" }),
        ).toBeEnabled(),
      );
      navigate("Connections");
      const heading = screen.queryByRole("heading", {
        name: "Native USSD · release candidate",
      });
      if (native) expect(heading).toBeVisible();
      else expect(heading).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Start USSD session" }),
      ).not.toBeInTheDocument();
      expect(
        fetcher.mock.calls.filter(([, init]) => init.method === "POST"),
      ).toHaveLength(0);
    },
  );
  it("clears stale channel choices and offers independent retry after complete-history loading fails", async () => {
    const fetcher = backend({ native: true });
    const original = fetcher.getMockImplementation()!;
    let fail = true;
    fetcher.mockImplementation(async (url, init) => {
      const request = new URL(url, "https://fixture.invalid");
      if (request.pathname.endsWith(`/studio/apps/${productionId}/versions`)) {
        const offset = Number(request.searchParams.get("offset") ?? 0);
        if (offset === 50 && fail)
          return new Response(
            JSON.stringify({ error: "HISTORY_UNAVAILABLE" }),
            { status: 503 },
          );
        const items =
          offset === 50
            ? [{ ...published, application_id: productionId }]
            : Array.from({ length: 50 }, (_, index) => ({
                ...published,
                application_id: productionId,
                id: index.toString(16).padStart(32, "0"),
                version: 51 - index,
              }));
        return new Response(
          JSON.stringify({ items, offset, limit: 50, total: 51 }),
        );
      }
      return original(url, init);
    });
    await login();
    fireEvent.change(screen.getByRole("combobox", { name: "Environment" }), {
      target: { value: "production" },
    });
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Open workspace for Legacy production",
      }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Refresh data" }),
      ).toBeEnabled(),
    );
    navigate("Connections");
    expect(
      await screen.findByText(
        "Complete publication history is unavailable. Channel choices have been cleared.",
      ),
    ).toBeVisible();
    expect(
      screen.queryByRole("option", { name: "Published version 51" }),
    ).not.toBeInTheDocument();
    fail = false;
    fireEvent.click(
      screen.getByRole("button", {
        name: "Retry complete publication history",
      }),
    );
    await screen.findByRole("option", { name: "Published version 51" });
    expect(
      screen.queryByText(
        "Complete publication history is unavailable. Channel choices have been cleared.",
      ),
    ).not.toBeInTheDocument();
  });

  it("keeps a dirty canvas intact when inspecting workspace billing and Sandbox limits", async () => {
    const fetcher = backend();
    await login();
    await openSandbox();
    navigate("Menu Studio");
    fireEvent.change(screen.getByLabelText("Synthetic canvas title"), {
      target: { value: "Unsaved commercial navigation" },
    });
    const account = screen.getByRole("button", {
      name: /^Account: workspace, language, sign out/,
    });
    fireEvent.click(account);
    const guide = screen.getByRole("link", {
      name: "Open Studio guide in a new tab",
    });
    expect(guide).toHaveAttribute("href", "/docs/menu-studio");
    expect(guide).toHaveAttribute("target", "_blank");
    expect(guide).toHaveAttribute("rel", "noopener noreferrer");
    fireEvent.click(account);
    navigate("Billing & usage");
    await screen.findByText(/Commercial billing is not configured/);
    await screen.findByText(/No Sandbox limits are configured/);
    navigate("Menu Studio");
    expect(screen.getByLabelText("Synthetic canvas title")).toHaveValue(
      "Unsaved commercial navigation",
    );
    expect(
      fetcher.mock.calls.filter(([, init]) => init.method === "POST"),
    ).toHaveLength(0);
  });
  it("defaults an unverified fresh customer to Sandbox and creates an authored starter with no templates or documents", async () => {
    const fetcher = backend({ empty: true });
    await login();
    expect(screen.getByRole("combobox", { name: "Environment" })).toHaveValue(
      "sandbox",
    );
    expect(
      screen.getByText("Build and test your apps in Sandbox"),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Business verification" }),
    ).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Create my first app" }),
    );
    await screen.findByRole("heading", { name: "Your exact starter content" });
    for (const [label, value] of [
      ["App name", "My authored sandbox"],
      ["Welcome menu text", "Exact welcome"],
      ["Exit option input", "0"],
      ["Exit option label", "Exit"],
      ["Goodbye menu text", "Exact goodbye"],
    ])
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: "I approve this exact starter menu for my new app.",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Create draft app" }));
    await screen.findByRole("button", {
      name: "Open workspace for My authored sandbox",
    });
    const writes = fetcher.mock.calls.filter(
      ([, init]) => init.method === "POST",
    );
    expect(writes.map(([url]) => url)).toEqual([
      "/servinexa-api/api/v1/control/studio/apps",
      `/servinexa-api/api/v1/control/studio/apps/${appId}/drafts`,
    ]);
    expect(JSON.parse(writes[0]![1].body as string)).toMatchObject({
      environment: "sandbox",
      name: "My authored sandbox",
    });
    expect(JSON.parse(writes[1]![1].body as string).definition).toContain(
      "Exact welcome",
    );
  });

  it("filters environments, treats missing environment as Production, and provides contextual verification without production creation", async () => {
    const fetcher = backend();
    await login();
    expect(
      screen.queryByRole("button", {
        name: "Open workspace for Legacy production",
      }),
    ).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("combobox", { name: "Environment" }), {
      target: { value: "production" },
    });
    await screen.findByRole("button", {
      name: "Open workspace for Legacy production",
    });
    expect(
      screen.queryByRole("button", {
        name: "Open workspace for Synthetic sandbox",
      }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create app" })).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Production access" }),
    ).toBeEnabled();
    expect(
      screen.queryByText("production access enabled"),
    ).not.toBeInTheDocument();
    expect(
      fetcher.mock.calls.some(([url]) =>
        url.includes("environment=production"),
      ),
    ).toBe(true);
    expect(
      fetcher.mock.calls.filter(([, init]) => init.method === "POST"),
    ).toHaveLength(0);
  });

  it("confirms environment exit and promotes only the chosen immutable version without losing the dirty canvas or publishing", async () => {
    const fetcher = backend();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await login();
    await openSandbox();
    navigate("Menu Studio");
    fireEvent.change(screen.getByLabelText("Synthetic canvas title"), {
      target: { value: "Unsaved canvas name" },
    });
    expect(screen.getByRole("button", { name: "Publish" })).toBeEnabled();
    fireEvent.change(screen.getByRole("combobox", { name: "Environment" }), {
      target: { value: "production" },
    });
    expect(confirm).toHaveBeenCalledOnce();
    expect(screen.getByRole("combobox", { name: "Environment" })).toHaveValue(
      "sandbox",
    );
    expect(screen.getByLabelText("Synthetic canvas title")).toHaveValue(
      "Unsaved canvas name",
    );
    navigate("Versions / Audit");
    fireEvent.click(
      screen.getByRole("button", { name: "Promote to production: version 1" }),
    );
    const dialog = screen.getByRole("dialog", {
      name: "Promote to production",
    });
    expect(
      within(dialog).getByRole("button", { name: "Create production draft" }),
    ).toBeDisabled();
    expect(
      within(dialog).getByText(/Nothing is published or activated/),
    ).toBeVisible();
    // The description is the always-visible warning, not the collapsed
    // "What is copied" details.
    expect(dialog).toHaveAccessibleDescription(
      /^Nothing is published or activated/,
    );
    fireEvent.change(within(dialog).getByLabelText("Promotion reason"), {
      target: { value: "Reviewed synthetic version" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Create production draft" }),
    );
    await screen.findByRole("listitem", {
      name: "Production draft ready. Nothing was published or activated; your current canvas is unchanged.",
    });
    expect(
      screen.queryByText("Application promoted to production draft"),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Switch app" })).toHaveValue(
      appId,
    );
    const writes = fetcher.mock.calls.filter(
      ([, init]) => init.method === "POST",
    );
    expect(writes).toHaveLength(1);
    expect(writes[0]![0]).toBe(
      `/servinexa-api/api/v1/control/studio/apps/${appId}/promotions`,
    );
    expect(JSON.parse(writes[0]![1].body as string)).toEqual({
      version_id: versionId,
      reason: "Reviewed synthetic version",
    });
    navigate("Menu Studio");
    expect(screen.getByLabelText("Synthetic canvas title")).toHaveValue(
      "Unsaved canvas name",
    );
    expect(screen.getByRole("combobox", { name: "Environment" })).toHaveValue(
      "sandbox",
    );
    expect(
      fetcher.mock.calls.some(([url]) =>
        url.includes(`/studio/apps/${productionId}/drafts`),
      ),
    ).toBe(false);
    confirm.mockReturnValue(true);
    fireEvent.change(screen.getByRole("combobox", { name: "Environment" }), {
      target: { value: "production" },
    });
    await screen.findByRole("button", {
      name: "Open workspace for Legacy production",
    });
    expect(
      screen.queryByLabelText("Synthetic canvas title"),
    ).not.toBeInTheDocument();
    confirm.mockRestore();
  });

  it("keeps viewer promotion disabled and exposes the role explanation", async () => {
    const fetcher = backend({ role: "viewer" });
    await login();
    await openSandbox();
    navigate("Versions / Audit");
    expect(
      screen.getByRole("button", { name: "Promote to production: version 1" }),
    ).toBeDisabled();
    expect(
      screen.getByText(
        "Production promotion requires this workspace’s developer account.",
      ),
    ).toBeVisible();
    expect(
      fetcher.mock.calls.filter(([, init]) => init.method === "POST"),
    ).toHaveLength(0);
  });

  it("offers author preview and scoped integration settings without public channel setup in Sandbox", async () => {
    const fetcher = backend();
    await login();
    await openSandbox();
    navigate("Connections");
    expect(
      screen.queryByRole("heading", { name: "Channel providers" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Search APIs" })).toBeVisible();
    expect(screen.getByLabelText("OpenAPI file")).toBeVisible();
    expect(screen.queryByLabelText("API action node")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Channels & testing" }));
    expect(screen.getByLabelText("Search APIs")).not.toBeVisible();
    expect(
      screen.getByRole("heading", { name: "Phone simulator" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Bind production Web Chat" }),
    ).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", { name: "Open phone simulator" }),
    );
    const preview = await screen.findByRole("dialog", { name: "Simulator" });
    expect(
      within(preview).getByRole("button", { name: "Start preview" }),
    ).toBeEnabled();
    expect(
      fetcher.mock.calls.some(([url]) =>
        /\/channels\/|\/bindings(?:\?|$)/.test(url),
      ),
    ).toBe(false);
  }, 15000);

  it.each([
    [
      "PRODUCTION_VERIFICATION_REQUIRED",
      "Complete workspace business verification before promoting to production.",
    ],
    [
      "PRODUCTION_DOCUMENTS_UNAVAILABLE",
      "Business documents are unavailable. Production promotion is blocked; sandbox testing remains available.",
    ],
    [
      "ENVIRONMENT_MISMATCH",
      "Only an immutable sandbox version can be promoted to its production counterpart.",
    ],
    [
      "INVALID_PROMOTION",
      "The selected version cannot be promoted. Refresh Versions / Audit and try again.",
    ],
  ])(
    "handles %s without publication or app switching",
    async (code, message) => {
      const fetcher = backend({ promotionError: code });
      await login();
      await openSandbox();
      if (code === "PRODUCTION_VERIFICATION_REQUIRED") {
        navigate("Menu Studio");
        fireEvent.change(screen.getByLabelText("Synthetic canvas title"), {
          target: { value: "Unsaved verification canvas" },
        });
      }
      navigate("Versions / Audit");
      fireEvent.click(
        screen.getByRole("button", {
          name: "Promote to production: version 1",
        }),
      );
      const dialog = within(
        screen.getByRole("dialog", { name: "Promote to production" }),
      );
      fireEvent.change(dialog.getByLabelText("Promotion reason"), {
        target: { value: "Synthetic reason" },
      });
      fireEvent.click(
        dialog.getByRole("button", { name: "Create production draft" }),
      );
      const error = await screen.findByRole("alert");
      expect(error).toHaveTextContent(message);
      if (code === "PRODUCTION_VERIFICATION_REQUIRED")
        expect(
          within(error).getByRole("button", { name: "Production access" }),
        ).toBeEnabled();
      expect(
        screen.getByRole("combobox", { name: "Switch app", hidden: true }),
      ).toHaveValue(appId);
      expect(
        fetcher.mock.calls
          .filter(([, init]) => init.method === "POST")
          .map(([url]) => url),
      ).toEqual([
        `/servinexa-api/api/v1/control/studio/apps/${appId}/promotions`,
      ]);
      if (code === "PRODUCTION_VERIFICATION_REQUIRED") {
        fireEvent.click(
          within(error).getByRole("button", { name: "Production access" }),
        );
        await screen.findByRole("heading", {
          name: "Production access",
          level: 1,
        });
        fireEvent.click(
          screen.getByRole("button", { name: "Back to My apps" }),
        );
        await screen.findByRole("navigation", { name: "Main navigation" });
        navigate("Menu Studio");
        expect(screen.getByLabelText("Synthetic canvas title")).toHaveValue(
          "Unsaved verification canvas",
        );
      }
    },
    15_000,
  );
});
