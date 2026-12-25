import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ControlClient } from "@servinexa/api-client";
import type { SandboxWorkflowRequest } from "@servinexa/contracts";
import SandboxWorkflowTest from "../components/sandbox-workflow-test";
import { render } from "./render";

describe("real Sandbox workflow consent", () => {
  it("opens the canonical Web Chat only after explicit real-Sandbox routing consent and sends opt-in start authority", async () => {
    const request = vi.fn(async () => ({
      items: [{ id: "a".repeat(32), version: 1 }],
    }));
    const bindChannel = vi.fn(async () => ({ id: "b".repeat(32) }));
    const startChat = vi.fn(async () => ({
      id: "c".repeat(32),
      binding_id: "b".repeat(32),
      sequence: 0,
      version_id: "a".repeat(32),
      fingerprint: "d".repeat(64),
      expires_at: 300,
      invalid: false,
      mode: "sandbox_http",
      interaction: { type: "end", message: "Owned fixture", locale: "en" },
    }));
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(
      <SandboxWorkflowTest
        client={{ request, bindChannel, startChat } as unknown as ControlClient}
        application="app"
        integration="integration"
        editable
      />,
    );
    await screen.findByRole("option", { name: "Version 1" });
    fireEvent.change(screen.getByLabelText("Published Sandbox version"), {
      target: { value: "a".repeat(32) },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Open real Sandbox Web Chat" }),
    );
    expect(bindChannel).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(
      screen.getByRole("button", { name: "Open real Sandbox Web Chat" }),
    );
    await screen.findByRole("heading", { name: "Real Sandbox Web Chat" });
    expect(bindChannel).toHaveBeenCalledWith(
      "app",
      "web_chat",
      "a".repeat(32),
      {},
      undefined,
      "Sandbox Web Chat",
      {
        confirmed: true,
        integration_id: "integration",
      },
    );
    expect(startChat).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Start chat" }));
    await screen.findByText("Owned fixture");
    expect(startChat).toHaveBeenCalledWith(
      "b".repeat(32),
      expect.any(String),
      "en",
      { confirmed: true },
    );
    confirm.mockRestore();
  });
  it("keeps starting/inputs/inspection non-dispatching and requires separate consent for every pending action", async () => {
    let node = "collect";
    let revision = 1;
    const request = vi.fn(
      async (path: string, source?: SandboxWorkflowRequest) => {
        if (path.endsWith("/versions"))
          return { items: [{ id: "a".repeat(32), version: 1 }] };
        if (source?.operation === "input") {
          node = "first";
          revision++;
        }
        if (source?.operation === "execute") {
          node = node === "first" ? "second" : "done";
          revision++;
        }
        return {
          mode: "sandbox_http",
          run_id: "b".repeat(32),
          version_id: "a".repeat(32),
          view: {
            node_id: node,
            revision,
            message: node,
            type:
              node === "collect"
                ? "collect"
                : node === "done"
                  ? "end"
                  : "pending",
            input_type: "string",
            status: node === "done" ? "completed" : "waiting",
            ...(node === "first" || node === "second"
              ? {
                  pending: {
                    invocation_id: node,
                    input_digest: (node === "first" ? "c" : "d").repeat(64),
                    capability_id: `fixture.${node}`,
                    status: "ready",
                  },
                }
              : {}),
          },
        };
      },
    );
    render(
      <SandboxWorkflowTest
        client={{ request } as unknown as ControlClient}
        application="app"
        integration="integration"
        editable
      />,
    );
    fireEvent.change(
      await screen.findByLabelText("Published Sandbox version"),
      { target: { value: "a".repeat(32) } },
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Start real Sandbox workflow" }),
    );
    fireEvent.change(await screen.findByLabelText("Workflow input"), {
      target: { value: "synthetic" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Continue workflow" }));
    const authorize = () => {
      fireEvent.click(
        screen.getByRole("button", {
          name: "Authorize this real Sandbox action",
        }),
      );
      return within(
        screen.getByRole("dialog", {
          name: "Authorize this real Sandbox action",
        }),
      );
    };
    await screen.findByRole("button", {
      name: "Authorize this real Sandbox action",
    });
    // Cancelling the authorization dialog sends nothing.
    let dialog = authorize();
    expect(dialog.getByText("fixture.first")).toBeVisible();
    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    expect(
      request.mock.calls.filter(
        ([, source]) => source?.operation === "execute",
      ),
    ).toHaveLength(0);
    fireEvent.click(
      authorize().getByRole("button", { name: "Authorize and send" }),
    );
    // The dialog stays open, busy, until the request settles.
    expect(
      screen.getByRole("dialog", {
        name: "Authorize this real Sandbox action",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Authorize and send" }),
    ).toBeDisabled();
    await screen.findByText("second");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    const executions = () =>
      request.mock.calls.filter(
        ([, source]) => source?.operation === "execute",
      );
    expect(executions()).toHaveLength(1);
    expect(executions()[0]![1]).toMatchObject({
      confirmed: true,
      invocation_id: "first",
      input_digest: "c".repeat(64),
      revision: 2,
    });
    fireEvent.click(
      screen.getByRole("button", {
        name: "Check workflow without sending again",
      }),
    );
    await waitFor(() => expect(request.mock.calls.at(-1)?.[1]).toBeUndefined());
    expect(executions()).toHaveLength(1);
    await waitFor(() =>
      expect(
        screen.getByRole("button", {
          name: "Authorize this real Sandbox action",
        }),
      ).toBeEnabled(),
    );
    dialog = authorize();
    expect(dialog.getByText("fixture.second")).toBeVisible();
    fireEvent.click(dialog.getByRole("button", { name: "Authorize and send" }));
    await screen.findByText("done");
    expect(executions()).toHaveLength(2);
    expect(executions()[1]![1]).toMatchObject({
      invocation_id: "second",
      input_digest: "d".repeat(64),
    });
  });
});
