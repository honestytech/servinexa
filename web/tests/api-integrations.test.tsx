import { readPublicUiFixture as readFileSync } from "../../tests/fixtures/ui-source";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { ControlClient } from "@servinexa/api-client";
import {
  canonicalJson,
  digest,
  parseCapability,
  parseExperienceDraft,
  parseJson,
  type ExperienceDocument,
} from "@servinexa/contracts";
import ApiIntegrations from "../components/api-integrations";
import { integrationLabel } from "../lib/menu";
import {
  compileOpenApi,
  importOpenApiOperation,
  readOpenApi,
} from "../lib/openapi";
import { openApiEvidence } from "../../tests/fixtures/openapi";
import { render } from "./render";

const rental: ExperienceDocument = JSON.parse(
  readFileSync("../demos/rent-service.studio.json", "utf8"),
);
const managed = (parseJson(rental.capabilities) as unknown[]).map(
  parseCapability,
);
managed[0] = {
  ...managed[0]!,
  description: "Authored rental action description",
};
rental.capabilities = canonicalJson(managed, false);
const enrollment = managed.find((item) => item.id === "rent.tenant.enroll")!;
const httpFixture = JSON.parse(
  readFileSync("../demos/api-directed-process.mock.json", "utf8"),
);
function mixed() {
  const source = readOpenApi(
    openApiEvidence(httpFixture.capabilities[0], {
      base_url: "https://provider.test/v1",
      auth_type: "bearer",
    }).document,
  );
  const compiled = compileOpenApi(source, source.operations[0]!);
  return {
    capability: compiled.capability,
    document: importOpenApiOperation(
      rental,
      compiled.capability,
      compiled.connection,
    ),
  };
}
function select(id: string, version: string) {
  fireEvent.click(
    screen.getByRole("radio", {
      name: `Select API ${integrationLabel(id.replaceAll(".", "_"))} · Version ${version}`,
    }),
  );
}

it("keeps the action list compact with versions and shows searchable descriptions only for the selected action", () => {
  const fixture = mixed(),
    change = vi.fn(),
    connect = vi.fn();
  const before = canonicalJson(fixture.document);
  render(
    <ApiIntegrations
      document={fixture.document}
      editable
      active
      onChange={change}
      onConnect={connect}
    />,
  );
  const library = screen.getByRole("complementary", { name: "Your APIs" });
  expect(within(library).getAllByRole("radio")).toHaveLength(
    managed.length + 1,
  );
  expect(within(library).queryByText("Managed action")).toBeNull();
  expect(within(library).queryByText("HTTP API")).toBeNull();
  expect(within(library).getAllByText("Version 1.0").length).toBeGreaterThan(0);
  expect(
    within(library).queryByText("Authored rental action description"),
  ).toBeNull();
  fireEvent.change(screen.getByRole("textbox", { name: "Search APIs" }), {
    target: { value: "Rent tenant enroll" },
  });
  expect(within(library).getAllByRole("radio")).toHaveLength(1);
  expect(
    within(library).getByRole("radio", {
      name: "Select API Rent tenant enroll · Version 1.0",
    }),
  ).toBeInTheDocument();
  fireEvent.change(screen.getByRole("textbox", { name: "Search APIs" }), {
    target: { value: enrollment.id },
  });
  expect(within(library).getAllByRole("radio")).toHaveLength(1);
  expect(
    screen.getByRole("region", { name: "Selected API" }),
  ).toHaveTextContent("Authored rental action description");
  fireEvent.change(screen.getByRole("textbox", { name: "Search APIs" }), {
    target: { value: "Authored rental action description" },
  });
  expect(within(library).getAllByRole("radio")).toHaveLength(1);
  fireEvent.change(screen.getByRole("textbox", { name: "Search APIs" }), {
    target: { value: "" },
  });
  select(enrollment.id, enrollment.contract_version);
  const details = screen.getByRole("region", {
    name: "Managed action details",
  });
  expect(screen.queryByText("No description provided.")).toBeNull();
  expect(within(details).getByText("Operation version 1.0")).not.toBeVisible();
  expect(
    screen.getByRole("heading", { name: "Rent tenant enroll" }),
  ).toBeVisible();
  fireEvent.click(within(details).getByText("Technical details"));
  expect(
    within(details).getByRole("textbox", { name: "Action ID" }),
  ).toHaveValue(enrollment.id);
  expect(within(details).getByText("Operation version 1.0")).toBeVisible();
  expect(screen.getByText("Used in 1 step")).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Update API specification" }),
  ).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Connect on a node" }));
  expect(connect).toHaveBeenCalledOnce();
  fireEvent.change(screen.getByRole("textbox", { name: "Search APIs" }), {
    target: { value: "managed action" },
  });
  expect(within(library).getAllByRole("radio")).toHaveLength(managed.length);
  fireEvent.change(screen.getByRole("textbox", { name: "Search APIs" }), {
    target: { value: "" },
  });
  select(fixture.capability.id, fixture.capability.contract_version);
  expect(
    screen.getByRole("button", { name: "Update API specification" }),
  ).toBeEnabled();
  expect(change).not.toHaveBeenCalled();
  expect(canonicalJson(fixture.document)).toBe(before);
});

it("shows managed-only apps without the HTTP empty state, counts exact contract versions and preserves aliased node mappings", () => {
  const definition = parseExperienceDraft(parseJson(rental.definition));
  definition.capability_refs.enrollment_alias =
    definition.capability_refs[enrollment.id]!;
  const node = definition.nodes.enroll!;
  if (node.type !== "action") throw new Error("Expected enrollment action");
  node.capability = "enrollment_alias";
  const document = {
    ...rental,
    definition: canonicalJson(definition),
    capabilities: canonicalJson(
      [...managed, { ...enrollment, contract_version: "2.0" }],
      false,
    ),
  };
  const change = vi.fn();
  render(
    <ApiIntegrations document={document} editable active onChange={change} />,
  );
  select(enrollment.id, enrollment.contract_version);
  expect(screen.queryByText("No endpoints yet.")).toBeNull();
  expect(
    screen.queryByRole("region", { name: "Create or import an API" }),
  ).toBeNull();
  expect(screen.getByText(/Binding status is not verified here/)).toBeVisible();
  expect(screen.queryByText("Where settings are managed")).toBeNull();
  expect(screen.queryByText(/Deployment-managed connection:/)).toBeNull();
  expect(screen.queryByText(/Configuration: protected operation/)).toBeNull();
  fireEvent.click(screen.getByText("Technical details", { exact: true }));
  expect(screen.getByText("Operation version 1.0")).toBeVisible();
  expect(
    screen.getByText(/Changing inputs or outputs requires/),
  ).not.toBeVisible();
  fireEvent.click(screen.getByText("Input and output contracts (read-only)"));
  expect(screen.getByText(/Changing inputs or outputs requires/)).toBeVisible();
  expect(screen.getByText("Used in 1 step")).toBeVisible();
  select(enrollment.id, "2.0");
  expect(screen.getByText("Used in 0 steps")).toBeVisible();
  expect(change).not.toHaveBeenCalled();
  expect(node.inputs).toEqual({ invitation_code: "invite_code" });
});

it.each(["http", "managed"])("keeps colliding %s action names distinct and consistent in search, headings and copy labels", (kind) => {
  const action = kind === "http" ? mixed().capability : enrollment;
  const change = vi.fn();
  render(
    <ApiIntegrations
      document={{
        ...rental,
        capabilities: canonicalJson(
          [{ ...action, id: "rent.tenant" }, { ...action, id: "rent_tenant" }],
          false,
        ),
      }}
      editable={false}
      active
      onChange={change}
    />,
  );
  const library = within(screen.getByRole("radiogroup", { name: "API action" }));
  expect(library.getByRole("radio", {
    name: `Select API Rent tenant · 1 · Version ${action.contract_version}`,
  })).toBeChecked();
  expect(library.getByRole("radio", {
    name: `Select API Rent tenant · 2 · Version ${action.contract_version}`,
  })).toBeEnabled();
  expect(screen.getByRole("heading", { name: "Rent tenant · 1" })).toBeVisible();
  fireEvent.click(screen.getByLabelText("Technical details for Action ID: Rent tenant · 1"));
  expect(screen.getByLabelText("Action ID")).toHaveValue("rent.tenant");
  expect(screen.getByRole("button", { name: "Copy Action ID for Rent tenant · 1" })).toBeEnabled();
  fireEvent.change(screen.getByLabelText("Search APIs"), {
    target: { value: "Rent tenant · 2" },
  });
  expect(library.getAllByRole("radio")).toHaveLength(1);
  fireEvent.click(library.getByRole("radio", {
    name: `Select API Rent tenant · 2 · Version ${action.contract_version}`,
  }));
  expect(screen.getByRole("heading", { name: "Rent tenant · 2" })).toBeVisible();
  const disclosure = screen.getByLabelText("Technical details for Action ID: Rent tenant · 2");
  if (!disclosure.parentElement?.hasAttribute("open")) fireEvent.click(disclosure);
  expect(screen.getByLabelText("Action ID")).toHaveValue("rent_tenant");
  expect(screen.getByRole("button", { name: "Copy Action ID for Rent tenant · 2" })).toBeEnabled();
  if (kind === "managed")
    expect(screen.getByRole("button", { name: "Copy Operation ID for Rent tenant · 2" })).toBeEnabled();
  fireEvent.change(screen.getByLabelText("Search APIs"), {
    target: { value: "rent_tenant" },
  });
  expect(library.getAllByRole("radio")).toHaveLength(1);
  expect(screen.getByRole("heading", { name: "Rent tenant · 2" })).toBeVisible();
  fireEvent.change(screen.getByLabelText("Search APIs"), {
    target: { value: "Rent tenant" },
  });
  expect(library.getAllByRole("radio")).toHaveLength(2);
  expect(change).not.toHaveBeenCalled();
});

it("keeps managed contracts inspectable with read-only permissions and blocks existing HTTP edits", () => {
  const fixture = mixed(),
    change = vi.fn();
  render(
    <ApiIntegrations
      document={fixture.document}
      editable={false}
      active
      onChange={change}
    />,
  );
  select(enrollment.id, enrollment.contract_version);
  expect(
    screen.getByText(/Read-only access\. You can inspect this action/),
  ).toBeVisible();
  const details = screen.getByRole("region", {
    name: "Managed action details",
  });
  fireEvent.click(within(details).getByText("Technical details"));
  fireEvent.click(
    within(details).getByText("Input and output contracts (read-only)"),
  );
  expect(within(details).getByText(/"invitation_code"/)).toBeVisible();
  expect(
    within(details).getByRole("textbox", { name: "Operation ID" }),
  ).toHaveValue(
    enrollment.execution.kind === "generic_operation"
      ? enrollment.execution.operation_id
      : "",
  );
  expect(screen.getByRole("button", { name: "Add API" })).toBeDisabled();
  select(fixture.capability.id, fixture.capability.contract_version);
  expect(
    screen.getByRole("button", { name: "Update API specification" }),
  ).toBeDisabled();
  expect(screen.getByRole("button", { name: "Save request" })).toBeDisabled();
  expect(change).not.toHaveBeenCalled();
});

it("shows managed fields, types and requirements without opening technical details or changing the contract", () => {
  const action = {
    ...enrollment,
    inputs: {
      ...enrollment.inputs,
      properties: {
        ...enrollment.inputs.properties,
        cursor: {
          type: "string" as const,
          maxLength: 36,
          enum: ["next", "previous"],
        },
      },
    },
  };
  const change = vi.fn();
  const view = render(
    <ApiIntegrations
      document={{ ...rental, capabilities: canonicalJson([action], false) }}
      editable={false}
      active
      onChange={change}
    />,
  );
  const inputs = screen.getByRole("region", { name: "Inputs" });
  const outputs = screen.getByRole("region", { name: "Outputs" });
  expect(within(inputs).getByText("invitation_code")).toBeVisible();
  expect(within(inputs).getByText("cursor")).toBeVisible();
  expect(within(inputs).getAllByText("string")).toHaveLength(2);
  expect(within(inputs).getByRole("img", { name: "Required" })).toBeVisible();
  expect(within(inputs).getByRole("img", { name: "Optional" })).toBeVisible();
  expect(
    within(inputs).getByText('Allowed values: "next", "previous"'),
  ).toBeVisible();
  expect(within(outputs).getByText("result")).toBeVisible();
  expect(screen.getByRole("textbox", { name: "Action ID" })).not.toBeVisible();
  expect(
    screen.getByText("Input and output contracts (read-only)"),
  ).not.toBeVisible();
  view.rerender(
    <ApiIntegrations
      document={{
        ...rental,
        capabilities: canonicalJson(
          [
            {
              ...action,
              outputs: { ...action.outputs, properties: {}, required: [] },
            },
          ],
          false,
        ),
      }}
      editable={false}
      active
      onChange={change}
    />,
  );
  expect(
    within(screen.getByRole("region", { name: "Outputs" })).getByText(
      "No fields.",
    ),
  ).toBeVisible();
  expect(change).not.toHaveBeenCalled();
});

it("preserves HTTP editing and OpenAPI updates in a mixed app without altering managed contracts or canvas mappings", () => {
  const fixture = mixed(),
    change = vi.fn();
  render(
    <ApiIntegrations
      document={fixture.document}
      editable
      active
      onChange={change}
    />,
  );
  select(fixture.capability.id, fixture.capability.contract_version);
  fireEvent.change(screen.getByRole("textbox", { name: "Request endpoint" }), {
    target: { value: "https://provider.test/v2/orders" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save request" }));
  expect(change).toHaveBeenCalledOnce();
  const next = change.mock.calls[0]![0] as ExperienceDocument;
  expect(next.definition).toBe(fixture.document.definition);
  expect(next.canvas).toEqual(fixture.document.canvas);
  expect(
    (parseJson(next.capabilities) as unknown[])
      .map(parseCapability)
      .filter((item) => item.execution.kind === "generic_operation"),
  ).toEqual(managed);
  fireEvent.click(
    screen.getByRole("button", { name: "Update API specification" }),
  );
  expect(
    screen.getByRole("region", { name: "Update API specification" }),
  ).toBeVisible();
});

it("opens existing mock settings only on demand and resets them when app/environment scope changes without executing providers", () => {
  const templates = vi.fn(async () => ({ items: [] }));
  const configureMock = vi.fn();
  const latestMockResponse = vi.fn(async () => null);
  const request = vi.fn(async () => ({ items: [], total: 0, offset: 0, limit: 100 }));
  const client = {
    managedConnection: vi.fn(async () => ({
      configuration: null,
      active_configuration: null,
      credentials: { secret: false, username: false },
      editable: false,
      revision: 0,
      history: [],
    })),
    templates,
    latestMockResponse,
    configureMock,
    request,
  } as unknown as ControlClient;
  const props = {
    document: rental,
    editable: false,
    active: true,
    onChange: vi.fn(),
    client,
  };
  const view = render(
    <ApiIntegrations {...props} appId={"a".repeat(32)} environment="sandbox" />,
  );
  expect(templates).not.toHaveBeenCalled();
  expect(
    screen.getByRole("button", { name: "Mock response settings" }),
  ).not.toBeVisible();
  fireEvent.click(screen.getByText("Technical details", { exact: true }));
  fireEvent.click(
    screen.getByRole("button", { name: "Mock response settings" }),
  );
  expect(templates).toHaveBeenCalledOnce();
  expect(
    screen.getByRole("button", { name: "Save mock response" }),
  ).toBeDisabled();
  view.rerender(
    <ApiIntegrations
      {...props}
      appId={"b".repeat(32)}
      environment="production"
    />,
  );
  expect(
    screen.queryByRole("button", { name: "Save mock response" }),
  ).toBeNull();
  expect(configureMock).not.toHaveBeenCalled();
  expect(latestMockResponse).toHaveBeenCalledWith(
    "a".repeat(32), digest(managed[0]!), expect.any(AbortSignal),
  );
  expect(request).not.toHaveBeenCalled();
});

it("keeps unsaved managed mock fields mounted while their settings are hidden without saving or executing", async () => {
  const source = JSON.parse(readFileSync("../demos/service-request.mock.json", "utf8"));
  const templates = vi.fn(async () => ({ items: [] }));
  const configureMock = vi.fn(), execute = vi.fn(), change = vi.fn();
  const client = {
    templates,
    latestMockResponse: vi.fn(async () => null),
    request: vi.fn(async () => ({ items: [], total: 0, offset: 0, limit: 100 })),
    configureMock,
    execute,
    managedConnection: vi.fn(async () => ({
      configuration: null, active_configuration: null,
      credentials: { secret: false, username: false },
      editable: false, revision: 0, history: [],
    })),
  } as unknown as ControlClient;
  render(
    <ApiIntegrations
      document={{
        definition: JSON.stringify(source.experience),
        capabilities: canonicalJson(source.capabilities, false),
        canvas: { positions: {}, names: {} },
      }}
      editable
      active
      client={client}
      appId={"a".repeat(32)}
      environment="sandbox"
      onChange={change}
    />,
  );
  expect(templates).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Technical details", { exact: true }));
  fireEvent.click(screen.getByRole("button", { name: "Mock response settings" }));
  await act(async () => {});
  fireEvent.click(screen.getByText("Mock response", { exact: true }));
  const field = screen.getByLabelText("Mock output demo.submit: reference");
  fireEvent.change(field, { target: { value: "UNSAVED-001" } });
  fireEvent.click(screen.getByRole("button", { name: "Hide mock response settings" }));
  expect(field).toBeInTheDocument();
  expect(field).not.toBeVisible();
  expect(screen.queryByRole("button", { name: "Save mock response" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Mock response settings" }));
  expect(screen.getByLabelText("Mock output demo.submit: reference")).toBe(field);
  expect(field).toBeVisible();
  expect(field).toHaveValue("UNSAVED-001");
  expect(templates).toHaveBeenCalledOnce();
  expect(configureMock).not.toHaveBeenCalled();
  expect(execute).not.toHaveBeenCalled();
  expect(change).not.toHaveBeenCalled();
});

it.each(["managed", "http"])("protects unsaved %s mocks from action switching, Add API and contract edits until explicitly saved", async kind => {
  const source = JSON.parse(readFileSync("../demos/service-request.mock.json", "utf8"));
  const fixture = mixed();
  const capability = kind === "managed" ? source.capabilities[0] : fixture.capability;
  const other = kind === "managed" ? fixture.capability : source.capabilities[0];
  let finishSave!: (value: object) => void;
  const configureMock = vi.fn(() => new Promise(resolve => { finishSave = resolve; }));
  const dirty = vi.fn(), activity = vi.fn(), change = vi.fn(), execute = vi.fn();
  const client = {
    templates: vi.fn(async () => ({ items: [] })),
    latestMockResponse: vi.fn(async () => null),
    request: vi.fn(async () => ({ items: [], total: 0, offset: 0, limit: 100 })),
    configureMock, execute,
    sandboxHttpPolicy: vi.fn(async () => ({ enabled: false, self_service: false, origins: [], egress: [] })),
    managedConnection: vi.fn(async () => ({
      configuration: null, active_configuration: null,
      credentials: { secret: false, username: false },
      editable: true, revision: 0, history: [],
    })),
  } as unknown as ControlClient;
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  render(<ApiIntegrations document={{
    ...fixture.document,
    definition: canonicalJson(source.experience),
    capabilities: canonicalJson([capability, other], false),
  }} editable active client={client} appId="owned-app" environment="sandbox"
    onChange={change} onDirtyChange={dirty} onActivityChange={activity} />);
  if (kind === "managed") {
    fireEvent.click(screen.getByText("Technical details", { exact: true }));
    fireEvent.click(screen.getByLabelText("Mock response settings", { selector: "button" }));
  } else {
    fireEvent.click(screen.getByLabelText("Send", { selector: "button" }));
  }
  await act(async () => {});
  fireEvent.click(screen.getByText("Mock response", { exact: true }));
  const label = `Mock output ${capability.id}: ${kind === "managed" ? "reference" : "message"}`;
  let field = screen.getByLabelText(label);
  const target = screen.getByRole("radio", { name: `Select API ${integrationLabel(other.id.replaceAll(".", "_"))} · Version ${other.contract_version}` });
  expect(target).toBeEnabled();
  fireEvent.change(field, { target: { value: "x".repeat(200) } });
  expect(dirty).toHaveBeenLastCalledWith(true);
  expect(target).toBeDisabled();
  expect(screen.getByLabelText("Save mock response", { selector: "button" })).toBeDisabled();
  fireEvent.click(screen.getByLabelText("Discard mock changes", { selector: "button" }));
  expect(dirty).toHaveBeenLastCalledWith(false);
  expect(target).toBeEnabled();
  field = screen.getByLabelText(label);
  expect(field).toHaveValue("");
  fireEvent.change(field, { target: { value: "UNSAVED-MOCK" } });
  expect(dirty).toHaveBeenLastCalledWith(true);
  expect(target).toBeDisabled();
  expect(screen.getByLabelText("Add API", { selector: "button" })).toBeDisabled();
  fireEvent.click(target);
  expect(field).toHaveValue("UNSAVED-MOCK");
  expect(field).toBeVisible();
  if (kind === "http") {
    const close = screen.getByLabelText("Close API test", { selector: "button" });
    expect(close).toBeDisabled();
    fireEvent.click(close);
    expect(field).toBeVisible();
    expect(screen.getByLabelText("Discard mock changes", { selector: "button" })).toBeVisible();
    expect(screen.getByLabelText("Save request", { selector: "button" })).toBeDisabled();
    expect(screen.getByLabelText("Update API specification", { selector: "button" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText(`Mock output ${capability.id}: next_node`), { target: { value: "0" } });
  }
  const connectionName = kind === "managed" ? screen.getByLabelText("Connection name") as HTMLInputElement : null;
  const originalName = connectionName?.value;
  if (connectionName) fireEvent.change(connectionName, { target: { value: "Unsaved connection" } });
  expect(configureMock).not.toHaveBeenCalled();
  expect(change).not.toHaveBeenCalled();
  expect(execute).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText("Save mock response", { selector: "button" }));
  await waitFor(() => expect(configureMock).toHaveBeenCalledOnce());
  expect(activity).toHaveBeenLastCalledWith(true);
  expect(target).toBeDisabled();
  await act(async () => finishSave({}));
  expect(activity).toHaveBeenLastCalledWith(false);
  if (connectionName) {
    expect(dirty).toHaveBeenLastCalledWith(true);
    expect(target).toBeDisabled();
    fireEvent.click(screen.getByLabelText("Discard changes and reload", { selector: "button" }));
    await waitFor(() => expect(screen.getByLabelText("Connection name")).toHaveValue(originalName));
  }
  await waitFor(() => expect(dirty).toHaveBeenLastCalledWith(false));
  expect(target).toBeEnabled();
  expect(screen.getByLabelText("Add API", { selector: "button" })).toBeEnabled();
  if (kind === "http")
    expect(screen.getByLabelText("Close API test", { selector: "button" })).toBeEnabled();
  expect(change).not.toHaveBeenCalled();
  expect(execute).not.toHaveBeenCalled();
  fireEvent.click(target);
  expect(target).toBeChecked();
  confirm.mockRestore();
});

it("loads HTTP mocks only on explicit Send and retains the editor while closing and reopening the same test panel", async () => {
  const fixture = mixed();
  const other = { ...fixture.capability, id: "owned.other" };
  const templates = vi.fn(async () => ({ items: [] }));
  const configureMock = vi.fn(), execute = vi.fn(), change = vi.fn();
  const client = {
    templates, configureMock, execute,
    latestMockResponse: vi.fn(async () => null),
    request: vi.fn(async () => ({ items: [], total: 0, offset: 0, limit: 100 })),
    sandboxHttpPolicy: vi.fn(async () => ({ enabled: false, self_service: false, origins: [], egress: [] })),
  } as unknown as ControlClient;
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  render(<ApiIntegrations document={{
    ...fixture.document, capabilities: canonicalJson([fixture.capability, other], false),
  }} editable active client={client} appId="owned-app" environment="sandbox" onChange={change} />);
  const label = `Mock output ${fixture.capability.id}: message`;
  await act(async () => {});
  expect(templates).not.toHaveBeenCalled();
  expect(screen.queryByLabelText(label)).toBeNull();
  select(other.id, other.contract_version);
  select(fixture.capability.id, fixture.capability.contract_version);
  await act(async () => {});
  expect(templates).not.toHaveBeenCalled();
  expect(screen.queryByLabelText(label)).toBeNull();
  fireEvent.click(screen.getByLabelText("Send", { selector: "button" }));
  await act(async () => {});
  fireEvent.click(screen.getByText("Mock response", { exact: true }));
  const field = screen.getByLabelText(label);
  expect(field).toBeVisible();
  expect(templates).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByLabelText("Close API test", { selector: "button" }));
  expect(field).toBeInTheDocument();
  expect(field).not.toBeVisible();
  fireEvent.click(screen.getByLabelText("Send", { selector: "button" }));
  expect(field).toBeVisible();
  expect(screen.getByLabelText(label)).toBe(field);
  expect(templates).toHaveBeenCalledOnce();
  select(other.id, other.contract_version);
  expect(field).not.toBeInTheDocument();
  select(fixture.capability.id, fixture.capability.contract_version);
  expect(screen.queryByLabelText(label)).toBeNull();
  expect(templates).toHaveBeenCalledOnce();
  expect(configureMock).not.toHaveBeenCalled();
  expect(execute).not.toHaveBeenCalled();
  expect(change).not.toHaveBeenCalled();
  confirm.mockRestore();
});

it("localizes managed controls and permission explanations without translating authored contracts", () => {
  window.localStorage.setItem("servinexa-language", "fr");
  render(
    <ApiIntegrations
      document={rental}
      editable={false}
      active
      onChange={vi.fn()}
    />,
  );
  const details = screen.getByRole("region", {
    name: "Détails de l’action gérée",
  });
  expect(
    within(details).getByRole("region", { name: "Entrées" }),
  ).toBeVisible();
  expect(
    within(details).getByRole("region", { name: "Sorties" }),
  ).toBeVisible();
  expect(
    within(details).getAllByRole("img", { name: "Obligatoire" }).length,
  ).toBeGreaterThan(0);
  expect(
    within(details).getByText(/Les paramètres de connexion/),
  ).toBeVisible();
  expect(within(details).getByText(/Accès en lecture seule/)).toBeVisible();
  const selected = screen.getByRole("radio", {
    checked: true,
  }) as HTMLInputElement;
  const cap = managed.find(
    (item) => `${item.id}:${item.contract_version}` === selected.value,
  )!;
  for (const description of screen.getAllByText(cap.description!))
    expect(description).toBeVisible();
});
