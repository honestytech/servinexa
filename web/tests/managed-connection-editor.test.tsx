import { readFileSync } from "node:fs";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { ApiError, type ControlClient } from "@servinexa/api-client";
import {
  canonicalJson,
  digest,
  parseCapability,
  parseJson,
  type ExperienceDocument,
  type ManagedConnectionView,
  type ManagedConnectionChange,
} from "@servinexa/contracts";
import { expect, it, vi } from "vitest";
import ApiIntegrations from "../components/api-integrations";
import { useLocale } from "../lib/i18n";
import { render } from "./render";

const document: ExperienceDocument = JSON.parse(
  readFileSync("../demos/rent-service.studio.json", "utf8"),
);
const capability = (parseJson(document.capabilities) as unknown[]).map(
  parseCapability,
)[0]!;
const configured: ManagedConnectionView = {
  capability_id: capability.id,
  contract_version: capability.contract_version,
  capability_digest: digest(capability),
  environment: "sandbox",
  editable: true,
  revision: 3,
  state: "pending_activation",
  registered_revision: "registered-1",
  configuration: {
    name: "Synthetic API",
    base_url: "https://provider.test",
    method: "POST",
    path: "/v1/enroll",
    auth_type: "basic",
    auth_header: "X-Owned-Auth",
    auth_location: "header",
    timeout_seconds: 5,
    path_parameters: {},
    query_parameters: {},
    body_parameters: { invitation: "invitation_code" },
    output_parameters: { result: "data.result" },
  },
  active_configuration: null,
  credentials: { secret: true, username: true },
  history: [
    {
      id: "revision-3",
      revision: 3,
      created_at: 1700000000,
      created_by: "Synthetic developer",
    },
  ],
};
function Language() {
  const { setLanguage } = useLocale();
  return <button onClick={() => setLanguage("fr")}>French</button>;
}
function fixture(initial = configured, editable = true) {
  const managedConnection = vi.fn(async () => initial);
  const saveManagedConnection = vi.fn(
    async (
      _app: string,
      _cap: string,
      _version: string,
      _change: ManagedConnectionChange,
    ) => ({ ...initial, revision: 4 }),
  );
  const execute = vi.fn();
  const client = {
    managedConnection,
    saveManagedConnection,
    request: execute,
    executeOperation: execute,
    publish: execute,
    sandboxHttpTest: execute,
  } as unknown as ControlClient;
  const onDirtyChange = vi.fn(),
    onActivityChange = vi.fn(),
    onChange = vi.fn();
  const props = {
    document: {
      ...document,
      capabilities: canonicalJson(
        [capability, { ...capability, id: "other.action" }],
        false,
      ),
    },
    editable,
    active: true,
    appId: "a".repeat(32),
    environment: "sandbox" as const,
    client,
    onChange,
    onDirtyChange,
    onActivityChange,
  };
  const component = (appId = props.appId) => (
    <>
      <Language />
      <ApiIntegrations {...props} appId={appId} />
    </>
  );
  const view = render(component());
  return {
    ...view,
    component,
    managedConnection,
    saveManagedConnection,
    execute,
    onDirtyChange,
    onActivityChange,
    onChange,
  };
}

it("edits and saves pending revisions with fencing, repeatable mappings and write-only credentials without executing or changing the flow", async () => {
  const test = fixture({
    ...configured,
    active_configuration: { ...configured.configuration!, path: "/active" },
  });
  await screen.findByDisplayValue("Synthetic API");
  expect(screen.getByText("POST https://provider.test/active")).toBeVisible();
  expect(screen.getByText("Saved revision 3")).not.toBeVisible();
  expect(screen.getByText(/Synthetic developer/)).not.toBeVisible();
  fireEvent.click(
    screen.getByText("Recent connection revisions", { exact: true }),
  );
  expect(screen.getByText(/Synthetic developer/)).toBeVisible();
  expect(screen.getByLabelText("Replacement secret")).toHaveValue("");
  expect(screen.getByLabelText("Replacement username")).toHaveValue("");
  fireEvent.change(screen.getByLabelText("Base URL"), {
    target: { value: "https://new.test" },
  });
  fireEvent.change(screen.getByLabelText("HTTP method"), {
    target: { value: "PUT" },
  });
  fireEvent.change(screen.getByLabelText("Timeout (seconds)"), {
    target: { value: "3" },
  });
  fireEvent.change(screen.getByLabelText("Replacement secret"), {
    target: { value: "synthetic-password" },
  });
  fireEvent.change(screen.getByLabelText("Replacement username"), {
    target: { value: "synthetic-user" },
  });
  fireEvent.click(screen.getByText("Advanced field mappings", { exact: true }));
  fireEvent.click(
    screen.getByRole("button", { name: "Add Query field mappings field" }),
  );
  fireEvent.change(screen.getByLabelText("Query field mappings field 1"), {
    target: { value: "code" },
  });
  fireEvent.change(screen.getByLabelText("Query field mappings value 1"), {
    target: { value: "invitation_code" },
  });
  fireEvent.click(screen.getByText("Advanced field mappings", { exact: true }));
  expect(
    screen.getByLabelText("Query field mappings value 1"),
  ).not.toBeVisible();
  expect(
    screen.getByRole("radio", {
      name: `Select API other.action:${capability.contract_version}`,
    }),
  ).toBeDisabled();
  expect(screen.getByRole("button", { name: "Add API" })).toBeDisabled();
  expect(test.onDirtyChange).toHaveBeenLastCalledWith(true);
  fireEvent.click(
    screen.getByRole("button", { name: "Save connection revision" }),
  );
  await screen.findByText("Connection revision saved; pending activation.");
  expect(test.saveManagedConnection).toHaveBeenCalledWith(
    "a".repeat(32),
    capability.id,
    capability.contract_version,
    expect.objectContaining({
      capability_digest: digest(capability),
      environment: "sandbox",
      expected_revision: 3,
      registered_revision: "registered-1",
      credentials: { secret: "synthetic-password", username: "synthetic-user" },
      configuration: expect.objectContaining({
        base_url: "https://new.test",
        method: "PUT",
        timeout_seconds: 3,
        auth_header: "X-Owned-Auth",
        query_parameters: { code: "invitation_code" },
      }),
    }),
  );
  expect(screen.getByLabelText("Replacement secret")).toHaveValue("");
  expect(screen.getByLabelText("Replacement username")).toHaveValue("");
  await waitFor(() =>
    expect(test.onDirtyChange).toHaveBeenLastCalledWith(false),
  );
  await waitFor(() =>
    expect(test.onActivityChange).toHaveBeenLastCalledWith(false),
  );
  expect(test.onChange).not.toHaveBeenCalled();
  expect(test.execute).not.toHaveBeenCalled();
});

it("preserves edits on conflict and language changes, then explicitly discards and clears credentials on reload or app switch", async () => {
  const test = fixture();
  test.saveManagedConnection.mockRejectedValue(
    new ApiError(409, "MANAGED_CONNECTION_CONFLICT"),
  );
  await screen.findByDisplayValue("Synthetic API");
  fireEvent.change(screen.getByLabelText("Request path"), {
    target: { value: "/edited" },
  });
  fireEvent.change(screen.getByLabelText("Replacement secret"), {
    target: { value: "synthetic-password" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Save connection revision" }),
  );
  await screen.findByText(/This connection changed elsewhere/);
  expect(screen.getByLabelText("Request path")).toHaveValue("/edited");
  expect(test.onDirtyChange).toHaveBeenLastCalledWith(true);
  fireEvent.click(screen.getByText("French", { exact: true }));
  expect(screen.getByLabelText("Chemin de la requête")).toHaveValue("/edited");
  expect(screen.getByLabelText("Secret de remplacement")).toHaveValue(
    "synthetic-password",
  );
  fireEvent.click(
    screen.getByRole("button", {
      name: "Abandonner les modifications et recharger",
    }),
  );
  await waitFor(() =>
    expect(screen.getByLabelText("Secret de remplacement")).toHaveValue(""),
  );
  fireEvent.change(screen.getByLabelText("Secret de remplacement"), {
    target: { value: "another-secret" },
  });
  test.rerender(test.component("b".repeat(32)));
  await waitFor(() =>
    expect(screen.getByLabelText("Secret de remplacement")).toHaveValue(""),
  );
  expect(screen.getByLabelText("Chemin de la requête")).toHaveValue(
    "/v1/enroll",
  );
  expect(test.execute).not.toHaveBeenCalled();
});

it.each([
  [false, true],
  [true, false],
])(
  "requires both existing editable=%s and server editable=%s",
  async (editable, serverEditable) => {
    const test = fixture({ ...configured, editable: serverEditable }, editable);
    await screen.findByDisplayValue("Synthetic API");
    expect(screen.getByLabelText("Base URL")).toBeDisabled();
    expect(screen.getByLabelText("Replacement secret")).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Save connection revision" }),
    ).toBeDisabled();
    expect(test.saveManagedConnection).not.toHaveBeenCalled();
    expect(test.execute).not.toHaveBeenCalled();
    expect(
      screen.getAllByText(
        "Connection settings are read-only. Developer permission is required.",
      ),
    ).toHaveLength(1);
    expect(screen.queryByText(/Read-only access\. You can inspect/)).toBeNull();
  },
);

it("treats null configuration as unconfigured, rejects duplicate mapping names and omits unchanged credentials", async () => {
  const test = fixture({
    ...configured,
    configuration: null,
    active_configuration: null,
    revision: 0,
    state: "unconfigured",
    history: [],
  });

  await screen.findByText("Binding status is not verified here.");
  expect(screen.queryByText("Not configured")).toBeNull();
  expect(screen.queryByText("No saved revisions.")).toBeNull();
  expect(screen.queryByText("Saved revision 0")).toBeNull();
  expect(screen.queryByText("Recent connection revisions")).toBeNull();
  expect(
    screen.queryByRole("heading", { name: "Active connection" }),
  ).toBeNull();
  expect(
    screen.queryByRole("heading", { name: "Saved connection" }),
  ).toBeNull();
  expect(screen.getByLabelText("HTTP method")).toHaveValue("GET");
  expect(screen.getByLabelText("Base URL")).toHaveValue("");
  expect(screen.getByLabelText("Authentication")).toBeVisible();
  fireEvent.change(screen.getByLabelText("Connection name"), {
    target: { value: "New connection" },
  });
  fireEvent.change(screen.getByLabelText("Base URL"), {
    target: { value: "https://new.test" },
  });
  fireEvent.change(screen.getByLabelText("Request path"), {
    target: { value: "/api" },
  });
  fireEvent.click(screen.getByText("Advanced field mappings", { exact: true }));
  for (let i = 1; i <= 2; i++) {
    fireEvent.click(
      screen.getByRole("button", { name: "Add Output field mappings field" }),
    );
    fireEvent.change(
      screen.getByLabelText(`Output field mappings field ${i}`),
      { target: { value: "result" } },
    );
    fireEvent.change(
      screen.getByLabelText(`Output field mappings value ${i}`),
      { target: { value: "data.result" } },
    );
  }
  fireEvent.click(screen.getByText("Advanced field mappings", { exact: true }));
  fireEvent.click(
    screen.getByRole("button", { name: "Save connection revision" }),
  );
  expect(
    await screen.findByText(/Field mappings require unique/),
  ).toBeVisible();
  expect(screen.getByLabelText("Output field mappings field 1")).toBeVisible();
  expect(screen.getByLabelText("Output field mappings field 1")).toHaveValue(
    "result",
  );
  expect(test.saveManagedConnection).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole("button", {
      name: "Remove Output field mappings field 2",
    }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Save connection revision" }),
  );
  await screen.findByText("Connection revision saved; pending activation.");
  expect(test.saveManagedConnection.mock.calls[0]?.[3]).not.toHaveProperty(
    "credentials",
  );
  expect(test.execute).not.toHaveBeenCalled();
});

it.each(["none", "bearer"])(
  "saves a new %s connection with the standard authentication header even when its field is hidden",
  async (authType) => {
    const test = fixture({
      ...configured,
      configuration: null,
      active_configuration: null,
      revision: 0,
      state: "unconfigured",
      history: [],
    });
    await screen.findByText("Binding status is not verified here.");
    fireEvent.change(screen.getByLabelText("Connection name"), {
      target: { value: "Owned HTTPS connection" },
    });
    fireEvent.change(screen.getByLabelText("Base URL"), {
      target: { value: "https://example.com" },
    });
    fireEvent.change(screen.getByLabelText("Request path"), {
      target: { value: "/owned-acceptance" },
    });
    fireEvent.change(screen.getByLabelText("Timeout (seconds)"), {
      target: { value: "3.25" },
    });
    fireEvent.change(screen.getByLabelText("Authentication"), {
      target: { value: authType },
    });
    expect(screen.queryByText("No username stored")).toBeNull();
    expect(screen.queryByText("Username stored")).toBeNull();
    const credentialGuidance = screen.queryByText(/Credentials are write-only/);
    if (authType === "none") {
      expect(credentialGuidance).toBeNull();
      expect(screen.queryByText("Secret stored")).toBeNull();
    } else {
      expect(credentialGuidance).toBeVisible();
      expect(screen.getByText("Secret stored")).toBeVisible();
    }
    if (authType === "bearer")
      fireEvent.change(screen.getByLabelText("Replacement secret"), {
        target: { value: "synthetic-bearer-secret" },
      });
    expect(screen.queryByLabelText("Authentication field name")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Save connection revision" }),
    );
    await screen.findByText("Connection revision saved; pending activation.");
    expect(
      test.saveManagedConnection.mock.calls[0]?.[3].configuration,
    ).toMatchObject({
      method: "GET",
      auth_type: authType,
      auth_header: "Authorization",
      timeout_seconds: 3.25,
    });
    expect(test.execute).not.toHaveBeenCalled();
  },
);

it("fences duplicate saves and ignores a late save response from a previous app", async () => {
  const test = fixture();
  let resolve!: (value: ManagedConnectionView) => void;
  test.saveManagedConnection.mockImplementation(
    () =>
      new Promise<ManagedConnectionView>((done) => {
        resolve = done;
      }),
  );
  await screen.findByDisplayValue("Synthetic API");
  fireEvent.change(screen.getByLabelText("Request path"), {
    target: { value: "/old-app" },
  });
  fireEvent.change(screen.getByLabelText("Replacement secret"), {
    target: { value: "old-app-secret" },
  });
  const form = screen
    .getByRole("button", { name: "Save connection revision" })
    .closest("form")!;
  fireEvent.submit(form);
  fireEvent.submit(form);
  expect(test.saveManagedConnection).toHaveBeenCalledOnce();
  expect(test.onActivityChange).toHaveBeenLastCalledWith(true);
  test.rerender(test.component("b".repeat(32)));
  await screen.findByDisplayValue("Synthetic API");
  resolve({
    ...configured,
    configuration: { ...configured.configuration!, name: "Stale previous app" },
  });
  await waitFor(() =>
    expect(test.onActivityChange).toHaveBeenLastCalledWith(false),
  );
  expect(screen.getByLabelText("Connection name")).toHaveValue("Synthetic API");
  expect(screen.getByLabelText("Replacement secret")).toHaveValue("");
  expect(
    screen.queryByText("Connection revision saved; pending activation."),
  ).toBeNull();
});
