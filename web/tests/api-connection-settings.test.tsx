import { readFileSync } from "node:fs";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { ControlClient } from "@servinexa/api-client";
import {
  canonicalJson,
  compileOpenApi,
  parseJson,
  readOpenApi,
  type ConnectIntegration,
  type ExperienceDocument,
} from "@servinexa/contracts";
import ApiConnectionSettings from "../components/api-connection-settings";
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
    request: vi.fn(async (path: string) =>
      path.endsWith("/integrations")
        ? { items: [] }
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
      ) =>
        ({
          id: "a".repeat(32),
          name,
          capability,
          configuration,
          mode: "http",
        }) as ConnectIntegration,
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
