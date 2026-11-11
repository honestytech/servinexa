import { fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { ControlClient } from "@servinexa/api-client";
import PhoneVerificationSettingsPanel from "../components/phone-verification-settings";
import { render } from "./render";

it("saves customer Twilio credentials write-only and retains an existing token without resubmitting it", async () => {
  const initial = {
    available: true,
    revision: 1,
    enabled: true,
    account_sid: "AC" + "a".repeat(32),
    service_sid: "VA" + "b".repeat(32),
    credential_configured: true,
  };
  const request = vi.fn(async (_path: string, change?: object) =>
    change ? { ...initial, revision: 2 } : initial,
  );
  render(
    <PhoneVerificationSettingsPanel
      client={{ request } as unknown as ControlClient}
      appId="owned"
      editable
    />,
  );
  const token = await screen.findByLabelText("Twilio Auth Token");
  expect(token).toHaveValue("");
  expect(token).toHaveAttribute("type", "password");
  fireEvent.click(screen.getByText("Phone verification · Twilio"));
  fireEvent.click(screen.getByRole("button", { name: "Save Twilio Verify" }));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith(
      "/connect/apps/owned/phone-verification",
      {
        revision: 1,
        enabled: true,
        account_sid: initial.account_sid,
        service_sid: initial.service_sid,
      },
      "PUT",
    ),
  );
  await screen.findByText("Configuration saved.");
  fireEvent.change(token, { target: { value: "c".repeat(32) } });
  fireEvent.click(screen.getByRole("button", { name: "Save Twilio Verify" }));
  await waitFor(() => expect(token).toHaveValue(""));
  expect(document.body).not.toHaveTextContent("c".repeat(32));
});

it("does not allow a viewer to change customer verification credentials", async () => {
  const request = vi.fn(async () => ({
    available: true,
    revision: 0,
    enabled: false,
    account_sid: "",
    service_sid: "",
    credential_configured: false,
  }));
  render(
    <PhoneVerificationSettingsPanel
      client={{ request } as unknown as ControlClient}
      appId="owned"
      editable={false}
    />,
  );
  expect(await screen.findByLabelText("Twilio Auth Token")).toBeDisabled();
  fireEvent.click(screen.getByText("Phone verification · Twilio"));
  expect(
    screen.getByRole("button", { name: "Save Twilio Verify" }),
  ).toBeDisabled();
  expect(request).toHaveBeenCalledTimes(1);
});

it("requires consent for a real SMS, masks its code, and never saves it in browser storage", async () => {
  const initial = {
    available: true,
    revision: 1,
    enabled: true,
    account_sid: "AC" + "a".repeat(32),
    service_sid: "VA" + "b".repeat(32),
    credential_configured: true,
  };
  const request = vi.fn(
    async (_path: string, change?: { operation?: string }) =>
      change?.operation
        ? {
            id: "d".repeat(32),
            status: change.operation === "check" ? "approved" : "code",
            expires_at: 2000000000,
          }
        : initial,
  );
  const storage = vi.spyOn(Storage.prototype, "setItem");
  render(
    <PhoneVerificationSettingsPanel
      client={{ request } as unknown as ControlClient}
      appId="owned"
      editable
    />,
  );
  await screen.findByLabelText("Test phone number");
  fireEvent.click(screen.getByText("Phone verification · Twilio"));
  const send = screen.getByRole("button", { name: "Send test SMS" });
  expect(send).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Test phone number"), {
    target: { value: "+12025550124" },
  });
  fireEvent.click(
    screen.getByLabelText(
      "I am authorized to verify this number and accept Twilio SMS charges.",
    ),
  );
  fireEvent.click(send);
  const code = await screen.findByLabelText("Test SMS code");
  expect(code).toHaveAttribute("type", "password");
  expect(code).toHaveAttribute("autocomplete", "one-time-code");
  fireEvent.change(code, { target: { value: "923741" } });
  expect(document.body).not.toHaveTextContent("923741");
  fireEvent.click(screen.getByRole("button", { name: "Verify code" }));
  await screen.findByText("Phone verified by Twilio for this test only.");
  expect(request).toHaveBeenCalledWith(
    expect.stringMatching(/\/phone-verification\/tests\/[a-f0-9]{32}$/),
    { operation: "send", phone: "+12025550124", consent: true },
  );
  expect(
    storage.mock.calls.some((args) =>
      args.some(
        (value) =>
          String(value).includes("923741") ||
          String(value).includes("+12025550124"),
      ),
    ),
  ).toBe(false);
  storage.mockRestore();
});
