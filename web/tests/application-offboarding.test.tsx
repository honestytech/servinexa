import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ControlClient } from "@servinexa/api-client";
import type { StudioApplication } from "@servinexa/contracts";
import ApplicationOffboarding from "../components/application-offboarding";
import type { Application } from "../lib/menu";
import { languagePreference } from "../lib/locale";
import { render } from "./render";

const app: Application = {
  id: "owned-app",
  customer_id: "owned-tenant",
  name: "Owned service",
  short_code: "",
  description: "",
  status: "active",
  created_at: 1,
  updated_at: 1,
  published_version: 1,
};
const archived = {
  id: app.id,
  name: app.name,
  status: "archived",
  offboarding: {
    requested_at: 2,
    requested_by: "owned-admin",
    reason: "Customer instruction",
    credentials_revoked_at: null,
  },
} as StudioApplication;
function fill() {
  fireEvent.change(screen.getByLabelText("Retype the application name"), {
    target: { value: app.name },
  });
  fireEvent.change(screen.getByLabelText("Offboarding reason"), {
    target: { value: "Customer instruction" },
  });
  fireEvent.click(screen.getByRole("checkbox"));
}
describe("explicit irreversible app offboarding", () => {
  it("requires exact confirmation and consent and displays retryable archive state after cleanup fails", async () => {
    const request = vi.fn(async (path: string, data?: unknown) => {
      if (path.endsWith("/config")) return { configured: true };
      if (data) throw new Error("APPLICATION_OFFBOARDING_PENDING");
      return archived;
    });
    const onUpdated = vi.fn();
    const client = { request } as unknown as ControlClient;
    const { rerender } = render(
      <ApplicationOffboarding
        client={client}
        app={app}
        admin
        onUpdated={onUpdated}
      />,
    );
    const submit = await screen.findByRole("button", {
      name: "Archive and revoke credentials",
    });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Retype the application name"), {
      target: { value: app.name },
    });
    fireEvent.change(screen.getByLabelText("Offboarding reason"), {
      target: { value: "Customer instruction" },
    });
    expect(submit).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(submit);
    await waitFor(() => expect(onUpdated).toHaveBeenCalledWith(archived));
    expect(request).toHaveBeenCalledWith("/studio/apps/owned-app/offboarding", {
      confirmation_name: app.name,
      reason: "Customer instruction",
      revoke_credentials: true,
    });
    rerender(
      <ApplicationOffboarding
        client={client}
        app={{ ...app, offboarding: archived.offboarding }}
        admin
        onUpdated={onUpdated}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "credential revocation remains pending",
    );
    expect(
      screen.getByRole("button", { name: "Finish credential revocation" }),
    ).toBeEnabled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Offboarding could not finish",
    );
  });
  it("ignores an old application's pending destructive-action result after the app changes", async () => {
    let finish: (value: StudioApplication) => void = () => {};
    const pending = new Promise<StudioApplication>((resolve) => {
      finish = resolve;
    });
    const request = vi.fn(async (_path: string, data?: unknown) =>
      data ? pending : { configured: true },
    );
    const client = { request } as unknown as ControlClient;
    const onUpdated = vi.fn();
    const { rerender } = render(
      <ApplicationOffboarding
        client={client}
        app={app}
        admin
        onUpdated={onUpdated}
      />,
    );
    await screen.findByRole("button", {
      name: "Archive and revoke credentials",
    });
    fill();
    fireEvent.click(
      screen.getByRole("button", { name: "Archive and revoke credentials" }),
    );
    await waitFor(() =>
      expect(request.mock.calls.some((call) => call[1] !== undefined)).toBe(
        true,
      ),
    );
    rerender(
      <ApplicationOffboarding
        client={client}
        app={{ ...app, id: "next-app", name: "Next service" }}
        admin
        onUpdated={onUpdated}
      />,
    );
    await act(async () => {
      finish(archived);
      await pending;
    });
    expect(onUpdated).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Retype the application name")).toHaveValue(
      "",
    );
    expect(
      screen.getByRole("button", { name: "Archive and revoke credentials" }),
    ).toBeDisabled();
  });
  it("shows retained-evidence and completed-exit copy in French without another destructive action", async () => {
    localStorage.setItem(languagePreference, "fr");
    const client = {
      request: vi.fn(async () => ({ configured: true })),
    } as unknown as ControlClient;
    render(
      <ApplicationOffboarding
        client={client}
        app={{
          ...app,
          offboarding: { ...archived.offboarding!, credentials_revoked_at: 3 },
        }}
        admin
        onUpdated={vi.fn()}
      />,
    );
    expect(
      await screen.findByRole("heading", {
        name: "Clôturer cette application",
      }),
    ).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent(
      "identifiants stockés révoqués",
    );
    expect(
      screen.getByText(
        /Les versions, audits, factures et opérations incertaines sont conservés/,
      ),
    ).toBeVisible();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
