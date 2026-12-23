import { readPublicUiFixture as readFileSync } from "../../tests/fixtures/ui-source";
import { useState } from "react";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { ControlClient } from "@servinexa/api-client";
import {
  canonicalJson,
  compileOpenApi,
  importOpenApiOperation,
  parseJson,
  parseExperienceDraft,
  readOpenApi,
  type ConnectIntegration,
  type ExperienceDocument,
} from "@servinexa/contracts";
import ApiConnectionSettings from "../components/api-connection-settings";
import ApiIntegrations from "../components/api-integrations";
import CanvasStepEditor from "../components/canvas-step-editor";
import { addCanvasStep } from "../lib/canvas-editing";
import { readOpenApi as readUploadedOpenApi } from "../lib/openapi";
import { readStudioConnections } from "../lib/studio-connections";
import { integrationLabel } from "../lib/menu";
import { render } from "./render";
import { openApiEvidence } from "../../tests/fixtures/openapi";

const source = JSON.parse(
  readFileSync("../demos/api-directed-process.mock.json", "utf8"),
);
const document: ExperienceDocument = {
  definition: JSON.stringify(source.experience),
  capabilities: canonicalJson(source.capabilities, false),
  canvas: { positions: {}, names: {} },
};
const specification = readOpenApi(
  openApiEvidence(source.capabilities[0], {
    base_url: "https://provider.test/v1",
    auth_type: "bearer",
  }).document,
);
const imported = compileOpenApi(
  specification,
  specification.operations[0]!,
).connection;

function fixture(enabled = true, selfService = false) {
  const client = {
    templates: vi.fn(async () => ({ items: [] })),
    latestMockResponse: vi.fn(async () => null),
    request: vi.fn(async (path: string) =>
      path.includes("/integrations")
        ? { items: [] as ConnectIntegration[], total: 0, offset: 0, limit: 100 }
        : Promise.reject(new Error("Unexpected request")),
    ),
    sandboxHttpPolicy: vi.fn(async () => ({
      enabled,
      self_service: selfService,
      origins: ["https://provider.test"],
      egress: [{ origin: "https://provider.test", addresses: ["8.8.8.8"] }],
    })),
    configureHttp: vi.fn(
      async (
        _app: string,
        name: string,
        capability: string,
        configuration: string,
        _authorized?: true,
      ) => {
        void _authorized;
        return {
          id: "a".repeat(32),
          name,
          capability,
          configuration,
          mode: "http",
        } as ConnectIntegration;
      },
    ),
    sandboxCredential: vi.fn(async () => ({ configured: true })),
    sandboxHttpTest: vi.fn(
      async (
        _app: string,
        _integration: string,
        data: { test_id: string },
      ) => ({
        test_id: data.test_id,
        environment: "sandbox",
        status: "succeeded",
        replay: false,
      }),
    ),
    sandboxHttpTestResult: vi.fn(
      async (_app: string, _integration: string, id: string) => ({
        test_id: id,
        environment: "sandbox",
        status: "succeeded",
        replay: true,
      }),
    ),
  };
  return { client, api: client as unknown as ControlClient };
}

it("configures and tests in Connections, then connects on the node without losing test state or redispatching", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const { client, api } = fixture();
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  const compiled = compileOpenApi(specification, specification.operations[0]!);
  let authored = importOpenApiOperation(
    document,
    compiled.capability,
    compiled.connection,
  );
  const reloaded = JSON.parse(JSON.stringify(authored)) as ExperienceDocument;
  const change = vi.fn((next: ExperienceDocument) => {
    authored = next;
  });
  function Editor() {
    const [current, setCurrent] = useState(reloaded);
    const [connecting, setConnecting] = useState(false);
    const update = (next: ExperienceDocument) => {
      change(next);
      setCurrent(next);
    };
    return (
      <>
        <div hidden={connecting}>
          <ApiIntegrations
            document={current}
            editable
            onChange={update}
            client={api}
            appId="owned-app"
            environment="sandbox"
            active={!connecting}
            onConnect={() => setConnecting(true)}
          />
        </div>
        {connecting && (
          <CanvasStepEditor
            document={current}
            id="decide"
            onApply={update}
            onClose={() => setConnecting(false)}
          />
        )}
      </>
    );
  }
  render(<Editor />);
  expect(client.request).toHaveBeenCalledWith(
    "/connect/apps/owned-app/integrations?mode=http",
  );
  expect(screen.queryByLabelText("API action node")).not.toBeInTheDocument();
  expect(screen.queryByLabelText("Connect from")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Request" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Connection" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Test API" })).toBeNull();
  fireEvent.click(screen.getByRole("tab", { name: "Authorization" }));
  fireEvent.change(screen.getByLabelText("Token"), {
    target: { value: "synthetic-workflow-test-key" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  expect(await screen.findByLabelText("API base URL")).toHaveValue(
    "https://provider.test/v1",
  );
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Save API connection" }),
    ).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Save API connection" }));
  await screen.findByText("Connection saved.");
  expect(screen.getByLabelText("Token")).toHaveValue(
    "synthetic-workflow-test-key",
  );
  expect(client.configureHttp.mock.calls[0]![3]).not.toContain(
    "synthetic-workflow-test-key",
  );
  expect(client.sandboxHttpTest).not.toHaveBeenCalled();
  fireEvent.change(
    screen.getByRole("textbox", {
      name: "Test input demo.process-decision: reference",
    }),
    {
      target: { value: "TEST-WORKFLOW-123" },
    },
  );
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled(),
  );
  client.sandboxCredential.mockRejectedValueOnce(
    new Error("Credential save failed"),
  );
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(client.sandboxCredential).toHaveBeenCalledOnce());
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled(),
  );
  expect(client.sandboxHttpTest).not.toHaveBeenCalled();
  expect(screen.queryByText("Test ID")).toBeNull();
  expect(screen.getByLabelText("Token")).toHaveValue(
    "synthetic-workflow-test-key",
  );
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await screen.findByText("Test recorded.");
  expect(client.sandboxCredential).toHaveBeenCalledWith(
    "owned-app",
    "a".repeat(32),
    "CONNECTOR_API_KEY",
    "synthetic-workflow-test-key",
  );
  expect(screen.getByLabelText("Token")).toHaveValue("");
  expect(authored.api_connections).toEqual({
    [compiled.connection.capabilityKey]: "a".repeat(32),
  });
  const changesBeforeBinding = change.mock.calls.length;
  const before = parseExperienceDraft(parseJson(authored.definition));
  fireEvent.click(screen.getByRole("button", { name: "Connect on a node" }));
  expect(
    screen.queryByRole("button", { name: "Save API connection" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Send real Sandbox test" }),
  ).not.toBeInTheDocument();
  const alias = Object.keys(before.capability_refs).find(
    (key) => before.capability_refs[key]!.id === compiled.capability.id,
  )!;
  fireEvent.change(screen.getByLabelText("API capability"), {
    target: { value: alias },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply step" }));
  expect(change).toHaveBeenCalledTimes(changesBeforeBinding + 1);
  const definition = parseExperienceDraft(parseJson(authored.definition));
  const connected = definition.nodes.decide!;
  expect(connected).toMatchObject({
    type: "action",
    inputs: { reference: "reference" },
  });
  expect(definition.capability_refs[alias]).toEqual({
    id: compiled.capability.id,
    version: compiled.capability.contract_version,
  });
  expect(authored.api_imports).toEqual(reloaded.api_imports);
  expect(Object.keys(definition.nodes)).toEqual(Object.keys(before.nodes));
  expect(screen.getByText("Test recorded.")).toBeVisible();
  expect(client.sandboxHttpTest).toHaveBeenCalledOnce();
  expect(client.sandboxCredential).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(authored)).not.toContain("synthetic-workflow-test-key");
  confirm.mockRestore();
});

it("recovers from a loading failure and selects the saved connection without dispatch", async () => {
  const { client, api } = fixture();
  const compiled = compileOpenApi(specification, specification.operations[0]!);
  const authored = importOpenApiOperation(
    document,
    compiled.capability,
    compiled.connection,
  );
  const saved = {
    id: "a".repeat(32),
    name: "Saved endpoint",
    mode: "http" as const,
    capability: canonicalJson(
      (parseJson(authored.capabilities) as unknown[])[0],
    ),
    configuration: canonicalJson({
      connector: {
        base_url: compiled.connection.baseUrl,
        auth_type: "bearer",
        auth_secret: "CONNECTOR_API_KEY",
      },
      openapi: compiled.connection.openapi,
    }),
  } as ConnectIntegration;
  client.request
    .mockRejectedValueOnce(new Error("Unavailable"))
    .mockResolvedValue({ items: [saved], total: 1, offset: 0, limit: 100 });
  render(
    <ApiConnectionSettings
      client={api}
      appId="owned-app"
      document={authored}
      editable
      environment="sandbox"
    />,
  );
  fireEvent.click(screen.getByText("Connection", { exact: true }));
  fireEvent.click(
    await screen.findByRole("button", { name: "Retry loading integrations" }),
  );
  await waitFor(() =>
    expect(screen.getByLabelText("Saved endpoint connection")).toHaveValue(
      saved.id,
    ),
  );
  expect(screen.getByLabelText("Test API credential")).toBeEnabled();
  expect(screen.queryByText("Connection unavailable.")).not.toBeInTheDocument();
  expect(client.configureHttp).not.toHaveBeenCalled();
  expect(client.sandboxCredential).not.toHaveBeenCalled();
  expect(client.sandboxHttpTest).not.toHaveBeenCalled();
});

it("connects a newly added node to an imported API with typed input/output mappings and unchanged routes", () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const spec = readUploadedOpenApi(
    readFileSync("../demos/external-request.openapi.yaml", "utf8"),
  );
  const compiled = compileOpenApi(spec, spec.operations[0]!);
  const imported = importOpenApiOperation(
    document,
    compiled.capability,
    compiled.connection,
  );
  const added = addCanvasStep(imported, "action", { x: 0, y: 0 }, "Lookup");
  const before = parseExperienceDraft(parseJson(added.document.definition));
  const previous = before.nodes[added.id]!;
  const alias = Object.keys(before.capability_refs).find(
    (key) => before.capability_refs[key]!.id === compiled.capability.id,
  )!;
  const apply = vi.fn();
  render(
    <CanvasStepEditor
      document={added.document}
      id={added.id}
      onApply={apply}
      onClose={() => {}}
    />,
  );
  fireEvent.change(screen.getByLabelText("API capability"), {
    target: { value: alias },
  });
  fireEvent.click(screen.getByRole("button", { name: "Apply step" }));
  expect(apply).toHaveBeenCalledOnce();
  const after = parseExperienceDraft(
    parseJson(apply.mock.calls[0]![0].definition),
  );
  expect(after.nodes[added.id]).toMatchObject({
    capability: alias,
    inputs: { external_reference: "external_reference" },
    outputs: { status: "status" },
    success: previous.type === "action" ? previous.success : "",
    failure: previous.type === "action" ? previous.failure : "",
  });
  expect(after.variables.status).not.toHaveProperty("default");
  expect(after.variables.external_reference).not.toHaveProperty("default");
});
it("searches APIs by method and path without losing the selected connection draft or sending requests", async () => {
  const { client, api } = fixture();
  const spec = readUploadedOpenApi(
    readFileSync("../demos/external-request.openapi.yaml", "utf8"),
  );
  const compiled = compileOpenApi(spec, spec.operations[0]!);
  const onChange = vi.fn();
  render(
    <ApiIntegrations
      document={importOpenApiOperation(
        document,
        compiled.capability,
        compiled.connection,
      )}
      editable
      onChange={onChange}
      client={api}
      appId="owned-app"
      environment="sandbox"
      active
    />,
  );
  const select = screen.getByRole("radio", {
    name: `Select API ${integrationLabel(compiled.capability.id.replaceAll(".", "_"))} · Version ${compiled.capability.contract_version}`,
  });
  fireEvent.click(select);
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  const baseUrl = await screen.findByLabelText("API base URL");
  fireEvent.change(baseUrl, {
    target: { value: "https://provider.test/unsaved" },
  });
  fireEvent.change(screen.getByLabelText("Search APIs"), {
    target: { value: "GET" },
  });
  expect(screen.getAllByRole("radio")).toHaveLength(2);
  expect(select).toBeChecked();
  fireEvent.change(screen.getByLabelText("Search APIs"), {
    target: { value: "/external-requests" },
  });
  expect(screen.getAllByRole("radio")).toHaveLength(1);
  fireEvent.change(screen.getByLabelText("Search APIs"), {
    target: { value: "POST" },
  });
  expect(screen.queryByRole("radio")).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText("Search APIs"), {
    target: { value: "not-found" },
  });
  expect(screen.getByText("No APIs match your search.")).toBeVisible();
  expect(baseUrl).toHaveValue("https://provider.test/unsaved");
  fireEvent.change(screen.getByLabelText("Search APIs"), {
    target: { value: "" },
  });
  expect(
    screen.getByRole("radio", {
      name: `Select API ${integrationLabel(compiled.capability.id.replaceAll(".", "_"))} · Version ${compiled.capability.contract_version}`,
    }),
  ).toBeChecked();
  expect(onChange).not.toHaveBeenCalled();
  expect(client.configureHttp).not.toHaveBeenCalled();
  expect(client.sandboxHttpTest).not.toHaveBeenCalled();
});

it("keeps request edits in the studio and blocks connection, testing and API switching until discarded", async () => {
  const { api, client } = fixture();
  const compiled = compileOpenApi(specification, specification.operations[0]!);
  const onChange = vi.fn(),
    onConnect = vi.fn();
  render(
    <ApiIntegrations
      document={importOpenApiOperation(
        document,
        compiled.capability,
        compiled.connection,
      )}
      editable
      onChange={onChange}
      client={api}
      appId="owned-app"
      active
      onConnect={onConnect}
    />,
  );
  const endpoint = screen.getByRole("textbox", { name: "Request endpoint" });
  await waitFor(() => expect(endpoint).toBeEnabled());
  const original = (endpoint as HTMLInputElement).value;
  fireEvent.change(endpoint, {
    target: { value: "https://provider.test/edited" },
  });
  for (const name of ["Send", "Connect on a node", "Add API"])
    expect(screen.getByRole("button", { name })).toBeDisabled();
  expect(screen.getByRole("radio")).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Search APIs"), {
    target: { value: "GET" },
  });
  expect(endpoint).toHaveValue("https://provider.test/edited");
  fireEvent.click(
    screen.getByRole("button", { name: "Discard request edits" }),
  );
  expect(endpoint).toHaveValue(original);
  expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
  expect(screen.getByRole("radio")).toBeEnabled();
  expect(onChange).not.toHaveBeenCalled();
  expect(client.configureHttp).not.toHaveBeenCalled();
  expect(client.sandboxHttpTest).not.toHaveBeenCalled();
});

it.each(["connection settings", "credentials"])(
  "preserves HTTP %s when switching to a managed action is attempted",
  async (kind) => {
    const { api, client } = fixture();
    const compiled = compileOpenApi(specification, specification.operations[0]!);
    const authored = importOpenApiOperation(document, compiled.capability, compiled.connection);
    render(
      <ApiIntegrations
        document={{
          ...authored,
          capabilities: canonicalJson([
            compiled.capability,
            {
              ...compiled.capability,
              id: "owned.managed",
              execution: { kind: "generic_operation", operation_id: "owned.managed", operation_version: "1.0" },
            },
          ], false),
        }}
        editable
        active
        appId="owned-app"
        environment="sandbox"
        client={api}
        onChange={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    const baseUrl = await screen.findByLabelText("API base URL");
    await waitFor(() => expect(baseUrl).toBeEnabled());
    const originalBase = (baseUrl as HTMLInputElement).value;
    let field: HTMLElement;
    let original = "";
    if (kind === "connection settings") {
      field = baseUrl;
      original = originalBase;
    } else {
      fireEvent.click(screen.getByRole("tab", { name: "Authorization" }));
      field = screen.getByLabelText("Token");
    }
    const value = kind === "connection settings" ? "https://provider.test/edited" : "synthetic-unsaved-credential";
    fireEvent.change(field, { target: { value } });
    const managed = screen.getByRole("radio", { name: "Select API Owned managed · Version 1.0" });
    expect(managed).toBeDisabled();
    expect(screen.getByRole("button", { name: "Add API" })).toBeDisabled();
    fireEvent.click(managed);
    expect(screen.queryByRole("region", { name: "Managed action details" })).toBeNull();
    expect(field).toBeInTheDocument();
    expect(field).toHaveValue(value);
    fireEvent.change(field, { target: { value: original } });
    await waitFor(() => expect(managed).toBeEnabled());
    expect(screen.getByRole("button", { name: "Add API" })).toBeEnabled();
    expect(client.sandboxCredential).not.toHaveBeenCalled();
    expect(client.sandboxHttpTest).not.toHaveBeenCalled();
  },
);

it("lets read-only developers browse APIs while keeping import and connection changes disabled", async () => {
  const { api } = fixture();
  const spec = readUploadedOpenApi(
    readFileSync("../demos/external-request.openapi.yaml", "utf8"),
  );
  const compiled = compileOpenApi(spec, spec.operations[0]!);
  const onChange = vi.fn();
  render(
    <ApiIntegrations
      document={importOpenApiOperation(
        document,
        compiled.capability,
        compiled.connection,
      )}
      editable={false}
      onChange={onChange}
      client={api}
      appId="owned-app"
      environment="sandbox"
      active
    />,
  );
  fireEvent.click(
    screen.getByRole("radio", {
      name: `Select API ${integrationLabel(compiled.capability.id.replaceAll(".", "_"))} · Version ${compiled.capability.contract_version}`,
    }),
  );
  expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  expect(await screen.findByLabelText("API base URL")).toBeDisabled();
  expect(screen.getByRole("button", { name: "Add API" })).toBeDisabled();
  expect(
    screen.getByRole("button", { name: "Update API specification" }),
  ).toBeDisabled();
  expect(onChange).not.toHaveBeenCalled();
});

it("locks API switching and specification changes until an unknown test is inspected using the same ID", async () => {
  const { api, client } = fixture();
  let rejectTest!: (error: Error) => void;
  client.sandboxHttpTest.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        rejectTest = reject;
      }),
  );
  const activity = vi.fn();
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
  const compiled = compileOpenApi(specification, specification.operations[0]!);
  function Editor() {
    const [current, setCurrent] = useState(
      importOpenApiOperation(
        document,
        compiled.capability,
        compiled.connection,
      ),
    );
    return (
      <ApiIntegrations
        document={current}
        editable
        onChange={setCurrent}
        client={api}
        appId="owned-app"
        environment="sandbox"
        active
        onActivityChange={activity}
      />
    );
  }
  render(<Editor />);
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Save API connection" }),
    ).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Save API connection" }));
  await screen.findByText("Connection saved.");
  fireEvent.change(
    screen.getByRole("textbox", {
      name: "Test input demo.process-decision: reference",
    }),
    { target: { value: "TEST-UNKNOWN-123" } },
  );
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(screen.getByRole("radio")).toBeDisabled());
  await waitFor(() => expect(activity).toHaveBeenLastCalledWith(true));
  rejectTest(new Error("Unknown test outcome"));
  await screen.findByText("Test outcome unknown. Check the same test ID.");
  expect(activity).toHaveBeenLastCalledWith(true);
  expect(screen.getByRole("button", { name: "Add API" })).toBeDisabled();
  expect(
    screen.getByRole("button", { name: "Update API specification" }),
  ).toBeDisabled();
  expect(screen.queryByLabelText("OpenAPI file")).toBeNull();
  const id = client.sandboxHttpTest.mock.calls[0]![2].test_id;
  expect(
    screen.getByRole("textbox", { name: "Request endpoint" }),
  ).toBeDisabled();
  fireEvent.click(
    screen.getByRole("button", {
      name: "Check this test without sending again",
    }),
  );
  await waitFor(() => expect(screen.getByRole("radio")).toBeEnabled());
  await waitFor(() => expect(activity).toHaveBeenLastCalledWith(false));
  expect(client.sandboxHttpTestResult).toHaveBeenCalledWith(
    "owned-app",
    "a".repeat(32),
    id,
  );
  expect(client.sandboxHttpTest).toHaveBeenCalledOnce();
  confirm.mockRestore();
});

it("reports an OpenAPI preview as unsaved until its operation is imported", async () => {
  const dirty = vi.fn();
  render(
    <ApiIntegrations
      document={document}
      editable
      active
      onChange={vi.fn()}
      onDirtyChange={dirty}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Add API" }));
  const file = new File([], "preview.json");
  Object.defineProperty(file, "text", {
    value: async () => canonicalJson(specification.specification),
  });
  fireEvent.change(screen.getByLabelText("OpenAPI file"), {
    target: { files: [file] },
  });
  await waitFor(() => expect(dirty).toHaveBeenLastCalledWith(true));
  fireEvent.click(
    await screen.findByRole("button", { name: "Import operation" }),
  );
  await waitFor(() => expect(dirty).toHaveBeenLastCalledWith(false));
});

it.each([
  ["API base URL", "https://provider.test/other"],
  ["Integration name", "Unsaved connection"],
  ["Timeout in seconds", "9"],
])(
  "reports unapplied %s connection settings and clears the signal on revert",
  async (label, value) => {
    const { api } = fixture();
    const dirty = vi.fn();
    render(
      <ApiConnectionSettings
        client={api}
        appId="owned-app"
        document={document}
        editable
        imported={imported}
        environment="sandbox"
        onDirtyChange={dirty}
      />,
    );
    fireEvent.click(screen.getByText("Connection", { exact: true }));
    fireEvent.click(screen.getByText("Options", { exact: true }));
    const input = screen.getByLabelText(label);
    await waitFor(() => expect(input).toBeEnabled());
    const baseline = (input as HTMLInputElement).value;
    expect(dirty).toHaveBeenLastCalledWith(false);
    fireEvent.change(input, { target: { value } });
    await waitFor(() => expect(dirty).toHaveBeenLastCalledWith(true));
    fireEvent.change(input, { target: { value: baseline } });
    await waitFor(() => expect(dirty).toHaveBeenLastCalledWith(false));
  },
);

it.each([false, true, "wrong contract"] as const)(
  "checks imported connection IDs against the destination app (%s)",
  async (exists) => {
    const { api, client } = fixture();
    const compiled = compileOpenApi(
      specification,
      specification.operations[0]!,
    );
    const key = `${compiled.capability.id}:${compiled.capability.contract_version}`;
    const authored = {
      ...importOpenApiOperation(
        document,
        compiled.capability,
        compiled.connection,
      ),
      api_connections: { [key]: "a".repeat(32) },
    };
    client.request.mockResolvedValue({
      total: exists ? 1 : 0, offset: 0, limit: 100,
      items: exists
        ? [
            {
              id: "a".repeat(32),
              mode: "http",
              capability: canonicalJson(
                exists === "wrong contract"
                  ? {
                      ...compiled.capability,
                      description: "Different contract",
                    }
                  : compiled.capability,
              ),
              configuration: canonicalJson({
                connector: {
                  base_url: "https://provider.test/v1",
                  auth_type: "none",
                },
              }),
            } as ConnectIntegration,
          ]
        : [],
    });
    render(
      <ApiIntegrations
        document={authored}
        editable
        active
        onChange={vi.fn()}
        client={api}
        appId="destination-app"
      />,
    );
    await waitFor(() =>
      expect(client.request).toHaveBeenCalledWith(
        "/connect/apps/destination-app/integrations/resolve?ids=" +
          "a".repeat(32),
      ),
    );
    if (exists === true) {
      expect(await screen.findByText("Connection selected")).toBeVisible();
      expect(screen.queryByText(/Reconfigure API connections/)).toBeNull();
    } else {
      expect(
        await screen.findByText(
          `Reconfigure API connections in this app: ${key}`,
        ),
      ).toBeVisible();
      expect(screen.queryByText("Connection selected")).toBeNull();
    }
    expect(authored.api_connections).toEqual({ [key]: "a".repeat(32) });
  },
);

it("resolves only the unique referenced IDs in one bounded request", async () => {
  const { api, client } = fixture();
  const first = "a".repeat(32),
    second = "b".repeat(32);
  client.request.mockResolvedValue({ items: [], total: 0, offset: 0, limit: 100 });
  expect(
    await readStudioConnections(api, "destination-app", [first, second, first]),
  ).toEqual([]);
  expect(client.request.mock.calls.map(([path]) => path)).toEqual([
    `/connect/apps/destination-app/integrations/resolve?ids=${first}%2C${second}`,
  ]);
  await expect(
    readStudioConnections(api, "destination-app", ["invalid"]),
  ).rejects.toThrow();
  await readStudioConnections(api, "destination-app", []);
  expect(client.request).toHaveBeenCalledOnce();
});

it.each(["pending", "failed"])(
  "does not claim connections need reconfiguration after a %s lookup",
  async (state) => {
    const { api, client } = fixture();
    const compiled = compileOpenApi(
      specification,
      specification.operations[0]!,
    );
    const key = `${compiled.capability.id}:${compiled.capability.contract_version}`;
    const authored = {
      ...importOpenApiOperation(
        document,
        compiled.capability,
        compiled.connection,
      ),
      api_connections: { [key]: "a".repeat(32) },
    };
    client.request.mockImplementation(async (path) => {
      if (!path.includes("/resolve?")) return { items: [], total: 0, offset: 0, limit: 100 };
      if (state === "failed") throw new Error("Connection unavailable");
      return new Promise(() => {});
    });
    render(
      <ApiIntegrations
        document={authored}
        editable
        active
        onChange={vi.fn()}
        client={api}
        appId="destination-app"
      />,
    );
    await waitFor(() => expect(client.request).toHaveBeenCalled());
    if (state === "failed")
      expect(
        await screen.findByText(
          "API connections could not be checked. Verify them in Connections.",
        ),
      ).toBeVisible();
    expect(screen.queryByText(/Reconfigure API connections/)).toBeNull();
    expect(screen.queryByText("Connection selected")).toBeNull();
  },
);

it("discards a closed importer preview and resets its file selection before reuse", async () => {
  const dirty = vi.fn(),
    change = vi.fn();
  render(
    <ApiIntegrations
      document={document}
      editable
      active
      onChange={change}
      onDirtyChange={dirty}
    />,
  );
  const file = new File([], "same-spec.json");
  Object.defineProperty(file, "text", {
    value: async () => canonicalJson(specification.specification),
  });
  fireEvent.click(screen.getByRole("button", { name: "Add API" }));
  const upload = () =>
    fireEvent.change(screen.getByLabelText("OpenAPI file"), {
      target: { files: [file] },
    });
  upload();
  await screen.findByLabelText("OpenAPI operation");
  await waitFor(() => expect(dirty).toHaveBeenLastCalledWith(true));
  fireEvent.click(screen.getByRole("button", { name: "Close API import" }));
  await waitFor(() => expect(dirty).toHaveBeenLastCalledWith(false));
  expect(screen.queryByLabelText("OpenAPI file")).toBeNull();
  for (let index = 0; index < 2; index++) {
    fireEvent.click(screen.getByRole("button", { name: "Add API" }));
    expect(screen.queryByLabelText("OpenAPI operation")).toBeNull();
    upload();
    fireEvent.click(
      await screen.findByRole("button", { name: "Import operation" }),
    );
    await waitFor(() => expect(change).toHaveBeenCalledTimes(index + 1));
    await waitFor(() => expect(dirty).toHaveBeenLastCalledWith(false));
  }
});
it("edits an explicitly selected connection as a new record and restores that selection after reload", async () => {
  const { client, api } = fixture();
  const compiled = compileOpenApi(specification, specification.operations[0]!);
  const authored = importOpenApiOperation(
    document,
    compiled.capability,
    compiled.connection,
  );
  const original = {
    id: "a".repeat(32),
    name: "Original",
    mode: "http",
    capability: canonicalJson(
      (parseJson(authored.capabilities) as unknown[])[0],
    ),
    configuration: canonicalJson({
      connector: {
        base_url: compiled.connection.baseUrl,
        auth_type: "bearer",
        timeout_seconds: 3,
      },
      openapi: compiled.connection.openapi,
    }),
  } as ConnectIntegration;
  const other = { ...original, id: "b".repeat(32), name: "Other" };
  client.request.mockResolvedValue({ items: [other, original], total: 2, offset: 0, limit: 100 });
  client.configureHttp.mockImplementationOnce(
    async (_app, name, capability, configuration) => ({
      ...original,
      id: "c".repeat(32),
      name,
      capability,
      configuration,
    }),
  );
  const selection = vi.fn();
  const pinned = {
    ...authored,
    api_connections: { [compiled.connection.capabilityKey]: original.id },
  };
  const view = render(
    <ApiConnectionSettings
      client={api}
      appId="owned-app"
      document={pinned}
      editable
      environment="sandbox"
      step="setup"
      onConnectionChange={selection}
    />,
  );
  await waitFor(() =>
    expect(screen.getByLabelText("Saved endpoint connection")).toHaveValue(
      original.id,
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: "Edit connection" }));
  expect(screen.getByLabelText("API base URL")).not.toHaveAttribute("readonly");
  expect(screen.getByLabelText("Timeout in seconds")).toHaveValue(3);
  fireEvent.change(screen.getByLabelText("API base URL"), {
    target: { value: "https://provider.test/v2" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save API connection" }));
  await screen.findByText("Connection saved.");
  expect(selection).toHaveBeenLastCalledWith("c".repeat(32));
  const replacement = await client.configureHttp.mock.results[0]!.value;
  expect(JSON.parse(original.configuration).connector.base_url).toBe(
    "https://provider.test/v1",
  );
  expect(JSON.parse(replacement.configuration).connector.base_url).toBe(
    "https://provider.test/v2",
  );
  view.unmount();
  client.request.mockResolvedValue({ items: [original, other, replacement], total: 3, offset: 0, limit: 100 });
  render(
    <ApiConnectionSettings
      client={api}
      appId="owned-app"
      document={{
        ...pinned,
        api_connections: {
          [compiled.connection.capabilityKey]: replacement.id,
        },
      }}
      editable
      environment="sandbox"
    />,
  );
  await waitFor(() =>
    expect(screen.getByLabelText("Saved endpoint connection")).toHaveValue(
      replacement.id,
    ),
  );
  expect(client.sandboxHttpTest).not.toHaveBeenCalled();
  expect(client.sandboxCredential).not.toHaveBeenCalled();
});

it("previews an uploaded update and revises existing node references without silently replacing its saved connection", async () => {
  const compiled = compileOpenApi(specification, specification.operations[0]!);
  let authored = importOpenApiOperation(
    document,
    compiled.capability,
    compiled.connection,
  );
  authored.api_connections = {
    [compiled.connection.capabilityKey]: "a".repeat(32),
  };
  const before = parseExperienceDraft(parseJson(authored.definition));
  const change = vi.fn((next: ExperienceDocument) => {
    authored = next;
  });
  render(
    <ApiIntegrations document={authored} editable onChange={change} active />,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Update API specification" }),
  );
  const file = new File(["public"], "updated.json", {
    type: "application/json",
  });
  Object.defineProperty(file, "text", {
    value: async () =>
      canonicalJson({
        ...specification.specification,
        info: { title: "Updated API", version: "2.0.0" },
      }),
  });
  fireEvent.change(screen.getByLabelText("OpenAPI file"), {
    target: { files: [file] },
  });
  await screen.findByText(
    "This updates 1 existing API nodes. Review mappings before saving.",
  );
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Update operation" }));
  expect(change).toHaveBeenCalledOnce();
  const after = parseExperienceDraft(parseJson(authored.definition));
  expect(after.nodes).toEqual(before.nodes);
  expect(
    Object.values(after.capability_refs).find(
      (ref) => ref.id === compiled.capability.id,
    )?.version,
  ).toBe("2.0");
  expect(authored.api_connections).toEqual({});
  expect(Object.keys(authored.api_imports!)).toEqual([
    `${compiled.capability.id}:2.0`,
  ]);
});

it("does not let a read-only developer import or configure an API", async () => {
  const { api, client } = fixture();
  const compiled = compileOpenApi(specification, specification.operations[0]!);
  const onChange = vi.fn();
  render(
    <ApiIntegrations
      document={importOpenApiOperation(
        document,
        compiled.capability,
        compiled.connection,
      )}
      editable={false}
      onChange={onChange}
      client={api}
      appId="owned-app"
      environment="sandbox"
      active
    />,
  );
  expect(screen.getByRole("button", { name: "Add API" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Add API" }));
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  await waitFor(() => expect(client.sandboxHttpPolicy).toHaveBeenCalledOnce());
  expect(screen.getByLabelText("API base URL")).toBeDisabled();
  expect(onChange).not.toHaveBeenCalled();
  expect(client.configureHttp).not.toHaveBeenCalled();
  expect(client.sandboxHttpTest).not.toHaveBeenCalled();
});
it("saves a no-code base URL, authentication and field mapping without dispatching and keeps credentials write-only", async () => {
  const { client, api } = fixture();
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  render(
    <ApiConnectionSettings
      client={api}
      appId="owned-app"
      document={document}
      editable
      imported={imported}
      environment="sandbox"
    />,
  );
  fireEvent.click(screen.getByText("Connection", { exact: true }));
  fireEvent.click(screen.getByText("Options", { exact: true }));
  await waitFor(() =>
    expect(screen.getByLabelText("Integration name")).toBeEnabled(),
  );
  fireEvent.change(screen.getByLabelText("Integration name"), {
    target: { value: "Owned request API" },
  });
  fireEvent.change(screen.getByLabelText("API base URL"), {
    target: { value: "https://provider.test/v1" },
  });
  expect(screen.getByLabelText("Authentication")).toHaveValue("bearer");
  fireEvent.click(screen.getByRole("button", { name: "Save API connection" }));
  await waitFor(() => expect(client.configureHttp).toHaveBeenCalledOnce());
  const configuration = parseJson(client.configureHttp.mock.calls[0]![3]);
  expect(configuration).toMatchObject({
    connector: {
      base_url: "https://provider.test/v1",
      auth_type: "bearer",
      auth_secret: "CONNECTOR_API_KEY",
    },
    egress: { origin: "https://provider.test", addresses: ["8.8.8.8"] },
    query_parameters: { reference: "reference" },
    output_parameters: { next_node: "/next_node", message: "/message" },
    openapi: imported.openapi,
    success_statuses: [200],
  });
  const secret = await screen.findByLabelText("Test API credential");
  fireEvent.change(secret, {
    target: { value: "synthetic-write-only-test-key" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Store test credentials" }),
  );
  await waitFor(() =>
    expect(client.sandboxCredential).toHaveBeenCalledWith(
      "owned-app",
      "a".repeat(32),
      "CONNECTOR_API_KEY",
      "synthetic-write-only-test-key",
    ),
  );
  await waitFor(() => expect(secret).toHaveValue(""));
  expect(JSON.stringify(configuration)).not.toContain(
    "synthetic-write-only-test-key",
  );
  expect(window.document.body).not.toHaveTextContent(
    "synthetic-write-only-test-key",
  );
  expect(client.sandboxHttpTest).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Test this endpoint", { exact: true }));
  fireEvent.change(
    screen.getByRole("textbox", {
      name: "Test input demo.process-decision: reference",
    }),
    { target: { value: "TEST-123" } },
  );
  const send = screen.getByRole("button", { name: "Send real Sandbox test" });
  fireEvent.click(send);
  expect(client.sandboxHttpTest).not.toHaveBeenCalled();
  confirm.mockReturnValue(true);
  fireEvent.click(send);
  await waitFor(() => expect(client.sandboxHttpTest).toHaveBeenCalledOnce());
  expect(client.sandboxHttpTest.mock.calls[0]![2]).toMatchObject({
    confirmed: true,
    inputs: '{"reference":"TEST-123"}',
  });
  await screen.findByText("Test recorded.");
  fireEvent.click(
    screen.getByRole("button", {
      name: "Check this test without sending again",
    }),
  );
  await waitFor(() =>
    expect(client.sandboxHttpTestResult).toHaveBeenCalledOnce(),
  );
  expect(client.sandboxHttpTest).toHaveBeenCalledOnce();
  confirm.mockRestore();
});

it("stores authored public headers in the immutable connector without dispatching a request", async () => {
  const spec = JSON.parse(imported.openapi.document);
  const selected = specification.operations[0]!;
  spec.paths[selected.path][selected.method.toLowerCase()][
    "x-servinexa-headers"
  ] = { "X-Client": "studio" };
  const source = readOpenApi(canonicalJson(spec));
  const compiled = compileOpenApi(source, source.operations[0]!);
  const current = importOpenApiOperation(
    document,
    compiled.capability,
    compiled.connection,
  );
  const { client, api } = fixture();
  render(
    <ApiConnectionSettings
      client={api}
      appId="owned-app"
      document={current}
      editable
      imported={compiled.connection}
      environment="sandbox"
      step="setup"
    />,
  );
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Save API connection" }),
    ).toBeEnabled(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Save API connection" }));
  await screen.findByText("Connection saved.");
  const configuration = parseJson(client.configureHttp.mock.calls[0]![3]) as {
    connector: { headers: unknown };
  };
  expect(configuration.connector.headers).toEqual({ "X-Client": "studio" });
  expect(client.sandboxHttpTest).not.toHaveBeenCalled();
});

it("allows a customer-owned HTTPS host without a manual allowlist only after authorization consent", async () => {
  const { client, api } = fixture(true, true);
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  render(
    <ApiConnectionSettings
      client={api}
      appId="owned-app"
      document={document}
      editable
      imported={imported}
      environment="sandbox"
    />,
  );
  fireEvent.click(screen.getByText("Connection", { exact: true }));
  await waitFor(() =>
    expect(screen.getByLabelText("API base URL")).toBeEnabled(),
  );
  fireEvent.change(screen.getByLabelText("API base URL"), {
    target: { value: "https://customer.example.test/v1" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save API connection" }));
  expect(client.configureHttp).not.toHaveBeenCalled();
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Save API connection" }),
    ).toBeEnabled(),
  );
  confirm.mockReturnValue(true);
  fireEvent.click(screen.getByRole("button", { name: "Save API connection" }));
  await waitFor(() => expect(client.configureHttp).toHaveBeenCalledOnce());
  expect(client.configureHttp.mock.calls[0]?.[4]).toBe(true);
  const saved = parseJson(client.configureHttp.mock.calls[0]![3]) as {
    connector: { base_url: string };
    egress?: unknown;
  };
  expect(saved.connector.base_url).toBe("https://customer.example.test/v1");
  expect(saved.egress).toBeUndefined();
  expect(client.sandboxHttpTest).not.toHaveBeenCalled();
  confirm.mockRestore();
});

it.each([
  [false, "sandbox"],
  [true, "production"],
])(
  "keeps live setup disabled without the Sandbox gate (%s, %s)",
  async (enabled, environment) => {
    const { client, api } = fixture(enabled as boolean);
    render(
      <ApiConnectionSettings
        client={api}
        appId="owned-app"
        document={document}
        editable
        imported={imported}
        environment={environment as "sandbox" | "production"}
      />,
    );
    fireEvent.click(screen.getByText("Connection", { exact: true }));
    await waitFor(() =>
      expect(client.sandboxHttpPolicy).toHaveBeenCalledOnce(),
    );
    expect(
      screen.getByRole("button", { name: "Save API connection" }),
    ).toBeDisabled();
    expect(client.configureHttp).not.toHaveBeenCalled();
    expect(client.sandboxCredential).not.toHaveBeenCalled();
    expect(client.sandboxHttpTest).not.toHaveBeenCalled();
  },
);
