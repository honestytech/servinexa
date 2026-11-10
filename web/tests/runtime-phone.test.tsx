import { act, fireEvent, screen } from "@testing-library/react";
import { useState } from "react";
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { ControlClient } from "@servinexa/api-client";
import type {
  ExperienceDocument,
  SimulationResponse,
} from "@servinexa/contracts";
import RuntimePhone from "../components/runtime-phone";
import { PhoneChrome } from "../components/phone-simulator";
import { render } from "./render";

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
