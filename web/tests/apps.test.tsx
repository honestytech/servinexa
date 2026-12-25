import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { render } from "./render";
import { describe, expect, it, vi } from "vitest";
import Dashboard from "../components/dashboard";
import { validateMenu, type Application, type Identity, type MenuConfig } from "../lib/menu";
import { fixtureMenu } from "./fixtures";
import { draftTitle, setDraftTitle } from "./draft-title";

vi.mock("../components/menu-graph", () => ({
  default: ({ menu }: { menu: MenuConfig }) => <div aria-label="Test graph fixture">{Object.keys(menu.nodes).join(", ")}</div>,
}));
const customer = { id: "customer-fixture", name: "Customer fixture" };
function appFixture(id: string, status: Application["status"] = "active"): Application {
  return { id, customer_id: customer.id, name: `App ${id}`, short_code: id === "first" ? "00123" : "00456", description: `${id} fixture description`, status, published_version: id === "first" ? 7 : 3, created_at: 1700000000, updated_at: 1700000000 };
}
function backend({ role = "admin", items = [appFixture("first"), appFixture("second", "paused")], failApps = false }: {
  role?: Identity["role"]; items?: Application[]; failApps?: boolean;
} = {}) {
  const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    const path = url.replace("/backend/admin/api", "");
    const method = init.method || "GET";
    const scope = (init.headers as Record<string, string>)["X-USSD-Application-ID"];
    let data: unknown;
    if (path === "/me") data = { role, can_edit: role !== "viewer", can_publish: role === "admin", ai_configured: true, customer };
    else if (path === "/apps" && method === "GET") {
      if (failApps) return new Response('{"error":"Fixture catalogue down"}', { status: 500 });
      data = { items };
    } else if (path === "/apps" && method === "POST") {
      const body = JSON.parse(init.body as string);
      data = { ...appFixture("created", "draft"), name: body.name, short_code: body.short_code, description: body.description, published_version: 1 };
    } else if (path.startsWith("/apps/") && method === "PATCH") {
      data = { ...items.find(app => app.id === path.slice("/apps/".length)), ...JSON.parse(init.body as string) };
    } else {
      if (!scope) throw new Error(`Missing test application scope: ${method} ${path}`);
      const menu = fixtureMenu(); menu.name = `Menu ${scope}`; menu.nodes.entry.title = `Exact entry for ${scope}  \n`;
      if (path === "/menu") data = { version: scope === "first" ? 7 : 3, menu };
      else if (path === "/overview") data = { requests_total: 80, errors_total: 1, active_sessions: scope === "first" ? 2 : 0, published_version: scope === "first" ? 7 : 3, redis_enabled: false, database_kind: "sqlite", counter_scope: "current_worker_all_apps" };
      else if (path === "/ai/propose") data = { draft_id: `proposal-${scope}`, menu: { ...menu, name: `Proposal ${scope}` }, explanation: `Explain ${scope}` };
      else if (path === "/ai/explain") data = { answer: `Answer ${scope}` };
      else if (["/drafts", "/versions", "/audit", "/outbox"].includes(path)) data = { items: [] };
      else throw new Error(`Unexpected test request: ${method} ${path}`);
    }
    return new Response(JSON.stringify(data), { status: method === "POST" && path === "/apps" ? 201 : 200 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
async function login() {
  fireEvent.change(await screen.findByLabelText("Customer-service bearer token"), { target: { value: "fixture-token" } });
  fireEvent.click(screen.getByLabelText("Connect workspace", { selector: "button" }));
  await screen.findByRole("heading", { name: /^My apps/ });
  const refresh = await screen.findByLabelText("Refresh apps", { selector: "button" });
  await waitFor(() => expect(refresh).toBeEnabled());
}
async function openApp(name = "App first") {
  fireEvent.click(screen.getByLabelText(`Open workspace for ${name}`, { selector: "button" }));
  await screen.findByLabelText("Main navigation", { selector: "nav" });
  const refresh = await screen.findByLabelText("Refresh data", { selector: "button" });
  await waitFor(() => expect(refresh).toBeEnabled());
}
function navigate(name: string) {
  fireEvent.click(within(screen.getByLabelText("Main navigation", { selector: "nav" })).getByLabelText(name, { selector: "button" }));
}

describe("customer-owned application workspace", () => {
  it("presents the owning account as Developer across the catalogue, workspace and languages", async () => {
    backend(); render(<Dashboard />); await login();
    expect(document.querySelector(".role-badge")).toHaveTextContent("Developer");
    await openApp();
    expect(document.querySelector(".role-badge")).toHaveTextContent("Developer");
    navigate("Menu Studio");
    expect(screen.getByRole("button", { name: "Publish" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: /^Account: workspace, language/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Français/ }));
    expect(document.querySelector(".role-badge")).toHaveTextContent("Développeur");
    expect(screen.getByRole("button", { name: "Publier" })).toBeEnabled();
  });
  it("lands on the live customer catalogue without fetching any default menu", async () => {
    const fetchMock = backend(); render(<Dashboard />); await login();
    expect(screen.getByRole("button", { name: "Open workspace for App first" })).toBeInTheDocument();
    expect(screen.getByText("00123")).toBeInTheDocument();
    expect(screen.getByText("paused")).toBeInTheDocument();
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/backend/admin/api/auth/config", "/backend/admin/api/me", "/backend/admin/api/apps"]);
    expect(screen.queryByText("80")).not.toBeInTheDocument();
    await openApp();
    const bar = screen.getByLabelText("Selected app workspace");
    expect(bar).toHaveTextContent("App first"); expect(bar).toHaveTextContent("00123");
    expect(screen.getAllByText("Current worker · all apps")).toHaveLength(2);
    expect(screen.getAllByText("Selected app only")).toHaveLength(2);
    for (const [url, init] of fetchMock.mock.calls.filter(([url]) => !/\/(me|apps|auth\/config)$/.test(url))) {
      expect((init.headers as Record<string, string>)["X-USSD-Application-ID"], url).toBe("first");
    }
  });
  it("filters the app table by name, code or description without another request", async () => {
    const fetchMock = backend(); render(<Dashboard />); await login();
    const calls = fetchMock.mock.calls.length;
    const table = screen.getByRole("region", { name: "My app catalogue" });
    expect(within(table).getByText("2 apps")).toBeInTheDocument();
    const search = screen.getByRole("searchbox", { name: "Search apps" });
    fireEvent.change(search, { target: { value: "00456" } });
    expect(screen.queryByRole("button", { name: "Open workspace for App first" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open workspace for App second" })).toBeInTheDocument();
    expect(within(table).getByText("1 app")).toBeInTheDocument();
    fireEvent.change(search, { target: { value: "FIRST fixture" } });
    expect(screen.getByRole("button", { name: "Open workspace for App first" })).toBeInTheDocument();
    fireEvent.change(search, { target: { value: "nothing here" } });
    expect(within(table).getByRole("status")).toHaveTextContent("No app matches “nothing here”.");
    expect(fetchMock.mock.calls.length).toBe(calls);
    // Refreshing a loaded catalogue under a no-match search shows no placeholders.
    fireEvent.click(screen.getByLabelText("Refresh apps", { selector: "button" }));
    expect(document.querySelector(".catalogue-skeleton")).toBeNull();
    await waitFor(() => expect(screen.getByLabelText("Refresh apps", { selector: "button" })).toBeEnabled());
  });
  it("does not show fabricated apps on empty or failed responses and prevents viewer creation", async () => {
    backend({ role: "viewer", items: [] }); const { unmount } = render(<Dashboard />); await login();
    expect(document.querySelector(".role-badge")).not.toHaveTextContent("Developer");
    expect(screen.getByRole("heading", { name: "No apps yet" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create app" })).toBeDisabled();
    unmount(); backend({ failApps: true }); render(<Dashboard />); await login();
    expect(screen.getByRole("alert")).toHaveTextContent("Fixture catalogue down");
    expect(screen.queryByRole("button", { name: "Open workspace for App first" })).not.toBeInTheDocument();
  });
  it("retries a failed catalogue in place, keeping focus, and shows placeholders only while loading", async () => {
    const base = backend().getMockImplementation()!;
    let fail = true;
    let gated = true;
    let appsCalls = 0;
    let release = () => {};
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith("/apps") && (init.method || "GET") === "GET") {
        appsCalls++;
        if (gated) await new Promise<void>((resolve) => { release = resolve; });
        if (fail) return new Response('{"error":"Fixture catalogue down"}', { status: 500 });
      }
      return base(url, init);
    }));
    render(<Dashboard />);
    fireEvent.change(await screen.findByLabelText("Customer-service bearer token"), { target: { value: "fixture-token" } });
    fireEvent.click(screen.getByLabelText("Connect workspace", { selector: "button" }));
    await screen.findByRole("heading", { name: /^My apps/ });
    // The first load shows placeholders while it is pending, then the error.
    await waitFor(() => expect(document.querySelector(".catalogue-skeleton")).not.toBeNull());
    await act(async () => release());
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(document.querySelector(".catalogue-skeleton")).toBeNull();
    gated = false;
    // A second failure keeps the same panel and focused button.
    const settled = async (calls: number) => {
      await waitFor(() => {
        expect(appsCalls).toBe(calls);
        expect(retry).toHaveAccessibleName("Try again");
        expect(retry).not.toHaveAttribute("aria-disabled");
      });
    };
    await settled(1);
    retry.focus(); fireEvent.click(retry);
    await settled(2);
    expect(retry).toBeInTheDocument();
    expect(retry).toHaveFocus();
    fail = false;
    gated = true;
    fireEvent.click(retry);
    await waitFor(() => {
      expect(appsCalls).toBe(3);
      expect(retry).toHaveAccessibleName("Trying again…");
    });
    expect(retry).toHaveAttribute("aria-disabled", "true");
    expect(retry).toHaveFocus();
    // While retrying the error panel stays; no placeholders replace it.
    expect(document.querySelector(".catalogue-skeleton")).toBeNull();
    await act(async () => release());
    expect(await screen.findByRole("button", { name: "Open workspace for App first" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Try again/ })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Apps" })).toHaveFocus();
    expect(document.querySelector(".catalogue-skeleton")).toBeNull();
  });
  it("leaves focus where the user moved it when a catalogue retry succeeds", async () => {
    const base = backend().getMockImplementation()!;
    let fail = true;
    let release = () => {};
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith("/apps") && (init.method || "GET") === "GET") {
        if (fail) return new Response('{"error":"Fixture catalogue down"}', { status: 500 });
        await new Promise<void>((resolve) => { release = resolve; });
      }
      return base(url, init);
    }));
    render(<Dashboard />);
    fireEvent.change(await screen.findByLabelText("Customer-service bearer token"), { target: { value: "fixture-token" } });
    fireEvent.click(screen.getByLabelText("Connect workspace", { selector: "button" }));
    const retry = await screen.findByRole("button", { name: "Try again" });
    fail = false;
    retry.focus(); fireEvent.click(retry);
    const search = screen.getByRole("searchbox", { name: "Search apps" });
    search.focus();
    await act(async () => release());
    await screen.findByRole("button", { name: "Open workspace for App first" });
    expect(search).toHaveFocus();
  });
  it("confirms unsaved edits before switching and resets app-local draft, simulator and AI state", async () => {
    const fetchMock = backend(); const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    try {
      render(<Dashboard />); await login(); await openApp(); navigate("Menu Studio");
      fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Unsaved first-app text" } });
      setDraftTitle("First draft");
      fireEvent.click(screen.getByLabelText("Simulator", { selector: "button" }));
      const simulator = within(screen.getByRole("dialog", { name: "Simulator" }));
      fireEvent.click(simulator.getByLabelText("Start preview", { selector: "button" }));
      fireEvent.keyDown(document.body, { key: "Escape", code: "Escape" });
      navigate("AI Assistant");
      fireEvent.change(screen.getByLabelText("Natural-language instructions"), { target: { value: "First app instruction" } });
      fireEvent.click(screen.getByLabelText("Generate proposal", { selector: "button" }));
      const proposal = await screen.findByLabelText("Apply proposal locally", { selector: "button" });
      const appSelector = screen.getByLabelText("Switch app");
      fireEvent.change(appSelector, { target: { value: "second" } });
      expect(confirm).toHaveBeenCalled(); expect(appSelector).toHaveValue("first");
      expect(proposal).toBeInTheDocument();
      confirm.mockReturnValue(true);
      fireEvent.change(appSelector, { target: { value: "second" } });
      await waitFor(() => expect(screen.getByLabelText("Selected app workspace")).toHaveTextContent("App second"));
      const refresh = await screen.findByLabelText("Refresh data", { selector: "button" });
      await waitFor(() => expect(refresh).toBeEnabled());
      expect(screen.getByText(/Paused app · New real sessions are disabled/)).toBeInTheDocument();
      navigate("Menu Studio");
      expect(screen.getByLabelText("Title")).toHaveValue("Exact entry for second  \n");
      expect(draftTitle()).toBe("");
      expect(screen.queryByRole("dialog", { name: "Simulator" })).not.toBeInTheDocument();
      fireEvent.click(screen.getByLabelText("Simulator", { selector: "button" }));
      expect(within(screen.getByRole("dialog", { name: "Simulator" })).getByText("Ready to test")).toBeInTheDocument();
      fireEvent.keyDown(document.body, { key: "Escape", code: "Escape" });
      navigate("AI Assistant");
      expect(screen.getByLabelText("Natural-language instructions")).toHaveValue("");
      expect(screen.queryByLabelText("Apply proposal locally", { selector: "button" })).not.toBeInTheDocument();
      const scoped = fetchMock.mock.calls.filter(([, init]) => (init.headers as Record<string, string>)["X-USSD-Application-ID"] === "second");
      expect(scoped.map(([url]) => url)).toEqual(expect.arrayContaining(["/backend/admin/api/menu", "/backend/admin/api/overview", "/backend/admin/api/outbox"]));
      fireEvent.click(screen.getByLabelText("Back to My apps", { selector: "button" }));
      await screen.findByRole("heading", { name: /^My apps/ });
    } finally {
      confirm.mockRestore();
    }
  });
  it("creates an independent draft by cloning only a selected own app", async () => {
    const fetchMock = backend(); render(<Dashboard />); await login();
    fireEvent.click(screen.getByRole("button", { name: "Create app" }));
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("App name"), { target: { value: "Customer clone" } });
    fireEvent.change(dialog.getByLabelText(/Assigned shortcode/), { target: { value: "00042" } });
    fireEvent.change(dialog.getByLabelText("Clone from my app"), { target: { value: "first" } });
    fireEvent.click(dialog.getByRole("button", { name: "Create draft app" }));
    await screen.findByText("Customer clone created as a draft. Nothing has been activated or published.");
    const call = fetchMock.mock.calls.find(([url, init]) => url.endsWith("/apps") && init.method === "POST")!;
    expect(JSON.parse(call[1].body as string)).toEqual({ name: "Customer clone", short_code: "00042", description: "", template_application_id: "first" });
    expect((call[1].headers as Record<string, string>)["X-USSD-Application-ID"]).toBeUndefined();
    expect(fetchMock.mock.calls.some(([, init]) => init.method === "PATCH" || init.method === "PUT")).toBe(false);
  });
  it("requires approval of exact customer starter text before sending a minimal valid graph", async () => {
    const fetchMock = backend({ items: [] }); render(<Dashboard />); await login();
    fireEvent.click(screen.getByRole("button", { name: "Create app" }));
    const dialog = within(screen.getByRole("dialog"));
    for (const [label, value] of [
      ["App name", "Customer starter"], ["Assigned shortcode", "7654"], ["Welcome menu text", "Customer welcome  \n"], ["Exit option input", "0"], ["Exit option label", "Customer exit  "], ["Goodbye menu text", "Customer goodbye"], ["Closing response", "Customer closing"],
    ]) fireEvent.change(dialog.getByLabelText(new RegExp(`^${label}`)), { target: { value } });
    expect(dialog.getByRole("button", { name: "Create draft app" })).toBeDisabled();
    fireEvent.click(dialog.getByRole("checkbox", { name: /I approve this exact starter/ }));
    fireEvent.click(dialog.getByRole("button", { name: "Create draft app" }));
    await screen.findByText("Customer starter created as a draft. Nothing has been activated or published.");
    const call = fetchMock.mock.calls.find(([, init]) => init.method === "POST")!;
    const body = JSON.parse(call[1].body as string);
    expect(body.template_application_id).toBeUndefined(); expect(validateMenu(body.menu)).toEqual([]);
    expect(body.menu.start).toMatch(/^node_[a-f0-9]{32}$/);
    const welcome = body.menu.nodes[body.menu.start];
    const goodbye = welcome.choices[0].target;
    expect(goodbye).toMatch(/^node_[a-f0-9]{32}$/);
    expect(goodbye).not.toBe(body.menu.start);
    expect(welcome.name).toBe("Welcome step");
    expect(body.menu.nodes[goodbye].name).toBe("Goodbye step");
    expect(welcome).toMatchObject({ title: "Customer welcome  \n", end_of_session: false, choices: [{ input: "0", label: "Customer exit  ", target: goodbye, enabled: true }] });
    expect(body.menu.nodes[goodbye].end_of_session).toBe(true);
  });
  it("keeps shortcodes immutable and requires explicit admin activation/pause", async () => {
    const fetchMock = backend(); const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<Dashboard />); await login(); await openApp(); navigate("App settings");
    expect(screen.getByLabelText("Assigned shortcode (immutable)")).toHaveAttribute("readonly");
    expect(screen.getByLabelText("Assigned shortcode (immutable)")).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Pause app" }));
    expect(fetchMock.mock.calls.some(([, init]) => init.method === "PATCH")).toBe(false);
    confirm.mockReturnValue(true); fireEvent.click(screen.getByRole("button", { name: "Pause app" }));
    await screen.findByText(/App paused. Existing sessions continue/);
    const call = fetchMock.mock.calls.find(([, init]) => init.method === "PATCH")!;
    expect(call[0]).toBe("/backend/admin/api/apps/first");
    expect(JSON.parse(call[1].body as string)).toEqual({ status: "paused" });
    expect((call[1].headers as Record<string, string>)["X-USSD-Application-ID"]).toBeUndefined();
    expect(screen.getByLabelText("Selected app workspace")).toHaveTextContent("paused");
    confirm.mockRestore();
  });
  it("allows editor menu work but disables app management actions", async () => {
    backend({ role: "editor" }); render(<Dashboard />); await login();
    expect(document.querySelector(".role-badge")).not.toHaveTextContent("Developer");
    expect(screen.getByRole("button", { name: "Create app" })).toBeDisabled();
    await openApp(); navigate("App settings");
    expect(screen.getByLabelText("App name")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Pause app" })).toBeDisabled();
    navigate("Menu Studio");
    expect(screen.getByLabelText("Title")).toBeEnabled();
    expect(screen.getByRole("button", { name: "Publish" })).toBeDisabled();
  });
});
