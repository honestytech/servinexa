import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApiError, type ControlClient } from "@servinexa/api-client";
import type {
  ExperienceDocument,
  OperationRunRequest,
  OperationRunView,
} from "@servinexa/contracts";
import OperationTests from "../components/operation-tests";
import { render } from "./render";

const document: ExperienceDocument = {
  definition: "{}",
  capabilities: JSON.stringify([{ execution: { kind: "generic_operation" } }]),
  canvas: { positions: {}, names: {} },
};
const executeLabel = "Authorize and execute this real API call";
function view(
  type: string,
  revision = 1,
  extra: Partial<OperationRunView> = {},
): OperationRunView {
  return {
    mode: "registered_operations",
    run_id: "a".repeat(32),
    revision,
    status: "waiting",
    interaction: { type, node_id: "node", message: `Authored ${type}` },
    ...extra,
  };
}
function pending(status: string) {
  return {
    invocation_id: "private-invocation",
    input_digest: "b".repeat(64),
    capability_id: "registered.operation",
    status,
  };
}
function clientWith(
  operationRun = vi.fn<
    (
      app: string,
      run: string,
      source: OperationRunRequest,
    ) => Promise<OperationRunView>
  >(),
) {
  const operationPolicy = vi.fn(async () => ({
    enabled: true,
    verified_channel_admission_required: true as const,
    automatic_execution: false as const,
    read_only: false,
  }));
  return {
    operationRun,
    operationPolicy,
    client: { operationPolicy, operationRun } as unknown as ControlClient,
  };
}
async function start() {
  const button = screen.getByRole("button", { name: "Start workflow test" });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("registered operation tests", () => {
  it.each(["awaiting_confirmation", "ready"])(
    "explains read-only policy and blocks %s writes without blocking cancellation or inspection",
    async (status) => {
      const api = clientWith();
      api.operationPolicy.mockResolvedValue({
        enabled: true,
        verified_channel_admission_required: true,
        automatic_execution: false,
        read_only: true,
      });
      api.operationRun.mockResolvedValue(
        view(status === "ready" ? "pending" : "confirmation", 1, {
          pending: { ...pending(status), execution_allowed: false },
        }),
      );
      render(
        <OperationTests
          client={api.client}
          appId="app"
          document={document}
          editable
        />,
      );
      await start();
      await screen.findByText(/This operation is disabled by the read-only/);
      expect(screen.getByText(/Read-only connection\./)).toBeInTheDocument();
      const prohibited = screen.getByRole("button", {
        name: status === "ready" ? executeLabel : "Confirm this operation",
      });
      expect(prohibited).toBeDisabled();
      fireEvent.click(prohibited);
      expect(api.operationRun).toHaveBeenCalledTimes(1);
      expect(
        screen.getByRole("button", {
          name: "Check workflow without executing an API call",
        }),
      ).toBeEnabled();
      if (status !== "ready") {
        fireEvent.click(
          screen.getByRole("button", { name: "Cancel this operation" }),
        );
        await waitFor(() => expect(api.operationRun).toHaveBeenCalledTimes(2));
        expect(api.operationRun.mock.calls[1]![2]).toMatchObject({
          operation: "input",
          event: JSON.stringify({ type: "confirmation", confirmed: false }),
        });
      }
    },
  );
  it("only starts explicitly, maps numbered input to exact choice IDs, and authorizes every API call including reads separately", async () => {
    const api = clientWith();
    api.operationRun
      .mockResolvedValueOnce(
        view("menu", 1, {
          interaction: {
            type: "menu",
            node_id: "menu",
            message: "Authored choices",
            choices: [
              { id: "blocked", label: "Not available", enabled: false },
              { id: "rentals.discovery", label: "My rentals", enabled: true },
            ],
          },
        }),
      )
      .mockResolvedValueOnce(view("pending", 2, { pending: pending("ready") }))
      .mockResolvedValueOnce(view("pending", 3, { pending: pending("ready") }))
      .mockResolvedValueOnce(view("pending", 3, { pending: pending("ready") }))
      .mockResolvedValueOnce(view("end", 4));
    render(
      <OperationTests
        client={api.client}
        appId="app"
        document={document}
        editable
      />,
    );
    await waitFor(() =>
      expect(api.operationPolicy).toHaveBeenCalledWith("app"),
    );
    expect(api.operationRun).not.toHaveBeenCalled();
    await start();
    await screen.findByText("Authored choices");
    const run = api.operationRun.mock.calls[0]![1];
    expect(run).toMatch(/^[a-f0-9]{32}$/);
    expect(api.operationRun.mock.calls[0]![2]).toEqual({
      operation: "create",
      document,
    });
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    const input = screen.getByLabelText("Choice number");
    const next = screen.getByRole("button", { name: "Continue workflow" });
    fireEvent.change(input, { target: { value: "1" } });
    expect(next).toBeDisabled();
    fireEvent.change(input, { target: { value: "2" } });
    fireEvent.click(next);
    const execute = await screen.findByRole("button", { name: executeLabel });
    expect(api.operationRun).toHaveBeenCalledTimes(2);
    expect(api.operationRun.mock.calls[1]).toEqual([
      "app",
      run,
      {
        document,
        operation: "input",
        revision: 1,
        turn_id: expect.stringMatching(/^[a-f0-9]{32}$/),
        event: JSON.stringify({
          type: "selection",
          choice_id: "rentals.discovery",
        }),
      },
    ]);
    fireEvent.click(execute);
    await waitFor(() =>
      expect(api.operationRun).toHaveBeenCalledWith("app", run, {
        document,
        operation: "execute",
        revision: 2,
        confirmed: true,
      }),
    );
    await waitFor(() => expect(execute).toBeEnabled());
    expect(api.operationRun).toHaveBeenCalledTimes(3);
    fireEvent.click(
      screen.getByRole("button", {
        name: "Check workflow without executing an API call",
      }),
    );
    await waitFor(() => expect(api.operationRun).toHaveBeenCalledTimes(4));
    expect(api.operationRun.mock.calls[3]![2]).toEqual({
      document,
      operation: "get",
    });
    await waitFor(() => expect(execute).toBeEnabled());
    fireEvent.click(execute);
    await screen.findByText("Authored end");
    expect(api.operationRun.mock.calls[4]![2]).toEqual({
      document,
      operation: "execute",
      revision: 3,
      confirmed: true,
    });
    expect(screen.queryByText("private-invocation")).not.toBeInTheDocument();
    expect(screen.queryByText("registered.operation")).not.toBeInTheDocument();
  });

  it.each(["confirm", "cancel"] as const)(
    "keeps %s distinct from API execution",
    async (action) => {
      const api = clientWith();
      api.operationRun
        .mockResolvedValueOnce(
          view("confirmation", 7, {
            pending: pending("awaiting_confirmation"),
          }),
        )
        .mockResolvedValueOnce(
          action === "confirm"
            ? view("pending", 8, { pending: pending("ready") })
            : view("end", 8),
        );
      render(
        <OperationTests
          client={api.client}
          appId="app"
          document={document}
          editable
        />,
      );
      await start();
      fireEvent.click(
        await screen.findByRole("button", {
          name:
            action === "confirm"
              ? "Confirm this operation"
              : "Cancel this operation",
        }),
      );
      await waitFor(() => expect(api.operationRun).toHaveBeenCalledTimes(2));
      expect(api.operationRun.mock.calls[1]![2]).toEqual(
        action === "confirm"
          ? {
              document,
              operation: "confirm",
              revision: 7,
              input_digest: "b".repeat(64),
              confirmed: true,
            }
          : {
              document,
              operation: "input",
              revision: 7,
              turn_id: expect.stringMatching(/^[a-f0-9]{32}$/),
              event: JSON.stringify({ type: "confirmation", confirmed: false }),
            },
      );
      expect(
        api.operationRun.mock.calls.some(
          ([, , s]) => s.operation === "execute",
        ),
      ).toBe(false);
    },
  );

  it("masks sensitive collection, submits only on click and clears the value", async () => {
    const api = clientWith();
    const collecting = view("collect", 2, {
      interaction: {
        type: "collect",
        node_id: "secret",
        message: "Authored secret prompt",
        sensitive: true,
        input_type: "string",
      },
    });
    api.operationRun
      .mockResolvedValueOnce(collecting)
      .mockResolvedValueOnce({ ...collecting, revision: 3 });
    render(
      <OperationTests
        client={api.client}
        appId="app"
        document={document}
        editable
      />,
    );
    await start();
    const input = await screen.findByLabelText("Workflow input");
    expect(input).toHaveAttribute("type", "password");
    fireEvent.change(input, { target: { value: "synthetic-sensitive-value" } });
    expect(api.operationRun).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Continue workflow" }));
    await waitFor(() => expect(api.operationRun).toHaveBeenCalledTimes(2));
    expect(api.operationRun.mock.calls[1]![2]).toMatchObject({
      operation: "input",
      revision: 2,
      event: JSON.stringify({
        type: "value",
        value: "synthetic-sensitive-value",
      }),
    });
    expect(input).toHaveValue("");
    expect(
      screen.queryByText("synthetic-sensitive-value"),
    ).not.toBeInTheDocument();
  });

  it.each([
    {
      type: "string",
      sensitive: true,
      invalid: "bad-code",
      corrected: "VALID-001",
    },
    { type: "integer", sensitive: false, invalid: "999", corrected: "5" },
  ])(
    "keeps definitively rejected $type input editable in the same workflow until explicitly corrected",
    async ({ type, sensitive, invalid, corrected }) => {
      const api = clientWith();
      api.operationRun
        .mockResolvedValueOnce(
          view("collect", 7, {
            interaction: {
              type: "collect",
              node_id: "input",
              message: "Authored bounded input",
              input_type: type,
              sensitive,
            },
          }),
        )
        .mockRejectedValueOnce(new ApiError(422, "INVALID_VALUE"))
        .mockResolvedValueOnce(
          view("pending", 8, { pending: pending("ready") }),
        );
      render(
        <OperationTests
          client={api.client}
          appId="app"
          document={document}
          editable
        />,
      );
      await start();
      const input = await screen.findByLabelText("Workflow input");
      fireEvent.change(input, { target: { value: invalid } });
      fireEvent.click(
        screen.getByRole("button", { name: "Continue workflow" }),
      );
      await screen.findByText("Enter a valid value for this workflow input.");
      expect(input).toHaveValue(invalid);
      expect(input).toBeEnabled();
      expect(screen.getByText("Authored bounded input")).toBeInTheDocument();
      expect(
        screen.queryByText(/Do not retry the action/),
      ).not.toBeInTheDocument();
      expect(api.operationRun).toHaveBeenCalledTimes(2);
      const rejected = api.operationRun.mock.calls[1]!;
      expect(rejected[2]).toMatchObject({
        operation: "input",
        revision: 7,
        event:
          type === "string"
            ? JSON.stringify({ type: "value", value: invalid })
            : `{"type":"value","value":${invalid}}`,
      });
      fireEvent.change(input, { target: { value: corrected } });
      expect(api.operationRun).toHaveBeenCalledTimes(2);
      fireEvent.click(
        screen.getByRole("button", { name: "Continue workflow" }),
      );
      await screen.findByRole("button", { name: executeLabel });
      expect(api.operationRun).toHaveBeenCalledTimes(3);
      const correction = api.operationRun.mock.calls[2]!;
      expect(correction[1]).toBe(rejected[1]);
      expect(correction[2]).toMatchObject({
        operation: "input",
        revision: 7,
        event:
          type === "string"
            ? JSON.stringify({ type: "value", value: corrected })
            : `{"type":"value","value":${corrected}}`,
      });
      expect(correction[2].turn_id).not.toBe(rejected[2].turn_id);
      expect(
        screen.queryByText("Enter a valid value for this workflow input."),
      ).not.toBeInTheDocument();
    },
  );

  it("fences an uncertain input submission instead of offering a potentially duplicate retry", async () => {
    const api = clientWith();
    api.operationRun
      .mockResolvedValueOnce(
        view("collect", 4, {
          interaction: {
            type: "collect",
            node_id: "input",
            message: "Authored input",
            input_type: "string",
            sensitive: true,
          },
        }),
      )
      .mockRejectedValueOnce(new Error("network failure"));
    render(
      <OperationTests
        client={api.client}
        appId="app"
        document={document}
        editable
      />,
    );
    await start();
    fireEvent.change(await screen.findByLabelText("Workflow input"), {
      target: { value: "private-input" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Continue workflow" }));
    await screen.findByText(/Do not retry the action/);
    expect(screen.queryByLabelText("Workflow input")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Continue workflow" }),
    ).not.toBeInTheDocument();
    expect(api.operationRun).toHaveBeenCalledTimes(2);
  });

  it.each([
    "VERIFIED_TENANT_ADMISSION_REQUIRED",
    "VERIFIED_OPERATION_ADMISSION_REQUIRED",
    "VERIFIED_ADMISSION_REQUIRED",
  ])(
    "reports %s as an admission blocker without inventing success",
    async (code) => {
      const api = clientWith();
      api.operationRun.mockRejectedValue(new Error(code));
      render(
        <OperationTests
          client={api.client}
          appId="app"
          document={document}
          editable
        />,
      );
      await start();
      await screen.findByText(
        /Complete verification through the approved channel/,
      );
      expect(api.operationRun).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: executeLabel }),
      ).not.toBeInTheDocument();
      expect(screen.queryByText(/success/i)).not.toBeInTheDocument();
    },
  );

  it.each(["unknown", "pending", "network failure", "INVALID_VALUE"])(
    "fences %s without retries and starts discovery with a new run ID",
    async (outcome) => {
      const api = clientWith();
      api.operationRun.mockResolvedValueOnce(
        view("pending", 1, { pending: pending("ready") }),
      );
      if (outcome === "network failure" || outcome === "INVALID_VALUE")
        api.operationRun.mockRejectedValueOnce(
          new Error(
            outcome === "INVALID_VALUE" ? outcome : "private provider body",
          ),
        );
      else
        api.operationRun.mockResolvedValueOnce(
          view("pending", 2, { pending: pending(outcome) }),
        );
      api.operationRun.mockResolvedValueOnce(view("menu", 1));
      render(
        <OperationTests
          client={api.client}
          appId="app"
          document={document}
          editable
        />,
      );
      await start();
      fireEvent.click(
        await screen.findByRole("button", { name: executeLabel }),
      );
      await screen.findByText(/Do not retry the action/);
      expect(
        screen.queryByRole("button", { name: executeLabel }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByText("private provider body"),
      ).not.toBeInTheDocument();
      expect(api.operationRun).toHaveBeenCalledTimes(2);
      fireEvent.click(
        screen.getByRole("button", {
          name: "Start NEW workflow for read-only discovery",
        }),
      );
      await screen.findByText("Authored menu");
      const [first, , discovery] = api.operationRun.mock.calls;
      expect(discovery![1]).toMatch(/^[a-f0-9]{32}$/);
      expect(discovery![1]).not.toBe(first![1]);
      expect(discovery![2]).toEqual({ document, operation: "create" });
      expect(api.operationRun).toHaveBeenCalledTimes(3);
    },
  );

  it("keeps an uncertain run fenced after inspection and blocks duplicate in-flight executions", async () => {
    const api = clientWith();
    const execution = deferred<OperationRunView>();
    api.operationRun
      .mockResolvedValueOnce(view("pending", 1, { pending: pending("ready") }))
      .mockReturnValueOnce(execution.promise)
      .mockResolvedValueOnce(view("pending", 3, { pending: pending("ready") }));
    render(
      <OperationTests
        client={api.client}
        appId="app"
        document={document}
        editable
      />,
    );
    await start();
    const execute = await screen.findByRole("button", { name: executeLabel });
    fireEvent.click(execute);
    fireEvent.click(execute);
    expect(api.operationRun).toHaveBeenCalledTimes(2);
    await act(async () => {
      execution.resolve(view("pending", 2, { pending: pending("unknown") }));
      await execution.promise;
    });
    fireEvent.click(
      screen.getByRole("button", {
        name: "Check workflow without executing an API call",
      }),
    );
    await waitFor(() => expect(api.operationRun).toHaveBeenCalledTimes(3));
    expect(
      screen.queryByRole("button", { name: executeLabel }),
    ).not.toBeInTheDocument();
    expect(screen.getByText(/Do not retry the action/)).toBeInTheDocument();
  });

  it("localizes panel controls without translating authored text or clearing input", async () => {
    window.localStorage.setItem("servinexa-language", "fr");
    const api = clientWith();
    api.operationRun.mockResolvedValue(
      view("collect", 1, {
        interaction: {
          type: "collect",
          node_id: "authored",
          message: "Authored message unchanged",
          input_type: "string",
        },
      }),
    );
    render(
      <OperationTests
        client={api.client}
        appId="app"
        document={document}
        editable
      />,
    );
    const startButton = await screen.findByRole("button", {
      name: "Démarrer le test du workflow",
    });
    await waitFor(() => expect(startButton).toBeEnabled());
    fireEvent.click(startButton);
    const input = await screen.findByLabelText("Saisie du workflow");
    fireEvent.change(input, { target: { value: "Authored input unchanged" } });
    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", {
          key: "servinexa-language",
          newValue: "en",
        }),
      );
    });
    expect(screen.getByLabelText("Workflow input")).toHaveValue(
      "Authored input unchanged",
    );
    expect(screen.getByText("Authored message unchanged")).toBeInTheDocument();
    expect(api.operationRun).toHaveBeenCalledTimes(1);
  });

  it.each(["app", "client", "document"] as const)(
    "resets on %s switch and ignores old completions",
    async (change) => {
      const old = deferred<OperationRunView>();
      const api = clientWith();
      api.operationRun.mockReturnValueOnce(old.promise);
      const props = {
        client: api.client,
        appId: "old",
        document,
        editable: true,
      };
      const rendered = render(<OperationTests {...props} />);
      await start();
      const replacement = clientWith();
      replacement.operationRun.mockResolvedValue(view("end"));
      const next = {
        ...props,
        ...(change === "app" ? { appId: "new" } : {}),
        ...(change === "client" ? { client: replacement.client } : {}),
        ...(change === "document"
          ? { document: { ...document, definition: '{"updated":true}' } }
          : {}),
      };
      rendered.rerender(<OperationTests {...next} />);
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Start workflow test" }),
        ).toBeEnabled(),
      );
      await act(async () => {
        old.resolve(
          view("pending", 5, {
            interaction: {
              type: "pending",
              node_id: "old",
              message: "STALE PRIVATE SESSION",
            },
            pending: pending("ready"),
          }),
        );
        await old.promise;
      });
      expect(
        screen.queryByText("STALE PRIVATE SESSION"),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: executeLabel }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Start workflow test" }),
      ).toBeEnabled();
    },
  );

  it("hides inactive and non-operation documents, and disables read-only execution", async () => {
    const api = clientWith();
    const props = {
      client: api.client,
      appId: "app",
      document,
      editable: true,
    };
    const rendered = render(<OperationTests {...props} active={false} />);
    expect(api.operationPolicy).not.toHaveBeenCalled();
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
    rendered.rerender(
      <OperationTests
        {...props}
        document={{ ...document, capabilities: "[]" }}
      />,
    );
    expect(api.operationPolicy).not.toHaveBeenCalled();
    rendered.rerender(<OperationTests {...props} editable={false} />);
    await waitFor(() => expect(api.operationPolicy).toHaveBeenCalledTimes(1));
    expect(
      screen.getByRole("button", { name: "Start workflow test" }),
    ).toBeDisabled();
    expect(api.operationRun).not.toHaveBeenCalled();
  });
});
