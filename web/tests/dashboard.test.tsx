import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { render } from "./render";
import { describe, expect, it, vi } from "vitest";
import Dashboard from "../components/dashboard";
import MenuEditor from "../components/menu-editor";
import IntegrationsEditor from "../components/integrations-editor";
import IntegrationTest from "../components/integration-test";
import PhoneSimulator from "../components/phone-simulator";
import { TemplateText } from "../components/template-text";
import JsonEditor from "../components/json-editor";
import ActionSelect from "../components/action-select";
import TrustedPreview from "../components/trusted-preview";
import { Api } from "../lib/api";
import { fixtureMenu, integrationFixture } from "./fixtures";
import type { Identity, MenuConfig } from "../lib/menu";
import { useState } from "react";
import LanguageSwitcher from "../components/language-switcher";
import { readPublicUiFixture as readFileSync } from "../../tests/fixtures/ui-source";
import { canonicalJson, digest, parseCapability, parseJson, type ConnectIntegration, type ExperienceDocument, type ManagedConnectionView } from "@servinexa/contracts";
import { ControlWorkspace } from "../lib/control-workspace";
import { draftTitle, openSaveDraft } from "./draft-title";

vi.mock("../components/menu-graph", () => ({
  default: ({ menu }: { menu: MenuConfig }) => <div aria-label="Test graph fixture">{Object.keys(menu.nodes).join(", ")}</div>,
}));
vi.mock("../components/experience-canvas", () => ({
  default: ({ document, onChange, onUndo, onRedo, canUndo, canRedo }: {
    document: ExperienceDocument; onChange: (value: ExperienceDocument) => void;
    onUndo: () => void; onRedo: () => void; canUndo: boolean; canRedo: boolean;
  }) => {
    const node = Object.keys(document.canvas.names)[0] ?? "entry";
    const position = document.canvas.positions[node] ?? { x: 0, y: 0 };
    return <div aria-label="Test experience graph fixture">
      <output aria-label="Fixture canvas position">{position.x}</output>
      <button onClick={() => onChange({
        ...document, canvas: {
          ...document.canvas, positions: { ...document.canvas.positions, [node]: { ...position, x: position.x + 10 } },
        },
      })} onKeyDown={event => {
        if (event.ctrlKey && event.key === "z") event.shiftKey ? onRedo() : onUndo();
      }}>Move fixture canvas</button>
      <button disabled={!canUndo} onClick={onUndo}>Fixture undo</button>
      <button disabled={!canRedo} onClick={onRedo}>Fixture redo</button>
    </div>;
  },
}));

function mockBackend(identity: Partial<Identity> = {}, overrides: Record<string, { status?: number; data: unknown }> = {}) {
  let draftDeleted = false;
  const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    const key = `${init.method || "GET"} ${url.replace("/backend/admin/api", "")}`;
    const routes: Record<string, unknown> = {
      "GET /me": { role: "admin", can_edit: true, can_publish: true, ai_configured: true, customer: { id: "fixture-customer", name: "Fixture customer" }, ...identity },
      "GET /apps": { items: [{ id: "fixture-app", customer_id: "fixture-customer", name: "Fixture application", short_code: "0123", description: "Fixture app description", status: "active", created_at: 1700000000, updated_at: 1700000000, published_version: 7 }] },
      "GET /menu": { version: 7, menu: fixtureMenu() },
      "GET /overview": { requests_total: 123, errors_total: 2, active_sessions: 4, published_version: 7, redis_enabled: false, database_kind: "sqlite", counter_scope: "current_worker_all_apps" },
      "GET /drafts": { items: draftDeleted ? [] : [{ id: "fixture-draft", title: "Fixture saved draft", base_version: 7, menu: fixtureMenu(), created_by: "fixture-actor", created_at: 1700000000, status: "draft" }] },
      "DELETE /drafts/fixture-draft": { deleted: "fixture-draft" },
      "GET /versions": { items: [{ version: 6, published_at: 1700000000, actor: "fixture-actor" }] },
      "GET /audit": { items: [{ id: 1, action: "fixture publish", actor: "fixture-actor", version: 7, created_at: 1700000000 }] },
      "GET /outbox": { items: [{ id: "delivery-fixture", status: "failed", attempts: 2, next_attempt_at: null, last_error: "Fixture delivery failure" }] },
      "GET /versions/6": { version: 6, menu: { ...fixtureMenu(), name: "Fixture historical name" } },
      "POST /drafts": { id: "new-fixture-draft", title: "Edited fixture", base_version: 7, menu: fixtureMenu(), created_by: "fixture-actor", created_at: 1700000000, status: "draft" },
      "PUT /menu": { version: 8, menu: fixtureMenu() },
      "POST /drafts/fixture-draft/publish": { version: 8, menu: fixtureMenu() },
      "POST /outbox/delivery-fixture/retry": { status: "pending" },
    };
    const override = overrides[key];
    const data = override ? override.data : routes[key];
    if (data === undefined) throw new Error(`Unexpected test API call: ${key}`);
    if (key === "DELETE /drafts/fixture-draft" && (override?.status || 200) < 300) draftDeleted = true;
    return new Response(JSON.stringify(data), { status: override?.status || 200 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
async function signIn() {
  fireEvent.change(await screen.findByLabelText("Customer-service bearer token"), { target: { value: "test-only-token" } });
  fireEvent.click(screen.getByLabelText("Connect workspace", { selector: "button" }));
  await screen.findByRole("heading", { name: /^My apps/ });
  fireEvent.click(await screen.findByLabelText("Open workspace for Fixture application", { selector: "button" }));
  await screen.findByRole("navigation", { name: "Main navigation" });
  const refresh = await screen.findByLabelText("Refresh data", { selector: "button" });
  await waitFor(() => expect(refresh).toBeEnabled());
}
function navigate(name: string) {
  fireEvent.click(within(screen.getByLabelText("Main navigation", { selector: "nav" })).getByLabelText(name, { selector: "button" }));
}
const mutations = (mock: ReturnType<typeof mockBackend>) => mock.mock.calls.filter(([, init]) => init.method !== "GET");

function managedWorkspace() {
  const experience: ExperienceDocument = JSON.parse(readFileSync("../demos/rent-service.studio.json", "utf8"));
  const capability = (parseJson(experience.capabilities) as unknown[]).map(parseCapability)[0]!;
  experience.capabilities = canonicalJson([capability], false);
  const fetchMock = mockBackend({}, {
    "GET /menu": { data: { version: 7, menu: fixtureMenu(), experience, generic: true } },
    "GET /versions/6": { data: { version: 6, menu: fixtureMenu(), experience, generic: true } },
    "GET /drafts": { data: { items: [{
      id: "fixture-draft", title: "Fixture saved draft", base_version: 7,
      menu: fixtureMenu(), experience, generic: true,
      created_by: "fixture-actor", created_at: 1700000000, status: "draft",
    }] } },
  });
  const workspace = new ControlWorkspace("test-only-token", "fixture-app");
  const legacy = new Api("test-only-token");
  vi.spyOn(workspace, "request").mockImplementation(legacy.request.bind(legacy));
  const scoped = vi.spyOn(Api.prototype, "forApplication").mockReturnValue(workspace);
  vi.spyOn(workspace.control, "versionSummaries").mockResolvedValue({ items: [], total: 0, offset: 0, limit: 50 });
  const view: ManagedConnectionView = {
    capability_id: capability.id, contract_version: capability.contract_version,
    capability_digest: digest(capability), editable: true, environment: "sandbox",
    revision: 1, registered_revision: "registered-fixture", state: "pending_activation",
    configuration: {
      name: "Synthetic API", base_url: "https://provider.test", method: "POST",
      path: "/enroll", auth_type: "bearer", auth_header: "Authorization", auth_location: "header",
      timeout_seconds: 5, path_parameters: {}, query_parameters: {}, body_parameters: {}, output_parameters: {},
    },
    active_configuration: null, credentials: { secret: true, username: false }, history: [],
  };
  vi.spyOn(workspace.control, "managedConnection").mockResolvedValue(view);
  const save = vi.spyOn(workspace.control, "saveManagedConnection").mockResolvedValue(view);
  return { fetchMock, scoped, save, view, workspace, capability };
}
function replacementAction(kind: "load" | "restore" | "reload") {
  navigate(kind === "reload" ? "Menu Studio" : "Versions / Audit");
  return screen.getByLabelText(kind === "load" ? "Load locally: Fixture saved draft"
    : kind === "restore" ? "Restore into draft: version 6" : "Reload live menu", { selector: "button" });
}

describe("authenticated dashboard workflows", () => {
  it.each([
    ["undo", "connection"], ["redo", "connection"],
    ["undo", "mock"], ["redo", "mock"],
    ["undo", "saving"], ["redo", "saving"],
  ] as const)("blocks canvas %s controls and shortcuts while %s changes need protection", async (direction, kind) => {
    const test = managedWorkspace();
    vi.spyOn(test.workspace.control, "templates").mockResolvedValue({ items: [] });
    const saved: ConnectIntegration = {
      id: "b".repeat(32), name: "Synthetic mock", revision: 1, mode: "mock",
      capability: canonicalJson(test.capability),
      response: '{"items":[],"next_cursor":"","cleared_code":""}',
      configuration: "{}", approved: false, execution_enabled: false,
    };
    vi.spyOn(test.workspace.control, "latestMockResponse").mockResolvedValue(saved);
    let finish!: (value: ConnectIntegration) => void;
    const configure = vi.spyOn(test.workspace.control, "configureMock")
      .mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    try {
      render(<Dashboard />);
      await signIn();
      navigate("Menu Studio");
      const position = () => screen.getByLabelText("Fixture canvas position").textContent;
      const initial = position();
      fireEvent.click(screen.getByText("Move fixture canvas"));
      if (direction === "redo")
        fireEvent.click(screen.getByLabelText("Undo canvas change", { selector: "button" }));
      const protectedPosition = position();
      const controlName = direction === "undo" ? "Undo canvas change" : "Redo canvas change";
      expect(screen.getByLabelText(controlName, { selector: "button" })).toBeEnabled();
      navigate("Connections");
      await screen.findByDisplayValue("Synthetic API");
      let field: HTMLElement;
      if (kind === "connection") {
        field = screen.getByLabelText("Request path");
        fireEvent.change(field, { target: { value: "/protected-history" } });
      } else {
        fireEvent.click(screen.getByLabelText("Technical details for Action ID: Rent tenant leases"));
        fireEvent.click(screen.getByLabelText("Mock response settings", { selector: "button" }));
        field = screen.getByLabelText("Mock output rent.tenant.leases: next_cursor");
        await waitFor(() => expect(field).toBeEnabled());
        fireEvent.click(screen.getByText("Mock response", { exact: true }));
        if (kind === "mock")
          fireEvent.change(field, { target: { value: "protected-history-cursor" } });
        else {
          expect(screen.getByLabelText("Discard mock changes", { selector: "button" })).toBeDisabled();
          const saveMock = screen.getByLabelText("Save mock response", { selector: "button" });
          await waitFor(() => expect(saveMock).toBeEnabled());
          fireEvent.click(saveMock);
          expect(configure).toHaveBeenCalledOnce();
        }
      }
      navigate("Menu Studio");
      expect(screen.getByLabelText("Undo canvas change", { selector: "button" })).toBeDisabled();
      expect(screen.getByLabelText("Redo canvas change", { selector: "button" })).toBeDisabled();
      expect(screen.getByText("Fixture undo")).toBeDisabled();
      expect(screen.getByText("Fixture redo")).toBeDisabled();
      fireEvent.keyDown(screen.getByText("Move fixture canvas"), {
        key: "z", ctrlKey: true, shiftKey: direction === "redo",
      });
      expect(position()).toBe(protectedPosition);
      navigate("Connections");
      expect(field).toBeVisible();
      expect(field).toHaveValue(kind === "connection" ? "/protected-history"
        : kind === "mock" ? "protected-history-cursor" : "");
      if (kind !== "connection") {
        if (kind === "saving") {
          expect(field).toBeDisabled();
          await act(async () => finish(saved));
        } else
          fireEvent.click(screen.getByLabelText("Discard mock changes", { selector: "button" }));
        navigate("Menu Studio");
        const history = screen.getByLabelText(controlName, { selector: "button" });
        expect(history).toBeEnabled();
        fireEvent.click(history);
        expect(position()).toBe(direction === "undo" ? initial : String(Number(initial) + 10));
      }
      expect(test.save).not.toHaveBeenCalled();
      expect(mutations(test.fetchMock)).toHaveLength(0);
    } finally {
      test.scoped.mockRestore();
    }
  });
  it.each(["load", "restore", "reload"] as const)("protects unsaved managed mocks before %s and resets them only after confirmed document replacement", async kind => {
    const test = managedWorkspace();
    vi.spyOn(test.workspace.control, "templates").mockResolvedValue({ items: [] });
    vi.spyOn(test.workspace.control, "latestMockResponse").mockResolvedValue(null);
    const configure = vi.spyOn(test.workspace.control, "configureMock");
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const openMocks = async () => {
      fireEvent.click(screen.getByLabelText("Technical details for Action ID: Rent tenant leases"));
      fireEvent.click(screen.getByLabelText("Mock response settings", { selector: "button" }));
      const field = screen.getByLabelText("Mock output rent.tenant.leases: next_cursor");
      await waitFor(() => expect(field).toBeEnabled());
      fireEvent.click(screen.getByText("Mock response", { exact: true }));
      return field;
    };
    try {
      render(<Dashboard />);
      await signIn();
      navigate("Connections");
      await screen.findByDisplayValue("Synthetic API");
      const field = await openMocks();
      fireEvent.change(field, { target: { value: "owned-unsaved-cursor" } });
      fireEvent.click(replacementAction(kind));
      expect(confirm).toHaveBeenCalledOnce();
      navigate("Connections");
      expect(field).toBeVisible();
      expect(field).toHaveValue("owned-unsaved-cursor");
      confirm.mockReturnValue(true);
      fireEvent.click(replacementAction(kind));
      if (kind === "load") await screen.findByText("Draft loaded locally. The published menu has not changed.");
      else if (kind === "restore") await screen.findByText(/Version 6 restored into your local draft/);
      else await screen.findByText("Published menu reloaded.");
      expect(confirm).toHaveBeenCalledTimes(2);
      navigate("Connections");
      await screen.findByDisplayValue("Synthetic API");
      expect(await openMocks()).toHaveValue("");
      expect(field).not.toBeInTheDocument();
      expect(configure).not.toHaveBeenCalled();
      expect(test.save).not.toHaveBeenCalled();
      expect(mutations(test.fetchMock)).toHaveLength(0);
    } finally {
      test.scoped.mockRestore();
      confirm.mockRestore();
    }
  });
  it.each(["load", "restore", "reload"] as const)("protects connection edits and credentials before %s, then resets them only after confirmed replacement", async kind => {
    const test = managedWorkspace();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    try {
      render(<Dashboard />);
      await signIn();
      navigate("Connections");
      await screen.findByDisplayValue("Synthetic API");
      fireEvent.change(screen.getByLabelText("Request path"), { target: { value: "/unsaved" } });
      fireEvent.change(screen.getByLabelText("Replacement secret"), { target: { value: "owned-unsaved-secret" } });
      const replace = replacementAction(kind);
      const before = test.fetchMock.mock.calls.length;
      fireEvent.click(replace);
      expect(confirm).toHaveBeenCalledOnce();
      expect(test.fetchMock.mock.calls).toHaveLength(before);
      navigate("Connections");
      expect(screen.getByLabelText("Request path")).toHaveValue("/unsaved");
      expect(screen.getByLabelText("Replacement secret")).toHaveValue("owned-unsaved-secret");
      confirm.mockReturnValue(true);
      fireEvent.click(replacementAction(kind));
      await waitFor(() => expect(confirm).toHaveBeenCalledTimes(2));
      if (kind === "load") await screen.findByText("Draft loaded locally. The published menu has not changed.");
      else if (kind === "restore") await screen.findByText(/Version 6 restored into your local draft/);
      else await screen.findByText("Published menu reloaded.");
      navigate("Connections");
      await screen.findByDisplayValue("Synthetic API");
      expect(screen.getByLabelText("Request path")).toHaveValue("/enroll");
      expect(screen.getByLabelText("Replacement secret")).toHaveValue("");
      expect(test.save).not.toHaveBeenCalled();
    } finally {
      test.scoped.mockRestore();
      confirm.mockRestore();
    }
  });
  it.each(["load", "restore", "reload"] as const)("blocks %s during a managed connection save without confirming or replacing the document", async kind => {
    const test = managedWorkspace();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    let resolve!: (view: ManagedConnectionView) => void;
    test.save.mockImplementation(() => new Promise(done => { resolve = done; }));
    try {
      render(<Dashboard />);
      await signIn();
      navigate("Connections");
      await screen.findByDisplayValue("Synthetic API");
      fireEvent.change(screen.getByLabelText("Replacement secret"), { target: { value: "owned-pending-secret" } });
      fireEvent.submit(screen.getByLabelText("Save connection revision", { selector: "button" }).closest("form")!);
      expect(test.save).toHaveBeenCalledOnce();
      const replace = replacementAction(kind);
      const before = test.fetchMock.mock.calls.length;
      fireEvent.click(replace);
      expect(confirm).not.toHaveBeenCalled();
      expect(test.fetchMock.mock.calls).toHaveLength(before);
      navigate("Connections");
      expect(screen.getByLabelText("Replacement secret")).toHaveValue("owned-pending-secret");
      resolve(test.view);
      await screen.findByText("Connection revision saved; pending activation.");
    } finally {
      test.scoped.mockRestore();
      confirm.mockRestore();
    }
  });
  it("separates labeled app context from session and language controls without changing the selected app", async () => {
    const fetchMock = mockBackend();
    render(<Dashboard />);
    await signIn();
    const header = within(screen.getByRole("banner"));
    const context = within(header.getByRole("region", { name: "Selected app workspace" }));
    expect(context.getByText("App", { exact: true })).toBeVisible();
    expect(context.getByRole("group", { name: "Status" })).toHaveTextContent("active");
    expect(context.queryByText("Connected", { exact: true })).not.toBeInTheDocument();
    expect(context.queryByRole("group", { name: "Interface language" })).not.toBeInTheDocument();
    fireEvent.click(header.getByRole("button", { name: /^Account: workspace, language/ }));
    expect(header.getByText("Language", { exact: true })).toBeVisible();
    expect(header.getByRole("group", { name: "Account" })).toHaveTextContent("Connected");
    fireEvent.click(header.getByLabelText("Français — Passer l’interface en français", { selector: "button" }));
    expect(header.getByText("Langue", { exact: true })).toBeVisible();
    expect(header.getByRole("group", { name: "État" })).toBeVisible();
    expect(context.getByRole("combobox")).toHaveValue("fixture-app");
    expect(mutations(fetchMock)).toHaveLength(0);
  });
  it("jumps to pages and menu steps from the top bar search and Ctrl+K without writing", async () => {
    const fetchMock = mockBackend();
    render(<Dashboard />);
    await signIn();
    const header = within(screen.getByRole("banner"));
    fireEvent.click(header.getByRole("button", { name: /^Search/ }));
    let search = screen.getByRole("combobox", { name: "Jump to an app, page or menu step" });
    expect(search).toHaveFocus();
    fireEvent.change(search, { target: { value: "conn" } });
    fireEvent.keyDown(search, { key: "Enter" });
    expect(await screen.findByRole("heading", { name: "Connections" })).toBeVisible();
    expect(screen.queryByRole("combobox", { name: "Jump to an app, page or menu step" })).not.toBeInTheDocument();
    fireEvent.keyDown(document, { key: "k", ctrlKey: true });
    search = screen.getByRole("combobox", { name: "Jump to an app, page or menu step" });
    fireEvent.change(search, { target: { value: "fixture terminal" } });
    expect(within(screen.getByRole("listbox", { name: "Results" })).getByRole("option")).toHaveTextContent("done");
    fireEvent.keyDown(search, { key: "Enter" });
    expect(await screen.findByRole("heading", { name: "Menu Studio" })).toBeInTheDocument();
    expect(mutations(fetchMock)).toHaveLength(0);
  });
  it("announces the translated Overview subtitle in the selected language", async () => {
    mockBackend();
    render(<Dashboard />);
    await signIn();
    const heading = screen.getByRole("heading", { name: /^Overview/ });
    expect(heading.parentElement?.querySelector("p")).toHaveAttribute("lang", "en");
    fireEvent.click(screen.getByLabelText("Français — Passer l’interface en français", { selector: "button" }));
    expect(heading.parentElement?.querySelector("p")).toHaveAttribute("lang", "fr");
    expect(heading.parentElement?.querySelector("p")).toHaveTextContent("Les sessions");
  });
  it("opens the phone only in a compact dialog and restores focus on close", async () => {
    mockBackend();
    render(<Dashboard />);
    await signIn();
    navigate("Menu Studio");
    expect(screen.queryByRole("region", { name: "Simulated USSD response" })).not.toBeInTheDocument();
    const launch = screen.getByLabelText("Simulator", { selector: "button" });
    launch.focus();
    fireEvent.click(launch);
    const dialog = screen.getByRole("dialog", { name: "Simulator" });
    expect(dialog).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Phone simulator" })).not.toBeInTheDocument();
    fireEvent.keyDown(dialog, { key: "Escape", code: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(launch).toHaveFocus());
    fireEvent.click(launch);
    fireEvent.keyDown(document.body, { key: "Escape", code: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(launch).toHaveFocus());
    fireEvent.click(launch);
    fireEvent.click(document.body);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(launch).toHaveFocus());
  });
  it("switches the complete workspace without losing edits, draft choices or permission semantics", async () => {
    const fetchMock = mockBackend();
    render(<Dashboard />);
    await signIn();
    navigate("Menu Studio");
    const toolbar = within(document.querySelector<HTMLElement>(".studio-toolbar")!);
    const inspector = screen.getByRole("region", { name: "Menu inspector" });
    const banner = within(screen.getByRole("banner"));
    fireEvent.change(within(inspector).getByLabelText("Title"), { target: { value: "Cancel — exact customer menu" } });
    fireEvent.click(banner.getByLabelText("Français — Passer l’interface en français", { selector: "button" }));
    expect(within(inspector).getByLabelText("Titre")).toHaveValue("Cancel — exact customer menu");
    const drafts = screen.getByLabelText("Sélectionner un brouillon");
    expect(within(drafts).getByRole("option", { name: /Fixture saved draft/ })).toHaveValue("fixture-draft");
    expect(toolbar.getByLabelText("Publier", { selector: "button" })).toBeEnabled();
    expect(inspector).toBeInTheDocument();
    expect(inspector).toHaveAccessibleName("Inspecteur du menu");
    fireEvent.click(within(screen.getByLabelText("Navigation principale", { selector: "nav" })).getByLabelText("Versions / Journal", { selector: "button" }));
    expect(screen.getAllByRole("columnheader", { name: "État" })).not.toHaveLength(0);
    expect(screen.getByLabelText("Charger localement : Fixture saved draft")).toBeEnabled();
    expect(mutations(fetchMock)).toHaveLength(0);
  });
  it("saves inspector edits as a named draft without publishing", async () => {
    const menu = fixtureMenu();
    menu.nodes.entry.name = "Currency";
    const draft = { id: "inspector-draft", title: "Node edits", base_version: 7, menu,
      created_by: "fixture-actor", created_at: 1700000000, status: "draft" };
    const fetchMock = mockBackend({ role: "editor", can_edit: true, can_publish: false }, {
      "POST /drafts": { data: draft }, "GET /drafts": { data: { items: [draft] } },
    });
    render(<Dashboard />);
    await signIn();
    navigate("Menu Studio");
    const inspector = within(screen.getByRole("region", { name: "Menu inspector" }));
    const save = inspector.getByLabelText("Save changes", { selector: "button" });
    expect(save).toBeDisabled();
    fireEvent.change(inspector.getByLabelText("Friendly name"), { target: { value: "Currency" } });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    const dialog = await screen.findByRole("dialog", { name: "Save menu draft" });
    const saveDraft = within(dialog).getByLabelText("Save draft", { selector: "button" });
    expect(saveDraft).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText("Draft name"), { target: { value: "Node edits" } });
    fireEvent.click(saveDraft);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Save menu draft" })).not.toBeInTheDocument());
    expect(mutations(fetchMock)).toHaveLength(1);
    const [url, request] = mutations(fetchMock)[0];
    expect(url).toBe("/backend/admin/api/drafts");
    expect(JSON.parse(request.body as string)).toEqual({ version: 7, title: "Node edits", menu });
    expect(save).toBeDisabled();
    expect(inspector.getByRole("status")).toHaveTextContent("Draft saved");
  });
  it("keeps failed inspector saves open and preserves edits on cancellation", async () => {
    const fetchMock = mockBackend({}, { "POST /drafts": { status: 409, data: { detail: "Version changed; reload first" } } });
    render(<Dashboard />);
    await signIn();
    navigate("Menu Studio");
    const friendlyName = screen.getByLabelText("Friendly name");
    fireEvent.change(friendlyName, { target: { value: "Welcome" } });
    const save = screen.getByLabelText("Save changes", { selector: "button" });
    fireEvent.click(save);
    const dialog = await screen.findByRole("dialog", { name: "Save menu draft" });
    fireEvent.change(within(dialog).getByLabelText("Draft name"), { target: { value: "Working changes" } });
    fireEvent.click(within(dialog).getByLabelText("Save draft", { selector: "button" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Draft was not saved");
    expect(dialog).toBeInTheDocument();
    fireEvent.click(within(dialog).getByLabelText("Cancel", { selector: "button" }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(screen.getByLabelText("Friendly name")).toHaveValue("Welcome");
    expect(mutations(fetchMock)).toHaveLength(1);
    expect(mutations(fetchMock)[0][0]).toBe("/backend/admin/api/drafts");
  });
  it.each(["connector", "action"] as const)("generates %s IDs only on Add while retaining existing references", kind => {
    const change = vi.fn();
    const menu = integrationFixture();
    const random = vi.spyOn(crypto, "getRandomValues");
    const props = { editable: true, onChange: change, onJsonValidity: vi.fn() };
    const { rerender } = render(<IntegrationsEditor menu={menu} {...props} />);
    expect(screen.queryByRole("textbox", { name: /^New .* ID$/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Generate ID/ })).not.toBeInTheDocument();
    expect(random).not.toHaveBeenCalled();
    expect(change).not.toHaveBeenCalled();
    const newName = screen.getByLabelText(`New ${kind} name`);
    const add = screen.getByLabelText(`Add ${kind}`, { selector: "button" });
    fireEvent.change(newName, { target: { value: `Friendly ${kind}` } });
    fireEvent.click(add);
    const updated = change.mock.calls[0][0] as MenuConfig;
    const collection = kind === "connector" ? "connectors" : "actions";
    expect(Object.keys(updated[collection]!)).toEqual(expect.arrayContaining([
      expect.stringMatching(new RegExp(`^${kind}_[a-f0-9]{32}$`)),
    ]));
    const created = Object.entries(updated[collection]!).find(([id]) => id.startsWith(`${kind}_`));
    expect(created?.[1].name).toBe(`Friendly ${kind}`);
    expect(screen.getByLabelText(`New ${kind} name`)).toHaveValue("");
    expect(updated.actions!.fetch_balance.connector).toBe("fixture_app");
    expect(updated.on_session_end).toEqual(["fetch_balance"]);
    rerender(<IntegrationsEditor menu={updated} {...props} />);
    fireEvent.click(add);
    const next = change.mock.calls[1][0] as MenuConfig;
    expect(Object.keys(next[collection]!)).toHaveLength(Object.keys(updated[collection]!).length + 1);
    expect(next[collection]![created![0]]).toEqual(created![1]);
  });
  it("uses live metrics and bearer auth without storing credentials, and disables viewer mutations", async () => {
    const fetchMock = mockBackend({ role: "viewer", can_edit: true, can_publish: true });
    const storageSpy = vi.spyOn(Storage.prototype, "setItem");
    render(<Dashboard />); await signIn();
    expect(screen.getByText("123")).toBeInTheDocument();
    expect(fetchMock.mock.calls.filter(([url]) => !String(url).endsWith("/auth/config")).every(([, init]) => (init.headers as Record<string, string>).Authorization === "Bearer test-only-token")).toBe(true);
    expect(storageSpy.mock.calls.every(([key, value]) => key === "servinexa-language" && ["en", "fr"].includes(value))).toBe(true);
    storageSpy.mockRestore();
    navigate("Menu Studio");
    expect(screen.getByLabelText("Publish", { selector: "button" })).toBeDisabled();
    expect(screen.getByLabelText("Delete draft", { selector: "button" })).toBeDisabled();
    expect(screen.getByLabelText("Title")).toBeDisabled();
    expect(screen.getByLabelText("Selected node")).toBeEnabled();
    navigate("AI Assistant");
    expect(screen.getByLabelText("Generate proposal", { selector: "button" })).toBeDisabled();
    expect(screen.getByLabelText("Question")).toBeEnabled();
    navigate("Delivery / Outbox");
    expect(screen.getByText("Fixture delivery failure")).toBeInTheDocument();
    expect(screen.getByLabelText("Request retry: delivery delivery-fixture", { selector: "button" })).toBeDisabled();
    expect(mutations(fetchMock)).toHaveLength(0);
  });
  it("never publishes while editing or saving; requires explicit confirmation and base version", async () => {
    const fetchMock = mockBackend();
    render(<Dashboard />); await signIn(); navigate("Menu Studio");
    const title = screen.getByLabelText("Title");
    const toolbar = within(document.querySelector<HTMLElement>(".studio-toolbar")!);
    fireEvent.change(title, { target: { value: "Customer text  \nkept exactly" } });
    const saveDialog = openSaveDraft();
    fireEvent.change(saveDialog.getByLabelText("Draft name"), { target: { value: "Edited fixture" } });
    expect(mutations(fetchMock)).toHaveLength(0);
    fireEvent.click(saveDialog.getByLabelText("Save draft", { selector: "button" }));
    await screen.findByText("Draft saved. Nothing has been published.");
    const saveCall = mutations(fetchMock)[0];
    expect(JSON.parse(saveCall[1].body as string)).toMatchObject({ version: 7, menu: { nodes: { entry: { title: "Customer text  \nkept exactly" } } } });
    expect(mutations(fetchMock).some(([, init]) => init.method === "PUT")).toBe(false);
    fireEvent.change(title, { target: { value: "Further reviewed text" } });
    fireEvent.click(toolbar.getByLabelText("Publish", { selector: "button" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog).toBeInTheDocument();
    expect(mutations(fetchMock)).toHaveLength(1);
    fireEvent.click(within(dialog).getByLabelText("Confirm publication", { selector: "button" }));
    await screen.findByText("Version 8 published successfully.");
    const publishCall = mutations(fetchMock).find(([, init]) => init.method === "PUT")!;
    expect(JSON.parse(publishCall[1].body as string)).toMatchObject({ version: 7, menu: { nodes: { entry: { title: "Further reviewed text" } } } });
  });
  it("restores historical versions into an unsaved draft against current version, never publishes", async () => {
    const fetchMock = mockBackend();
    render(<Dashboard />); await signIn(); navigate("Versions / Audit");
    fireEvent.click(screen.getByLabelText("Restore into draft: version 6", { selector: "button" }));
    await screen.findByText(/Version 6 restored into your local draft against current version 7/);
    expect(draftTitle()).toBe("Restored version 6");
    expect(mutations(fetchMock)).toHaveLength(0);
  });
  it.each(["load", "restore"])("keeps history and working edits when %s is cancelled", async kind => {
    const fetchMock = mockBackend();
    render(<Dashboard />); await signIn(); navigate("Menu Studio");
    const title = screen.getByLabelText("Title");
    fireEvent.change(title, { target: { value: "Unsaved customer text" } });
    navigate("Versions / Audit");
    vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(screen.getByLabelText(kind === "load" ? "Load locally: Fixture saved draft" : "Restore into draft: version 6", { selector: "button" }));
    expect(screen.getByRole("heading", { name: "Versions / Audit" })).toBeInTheDocument();
    expect(mutations(fetchMock)).toHaveLength(0);
    expect(fetchMock.mock.calls.some(([url]) => url.endsWith("/versions/6"))).toBe(false);
    navigate("Menu Studio");
    expect(screen.getByLabelText("Title")).toHaveValue("Unsaved customer text");
  });
  it("confirms deletion of a selected saved draft without removing the working menu", async () => {
    const fetchMock = mockBackend();
    render(<Dashboard />); await signIn(); navigate("Menu Studio");
    fireEvent.change(screen.getByLabelText("Select saved draft"), { target: { value: "fixture-draft" } });
    const title = (screen.getByLabelText("Title") as HTMLTextAreaElement).value;
    const draftControls = within(screen.getByRole("region", { name: "Draft management" }));
    const deleteDraft = draftControls.getByLabelText("Delete draft", { selector: "button" });
    fireEvent.click(deleteDraft);
    fireEvent.click(within(screen.getByRole("dialog")).getByLabelText("Cancel", { selector: "button" }));
    expect(mutations(fetchMock)).toHaveLength(0);
    fireEvent.click(deleteDraft);
    fireEvent.click(within(screen.getByRole("dialog")).getByLabelText("Delete draft", { selector: "button" }));
    await screen.findByText("Saved draft deleted. Your working configuration and published menu are unchanged.");
    expect(screen.getByLabelText("Title")).toHaveValue(title);
    expect(draftTitle()).toBe("Fixture saved draft");
    expect(screen.getByLabelText("Select saved draft")).toHaveValue("");
    expect(draftControls.getByLabelText("Delete draft", { selector: "button" })).toBeDisabled();
    expect(mutations(fetchMock).map(([, init]) => init.method)).toEqual(["DELETE"]);
  });
  it("keeps the draft and dialog intact when deletion is rejected", async () => {
    mockBackend({}, { "DELETE /drafts/fixture-draft": { status: 409, data: { error: "Published drafts cannot be deleted" } } });
    render(<Dashboard />); await signIn(); navigate("Menu Studio");
    const savedDraft = screen.getByLabelText("Select saved draft");
    fireEvent.change(savedDraft, { target: { value: "fixture-draft" } });
    fireEvent.click(screen.getByLabelText("Delete draft", { selector: "button" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByLabelText("Delete draft", { selector: "button" }));
    await waitFor(() => expect(within(dialog).getByRole("alert")).toHaveTextContent("Published drafts cannot be deleted"));
    expect(screen.getByLabelText("Select saved draft")).toHaveValue("fixture-draft");
  });
  it("shows unavailable AI rather than fabricated proposals", async () => {
    const fetchMock = mockBackend({}, { "POST /ai/propose": { status: 503, data: { error: "fixture model down" } } });
    render(<Dashboard />); await signIn(); navigate("AI Assistant");
    expect(screen.getByText("AI configured · availability unverified")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Natural-language instructions"), { target: { value: "Fixture instruction" } });
    fireEvent.click(screen.getByLabelText("Generate proposal", { selector: "button" }));
    await screen.findByText(/fixture model down/);
    expect(screen.queryByLabelText("Apply proposal locally", { selector: "button" })).not.toBeInTheDocument();
    expect(mutations(fetchMock)).toHaveLength(1);
  });
  it("reviews a real proposal and applies it only locally", async () => {
    const proposed = fixtureMenu(); proposed.nodes.entry.title = "Fixture reviewed proposal";
    const fetchMock = mockBackend({}, { "POST /ai/propose": { data: { draft_id: "fixture-ai-draft", menu: proposed, explanation: "Fixture explanation" } } });
    render(<Dashboard />); await signIn(); navigate("AI Assistant");
    fireEvent.change(screen.getByLabelText("Natural-language instructions"), { target: { value: "Fixture instruction" } });
    fireEvent.click(screen.getByLabelText("Generate proposal", { selector: "button" }));
    const apply = await screen.findByLabelText("Apply proposal locally", { selector: "button" });
    expect(screen.getByText("nodes.entry.title")).toBeInTheDocument();
    fireEvent.click(apply);
    navigate("Menu Studio");
    expect(screen.getByLabelText("Title")).toHaveValue("Fixture reviewed proposal");
    expect(mutations(fetchMock)).toHaveLength(1);
  });
  it("keeps local edits and shows an optimistic version conflict", async () => {
    mockBackend({}, { "PUT /menu": { status: 409, data: { error: "stale" } } });
    render(<Dashboard />); await signIn(); navigate("Menu Studio");
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Fixture not lost" } });
    fireEvent.click(screen.getByLabelText("Publish", { selector: "button" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByLabelText("Confirm publication", { selector: "button" }));
    await screen.findByText(/Version conflict/);
    expect(screen.getByLabelText("Title")).toHaveValue("Fixture not lost");
    // The dialog now offers to reload the live menu instead of confirming again.
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.queryByLabelText("Confirm publication", { selector: "button" })).toBeNull();
    expect(dialog.getByRole("button", { name: "Reload live menu" })).toBeEnabled();
    // A fresh Publish dialog starts without the earlier conflict.
    fireEvent.click(dialog.getByLabelText("Cancel", { selector: "button" }));
    fireEvent.click(screen.getByLabelText("Publish", { selector: "button" }));
    expect(within(screen.getByRole("dialog")).getByLabelText("Confirm publication", { selector: "button" })).toBeEnabled();
  });
  async function publishIntoConflict() {
    const fetchMock = mockBackend({}, { "PUT /menu": { status: 409, data: { error: "stale" } } });
    render(<Dashboard />); await signIn(); navigate("Menu Studio");
    const original = (screen.getByLabelText("Title") as HTMLInputElement).value;
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Fixture not lost" } });
    fireEvent.click(screen.getByLabelText("Publish", { selector: "button" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByLabelText("Confirm publication", { selector: "button" }));
    await screen.findByText(/Version conflict/);
    const menuReads = () => fetchMock.mock.calls.filter(([url, init]) => String(url).endsWith("/menu") && (init?.method ?? "GET") === "GET").length;
    const reload = within(screen.getByRole("dialog")).getByRole("button", { name: "Reload live menu" });
    return { fetchMock, original, menuReads, reload };
  }
  it("keeps edits and requests nothing when Reload live menu's discard prompt is declined", async () => {
    const { menuReads, reload } = await publishIntoConflict();
    const readsBefore = menuReads();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    try {
      fireEvent.click(reload);
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(screen.getByLabelText("Title")).toHaveValue("Fixture not lost");
      expect(menuReads()).toBe(readsBefore);
    } finally {
      confirm.mockRestore();
    }
  });
  it("reloads the published menu from a publish conflict without publishing again", async () => {
    const { fetchMock, original, menuReads, reload } = await publishIntoConflict();
    const readsBefore = menuReads();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    try {
      fireEvent.click(reload);
      await screen.findByText("Published menu reloaded.", {}, { timeout: 5000 });
      expect(menuReads()).toBe(readsBefore + 1);
      expect(screen.getByLabelText("Title")).toHaveValue(original);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(mutations(fetchMock).filter(([, init]) => init.method === "PUT")).toHaveLength(1);
    } finally {
      confirm.mockRestore();
    }
  });
  it("requests outbox retry only after explicit admin confirmation", async () => {
    const fetchMock = mockBackend(); const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(<Dashboard />); await signIn(); navigate("Delivery / Outbox");
    const retry = screen.getByLabelText("Request retry: delivery delivery-fixture", { selector: "button" });
    fireEvent.click(retry);
    expect(mutations(fetchMock)).toHaveLength(0);
    confirm.mockReturnValue(true);
    fireEvent.click(retry);
    await screen.findByText("Retry requested for delivery delivery-fixture.");
    expect(mutations(fetchMock)[0][0]).toBe("/backend/admin/api/outbox/delivery-fixture/retry");
    confirm.mockRestore();
  });
  it("does not substitute fake metrics when overview cannot load", async () => {
    mockBackend({}, { "GET /overview": { status: 500, data: { error: "Fixture overview unavailable" } } });
    render(<Dashboard />); await signIn();
    expect(screen.getByRole("alert")).toHaveTextContent("Fixture overview unavailable");
    expect(screen.getAllByText("Live data unavailable")).toHaveLength(4);
    expect(screen.queryByText("123")).not.toBeInTheDocument();
  });
});

describe("inspectors and local simulator", () => {
  it("tests current unsaved action settings only after confirmation and discards results after configuration changes", async () => {
    const menu = integrationFixture();
    const request = vi.fn().mockResolvedValue({ success: true, http_status: 200, elapsed_ms: 12, response_bytes: 32, mapping_types: { rate: "String" } });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const props = { api: { request }, connector: menu.connectors!.fixture_app, action: { ...menu.actions!.fetch_balance, path: "/unsaved" }, variables: menu.variables, editable: true, valid: true, name: "Check balance" };
    const { rerender } = render(<IntegrationTest {...props} />);
    fireEvent.click(screen.getByText("Test action"));
    const send = screen.getByLabelText("Send test for Check balance", { selector: "button" });
    fireEvent.click(send);
    expect(request).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(send);
    expect(await screen.findByRole("status")).toHaveTextContent("Test succeeded");
    expect(request).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledWith("/integrations/test", expect.objectContaining({ action: props.action, connector: props.connector, confirmed: true }));
    expect(menu.actions!.fetch_balance.path).not.toBe("/unsaved");
    rerender(<IntegrationTest {...props} connector={{ ...props.connector, base_url: "https://changed.test" }} />);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    confirm.mockRestore();
  });
  it("disables integration tests for viewers and malformed sample JSON", () => {
    const menu = integrationFixture();
    const request = vi.fn();
    const props = { api: { request }, connector: menu.connectors!.fixture_app, variables: menu.variables, editable: false, valid: true, name: "Billing API" };
    const { rerender } = render(<IntegrationTest {...props} />);
    fireEvent.click(screen.getByText("Test connector"));
    const send = screen.getByLabelText("Send test for Billing API", { selector: "button" });
    expect(send).toBeDisabled();
    rerender(<IntegrationTest {...props} editable />);
    fireEvent.change(screen.getByLabelText("Sample variables for Billing API"), { target: { value: '{"broken":' } });
    expect(screen.getByLabelText("Send test for Billing API", { selector: "button" })).toBeDisabled();
    expect(request).not.toHaveBeenCalled();
  });
  it.each(["node", "variable"] as const)("generates %s IDs on Add without new-ID controls or renaming existing keys", kind => {
    const menu = fixtureMenu();
    const change = vi.fn();
    const select = vi.fn();
    const random = vi.spyOn(crypto, "getRandomValues");
    const props = { editable: true, onChange: change, onSelect: select, onJsonValidity: vi.fn() };
    const { rerender } = render(<MenuEditor menu={menu} selected="entry" {...props} />);
    if (kind === "variable") fireEvent.click(screen.getByRole("tab", { name: "Shared settings" }));
    expect(screen.queryByRole("textbox", { name: /^New .* ID$/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Generate ID/ })).not.toBeInTheDocument();
    expect(random).not.toHaveBeenCalled();
    if (kind === "node") {
      expect(screen.getByText("Technical details").parentElement).not.toHaveAttribute("open");
      fireEvent.click(screen.getByText("Technical details"));
      expect(screen.getByLabelText("Node ID")).toHaveAttribute("readonly");
    }
    expect(change).not.toHaveBeenCalled();
    const add = screen.getByLabelText(`Add ${kind}`, { selector: "button" });
    fireEvent.click(add);
    const updated = change.mock.lastCall![0] as MenuConfig;
    const collection = kind === "node" ? updated.nodes : updated.variables;
    const id = Object.keys(collection).find(key => !Object.hasOwn(kind === "node" ? menu.nodes : menu.variables, key))!;
    expect(id).toMatch(new RegExp(`^${kind}_[a-f0-9]{32}$`));
    expect(updated.nodes.entry).toEqual(menu.nodes.entry);
    expect(updated.variables.rate).toBe(menu.variables.rate);
    if (kind === "node") expect(select).toHaveBeenCalledWith(id);
    rerender(<MenuEditor menu={updated} selected="entry" {...props} />);
    fireEvent.click(add);
    const next = change.mock.lastCall![0] as MenuConfig;
    expect(Object.keys(kind === "node" ? next.nodes : next.variables)).toHaveLength(Object.keys(collection).length + 1);
  });
  it.each(["connector", "action"] as const)("renames a %s without changing IDs or assignments", kind => {
    const menu = integrationFixture();
    const change = vi.fn();
    const id = kind === "connector" ? "fixture_app" : "fetch_balance";
    const name = kind === "connector" ? "Billing API" : "Check balance";
    const props = { editable: true, onChange: change, onJsonValidity: vi.fn() };
    const { rerender } = render(<IntegrationsEditor menu={menu} {...props} />);
    const originalName = kind === "connector" ? "Fixture app" : "Fetch balance";
    fireEvent.change(screen.getByLabelText(`${originalName} friendly name`), { target: { value: name } });
    const updated = change.mock.lastCall![0] as MenuConfig;
    expect(Object.keys(updated.connectors!)).toEqual(["fixture_app"]);
    expect(Object.keys(updated.actions!)).toEqual(["fetch_balance"]);
    expect(updated.actions!.fetch_balance.connector).toBe("fixture_app");
    expect(updated.on_session_end).toEqual(["fetch_balance"]);
    rerender(<IntegrationsEditor menu={updated} {...props} />);
    expect(screen.getByRole("heading", { name })).toBeVisible();
    if (kind === "connector") expect(within(screen.getByLabelText("Fetch balance connector")).getByRole("option", { name })).toHaveValue(id);
    if (kind === "action") {
      const completionActions = screen.getByLabelText("Session completion actions");
      fireEvent.click(completionActions);
      expect(screen.getByRole("menuitemcheckbox", { name })).toHaveAttribute("aria-checked", "true");
      fireEvent.keyDown(completionActions, { key: "Escape" });
      fireEvent.click(screen.getByLabelText(`Remove ${name} from Session completion actions`));
      expect(change.mock.lastCall![0].on_session_end).toEqual([]);
    }
  });
  it("edits reusable authentication, headers and repeated parameters without executing requests or losing fields on language changes", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    let current = integrationFixture();
    function Editor() {
      const [menu, setMenu] = useState(current);
      return <><LanguageSwitcher /><IntegrationsEditor menu={menu} editable onJsonValidity={vi.fn()}
        onChange={next => { current = next; setMenu(next); }} /></>;
    }
    render(<Editor />);
    fireEvent.change(screen.getByLabelText("Fixture app authentication"), { target: { value: "basic" } });
    fireEvent.change(screen.getByLabelText("Fixture app username secret reference"), { target: { value: "CONNECTOR_TEST_USERNAME" } });
    fireEvent.click(screen.getByText("Request headers"));
    const headers = within(screen.getByRole("group", { name: "Fetch balance headers" }));
    fireEvent.click(headers.getByLabelText("Add field to Fetch balance headers", { selector: "button" }));
    const name = headers.getByLabelText("Fetch balance headers field 1 name");
    name.focus();
    fireEvent.change(name, { target: { value: "X-Account" } });
    expect(name).toHaveFocus();
    fireEvent.change(headers.getByLabelText("Fetch balance headers field 1 value"), { target: { value: "{mobile_number}" } });
    fireEvent.click(screen.getByText("Query parameters"));
    const queryFields = within(screen.getByRole("group", { name: "Fetch balance query parameters" }));
    const addQueryField = queryFields.getByLabelText("Add field to Fetch balance query parameters", { selector: "button" });
    for (const [index, value] of ["first", "{input}"].entries()) {
      fireEvent.click(addQueryField);
      fireEvent.change(queryFields.getByLabelText(`Fetch balance query parameters field ${index + 1} name`), { target: { value: "tag" } });
      fireEvent.change(queryFields.getByLabelText(`Fetch balance query parameters field ${index + 1} value`), { target: { value } });
    }
    expect(current.actions!.fetch_balance.query_params).toEqual({ tag: ["first", "{input}"] });
    expect(current.actions!.fetch_balance.headers).toEqual({ "X-Account": "{mobile_number}" });
    expect(current.connectors!.fixture_app).toMatchObject({ auth_type: "basic", auth_username_secret: "CONNECTOR_TEST_USERNAME", auth_secret: "CONNECTOR_TEST_TOKEN" });
    fireEvent.click(screen.getByLabelText("Français — Passer l’interface en français", { selector: "button" }));
    expect(screen.getByLabelText("En-têtes de Fetch balance : valeur du champ 1")).toHaveValue("{mobile_number}");
    expect(screen.getByLabelText("Paramètres de requête de Fetch balance : valeur du champ 2")).toHaveValue("{input}");
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("preserves JSON, raw and form body values when switching formats without sending them", () => {
    let current = integrationFixture();
    function Editor() {
      const [menu, setMenu] = useState(current);
      return <IntegrationsEditor menu={menu} editable onJsonValidity={vi.fn()} onChange={next => { current = next; setMenu(next); }} />;
    }
    render(<Editor />);
    const format = screen.getByLabelText("Fetch balance body format");
    fireEvent.change(format, { target: { value: "json" } });
    fireEvent.change(screen.getByLabelText("Fetch balance body JSON"), { target: { value: '[{"phone":"{mobile_number}"}]' } });
    fireEvent.change(format, { target: { value: "raw" } });
    fireEvent.change(screen.getByLabelText("Fetch balance raw body"), { target: { value: "<phone>{mobile_number}</phone>" } });
    fireEvent.change(screen.getByLabelText("Fetch balance content type"), { target: { value: "application/xml" } });
    fireEvent.change(format, { target: { value: "form" } });
    const bodyFields = within(screen.getByRole("group", { name: "Fetch balance body fields" }));
    fireEvent.click(bodyFields.getByLabelText("Add field to Fetch balance body fields", { selector: "button" }));
    fireEvent.change(bodyFields.getByLabelText("Fetch balance body fields field 1 name"), { target: { value: "phone" } });
    fireEvent.change(bodyFields.getByLabelText("Fetch balance body fields field 1 value"), { target: { value: "{mobile_number}" } });
    expect(current.actions!.fetch_balance).toMatchObject({
      body: [{ phone: "{mobile_number}" }], raw_body: "<phone>{mobile_number}</phone>",
      form_fields: { phone: "{mobile_number}" }, content_type: null,
    });
    fireEvent.change(format, { target: { value: "json" } });
    expect(screen.getByLabelText("Fetch balance body JSON")).toHaveValue(JSON.stringify([{ phone: "{mobile_number}" }], null, 2));
  });
  it("preserves unknown extension fields when editing connectors and menu nodes", () => {
    const menu = integrationFixture();
    Object.assign(menu.connectors!.fixture_app, { custom_extension: { untouched: true } });
    Object.assign(menu.nodes.entry, { backend_extension: "keep" });
    const change = vi.fn();
    const { unmount } = render(<IntegrationsEditor menu={menu} editable onChange={change} onJsonValidity={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Fixture app base URL"), { target: { value: "https://other.fixture.test" } });
    expect(change.mock.calls[0][0].connectors.fixture_app.custom_extension).toEqual({ untouched: true });
    unmount();
    render(<MenuEditor menu={menu} selected="entry" editable onChange={change} onSelect={vi.fn()} onJsonValidity={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: " Fixture exact  " } });
    expect(change.mock.lastCall![0].nodes.entry.backend_extension).toBe("keep");
    expect(change.mock.lastCall![0].nodes.entry.title).toBe(" Fixture exact  ");
  });
  it("does not delete configured text when making a node terminal", () => {
    const change = vi.fn();
    render(<MenuEditor menu={fixtureMenu()} selected="entry" editable onChange={change} onSelect={vi.fn()} onJsonValidity={vi.fn()} />);
    fireEvent.click(screen.getByLabelText(/Terminal node/, { selector: 'input[type="checkbox"]' }));
    expect(screen.getByRole("alert")).toHaveTextContent("Existing text has not been removed");
    expect(change).not.toHaveBeenCalled();
  });
  it("preserves labels and clears referencing workflow routes on an explicit node deletion", () => {
    const menu = integrationFixture(); const change = vi.fn();
    menu.nodes.entry.choices[0].branches = [{ variable: "balance", equals: 0, target: "done" }];
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<MenuEditor menu={menu} selected="done" editable onChange={change} onSelect={vi.fn()} onJsonValidity={vi.fn()} />);
    fireEvent.click(screen.getByLabelText("Delete node", { selector: "button" }));
    const updated = change.mock.calls[0][0] as MenuConfig;
    expect(updated.nodes.done).toBeUndefined();
    expect(updated.nodes.entry.choices[0]).toMatchObject({ label: "Fixture enabled  ", target: null, enabled: false, branches: [] });
    expect(updated.actions!.fetch_balance.on_error_target).toBeNull();
    confirm.mockRestore();
  });
  it("highlights undeclared placeholders while retaining exact content", () => {
    const { container } = render(<TemplateText text={"  {missing}\n{rate} "} variables={{ rate: "2.00 X" }} />);
    expect(container.textContent).toBe("  {missing}\n2.00 X ");
    expect(screen.getByText("{missing}").tagName).toBe("MARK");
  });
  it("simulates supported and unsupported routes without any network call", () => {
    const fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock);
    render(<PhoneSimulator menu={fixtureMenu()} />);
    fireEvent.click(screen.getByLabelText("Start preview", { selector: "button" }));
    const pad = within(screen.getByRole("group", { name: "Phone dial pad" }));
    const send = screen.getByLabelText("Send USSD input", { selector: "button" });
    expect(screen.getByText("Fixture enabled")).toBeInTheDocument();
    fireEvent.click(pad.getByLabelText("9 WXYZ", { selector: "button" }));
    expect(screen.queryByText(/Unsupported local navigation/)).not.toBeInTheDocument();
    fireEvent.click(send);
    expect(screen.getByText(/Unsupported local navigation/)).toBeInTheDocument();
    fireEvent.click(pad.getByLabelText("1", { selector: "button" }));
    fireEvent.click(send);
    expect(screen.getByText("Fixture terminal")).toBeInTheDocument();
    expect(send).toBeDisabled();
    for (const key of pad.getAllByRole("button")) expect(key).toBeDisabled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("supports dial-pad composition, backspace, keyboard input and reset", () => {
    render(<PhoneSimulator menu={fixtureMenu()} />);
    const pad = screen.getByRole("group", { name: "Phone dial pad" });
    expect(within(pad).getAllByRole("button")).toHaveLength(12);
    const abcKey = within(pad).getByLabelText("2 ABC", { selector: "button" });
    expect(within(abcKey).getByText("2")).toBeVisible();
    expect(within(abcKey).getByText("ABC")).toBeVisible();
    expect(within(within(pad).getByLabelText("7 PQRS", { selector: "button" })).getByText("PQRS")).toBeVisible();
    const one = within(pad).getByLabelText("1", { selector: "button" });
    const input = screen.getByLabelText("USSD input");
    const backspace = screen.getByLabelText("Delete last input character", { selector: "button" });
    expect(one).toBeEnabled();
    fireEvent.click(one);
    expect(input).toHaveValue("1");
    fireEvent.click(screen.getByLabelText("Start preview", { selector: "button" }));
    for (const name of ["2 ABC", "0 +", "* Star", "# Hash"]) fireEvent.click(within(pad).getByLabelText(name, { selector: "button" }));
    expect(input).toHaveValue("20*#");
    fireEvent.click(backspace);
    expect(input).toHaveValue("20*");
    fireEvent.change(input, { target: { value: "1" } });
    expect(input).toHaveValue("1");
    fireEvent.click(screen.getByLabelText("Reset simulator", { selector: "button" }));
    expect(input).toHaveValue("");
    expect(screen.getByLabelText("Delete last input character", { selector: "button" })).toBeDisabled();
    expect(within(pad).getByLabelText("1", { selector: "button" })).toBeEnabled();
  });
  it("does not commit malformed advanced JSON", () => {
    const change = vi.fn(); const validity = vi.fn();
    render(<JsonEditor label="Fixture body" value={{}} onChange={change} onValidityChange={validity} />);
    fireEvent.change(screen.getByLabelText("Fixture body"), { target: { value: '{"broken":' } });
    expect(screen.getByLabelText("Fixture body")).toHaveAttribute("aria-invalid", "true");
    expect(validity).toHaveBeenLastCalledWith(false);
    expect(change).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Fixture body"), { target: { value: '{"session":"{session_id}"}' } });
    expect(change).toHaveBeenCalledWith({ session: "{session_id}" });
    expect(validity).toHaveBeenLastCalledWith(true);
  });
  it("supports explicit action ordering without generating application requests", () => {
    const menu = integrationFixture(); const change = vi.fn();
    render(<ActionSelect label="Fixture hooks" actions={menu.actions} value={["first", "second"]} onChange={change} />);
    fireEvent.click(screen.getByLabelText("Move Second earlier in Fixture hooks", { selector: "button" }));
    expect(change).toHaveBeenCalledWith(["second", "first"]);
  });
  it("requests trusted rendering with exact working menu and displays the backend struct unchanged", async () => {
    const menu = fixtureMenu(); const response = { response: "Fixture backend render  \n", end_of_session: false };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(response)));
    vi.stubGlobal("fetch", fetchMock);
    render(<TrustedPreview api={new Api("fixture-token")} menu={menu} node="entry" />);
    fireEvent.click(screen.getByLabelText("Render selected node", { selector: "button" }));
    await waitFor(() => expect(screen.getByText(/Fixture backend render/)).toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("/backend/admin/api/preview");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ menu, node: "entry", variables: menu.variables });
  });
});
