import { readPublicUiFixture as readFileSync } from "../../tests/fixtures/ui-source";
import { act, createEvent, fireEvent, screen, waitFor, within } from "@testing-library/react";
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
function fixture(
  initial = configured,
  editable = true,
  load?: () => Promise<ManagedConnectionView>,
) {
  const managedConnection = vi.fn(
    async (
      _app: string,
      _capability: string,
      _version: string,
      _digest: string,
      _signal?: AbortSignal,
    ) => load ? load() : initial,
  );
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
  fireEvent.change(screen.getByLabelText("Field name — Query field mappings, row 1"), {
    target: { value: "code" },
  });
  fireEvent.change(screen.getByLabelText("Mapped value — Query field mappings, row 1"), {
    target: { value: "invitation_code" },
  });
  fireEvent.click(screen.getByText("Advanced field mappings", { exact: true }));
  expect(
    screen.getByLabelText("Mapped value — Query field mappings, row 1"),
  ).not.toBeVisible();
  expect(
    screen.getByRole("radio", {
      name: `Select API Other action · Version ${capability.contract_version}`,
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
  expect(screen.getByRole("radio", {
    name: `Sélectionner l’API Other action · Version ${capability.contract_version}`,
  })).toBeDisabled();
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
      screen.getByLabelText(`Field name — Output field mappings, row ${i}`),
      { target: { value: "result" } },
    );
    fireEvent.change(
      screen.getByLabelText(`Mapped value — Output field mappings, row ${i}`),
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
  expect(screen.getByLabelText("Field name — Output field mappings, row 1")).toBeVisible();
  expect(screen.getByLabelText("Field name — Output field mappings, row 1")).toHaveValue(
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

it.each([
  [
    "MANAGED_CONNECTION_CAPABILITY_NOT_SAVED",
    "Save this action in the flow draft before configuring its connection.",
    "Enregistrez cette action dans le brouillon du flux avant de configurer sa connexion.",
  ],
  [
    "MANAGED_CONNECTION_VERSION_REQUIRED",
    "This action ID and contract version already have different content. Create and save a new contract version before configuring its connection.",
    "Cet ID d’action et cette version du contrat correspondent déjà à un contenu différent. Créez et enregistrez une nouvelle version du contrat avant de configurer sa connexion.",
  ],
])("explains the %s load prerequisite in both languages without locking the workspace", async (code, english, french) => {
  const test = fixture(configured, true, async () => {
    throw new ApiError(409, code);
  });
  expect(await screen.findByText(english)).toBeVisible();
  expect(test.onActivityChange).not.toHaveBeenCalledWith(true);
  fireEvent.click(screen.getByText("French", { exact: true }));
  expect(screen.getByText(french)).toBeVisible();
  expect(test.saveManagedConnection).not.toHaveBeenCalled();
});

it("keeps GET loading navigable and cancels it on unmount", async () => {
  let resolve!: (view: ManagedConnectionView) => void;
  const test = fixture(configured, true, () => new Promise((done) => {
    resolve = done;
  }));
  expect(screen.getByRole("radio", {
    name: `Select API Other action · Version ${capability.contract_version}`,
  })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Add API" })).toBeEnabled();
  expect(test.onActivityChange).not.toHaveBeenCalledWith(true);
  const signal = test.managedConnection.mock.calls[0]![4]!;
  expect(signal.aborted).toBe(false);
  test.unmount();
  expect(signal.aborted).toBe(true);
  await act(async () => resolve(configured));
  expect(test.onActivityChange).toHaveBeenLastCalledWith(false);
});

it.each(["none", "header", "bearer", "basic", "api_key"] as const)(
  "normalizes %s authentication to headers and never offers query credentials",
  async (authType) => {
    const test = fixture({
      ...configured,
      configuration: {
        ...configured.configuration!,
        auth_type: "api_key",
        auth_location: "query",
      },
    });
    await screen.findByDisplayValue("Synthetic API");
    expect(screen.queryByLabelText("Authentication location")).toBeNull();
    expect(screen.queryByRole("option", { name: "Query" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Authentication"), {
      target: { value: authType },
    });
    fireEvent.submit(screen.getByRole("button", {
      name: "Save connection revision",
    }).closest("form")!);
    await screen.findByText("Connection revision saved; pending activation.");
    expect(test.saveManagedConnection.mock.calls[0]?.[3].configuration)
      .toMatchObject({ auth_type: authType, auth_location: "header" });
  },
);

it.each(["none", "bearer", "basic"])(
  "restores a valid hidden header when changing from an empty custom header to %s",
  async (authType) => {
    const test = fixture();
    await screen.findByDisplayValue("Synthetic API");
    fireEvent.change(screen.getByLabelText("Authentication"), {
      target: { value: "header" },
    });
    fireEvent.change(screen.getByLabelText("Authentication field name"), {
      target: { value: "" },
    });
    fireEvent.change(screen.getByLabelText("Authentication"), {
      target: { value: authType },
    });
    expect(screen.queryByLabelText("Authentication field name")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save connection revision" }));
    await screen.findByText("Connection revision saved; pending activation.");
    expect(test.saveManagedConnection.mock.calls[0]?.[3].configuration)
      .toMatchObject({ auth_type: authType, auth_header: "Authorization", auth_location: "header" });
  },
);

it("explains rejected credential payloads in both languages and preserves edits for correction", async () => {
  const test = fixture();
  test.saveManagedConnection.mockRejectedValue(new ApiError(422, "SECRET_PAYLOAD"));
  await screen.findByDisplayValue("Synthetic API");
  fireEvent.change(screen.getByLabelText("Request path"), {
    target: { value: "/edited" },
  });
  fireEvent.change(screen.getByLabelText("Replacement secret"), {
    target: { value: "synthetic-replacement" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save connection revision" }));
  expect(await screen.findByText(
    "Remove credentials from connection settings and field mappings. Enter credentials only in the write-only Replacement secret and Replacement username fields.",
  )).toBeVisible();
  expect(screen.getByLabelText("Request path")).toHaveValue("/edited");
  expect(screen.getByLabelText("Replacement secret")).toHaveValue("synthetic-replacement");
  fireEvent.click(screen.getByText("French", { exact: true }));
  expect(screen.getByText(
    "Retirez les identifiants des paramètres de connexion et des correspondances de champs. Saisissez les identifiants uniquement dans les champs en écriture seule Secret de remplacement et Nom d’utilisateur de remplacement.",
  )).toBeVisible();
  expect(screen.getByLabelText("Secret de remplacement")).toHaveValue("synthetic-replacement");
  expect(test.onDirtyChange).toHaveBeenLastCalledWith(true);
  expect(test.execute).not.toHaveBeenCalled();
});

it("rejects short replacements and Basic usernames containing a colon without losing edits, then accepts the eight-character boundary", async () => {
  const test = fixture();
  await screen.findByDisplayValue("Synthetic API");
  const secret = screen.getByLabelText("Replacement secret");
  const username = screen.getByLabelText("Replacement username");
  const save = screen.getByRole("button", { name: "Save connection revision" });
  const form = save.closest("form")!;
  expect(secret).toHaveAttribute("minlength", "8");
  expect(username).toHaveAttribute("minlength", "8");
  expect(secret).not.toBeRequired();
  expect(username).not.toBeRequired();
  fireEvent.change(secret, { target: { value: "1234567" } });
  fireEvent.submit(form);
  expect(screen.getByText(
    "Replacement secrets require at least 8 characters.",
  )).toBeVisible();
  expect(secret).toHaveValue("1234567");
  expect(test.saveManagedConnection).not.toHaveBeenCalled();
  fireEvent.change(secret, { target: { value: "12345678" } });
  for (const value of ["1234567", "user:123"]) {
    fireEvent.change(username, { target: { value } });
    fireEvent.submit(form);
    expect(screen.getAllByText(
      "Basic usernames require at least 8 characters and cannot contain a colon (:).",
    )).toHaveLength(2);
    expect(username).toHaveValue(value);
    expect(test.saveManagedConnection).not.toHaveBeenCalled();
  }
  fireEvent.change(username, { target: { value: "user1234" } });
  fireEvent.click(save);
  await screen.findByText("Connection revision saved; pending activation.");
  expect(test.saveManagedConnection.mock.calls[0]?.[3].credentials).toEqual({
    secret: "12345678", username: "user1234",
  });
  fireEvent.click(screen.getByText("French", { exact: true }));
  expect(screen.getByText(
    "Les secrets de remplacement nécessitent au moins 8 caractères.",
    { exact: false },
  )).toBeVisible();
  expect(screen.getByText(
    "Les noms d’utilisateur Basic nécessitent au moins 8 caractères et ne peuvent pas contenir de deux-points (:).",
  )).toBeVisible();
  expect(test.execute).not.toHaveBeenCalled();
});

it("explains that rejected stored credentials must be replaced while preserving unchanged write-only values", async () => {
  const test = fixture();
  test.saveManagedConnection.mockRejectedValue(new ApiError(400, "INVALID_MANAGED_CONNECTION"));
  await screen.findByDisplayValue("Synthetic API");
  fireEvent.change(screen.getByLabelText("Request path"), {
    target: { value: "/edited" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save connection revision" }));
  expect(await screen.findByText(
    "Check the connection settings, field mappings and credentials. Replace any stored credentials that do not meet the requirements.",
  )).toBeVisible();
  expect(screen.getByText(
    "Credentials are write-only and never returned. Blank fields retain supported stored credentials only; replace rejected values.",
  )).toBeVisible();
  expect(test.saveManagedConnection.mock.calls[0]?.[3]).not.toHaveProperty("credentials");
  expect(screen.getByLabelText("Request path")).toHaveValue("/edited");
  expect(test.onDirtyChange).toHaveBeenLastCalledWith(true);
  fireEvent.click(screen.getByText("French", { exact: true }));
  expect(screen.getByText(
    "Vérifiez les paramètres de connexion, les correspondances des champs et les identifiants. Remplacez les identifiants enregistrés qui ne respectent pas les exigences.",
  )).toBeVisible();
});

it.each(["paste", "drop"] as const)(
  "blocks multiline credential %s before native normalization and preserves both existing values",
  async (kind) => {
    const test = fixture();
    await screen.findByDisplayValue("Synthetic API");
    const secret = screen.getByLabelText("Replacement secret");
    const username = screen.getByLabelText("Replacement username");
    fireEvent.change(secret, { target: { value: "owned-secret" } });
    fireEvent.change(username, { target: { value: "owned-username" } });
    for (const [field, original] of [[secret, "owned-secret"], [username, "owned-username"]] as const) {
      for (const separator of ["\r", "\n", "\r\n"]) {
        const transfer = { getData: () => `pasted${separator}credential` };
        const event = kind === "paste"
          ? createEvent.paste(field, { clipboardData: transfer })
          : createEvent.drop(field, { dataTransfer: transfer });
        fireEvent(field, event);
        expect(event.defaultPrevented).toBe(true);
        expect(field).toHaveValue(original);
        expect(screen.getByText(
          "Multiline credential paste or drop blocked. These fields cannot preserve CR/LF; the existing value is unchanged.",
        )).toBeVisible();
      }
      const transfer = { getData: () => "single-line-credential" };
      const event = kind === "paste"
        ? createEvent.paste(field, { clipboardData: transfer })
        : createEvent.drop(field, { dataTransfer: transfer });
      fireEvent(field, event);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(test.saveManagedConnection).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("French", { exact: true }));
    expect(screen.getByText(
      "Collage ou dépôt d’identifiants multilignes bloqué. Ces champs ne peuvent pas conserver CR/LF ; la valeur existante reste inchangée.",
    )).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer la révision de connexion" }));
    await screen.findByText("Révision de connexion enregistrée ; en attente d’activation.");
    expect(test.saveManagedConnection.mock.calls[0]?.[3].credentials).toEqual({
      secret: "owned-secret", username: "owned-username",
    });
    expect(test.execute).not.toHaveBeenCalled();
  },
);

it.each(["none", "header", "bearer", "api_key", "basic"] as const)(
  "shows only auth-specific %s credential character guidance in English and French",
  async (authType) => {
    fixture({
      ...configured,
      configuration: { ...configured.configuration!, auth_type: authType },
    });
    await screen.findByDisplayValue("Synthetic API");
    const basic = "Basic credentials support well-formed UTF-8, including encoded CR/LF. These fields accept single-line values only; use the API for multiline credentials.";
    const header = "Use printable ASCII or tab only; other control characters and non-ASCII characters are not supported.";
    const basicHint = screen.queryByText(basic, { exact: false });
    const headerHint = screen.queryByText(header, { exact: false });
    if (authType === "basic") {
      expect(basicHint).toBeVisible();
      expect(headerHint).toBeNull();
      expect(screen.getByText(
        "Basic usernames require at least 8 characters and cannot contain a colon (:).",
      )).toBeVisible();
    } else {
      expect(basicHint).toBeNull();
      if (authType === "none") expect(headerHint).toBeNull();
      else expect(headerHint).toBeVisible();
    }
    fireEvent.click(screen.getByText("French", { exact: true }));
    const frenchBasic = screen.queryByText(
      "Les identifiants Basic acceptent l’UTF-8 valide, y compris CR/LF encodés. Ces champs acceptent uniquement les valeurs sur une seule ligne ; utilisez l’API pour les identifiants multilignes.",
      { exact: false },
    );
    const frenchHeader = screen.queryByText(
      "Utilisez uniquement des caractères ASCII imprimables ou des tabulations ; les autres caractères de contrôle et les caractères non ASCII ne sont pas pris en charge.",
      { exact: false },
    );
    if (authType === "basic") {
      expect(frenchBasic).toBeVisible();
      expect(frenchHeader).toBeNull();
    } else {
      expect(frenchBasic).toBeNull();
      if (authType === "none") expect(frenchHeader).toBeNull();
      else expect(frenchHeader).toBeVisible();
    }
  },
);

it("includes the visible field labels, mapping group and row in English and French accessible names", async () => {
  const test = fixture();
  await screen.findByDisplayValue("Synthetic API");
  fireEvent.click(screen.getByText("Advanced field mappings", { exact: true }));
  const english = within(screen.getByRole("region", { name: "Body field mappings" }));
  expect(english.getByText("Field name")).toBeVisible();
  expect(english.getByText("Mapped value")).toBeVisible();
  expect(english.getByRole("textbox", { name: "Field name — Body field mappings, row 1" }))
    .toHaveValue("invitation");
  expect(english.getByRole("textbox", { name: "Mapped value — Body field mappings, row 1" }))
    .toHaveValue("invitation_code");
  fireEvent.click(screen.getByText("French", { exact: true }));
  const french = within(screen.getByRole("region", { name: "Correspondances des champs du corps" }));
  expect(french.getByText("Nom du champ")).toBeVisible();
  expect(french.getByText("Valeur associée")).toBeVisible();
  expect(french.getByRole("textbox", { name: "Nom du champ — Correspondances des champs du corps, ligne 1" }))
    .toHaveValue("invitation");
  expect(french.getByRole("textbox", { name: "Valeur associée — Correspondances des champs du corps, ligne 1" }))
    .toHaveValue("invitation_code");
  expect(test.onDirtyChange).toHaveBeenLastCalledWith(false);
  expect(test.saveManagedConnection).not.toHaveBeenCalled();
});

it("allows only output mapping values to be empty for the root response pointer", async () => {
  const test = fixture();
  await screen.findByDisplayValue("Synthetic API");
  fireEvent.click(screen.getByText("Advanced field mappings", { exact: true }));
  const output = screen.getByLabelText("Mapped value — Output field mappings, row 1");
  const input = screen.getByLabelText("Mapped value — Body field mappings, row 1");
  expect(output).not.toBeRequired();
  expect(input).toBeRequired();
  expect(screen.getByLabelText("Field name — Output field mappings, row 1")).toBeRequired();
  fireEvent.change(output, { target: { value: "" } });
  fireEvent.change(input, { target: { value: "" } });
  const save = screen.getByRole("button", { name: "Save connection revision" });
  fireEvent.submit(save.closest("form")!);
  expect(await screen.findByText(/Field mappings require unique/)).toBeVisible();
  expect(test.saveManagedConnection).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: "invitation_code" } });
  fireEvent.click(save);
  await screen.findByText("Connection revision saved; pending activation.");
  expect(test.saveManagedConnection.mock.calls[0]?.[3].configuration)
    .toMatchObject({ output_parameters: { result: "" } });
});

it.each([32, 33])("bounds mapping rows and submission at 32 fields (loaded %s)", async (count) => {
  const test = fixture({
    ...configured,
    configuration: {
      ...configured.configuration!,
      query_parameters: Object.fromEntries(
        Array.from({ length: count }, (_, i) => [`field_${i}`, "invitation_code"]),
      ),
    },
  });
  await screen.findByDisplayValue("Synthetic API");
  fireEvent.click(screen.getByText("Advanced field mappings", { exact: true }));
  expect(screen.getByRole("button", {
    name: "Add Query field mappings field",
  })).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Request path"), {
    target: { value: "/changed" },
  });
  fireEvent.submit(screen.getByRole("button", {
    name: "Save connection revision",
  }).closest("form")!);
  if (count === 33) {
    expect(await screen.findByText(/at most 32 fields per mapping/)).toBeVisible();
    expect(test.saveManagedConnection).not.toHaveBeenCalled();
  } else {
    await screen.findByText("Connection revision saved; pending activation.");
    expect(test.saveManagedConnection).toHaveBeenCalledOnce();
  }
});
