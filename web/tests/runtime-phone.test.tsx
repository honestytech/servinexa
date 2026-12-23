import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useState } from "react";
import { readPublicUiFixture as readFileSync } from "../../tests/fixtures/ui-source";
import { expect, it, vi } from "vitest";
import { ControlClient } from "@servinexa/api-client";
import type {
  ConnectIntegration,
  ExperienceDocument,
  SimulationResponse,
} from "@servinexa/contracts";
import {
  canonicalJson,
  digest,
  parseJson,
  parseOutcome,
  parseExperience,
  parseExperienceDraft,
  validatePayload,
} from "@servinexa/contracts";
import RuntimePhone from "../components/runtime-phone";
import { PhoneChrome } from "../components/phone-simulator";
import { render } from "./render";
import LanguageSwitcher from "../components/language-switcher";

vi.mock("@servinexa/contracts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@servinexa/contracts")>();
  return {
    ...actual,
    parseExperience: vi.fn(actual.parseExperience),
    parseExperienceDraft: vi.fn(actual.parseExperienceDraft),
  };
});

function noSavedMocks(client: ControlClient) {
  return vi.spyOn(client, "latestMockResponse").mockResolvedValue(null);
}
function savedIntegration(
  capability: unknown,
  reference: string,
  revision = 1,
): ConnectIntegration {
  return {
    id: "b".repeat(32),
    name: "Synthetic mock",
    revision,
    mode: "mock",
    capability: canonicalJson(capability),
    response: canonicalJson({ reference }, false),
    configuration: "{}",
    approved: false,
    execution_enabled: false,
  };
}

it.each(["1", "2"])(
  "reviews the submission and accepts only input 1 or 2 (%s)",
  async (choice) => {
    const source = JSON.parse(
      readFileSync("../demos/service-request.mock.json", "utf8"),
    );
    const definition = parseExperience(source.experience);
    const inputs = {
      category: "support",
      description: "Owned request description",
    };
    const state = {
      experience_id: definition.id,
      schema_version: definition.schema_version,
      definition_digest: digest(definition),
      execution_id: "owned-phone-confirmation-" + choice,
      values: inputs,
    };
    const request = {
      invocation_id: digest({ fixture: "confirmation", choice }),
      execution_id: state.execution_id,
      definition_digest: state.definition_digest,
      node_id: "submit",
      ordinal: 0,
      capability: definition.capability_refs.submit,
      capability_digest: digest(source.capabilities[0]),
      inputs,
      input_digest: digest(inputs),
      permission: "request.submit",
      policy: source.capabilities[0].policy,
      confirmed: false,
    };
    const interaction = {
      node_id: "submit",
      message: definition.messages.submit,
      locale: definition.default_locale,
      capability: "demo.submit",
    };
    const waiting = parseOutcome({
      status: "waiting",
      state: {
        ...state,
        current_node: "submit",
        expected_input: "confirmation",
        pending: { request },
      },
      interaction: { ...interaction, type: "confirmation" },
    });
    const response = (
      outcome: unknown,
      invocation_status?: string,
    ): SimulationResponse => ({
      id: "owned-phone-session",
      mode: "mock",
      view: canonicalJson({
        revision: 3,
        outcome,
        ...(invocation_status ? { invocation_status } : {}),
      }),
    });
    const declined = parseOutcome({
      status: "completed",
      state: {
        ...state,
        current_node: "failed",
        completed: true,
        expected_input: "none",
      },
      interaction: {
        node_id: "failed",
        message: definition.messages.failed,
        locale: definition.default_locale,
        type: "end",
      },
    });
    const confirmedRequest = { ...request, confirmed: true };
    const pending = parseOutcome({
      status: "pending",
      state: {
        ...state,
        current_node: "submit",
        expected_input: "pending",
        pending: { request: confirmedRequest },
      },
      interaction: { ...interaction, type: "pending" },
      invocation: confirmedRequest,
    });
    const client = new ControlClient("fixture-input-confirmation");
    vi.spyOn(client, "templates").mockResolvedValue({ items: [] });
    vi.spyOn(client, "simulate").mockResolvedValue(response(waiting));
    const confirm = vi
      .spyOn(client, "confirm")
      .mockResolvedValue(response(pending, "ready"));
    const cancel = vi
      .spyOn(client, "input")
      .mockResolvedValue(response(declined));
    const execute = vi
      .spyOn(client, "execute")
      .mockResolvedValue(response(declined));
    render(
      <RuntimePhone
        client={client}
        appId="owned-app"
        editable
        variant="phone"
        document={{
          definition: JSON.stringify(source.experience),
          capabilities: canonicalJson(source.capabilities, false),
          canvas: { positions: {}, names: {} },
        }}
      />,
    );
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Start preview" })),
    );
    const display = within(
      screen.getByRole("region", { name: "Simulated USSD response" }),
    );
    expect(screen.getByLabelText("Submission summary")).toHaveTextContent(
      "support",
    );
    expect(screen.getByLabelText("Submission summary")).toHaveTextContent(
      "Owned request description",
    );
    expect(display.queryByRole("button")).not.toBeInTheDocument();
    fireEvent.click(display.getByText("Confirm submission"));
    expect(confirm).not.toHaveBeenCalled();
    expect(cancel).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Simulation input"), {
      target: { value: "3" },
    });
    await act(async () =>
      fireEvent.click(
        screen.getByRole("button", { name: "Continue simulation" }),
      ),
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Enter 1 to confirm or 2 to cancel.",
    );
    expect(confirm).not.toHaveBeenCalled();
    expect(cancel).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Simulation input"), {
      target: { value: choice },
    });
    await act(async () =>
      fireEvent.click(
        screen.getByRole("button", { name: "Continue simulation" }),
      ),
    );
    if (choice === "1") {
      expect(confirm).toHaveBeenCalledWith(
        "owned-app",
        "owned-phone-session",
        waiting.state!.pending!.request.input_digest,
      );
      expect(execute).toHaveBeenCalledOnce();
      expect(cancel).not.toHaveBeenCalled();
    } else {
      expect(cancel).toHaveBeenCalledWith(
        "owned-app",
        expect.objectContaining({ id: "owned-phone-session" }),
        3,
        {
          type: "confirmation",
          confirmed: false,
        },
      );
      expect(confirm).not.toHaveBeenCalled();
      expect(execute).not.toHaveBeenCalled();
    }
  },
);

it("blocks phone preview when a required API variable has not been collected", async () => {
  const source = JSON.parse(
    readFileSync("../demos/api-directed-process.mock.json", "utf8"),
  );
  source.experience.entry = "decide";
  delete source.experience.nodes.request;
  const client = new ControlClient("fixture-runtime-phone");
  vi.spyOn(client, "templates").mockResolvedValue({ items: [] });
  const simulate = vi.spyOn(client, "simulate");
  render(
    <RuntimePhone
      client={client}
      appId="owned-app"
      editable
      variant="phone"
      document={{
        definition: JSON.stringify(source.experience),
        capabilities: canonicalJson(source.capabilities, false),
        canvas: { positions: {}, names: {} },
      }}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Start preview" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Collect and map every required API input on every route",
  );
  expect(simulate).not.toHaveBeenCalled();
});

it("explains how to configure exact simulator mocks without implying the flow is invalid", async () => {
  const client = new ControlClient("fixture-runtime-phone");
  vi.spyOn(client, "templates").mockResolvedValue({ items: [] });
  vi.spyOn(client, "simulate").mockRejectedValue(
    new Error("CONFIGURE_EXACT_MOCK_CAPABILITY"),
  );
  const document: ExperienceDocument = JSON.parse(
    readFileSync("../demos/job-alert-4308.studio.json", "utf8"),
  );
  render(
    <RuntimePhone
      client={client}
      appId={"a".repeat(32)}
      document={document}
      editable
      variant="phone"
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Start preview" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Save a mock response in Connections.",
  );
  expect(screen.getByRole("button", { name: "Start preview" })).toBeEnabled();
});

it("configures mock responses using typed fields and blocks invalid values without JSON", async () => {
  const source = JSON.parse(
    readFileSync("../demos/service-request.mock.json", "utf8"),
  );
  const client = new ControlClient("fixture-runtime-phone");
  noSavedMocks(client);
  vi.spyOn(client, "templates").mockResolvedValue({ items: [] });
  const configure = vi
    .spyOn(client, "configureMock")
    .mockResolvedValue({} as ConnectIntegration);
  render(
    <RuntimePhone
      client={client}
      appId="owned-app"
      document={{
        definition: JSON.stringify(source.experience),
        capabilities: canonicalJson(source.capabilities, false),
        canvas: { positions: {}, names: {} },
      }}
      editable
      variant="settings"
    />,
  );
  await act(async () => {});
  fireEvent.click(screen.getByText("Mock response", { exact: true }));
  expect(
    screen.queryByRole("button", { name: /^Generate random mock response/ }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByLabelText("Mock responses by capability"),
  ).not.toBeInTheDocument();
  const input = screen.getByRole("textbox", {
    name: "Mock output demo.submit: reference",
  });
  fireEvent.change(input, { target: { value: "TEST-001" } });
  const save = screen.getByRole("button", {
    name: "Save mock response",
  });
  expect(save).toBeEnabled();
  fireEvent.change(input, { target: { value: "x".repeat(65) } });
  expect(save).toBeDisabled();
  fireEvent.click(screen.getByText("Response example", { exact: true }));
  fireEvent.change(screen.getByLabelText("JSON example"), {
    target: { value: '{"unexpected":"bad"}' },
  });
  fireEvent.click(screen.getByRole("button", { name: "Use example" }));
  expect(
    screen.getByText("The example must match the imported contract."),
  ).toBeVisible();
  expect(save).toBeDisabled();
  fireEvent.change(screen.getByLabelText("JSON example"), {
    target: { value: '{"reference":"TEST-001"}' },
  });
  fireEvent.click(screen.getByRole("button", { name: "Use example" }));
  expect(save).toBeEnabled();
  fireEvent.click(save);
  await act(async () => {});
  expect(configure).toHaveBeenCalledWith(
    "owned-app",
    "Mock capability",
    canonicalJson(source.capabilities[0]),
    '{"reference":"TEST-001"}',
  );
});

it("saves only the selected endpoint mock rather than every document capability", async () => {
  const source = JSON.parse(
    readFileSync("../demos/service-request.mock.json", "utf8"),
  );
  const other = JSON.parse(
    readFileSync("../demos/status-inquiry.mock.json", "utf8"),
  ).capabilities[0];
  const client = new ControlClient("fixture-scoped-mocks");
  noSavedMocks(client);
  vi.spyOn(client, "templates").mockResolvedValue({ items: [] });
  const configure = vi
    .spyOn(client, "configureMock")
    .mockResolvedValue({} as ConnectIntegration);
  render(
    <RuntimePhone
      client={client}
      appId="owned-app"
      editable
      variant="settings"
      mockCapabilities={canonicalJson(source.capabilities, false)}
      document={{
        definition: JSON.stringify(source.experience),
        capabilities: canonicalJson([...source.capabilities, other], false),
        canvas: { positions: {}, names: {} },
      }}
    />,
  );
  await act(async () => {});
  fireEvent.click(screen.getByText("Mock response", { exact: true }));
  expect(
    screen.queryByLabelText("Mock output demo.lookup: status"),
  ).not.toBeInTheDocument();
  fireEvent.change(
    screen.getByLabelText("Mock output demo.submit: reference"),
    { target: { value: "SCOPED-001" } },
  );
  fireEvent.click(screen.getByRole("button", { name: "Save mock response" }));
  await act(async () => {});
  expect(configure).toHaveBeenCalledOnce();
  expect(configure.mock.calls[0]![2]).toBe(
    canonicalJson(source.capabilities[0]),
  );
});

it.each(["managed", "http"])(
  "edits and saves a selected %s mock before any action is connected to the flow",
  async (kind) => {
    const source = JSON.parse(
      readFileSync("../demos/service-request.mock.json", "utf8"),
    );
    const capability = {
      ...source.capabilities[0],
      ...(kind === "http"
        ? {
            execution: {
              kind: "http",
              integration_revision: "owned-unconnected",
              method: "POST",
              path: "/submit",
            },
          }
        : {}),
    };
    const other = JSON.parse(
      readFileSync("../demos/status-inquiry.mock.json", "utf8"),
    ).capabilities[0];
    const client = new ControlClient("fixture-unconnected-mock");
    vi.spyOn(client, "templates").mockResolvedValue({ items: [] });
    const lookup = noSavedMocks(client).mockResolvedValue(
      savedIntegration(capability, "SAVED-UNCONNECTED"),
    );
    const configure = vi
      .spyOn(client, "configureMock")
      .mockResolvedValue({} as ConnectIntegration);
    const simulate = vi.spyOn(client, "simulate"),
      execute = vi.spyOn(client, "execute");
    const live = vi.spyOn(client, "sandboxHttpTest");
    render(
      <RuntimePhone
        client={client}
        appId="owned-app"
        editable
        variant="settings"
        mockCapabilities={canonicalJson([capability], false)}
        document={{
          definition: canonicalJson({
            ...source.experience,
            entry: "done",
            capability_refs: {},
            nodes: { done: { type: "end", message: "done" } },
          }),
          capabilities: canonicalJson([capability, other], false),
          canvas: { positions: {}, names: {} },
        }}
      />,
    );
    const field = await screen.findByDisplayValue("SAVED-UNCONNECTED");
    fireEvent.click(screen.getByText("Mock response", { exact: true }));
    expect(field).toBeVisible();
    expect(
      screen.queryByLabelText("Mock output demo.lookup: status"),
    ).not.toBeInTheDocument();
    fireEvent.change(field, { target: { value: "LOCAL-UNCONNECTED" } });
    fireEvent.click(
      screen.getByLabelText("Save mock response", { selector: "button" }),
    );
    await waitFor(() => expect(configure).toHaveBeenCalledOnce());
    expect(configure).toHaveBeenCalledWith(
      "owned-app",
      "Mock capability",
      canonicalJson(capability),
      '{"reference":"LOCAL-UNCONNECTED"}',
    );
    expect(lookup).toHaveBeenCalledOnce();
    expect(lookup).toHaveBeenCalledWith(
      "owned-app",
      digest(capability),
      expect.any(AbortSignal),
    );
    expect(simulate).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
    expect(live).not.toHaveBeenCalled();
  },
);

it("keeps unapplied JSON examples dirty and blocks saving until they are applied or discarded", async () => {
  const source = JSON.parse(
    readFileSync("../demos/service-request.mock.json", "utf8"),
  );
  const client = new ControlClient("fixture-pending-example");
  vi.spyOn(client, "templates").mockResolvedValue({ items: [] });
  noSavedMocks(client).mockResolvedValue(
    savedIntegration(source.capabilities[0], "SAVED-BASELINE"),
  );
  const configure = vi
    .spyOn(client, "configureMock")
    .mockResolvedValue({} as ConnectIntegration);
  const simulate = vi.spyOn(client, "simulate"),
    execute = vi.spyOn(client, "execute");
  const dirty = vi.fn();
  render(
    <>
      <LanguageSwitcher />
      <RuntimePhone
        client={client}
        appId="owned-app"
        editable
        variant="settings"
        onDirtyChange={dirty}
        document={{
          definition: canonicalJson(source.experience),
          capabilities: canonicalJson(source.capabilities, false),
          canvas: { positions: {}, names: {} },
        }}
      />
    </>,
  );
  const field = await screen.findByDisplayValue("SAVED-BASELINE");
  fireEvent.click(screen.getByText("Mock response", { exact: true }));
  fireEvent.click(screen.getByText("Response example", { exact: true }));
  const example = screen.getByLabelText("JSON example");
  const save = screen.getByLabelText("Save mock response", {
    selector: "button",
  });
  expect(save).toBeEnabled();
  fireEvent.change(example, { target: { value: " " } });
  expect(save).toBeDisabled();
  expect(dirty).toHaveBeenLastCalledWith(true);
  fireEvent.click(save);
  expect(configure).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText("Clear", { selector: "button" }));
  expect(save).toBeEnabled();
  fireEvent.change(example, {
    target: { value: '{"reference":"EXAMPLE-APPLIED"}' },
  });
  expect(save).toBeDisabled();
  expect(field).toHaveValue("SAVED-BASELINE");
  expect(
    screen.getByText("Use or clear the JSON example before continuing."),
  ).toBeVisible();
  fireEvent.click(
    screen.getByLabelText("Français — Passer l’interface en français"),
  );
  expect(
    screen.getByText("Utilisez ou effacez l’exemple JSON avant de continuer."),
  ).toBeVisible();
  expect(
    screen.getByLabelText("Enregistrer la réponse simulée", {
      selector: "button",
    }),
  ).toBeDisabled();
  expect(dirty).toHaveBeenLastCalledWith(true);
  fireEvent.click(
    screen.getByLabelText("Utiliser l’exemple", { selector: "button" }),
  );
  expect(screen.getByDisplayValue("EXAMPLE-APPLIED")).toBeVisible();
  fireEvent.click(
    screen.getByLabelText("English — Switch interface to English"),
  );
  expect(save).toBeEnabled();
  fireEvent.click(save);
  await waitFor(() => expect(dirty).toHaveBeenLastCalledWith(false));
  expect(configure).toHaveBeenCalledExactlyOnceWith(
    "owned-app",
    "Mock capability",
    canonicalJson(source.capabilities[0]),
    '{"reference":"EXAMPLE-APPLIED"}',
  );
  fireEvent.change(example, {
    target: { value: '{"reference":"NEVER-APPLIED"}' },
  });
  expect(save).toBeDisabled();
  expect(dirty).toHaveBeenLastCalledWith(true);
  fireEvent.click(
    screen.getByLabelText("Discard mock changes", { selector: "button" }),
  );
  expect(
    screen.getByLabelText("Mock output demo.submit: reference"),
  ).toHaveValue("EXAMPLE-APPLIED");
  expect(screen.getByLabelText("JSON example")).toHaveValue("");
  expect(save).toBeEnabled();
  expect(dirty).toHaveBeenLastCalledWith(false);
  expect(configure).toHaveBeenCalledOnce();
  expect(simulate).not.toHaveBeenCalled();
  expect(execute).not.toHaveBeenCalled();
});

it("parses the flow only when its definition or phone variant changes, not while editing mocks or moving the canvas", async () => {
  const source = JSON.parse(
    readFileSync("../demos/service-request.mock.json", "utf8"),
  );
  const client = new ControlClient("fixture-memoized-phone");
  vi.spyOn(client, "templates").mockResolvedValue({ items: [] });
  noSavedMocks(client);
  const document: ExperienceDocument = {
    definition: canonicalJson(source.experience),
    capabilities: canonicalJson(source.capabilities, false),
    canvas: { positions: {}, names: {} },
  };
  const props = { client, appId: "owned-app", editable: true };
  const view = render(
    <RuntimePhone {...props} variant="settings" document={document} />,
  );
  const field = screen.getByLabelText("Mock output demo.submit: reference");
  await waitFor(() => expect(field).toBeEnabled());
  expect(parseExperienceDraft).toHaveBeenCalledOnce();
  fireEvent.change(field, { target: { value: "LOCAL-TYPING" } });
  expect(parseExperienceDraft).toHaveBeenCalledOnce();
  view.rerender(
    <RuntimePhone
      {...props}
      variant="settings"
      document={{
        ...document,
        canvas: { positions: { category: { x: 10, y: 20 } }, names: {} },
      }}
    />,
  );
  expect(parseExperienceDraft).toHaveBeenCalledOnce();
  const renamed = {
    ...document,
    definition: canonicalJson({
      ...source.experience,
      name: "Working definition rename",
    }),
  };
  view.rerender(
    <RuntimePhone {...props} variant="settings" document={renamed} />,
  );
  expect(parseExperienceDraft).toHaveBeenCalledTimes(2);
  expect(field).toHaveValue("LOCAL-TYPING");
  view.rerender(<RuntimePhone {...props} variant="phone" document={renamed} />);
  expect(parseExperience).toHaveBeenCalledOnce();
  view.rerender(
    <RuntimePhone {...props} variant="phone" document={{ ...renamed }} />,
  );
  expect(parseExperience).toHaveBeenCalledOnce();
  view.rerender(
    <RuntimePhone {...props} variant="settings" document={renamed} />,
  );
  await waitFor(() =>
    expect(
      screen.getByLabelText("Mock output demo.submit: reference"),
    ).toBeEnabled(),
  );
  expect(parseExperienceDraft).toHaveBeenCalledTimes(3);
});

it("regenerates valid Sandbox mock outputs and replaces invalid buffered text without dispatching a real API", async () => {
  const source = JSON.parse(
    readFileSync("../demos/service-request.mock.json", "utf8"),
  );
  const client = new ControlClient("fixture-runtime-phone");
  noSavedMocks(client);
  vi.spyOn(client, "templates").mockResolvedValue({ items: [] });
  const configure = vi
    .spyOn(client, "configureMock")
    .mockResolvedValue({} as ConnectIntegration);
  const live = vi.spyOn(client, "sandboxHttpTest");
  render(
    <RuntimePhone
      client={client}
      appId="owned-app"
      editable
      variant="settings"
      allowRandomMocks
      document={{
        definition: JSON.stringify(source.experience),
        capabilities: canonicalJson(source.capabilities, false),
        canvas: { positions: {}, names: {} },
      }}
    />,
  );
  await act(async () => {});
  fireEvent.click(screen.getByText("Mock response", { exact: true }));
  fireEvent.change(
    screen.getByLabelText("Mock output demo.submit: reference"),
    { target: { value: "x".repeat(65) } },
  );
  const save = screen.getByRole("button", {
    name: "Save mock response",
  });
  expect(save).toBeDisabled();
  fireEvent.click(
    screen.getByRole("button", {
      name: "Generate random mock response for demo.submit",
    }),
  );
  expect(save).toBeEnabled();
  fireEvent.click(save);
  await act(async () => {});
  expect(configure).toHaveBeenCalledOnce();
  const response = parseJson(configure.mock.calls[0]![3]);
  expect(() =>
    validatePayload(
      source.capabilities[0].outputs,
      response as Record<string, never>,
    ),
  ).not.toThrow();
  expect(live).not.toHaveBeenCalled();
});

it("shows the computer's local clock and updates when the minute changes", () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date(2026, 10, 9, 15, 27));
    const formatter = new Intl.DateTimeFormat(undefined, {
      hour: "2-digit",
      minute: "2-digit",
    });
    const view = render(
      <PhoneChrome>
        <div>Phone content</div>
      </PhoneChrome>,
    );
    expect(screen.getByLabelText("Computer local time")).toHaveTextContent(
      formatter.format(new Date()),
    );
    expect(
      screen.queryByText("Phone", { exact: true }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("Local preview", { exact: true }),
    ).not.toBeInTheDocument();
    act(() => vi.advanceTimersByTime(120_000));
    expect(screen.getByLabelText("Computer local time")).toHaveTextContent(
      formatter.format(new Date()),
    );
    view.unmount();
  } finally {
    vi.useRealTimers();
  }
});

it("does not restore an old Runtime session after the working experience changes", async () => {
  const client = new ControlClient("fixture-runtime-phone");
  noSavedMocks(client);
  vi.spyOn(client, "templates").mockResolvedValue({ items: [] });
  let finish!: (value: SimulationResponse) => void;
  vi.spyOn(client, "simulate").mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const initial: ExperienceDocument = JSON.parse(
    readFileSync("../demos/job-alert-4308.studio.json", "utf8"),
  );
  function Workspace() {
    const [document, setDocument] = useState(initial);
    return (
      <>
        <button
          onClick={() =>
            setDocument({
              ...document,
              definition: document.definition.replace(
                "Bienvenue sur JobAlert",
                "Bienvenue dans le nouveau menu",
              ),
            })
          }
        >
          Change experience
        </button>
        <RuntimePhone
          client={client}
          appId={"a".repeat(32)}
          document={document}
          editable
        />
      </>
    );
  }
  render(<Workspace />);
  fireEvent.click(screen.getByRole("button", { name: "Start preview" }));
  fireEvent.click(screen.getByRole("button", { name: "Change experience" }));
  await act(async () =>
    finish({
      id: "synthetic-old-session",
      mode: "mock",
      view: JSON.stringify({
        revision: 1,
        outcome: {
          status: "error",
          error: {
            category: "validation",
            code: "invalid_input",
            message: "Synthetic previous response",
          },
        },
      }),
    }),
  );
  expect(screen.getByRole("button", { name: "Start preview" })).toBeEnabled();
  expect(
    screen.getByRole("textbox", { name: "Simulation input" }),
  ).toBeEnabled();
});

it("allows dialling before a mock call and cancels pending calls without restoring stale responses", async () => {
  const client = new ControlClient("fixture-runtime-phone");
  noSavedMocks(client);
  vi.spyOn(client, "templates").mockResolvedValue({ items: [] });
  let finish!: (value: SimulationResponse) => void;
  const simulate = vi.spyOn(client, "simulate").mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const document: ExperienceDocument = JSON.parse(
    readFileSync("../demos/job-alert-4308.studio.json", "utf8"),
  );
  render(
    <RuntimePhone
      client={client}
      appId={"a".repeat(32)}
      document={document}
      editable
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "2 ABC" }));
  expect(screen.getByLabelText("Simulation input")).toHaveValue("2");
  expect(simulate).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Start preview" }));
  fireEvent.click(screen.getByRole("button", { name: "Cancel preview" }));
  fireEvent.click(screen.getByRole("button", { name: "3 DEF" }));
  await act(async () =>
    finish({
      id: "synthetic-cancelled-session",
      mode: "mock",
      view: JSON.stringify({
        revision: 1,
        outcome: {
          status: "error",
          error: {
            category: "validation",
            code: "invalid_input",
            message: "Cancelled call must stay hidden",
          },
        },
      }),
    }),
  );
  expect(screen.getByRole("button", { name: "Start preview" })).toBeEnabled();
  expect(screen.getByLabelText("Simulation input")).toHaveValue("3");
  expect(screen.queryByText("Cancelled call must stay hidden")).toBeNull();
});

it("keeps an in-flight phone preview when only the canvas layout changes", async () => {
  const client = new ControlClient("fixture-runtime-phone");
  noSavedMocks(client);
  vi.spyOn(client, "templates").mockResolvedValue({ items: [] });
  let finish!: (value: SimulationResponse) => void;
  const simulate = vi.spyOn(client, "simulate").mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const initial: ExperienceDocument = JSON.parse(
    readFileSync("../demos/job-alert-4308.studio.json", "utf8"),
  );
  function Workspace() {
    const [document, setDocument] = useState(initial);
    return (
      <>
        <button
          onClick={() =>
            setDocument({
              ...document,
              canvas: { ...document.canvas, names: {} },
            })
          }
        >
          Move canvas
        </button>
        <RuntimePhone
          client={client}
          appId={"a".repeat(32)}
          document={document}
          editable
        />
      </>
    );
  }
  render(<Workspace />);
  fireEvent.click(screen.getByRole("button", { name: "Start preview" }));
  fireEvent.click(screen.getByRole("button", { name: "Move canvas" }));
  await act(async () =>
    finish({
      id: "synthetic-current-session",
      mode: "mock",
      view: JSON.stringify({
        revision: 1,
        outcome: {
          status: "error",
          error: {
            category: "validation",
            code: "invalid_input",
            message: "Synthetic current response",
          },
        },
      }),
    }),
  );
  expect(screen.getByText("Synthetic current response")).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Start preview" }),
  ).not.toBeInTheDocument();
  expect(simulate).toHaveBeenCalledTimes(1);
});

it.each(["managed", "http"])(
  "loads the latest exact saved %s mock, not a template or another contract, and preserves local edits across rerenders and language changes",
  async (kind) => {
    const source = JSON.parse(
      readFileSync("../demos/service-request.mock.json", "utf8"),
    );
    const capability = {
      ...source.capabilities[0],
      ...(kind === "http"
        ? {
            execution: {
              kind: "http",
              integration_revision: "owned-mock",
              method: "POST",
              path: "/submit",
            },
          }
        : {}),
    };
    const document: ExperienceDocument = {
      definition: canonicalJson(source.experience),
      capabilities: canonicalJson([capability], false),
      canvas: { positions: {}, names: {} },
    };
    const client = new ControlClient("fixture-saved-mocks");
    const templates = vi.spyOn(client, "templates").mockResolvedValue({
      items: [
        {
          ...document,
          name: "Synthetic template",
          responses: { "demo.submit:1.0": '{"reference":"TEMPLATE-001"}' },
        },
      ],
    });
    const request = noSavedMocks(client).mockResolvedValue(
      savedIntegration(capability, "SAVED-012", 12),
    );
    const configure = vi
      .spyOn(client, "configureMock")
      .mockResolvedValue({} as ConnectIntegration);
    const simulate = vi.spyOn(client, "simulate"),
      execute = vi.spyOn(client, "execute");
    const dirty = vi.fn(),
      activity = vi.fn();
    const props = {
      client,
      appId: "owned-app",
      editable: true,
      variant: "settings" as const,
      onDirtyChange: dirty,
      onActivityChange: activity,
    };
    const view = render(
      <>
        <LanguageSwitcher />
        <RuntimePhone {...props} document={document} />
      </>,
    );
    const field = await screen.findByDisplayValue("SAVED-012");
    fireEvent.click(screen.getByText("Mock response", { exact: true }));
    expect(field).toBeVisible();
    expect(dirty).toHaveBeenLastCalledWith(false);
    expect(activity).not.toHaveBeenCalledWith(true);
    expect(request).toHaveBeenCalledWith(
      "owned-app",
      digest(capability),
      expect.any(AbortSignal),
    );
    fireEvent.change(field, { target: { value: "LOCAL-EDIT" } });
    expect(dirty).toHaveBeenLastCalledWith(true);
    view.rerender(
      <>
        <LanguageSwitcher />
        <RuntimePhone
          {...props}
          document={{
            ...document,
            definition: canonicalJson({
              ...source.experience,
              name: "Working definition rename",
            }),
          }}
        />
      </>,
    );
    fireEvent.click(
      screen.getByLabelText("Français — Passer l’interface en français"),
    );
    expect(screen.getByDisplayValue("LOCAL-EDIT")).toBeVisible();
    expect(dirty).toHaveBeenLastCalledWith(true);
    expect(templates).toHaveBeenCalledOnce();
    expect(request).toHaveBeenCalledOnce();
    expect(configure).not.toHaveBeenCalled();
    expect(simulate).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByLabelText("English — Switch interface to English"),
    );
    fireEvent.click(
      screen.getByLabelText("Save mock response", { selector: "button" }),
    );
    await waitFor(() => expect(dirty).toHaveBeenLastCalledWith(false));
    expect(configure).toHaveBeenCalledWith(
      "owned-app",
      "Mock capability",
      canonicalJson(capability),
      '{"reference":"LOCAL-EDIT"}',
    );
    expect(simulate).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  },
);

it("fails closed on mock loading errors, retries, and preserves edits and the saved baseline after a failed explicit save", async () => {
  const source = JSON.parse(
    readFileSync("../demos/service-request.mock.json", "utf8"),
  );
  const client = new ControlClient("fixture-failed-mocks");
  vi.spyOn(client, "templates").mockResolvedValue({
    items: [
      {
        name: "Synthetic template",
        definition: canonicalJson(source.experience),
        capabilities: canonicalJson(source.capabilities, false),
        canvas: { positions: {}, names: {} },
        responses: { "demo.submit:1.0": '{"reference":"STALE-TEMPLATE"}' },
      },
    ],
  });
  const request = noSavedMocks(client)
    .mockRejectedValueOnce(new Error("Fixture load failed"))
    .mockResolvedValue(
      savedIntegration(source.capabilities[0], "CURRENT-SAVED"),
    );
  const configure = vi
    .spyOn(client, "configureMock")
    .mockRejectedValueOnce(new Error("Fixture mock save failed"));
  const dirty = vi.fn();
  render(
    <RuntimePhone
      client={client}
      appId="owned-app"
      editable
      variant="settings"
      onDirtyChange={dirty}
      document={{
        definition: canonicalJson(source.experience),
        capabilities: canonicalJson(source.capabilities, false),
        canvas: { positions: {}, names: {} },
      }}
    />,
  );
  fireEvent.click(screen.getByText("Mock response", { exact: true }));
  const field = screen.getByLabelText("Mock output demo.submit: reference");
  const save = screen.getByLabelText("Save mock response", {
    selector: "button",
  });
  expect(field).toBeDisabled();
  expect(save).toBeDisabled();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Saved mock responses could not be loaded.",
  );
  expect(field).toBeDisabled();
  expect(save).toBeDisabled();
  expect(screen.queryByDisplayValue("STALE-TEMPLATE")).toBeNull();
  fireEvent.click(
    screen.getByLabelText("Retry loading mock responses", {
      selector: "button",
    }),
  );
  await screen.findByDisplayValue("CURRENT-SAVED");
  expect(field).toBeEnabled();
  expect(request).toHaveBeenCalledTimes(2);
  expect(configure).not.toHaveBeenCalled();
  fireEvent.change(field, { target: { value: "UNSAVED-AFTER-FAILURE" } });
  fireEvent.click(save);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Fixture mock save failed",
  );
  expect(field).toHaveValue("UNSAVED-AFTER-FAILURE");
  expect(dirty).toHaveBeenLastCalledWith(true);
  fireEvent.click(
    screen.getByLabelText("Discard mock changes", { selector: "button" }),
  );
  expect(screen.getByDisplayValue("CURRENT-SAVED")).toBeInTheDocument();
  expect(dirty).toHaveBeenLastCalledWith(false);
  expect(configure).toHaveBeenCalledOnce();
});

it("loads an exact saved mock without scanning unrelated integration history", async () => {
  const source = JSON.parse(
    readFileSync("../demos/service-request.mock.json", "utf8"),
  );
  const client = new ControlClient("fixture-bounded-mocks");
  vi.spyOn(client, "templates").mockResolvedValue({ items: [] });
  const request = vi
    .spyOn(client, "request")
    .mockRejectedValue(
      new Error("Unrelated integration history must not be scanned"),
    );
  const latest = noSavedMocks(client).mockResolvedValue(
    savedIntegration(source.capabilities[0], "EXACT-LATEST"),
  );
  render(
    <RuntimePhone
      client={client}
      appId="owned-app"
      editable
      variant="settings"
      document={{
        definition: canonicalJson(source.experience),
        capabilities: canonicalJson(source.capabilities, false),
        canvas: { positions: {}, names: {} },
      }}
    />,
  );
  await screen.findByDisplayValue("EXACT-LATEST");
  expect(latest).toHaveBeenCalledWith(
    "owned-app",
    digest(source.capabilities[0]),
    expect.any(AbortSignal),
  );
  expect(latest).toHaveBeenCalledOnce();
  expect(request).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Mock response", { exact: true }));
  expect(
    screen.getByLabelText("Save mock response", { selector: "button" }),
  ).toBeEnabled();
});

it("aborts old mock reads and ignores their late results after a confirmed app replacement", async () => {
  const source = JSON.parse(
    readFileSync("../demos/service-request.mock.json", "utf8"),
  );
  const document: ExperienceDocument = {
    definition: canonicalJson(source.experience),
    capabilities: canonicalJson(source.capabilities, false),
    canvas: { positions: {}, names: {} },
  };
  const client = new ControlClient("fixture-stale-mocks");
  vi.spyOn(client, "templates").mockResolvedValue({ items: [] });
  let finish!: (value: ConnectIntegration | null) => void;
  const response = (reference: string) =>
    savedIntegration(source.capabilities[0], reference);
  const request = vi
    .spyOn(client, "latestMockResponse")
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValueOnce(response("NEW-APP"));
  const view = render(
    <RuntimePhone
      client={client}
      appId="old-app"
      editable
      variant="settings"
      document={document}
    />,
  );
  view.rerender(
    <RuntimePhone
      client={client}
      appId="new-app"
      editable
      variant="settings"
      document={document}
    />,
  );
  await screen.findByDisplayValue("NEW-APP");
  expect(request.mock.calls[0]![2]?.aborted).toBe(true);
  await act(async () => finish(response("OLD-APP")));
  expect(screen.getByDisplayValue("NEW-APP")).toBeInTheDocument();
  expect(screen.queryByDisplayValue("OLD-APP")).toBeNull();
});

it.each(["success", "failure"] as const)(
  "settles mock write %s against its exact contract after unrelated flow and capability edits",
  async (result) => {
    const source = JSON.parse(
      readFileSync("../demos/service-request.mock.json", "utf8"),
    );
    const capabilities = canonicalJson(source.capabilities, false);
    const document: ExperienceDocument = {
      definition: canonicalJson(source.experience),
      capabilities,
      canvas: { positions: {}, names: {} },
    };
    const client = new ControlClient("fixture-mock-write-generation");
    vi.spyOn(client, "templates").mockResolvedValue({ items: [] });
    noSavedMocks(client).mockResolvedValue(
      savedIntegration(source.capabilities[0], "SAVED-BASE"),
    );
    let finish!: (value: ConnectIntegration) => void,
      fail!: (error: Error) => void;
    const configure = vi.spyOn(client, "configureMock").mockImplementation(
      () =>
        new Promise((resolve, reject) => {
          finish = resolve;
          fail = reject;
        }),
    );
    const dirty = vi.fn(),
      activity = vi.fn();
    const props = {
      client,
      appId: "owned-app",
      editable: true,
      variant: "settings" as const,
      mockCapabilities: capabilities,
      onDirtyChange: dirty,
      onActivityChange: activity,
    };
    const view = render(<RuntimePhone {...props} document={document} />);
    const field = await screen.findByDisplayValue("SAVED-BASE");
    fireEvent.click(screen.getByText("Mock response", { exact: true }));
    fireEvent.change(field, { target: { value: "IN-FLIGHT" } });
    fireEvent.click(
      screen.getByLabelText("Save mock response", { selector: "button" }),
    );
    expect(configure).toHaveBeenCalledOnce();
    expect(activity).toHaveBeenLastCalledWith(true);
    const next = structuredClone(source.experience);
    next.messages[next.nodes[next.entry].message] = "A locally edited prompt";
    view.rerender(
      <RuntimePhone
        {...props}
        document={{
          ...document,
          definition: canonicalJson(next),
          capabilities: canonicalJson(
            [
              ...source.capabilities,
              { ...source.capabilities[0], id: "owned.unrelated" },
            ],
            false,
          ),
        }}
      />,
    );
    expect(field).toBeDisabled();
    expect(
      screen.getByLabelText("Discard mock changes", { selector: "button" }),
    ).toBeDisabled();
    expect(activity).toHaveBeenLastCalledWith(true);
    if (result === "success") {
      await act(async () => finish({} as ConnectIntegration));
      expect(dirty).toHaveBeenLastCalledWith(false);
      fireEvent.change(field, { target: { value: "SECOND-DRAFT" } });
    } else {
      await act(async () =>
        fail(new Error("Fixture pending mock save failed")),
      );
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Fixture pending mock save failed",
      );
      expect(dirty).toHaveBeenLastCalledWith(true);
      expect(field).toHaveValue("IN-FLIGHT");
    }
    expect(activity).toHaveBeenLastCalledWith(false);
    expect(field).toBeEnabled();
    fireEvent.click(
      screen.getByLabelText("Discard mock changes", { selector: "button" }),
    );
    expect(
      screen.getByDisplayValue(
        result === "success" ? "IN-FLIGHT" : "SAVED-BASE",
      ),
    ).toBeInTheDocument();
    expect(dirty).toHaveBeenLastCalledWith(false);
    expect(configure).toHaveBeenCalledOnce();
  },
);

it("does not let an old app's mock write settle or unlock a new app's pending write", async () => {
  const source = JSON.parse(
    readFileSync("../demos/service-request.mock.json", "utf8"),
  );
  const document: ExperienceDocument = {
    definition: canonicalJson(source.experience),
    capabilities: canonicalJson(source.capabilities, false),
    canvas: { positions: {}, names: {} },
  };
  const client = new ControlClient("fixture-cross-app-mock-write");
  vi.spyOn(client, "templates").mockResolvedValue({ items: [] });
  noSavedMocks(client);
  const completions: ((value: ConnectIntegration) => void)[] = [];
  vi.spyOn(client, "configureMock").mockImplementation(
    () => new Promise((resolve) => completions.push(resolve)),
  );
  const activity = vi.fn(),
    dirty = vi.fn();
  const props = {
    client,
    document,
    editable: true,
    variant: "settings" as const,
    onDirtyChange: dirty,
    onActivityChange: activity,
  };
  const view = render(<RuntimePhone {...props} appId="old-app" />);
  await act(async () => {});
  fireEvent.click(screen.getByText("Mock response", { exact: true }));
  fireEvent.change(
    screen.getByLabelText("Mock output demo.submit: reference"),
    { target: { value: "OLD-WRITE" } },
  );
  fireEvent.click(
    screen.getByLabelText("Save mock response", { selector: "button" }),
  );
  view.rerender(<RuntimePhone {...props} appId="new-app" />);
  await act(async () => {});
  const field = screen.getByLabelText("Mock output demo.submit: reference");
  fireEvent.change(field, { target: { value: "NEW-WRITE" } });
  fireEvent.click(
    screen.getByLabelText("Save mock response", { selector: "button" }),
  );
  expect(completions).toHaveLength(2);
  await act(async () => completions[0]!({} as ConnectIntegration));
  expect(activity).toHaveBeenLastCalledWith(true);
  expect(dirty).toHaveBeenLastCalledWith(true);
  expect(field).toBeDisabled();
  await act(async () => completions[1]!({} as ConnectIntegration));
  expect(activity).toHaveBeenLastCalledWith(false);
  expect(dirty).toHaveBeenLastCalledWith(false);
  expect(field).toHaveValue("NEW-WRITE");
});
