import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { JsonApi, MetaSignupLaunch } from "@servinexa/api-client";
import MetaEmbeddedSignup from "../components/meta-embedded-signup";
import {
  launchMetaSignup,
  trustedMetaSignupEvent,
} from "../lib/meta-embedded-signup";
import { render } from "./render";

const launch: MetaSignupLaunch = {
  id: "owned-session",
  status: "pending",
  expiresAt: 4102444800,
  state: "s".repeat(43),
  appId: "synthetic-app",
  configurationId: "synthetic-config",
  graphVersion: "v27.0",
  embeddedSignupVersion: "v4",
};
afterEach(() => {
  delete window.FB;
  sessionStorage.clear();
  vi.unstubAllGlobals();
});
function sdk() {
  const login = vi.fn(
    (
      callback: (response: {
        authResponse: { code: string; state: string };
      }) => void,
      options: Record<string, unknown>,
    ) =>
      callback({
        authResponse: {
          code: "synthetic-private-code",
          state: String(options.state),
        },
      }),
  );
  window.FB = { init: vi.fn(), login };
  return login;
}
async function authorize() {
  fireEvent.click(screen.getByRole("button", { name: "Prepare Meta signup" }));
  const action = await screen.findByRole("button", {
    name: "Launch Meta signup",
  });
  await waitFor(() => expect(action).toBeEnabled());
  fireEvent.click(action);
  await screen.findByRole("button", {
    name: "Confirm Meta verification and subscription",
  });
}

describe("customer-authorized Embedded Signup", () => {
  it("keeps an unreadable prior session read-only instead of offering a new provider attempt", async () => {
    sessionStorage.setItem(
      "servinexa-meta-onboarding:owned:owned-app:developer",
      launch.id,
    );
    const request = vi
      .fn()
      .mockRejectedValueOnce(new Error("Synthetic status outage"))
      .mockResolvedValue({ ...launch, status: "recovery_required" });
    render(
      <MetaEmbeddedSignup
        api={{ request } as JsonApi}
        tenant="owned"
        app="owned-app"
        actor="developer"
        developer
      />,
    );
    await screen.findByText(/Meta onboarding could not be confirmed/);
    expect(
      screen.queryByRole("button", { name: "Prepare Meta signup" }),
    ).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Refresh onboarding status" }),
    );
    await screen.findByText(/Provider outcome is uncertain/);
    expect(
      screen
        .getByRole("list", { name: "Meta connection steps" })
        .querySelector('[aria-current="step"]'),
    ).toBeNull();
    expect(request.mock.calls.every((args) => args.length === 1)).toBe(true);
    expect(document.querySelector('script[src*="facebook"]')).toBeNull();
  });

  it("handles SDK launch failure without leaving a pending customer action locked", () => {
    window.FB = {
      init: () => {
        throw new Error("Synthetic SDK rejection");
      },
      login: vi.fn(),
    };
    const result = vi.fn();
    launchMetaSignup(launch, result);
    expect(result).toHaveBeenCalledWith(null);
    expect(window.FB.login).not.toHaveBeenCalled();
  });

  it("never starts or loads a provider SDK on mount, and never starts for read-only accounts", () => {
    const request = vi.fn();
    const view = render(
      <MetaEmbeddedSignup
        api={{ request } as JsonApi}
        tenant="owned"
        app="owned-app"
        actor="viewer"
        developer={false}
      />,
    );
    expect(request).not.toHaveBeenCalled();
    expect(document.querySelector('script[src*="facebook"]')).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Prepare Meta signup" }),
    ).toBeNull();
    view.unmount();
  });

  it("binds the SDK callback to server state and requires a separate explicit confirmation before completion", async () => {
    const login = sdk();
    const request = vi.fn(async (path: string) =>
      path.endsWith("/complete")
        ? { id: launch.id, expiresAt: launch.expiresAt, status: "connected" }
        : launch,
    );
    const confirmation = vi.spyOn(window, "confirm").mockReturnValue(true);
    render(
      <MetaEmbeddedSignup
        api={{ request } as JsonApi}
        tenant="owned"
        app="owned-app"
        actor="developer"
        developer
      />,
    );
    expect(request).not.toHaveBeenCalled();
    await authorize();
    expect(request).toHaveBeenCalledTimes(1);
    expect(login.mock.calls[0]).toHaveLength(2);
    expect(login.mock.calls[0][1]).toMatchObject({
      config_id: launch.configurationId,
      state: launch.state,
      response_type: "code",
      extras: { version: "v4" },
    });
    expect(document.body).not.toHaveTextContent("synthetic-private-code");
    confirmation.mockReturnValueOnce(false);
    fireEvent.click(
      screen.getByRole("button", {
        name: "Confirm Meta verification and subscription",
      }),
    );
    expect(request).toHaveBeenCalledTimes(1);
    fireEvent.click(
      screen.getByRole("button", {
        name: "Confirm Meta verification and subscription",
      }),
    );
    await screen.findByText(/Receive-only connection saved/);
    expect(request.mock.calls[1]).toEqual([
      "/tenants/owned/applications/owned-app/meta-onboarding/owned-session/complete",
      {
        state: launch.state,
        code: "synthetic-private-code",
        confirmProviderCalls: true,
      },
    ]);
    expect(
      sessionStorage.getItem(
        "servinexa-meta-onboarding:owned:owned-app:developer",
      ),
    ).toBe(launch.id);
    expect(JSON.stringify(sessionStorage)).not.toContain(
      "synthetic-private-code",
    );
  });

  it.each([
    "https://facebook.com.attacker.test",
    "https://sub.facebook.com",
    "http://www.facebook.com",
    "null",
  ])("rejects a non-exact Meta message origin %s", (origin) => {
    expect(
      trustedMetaSignupEvent(
        new MessageEvent("message", {
          origin,
          source: {} as Window,
          data: JSON.stringify({ type: "WA_EMBEDDED_SIGNUP", event: "FINISH" }),
        }),
      ),
    ).toBe(false);
  });
  it("accepts only safe progress from exact Meta origins, never a message-supplied code/state", () => {
    expect(
      trustedMetaSignupEvent(
        new MessageEvent("message", {
          origin: "https://www.facebook.com",
          source: {} as Window,
          data: {
            type: "WA_EMBEDDED_SIGNUP",
            event: "FINISH",
            code: "ignored",
          },
        }),
      ),
    ).toBe(true);
    expect(
      trustedMetaSignupEvent(
        new MessageEvent("message", {
          origin: "https://web.facebook.com",
          source: {} as Window,
          data: { type: "WA_EMBEDDED_SIGNUP", event: "CODE", code: "ignored" },
        }),
      ),
    ).toBe(false);
    window.FB = {
      init: vi.fn(),
      login: (callback) =>
        callback({ authResponse: { code: "ignored", state: "wrong-state" } }),
    };
    const result = vi.fn();
    launchMetaSignup(launch, result);
    expect(result).toHaveBeenCalledWith(null);
  });

  it("reconciles an uncertain completion by reading, never automatically redispatching", async () => {
    sdk();
    const request = vi.fn(async (path: string) => {
      if (path.endsWith("/complete"))
        throw new Error("Synthetic unknown provider outcome");
      if (path.endsWith(launch.id))
        return { ...launch, status: "recovery_required" };
      return launch;
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(
      <MetaEmbeddedSignup
        api={{ request } as JsonApi}
        tenant="owned"
        app="owned-app"
        actor="developer"
        developer
      />,
    );
    await authorize();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Confirm Meta verification and subscription",
      }),
    );
    await screen.findByText(/Provider outcome is uncertain/);
    expect(
      request.mock.calls.filter(([path]) => path.endsWith("/complete")),
    ).toHaveLength(1);
    expect(
      screen.queryByRole("button", { name: "Launch Meta signup" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", {
        name: "Confirm Meta verification and subscription",
      }),
    ).toBeNull();
  });

  it("allows only an explicitly confirmed local commit retry after safe ready_to_commit reconciliation", async () => {
    const login = sdk();
    let completions = 0;
    const request = vi.fn(async (path: string) => {
      if (path.endsWith("/complete")) {
        completions++;
        if (completions === 1) throw new Error("Synthetic local SQL failure");
        return { ...launch, status: "connected" };
      }
      if (path.endsWith(launch.id))
        return { ...launch, status: "ready_to_commit" };
      return launch;
    });
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(
      <MetaEmbeddedSignup
        api={{ request } as JsonApi}
        tenant="owned"
        app="owned-app"
        actor="developer"
        developer
      />,
    );
    await authorize();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Confirm Meta verification and subscription",
      }),
    );
    const retry = await screen.findByRole("button", {
      name: "Retry local connection commit",
    });
    expect(
      screen
        .getByRole("list", { name: "Meta connection steps" })
        .querySelector('[aria-current="step"]'),
    ).toHaveTextContent("Save connection");
    expect(completions).toBe(1);
    fireEvent.click(retry);
    await screen.findByText(/Receive-only connection saved/);
    expect(completions).toBe(2);
    expect(login).toHaveBeenCalledTimes(1);
  });

  it("restores only a safe session ID; a reload without authorization context cannot replay provider exchange", async () => {
    sessionStorage.setItem(
      "servinexa-meta-onboarding:owned:owned-app:developer",
      launch.id,
    );
    const request = vi.fn(async () => ({
      ...launch,
      status: "ready_to_commit",
    }));
    render(
      <MetaEmbeddedSignup
        api={{ request } as JsonApi}
        tenant="owned"
        app="owned-app"
        actor="developer"
        developer
      />,
    );
    await screen.findByText(
      /This browser no longer holds the authorization context/,
    );
    expect(
      screen
        .getByRole("list", { name: "Meta connection steps" })
        .querySelector('[aria-current="step"]'),
    ).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0]).toEqual([
      "/tenants/owned/applications/owned-app/meta-onboarding/owned-session",
    ]);
    expect(
      screen.queryByRole("button", { name: "Retry local connection commit" }),
    ).toBeNull();
    expect(document.querySelector('script[src*="facebook"]')).toBeNull();
  });
});
