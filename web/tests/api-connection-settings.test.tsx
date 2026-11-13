import { readFileSync } from "node:fs";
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
import { render } from "./render";
import { openApiEvidence } from "../../tests/fixtures/openapi";
import { apiInputReadiness } from "../lib/api-input-readiness";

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
    request: vi.fn(async (path: string) =>
      path.endsWith("/integrations")
        ? { items: [] as ConnectIntegration[] }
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

it("recovers saved-flow evidence, configures and explicitly tests the API, then binds new and existing nodes without redispatch", async () => {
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
    return (
      <ApiIntegrations
        document={current}
        editable
        onChange={(next) => {
          change(next);
          setCurrent(next);
        }}
        client={api}
        appId="owned-app"
        environment="sandbox"
        active
      />
    );
  }
  const view = render(<Editor />);
  fireEvent.click(screen.getByRole("button", { name: "1. Set up API" }));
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
  const credential = screen.getByLabelText("Test API credential");
  fireEvent.change(credential, {
    target: { value: "synthetic-workflow-test-key" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Store test credentials" }),
  );
  await screen.findByText("Credentials saved.");
  expect(credential).toHaveValue("");
  expect(client.sandboxHttpTest).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "2. Test API" }));
  fireEvent.change(
    screen.getByRole("textbox", {
      name: "Test input demo.process-decision: reference",
    }),
    {
      target: { value: "TEST-WORKFLOW-123" },
    },
  );
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Send real Sandbox test" }),
    ).toBeEnabled(),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Send real Sandbox test" }),
  );
  await screen.findByText("Test recorded.");
  expect(authored.api_connections).toEqual({
    [compiled.connection.capabilityKey]: "a".repeat(32),
  });
  const changesBeforeBinding = change.mock.calls.length;
  fireEvent.click(screen.getByRole("button", { name: "Connect API to node" }));
  expect(change).toHaveBeenCalledTimes(changesBeforeBinding + 1);
  const definition = parseJson(authored.definition) as {
    nodes: Record<string, { type: string; capability: string; inputs: object }>;
    capability_refs: Record<string, { id: string; version: string }>;
  };
  const created = definition.nodes.action_1!;
  expect(created).toMatchObject({
    type: "action",
    inputs: { reference: "reference" },
  });
  expect(definition.capability_refs[created.capability]).toEqual({
    id: compiled.capability.id,
    version: compiled.capability.contract_version,
  });
  expect(authored.api_imports).toEqual(reloaded.api_imports);
  view.rerender(<Editor />);
  fireEvent.change(screen.getByLabelText("API action node"), {
    target: { value: "action_1" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Connect API to node" }));
  const rebound = parseJson(authored.definition) as {
    nodes: Record<string, unknown>;
  };
  expect(Object.keys(rebound.nodes)).toEqual(Object.keys(definition.nodes));
  expect(client.sandboxHttpTest).toHaveBeenCalledOnce();
  expect(client.sandboxCredential).toHaveBeenCalledOnce();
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
    .mockResolvedValue({ items: [saved] });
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
  client.request.mockResolvedValue({ items: [other, original] });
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
  client.request.mockResolvedValue({ items: [original, other, replacement] });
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

it.each([true, false])(
  "connects an incoming route and collects only missing mapped required inputs (upstream supplied: %s)",
  (supplied) => {
    const compiled = compileOpenApi(
      specification,
      specification.operations[0]!,
    );
    let authored = importOpenApiOperation(
      document,
      compiled.capability,
      compiled.connection,
    );
    const definition = parseExperienceDraft(parseJson(authored.definition));
    definition.entry = "start";
    definition.messages.start = "Choose route";
    definition.nodes.start = {
      type: "menu",
      message: "start",
      choices: [
        { id: "1", label: "Collect", target: "request" },
        { id: "2", label: "Direct", target: "decide" },
      ],
    };
    authored = { ...authored, definition: canonicalJson(definition) };
    const change = vi.fn((next: ExperienceDocument) => {
      authored = next;
    });
    render(
      <ApiIntegrations document={authored} editable onChange={change} active />,
    );
    fireEvent.change(screen.getByLabelText("Connect from"), {
      target: {
        value: JSON.stringify(
          supplied ? ["request", "next"] : ["start", "choice:1"],
        ),
      },
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Connect API to node" }),
    );
    expect(change).toHaveBeenCalledOnce();
    const flow = parseExperienceDraft(parseJson(authored.definition));
    expect(flow.nodes.action_1).toMatchObject({ success: "decide" });
    expect(
      Object.values(flow.nodes).filter((node) => node.type === "collect"),
    ).toHaveLength(supplied ? 1 : 2);
    expect(
      apiInputReadiness(authored)
        .filter((input) => input.node === "action_1")
        .every((input) => input.ready),
    ).toBe(true);
    expect(flow.variables.reference).not.toHaveProperty("default");
    expect(
      Object.keys(flow.variables).filter((name) => name.startsWith("answer_")),
    ).toEqual([]);
  },
);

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

it("does not let a read-only developer bind an API node or configure its connection", async () => {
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
  expect(
    screen.getByRole("button", { name: "Connect API to node" }),
  ).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Connect API to node" }));
  fireEvent.click(screen.getByText("Connection", { exact: true }));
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
