import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { ControlClient } from "@servinexa/api-client";
import type { ChannelBinding } from "@servinexa/contracts";
import ChannelTesters from "../components/channel-testers";
import { render } from "./render";

const binding: ChannelBinding = {
  id: "a".repeat(32),
  name: "Customer USSD",
  channel: "ussd",
  enabled: false,
  local_active: true,
  version_id: "b".repeat(32),
};
const settings = {
  available: true,
  application_id: "c".repeat(32),
  versions: [{ id: "d".repeat(32), version: 2 }],
  bindings: [binding],
};

it("saves selected channel testers with masked IDs, removal and an explicit Sandbox version", async () => {
  let resolveSettings!: (value: typeof settings) => void;
  const sandboxTestRouting = vi.fn().mockReturnValue(
    new Promise<typeof settings>((resolve) => {
      resolveSettings = resolve;
    }),
  );
  const saveSandboxTestRouting = vi
    .fn()
    .mockImplementation((_app, _binding, change) =>
      Promise.resolve({
        ...binding,
        sandbox_test_routing: {
          ...change,
          revision: 1,
          fingerprint: "fingerprint",
          testers: [{ id: "usr_" + "f".repeat(64), label: "****3040" }],
        },
      }),
    );
  render(
    <ChannelTesters
      client={
        {
          sandboxTestRouting,
          saveSandboxTestRouting,
        } as unknown as ControlClient
      }
      appId="app"
      publisher
    />,
  );
  await act(async () => resolveSettings(settings));
  const routing = await screen.findByRole("checkbox", {
    name: "Route testers to Sandbox",
  });
  fireEvent.click(routing);
  expect(routing).toBeChecked();
  expect(screen.getByLabelText("Expires")).not.toHaveValue("");
  fireEvent.change(screen.getByLabelText("Add tester user IDs"), {
    target: { value: "24399903040, 24399903041" },
  });
  expect(
    screen.getByRole("button", { name: "Save tester routing" }),
  ).toBeEnabled();
  await act(async () => {
    fireEvent.click(
      screen.getByRole("button", { name: "Save tester routing" }),
    );
  });
  await waitFor(() =>
    expect(saveSandboxTestRouting).toHaveBeenCalledWith(
      "app",
      binding.id,
      expect.objectContaining({
        application_id: settings.application_id,
        version_id: settings.versions[0]!.id,
        enabled: true,
        revision: 0,
        add_user_ids: ["24399903040", "24399903041"],
        remove_tester_ids: [],
      }),
    ),
  );
  expect(await screen.findByText("Tester routing saved.")).toBeVisible();
  expect(screen.getByLabelText("Add tester user IDs")).toHaveValue("");
  expect(screen.queryByText("24399903040")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("checkbox", { name: "Remove ****3040" }));
  fireEvent.click(
    screen.getByRole("checkbox", { name: "Route testers to Sandbox" }),
  );
  await act(async () => {
    fireEvent.click(
      screen.getByRole("button", { name: "Save tester routing" }),
    );
  });
  await waitFor(() =>
    expect(saveSandboxTestRouting).toHaveBeenLastCalledWith(
      "app",
      binding.id,
      expect.objectContaining({
        revision: 1,
        enabled: false,
        remove_tester_ids: ["usr_" + "f".repeat(64)],
      }),
    ),
  );
});

it("does not expose tester controls for an unlinked Sandbox app", async () => {
  const sandboxTestRouting = vi
    .fn()
    .mockResolvedValue({ ...settings, available: false });
  render(
    <ChannelTesters
      client={{ sandboxTestRouting } as unknown as ControlClient}
      appId="sandbox"
      publisher
    />,
  );
  await waitFor(() => expect(sandboxTestRouting).toHaveBeenCalled());
  expect(screen.queryByText("Sandbox testers")).not.toBeInTheDocument();
});

it("keeps tester settings read-only without publishing rights", async () => {
  const saveSandboxTestRouting = vi.fn();
  render(
    <ChannelTesters
      client={
        {
          sandboxTestRouting: vi.fn().mockResolvedValue(settings),
          saveSandboxTestRouting,
        } as unknown as ControlClient
      }
      appId="app"
      publisher={false}
    />,
  );
  expect(
    await screen.findByRole("checkbox", { name: "Route testers to Sandbox" }),
  ).toBeDisabled();
  expect(screen.getByLabelText("Add tester user IDs")).toBeDisabled();
  expect(saveSandboxTestRouting).not.toHaveBeenCalled();
});
