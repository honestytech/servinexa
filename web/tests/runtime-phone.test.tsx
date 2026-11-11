import { act, fireEvent, screen, within } from "@testing-library/react";
import { useState } from "react";
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { ControlClient } from "@servinexa/api-client";
import type {
  ConnectIntegration,
  ExperienceDocument,
  SimulationResponse,
} from "@servinexa/contracts";
import {
  canonicalJson,
  parseJson,
  parseExperience,
  validatePayload,
} from "@servinexa/contracts";
import RuntimePhone from "../components/runtime-phone";
import { PhoneChrome } from "../components/phone-simulator";
import { render } from "./render";
import { TransitionEngine } from "@servinexa/runtime";

it.each(["1", "2"])(
  "reviews the submission and accepts only input 1 or 2 (%s)",
  async (choice) => {
    const source = JSON.parse(
      readFileSync("../demos/service-request.mock.json", "utf8"),
    );
    const engine = new TransitionEngine(parseExperience(source.experience), {
      capabilities: source.capabilities,
      result_key: new Uint8Array(32).fill(1),
    });
    let outcome = engine.initialize({
      execution_id: "owned-phone-confirmation-" + choice,
    });
    for (const value of ["support", "Owned request description"]) {
      outcome = engine.advance(outcome.state!, { type: "value", value });
    }
    const waiting = outcome;
    expect(waiting.state?.expected_input).toBe("confirmation");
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
    const declined = engine.advance(waiting.state!, {
      type: "confirmation",
      confirmed: false,
    });
    const client = new ControlClient("fixture-input-confirmation");
    vi.spyOn(client, "templates").mockResolvedValue({ items: [] });
    vi.spyOn(client, "simulate").mockResolvedValue(response(waiting));
    const confirm = vi.spyOn(client, "confirm").mockResolvedValue(
      response(
        engine.advance(waiting.state!, {
          type: "confirmation",
          confirmed: true,
        }),
        "ready",
      ),
    );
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
    "Save a mock response in Flow settings > Integrations.",
  );
  expect(screen.getByRole("button", { name: "Start preview" })).toBeEnabled();
});

it("configures mock responses using typed fields and blocks invalid values without JSON", async () => {
  const source = JSON.parse(
    readFileSync("../demos/service-request.mock.json", "utf8"),
  );
  const client = new ControlClient("fixture-runtime-phone");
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

it("regenerates valid Sandbox mock outputs and replaces invalid buffered text without dispatching a real API", async () => {
  const source = JSON.parse(
    readFileSync("../demos/service-request.mock.json", "utf8"),
  );
  const client = new ControlClient("fixture-runtime-phone");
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
