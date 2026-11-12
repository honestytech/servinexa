import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSsoClient } from "@servinexa/api-client";
import Dashboard from "../components/dashboard";
import OperatorPortal from "../../admin-web/components/legacy-operator";
import { render } from "./render";

const token = "svx_session_" + "t".repeat(43),
  state = "s".repeat(43),
  nonce = "n".repeat(43);
const reply = (value: unknown, status = 200) =>
  Response.json(value, { status });
function callback(
  portal: "customer" | "operator",
  changes: Record<string, unknown> = {},
) {
  const path = portal === "customer" ? "/studio" : "/admin";
  window.history.replaceState(
    null,
    "",
    path + "?code=synthetic-code&state=" + state,
  );
  sessionStorage.setItem(
    portal === "customer" ? "signal-sso" : "servinexa-operator-sso",
    JSON.stringify({
      state,
      nonce,
      verifier: "v".repeat(64),
      created: Date.now(),
      server: true,
      portal,
      ...changes,
    }),
  );
}
afterEach(() => {
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});
describe("Fixture-only local sign-in", () => {
  const credentials = {
    customer: "fixture-studio-admin-" + "a".repeat(40),
    operator: "fixture-studio-operator-" + "p".repeat(40),
  };
  const client = (portal: "customer" | "operator") =>
    createSsoClient({
      endpoint: () => "/auth",
      storageKey: "test-local",
      portal,
    });
  const configuration = (portal: "customer" | "operator") => ({
    configured: false,
    development: true,
    local_credential: credentials[portal],
  });
  it.each(["customer", "operator"] as const)(
    "uses the explicit %s fixture without persisting its credential",
    async (portal) => {
      expect(await client(portal).complete(configuration(portal))).toBe(
        credentials[portal],
      );
      expect(localStorage.length).toBe(0);
      expect(sessionStorage.length).toBe(0);
      window.history.replaceState(null, "", "/?local_auth=manual");
      expect(await client(portal).complete(configuration(portal))).toBeNull();
    },
  );
  it("does not bypass Google, production configuration or portal identity boundaries", async () => {
    for (const changes of [
      { configured: true },
      { development: false },
      { local_credential: undefined },
      { local_credential: token },
      { local_credential: credentials.operator },
    ])
      expect(
        await client("customer").complete({
          ...configuration("customer"),
          ...changes,
        }),
      ).toBeNull();
    expect(await client("customer").complete()).toBeNull();
  });
  it("allows only literal HTTP loopback origins", async () => {
    try {
      for (const [origin, allowed] of [
        ["http://127.0.0.1:8080", true],
        ["http://[::1]:8080", true],
        ["https://localhost", false],
        ["http://localhost.example.com", false],
        ["http://example.com", false],
      ] as const) {
        vi.stubGlobal("window", { location: { href: origin + "/studio" } });
        expect(
          await client("customer").complete(configuration("customer")),
        ).toBe(allowed ? credentials.customer : null);
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
describe("Google browser proofs", () => {
  it("uses server-registered PKCE and portal-specific state without persisting bearer credentials", async () => {
    const navigate = vi.fn(),
      endpoint = "/servinexa-api/control/api/auth";
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/config"))
        return reply({
          configured: true,
          development: false,
          provider: "google",
          flow: "server_transaction",
          authorization_endpoint:
            "https://accounts.google.com/o/oauth2/v2/auth",
          client_id: "synthetic-client",
          redirect_uri: window.location.origin + "/studio",
        });
      if (url.endsWith("/start")) {
        expect(JSON.parse(String(init?.body))).toMatchObject({
          portal: "customer",
        });
        return reply({
          authorization_url:
            "https://accounts.google.com/o/oauth2/v2/auth?synthetic=true",
        });
      }
      if (url.endsWith("/exchange")) return reply({ token });
      throw new Error("Unexpected authentication request");
    });
    vi.stubGlobal("fetch", fetcher);
    const client = createSsoClient({
      endpoint: () => endpoint,
      storageKey: "test-google",
      portal: "customer",
      navigate,
    });
    await client.begin();
    const pending = JSON.parse(sessionStorage.getItem("test-google")!);
    expect(pending.verifier).toHaveLength(64);
    expect(pending.state).toHaveLength(43);
    expect(localStorage.length).toBe(0);
    expect(navigate).toHaveBeenCalledWith(
      "https://accounts.google.com/o/oauth2/v2/auth?synthetic=true",
    );
    window.history.replaceState(
      null,
      "",
      "/studio?code=synthetic-code&state=" + pending.state,
    );
    expect(await client.complete()).toBe(token);
    expect(sessionStorage.getItem("test-google")).toBeNull();
    expect(window.location.search).toBe("");
    expect(fetcher.mock.calls.at(-1)?.[1]?.body).toContain(
      '"portal":"customer"',
    );
  });
  it("rejects future or cross-portal proofs and invalid session responses", async () => {
    const client = createSsoClient({
      endpoint: () => "/auth",
      storageKey: "signal-sso",
      portal: "customer",
    });
    const fetcher = vi.fn(async () => reply({ token: "provider.jwt.token" }));
    vi.stubGlobal("fetch", fetcher);
    for (const changes of [
      { created: Date.now() + 60000 },
      { portal: "operator" },
      { state: "wrong" },
    ]) {
      callback("customer", changes);
      await expect(client.complete()).rejects.toThrow("SSO state");
    }
    expect(fetcher).not.toHaveBeenCalled();
    callback("customer");
    await expect(client.complete()).rejects.toThrow(
      "SSO sign-in was rejected.",
    );
    expect(sessionStorage.length).toBe(0);
  });
});
describe.each(["customer", "operator"] as const)(
  "Google %s session lifecycle",
  (portal) => {
    async function connected(logoutStatus = 200) {
      vi.stubGlobal("matchMedia", (media: string) => ({
        matches: false,
        media,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
      }));
      vi.stubEnv("NEXT_PUBLIC_SERVINEXA_SINGLE_HOST", "true");
      const now = Date.now();
      vi.spyOn(Date, "now").mockReturnValue(now);
      callback(portal);
      const deadline = Math.floor(now / 1000) + 300;
      const timers = vi.spyOn(globalThis, "setTimeout");
      const fetcher = vi.fn(async (url: string) => {
        const path = new URL(url, window.location.origin).pathname;
        if (path.endsWith("/auth/config"))
          return reply({
            configured: true,
            development: false,
            provider: "google",
          });
        if (path.endsWith("/auth/exchange")) return reply({ token });
        if (path.endsWith("/auth/logout"))
          return reply({ signed_out: true }, logoutStatus);
        if (path.endsWith("/platform/me"))
          return reply({
            role: portal === "operator" ? "operator" : "admin",
            tenant_id: portal === "operator" ? null : "default",
            session_expires_at: deadline,
          });
        if (path.endsWith("/platform/onboarding"))
          return reply({ profile: { name: "Synthetic workspace" } });
        if (path.endsWith("/platform/tenants") || path.endsWith("/studio/apps"))
          return reply({ items: [], total: 0 });
        throw new Error("Unexpected Google UI request: " + path);
      });
      vi.stubGlobal("fetch", fetcher);
      render(
        portal === "customer" ? <Dashboard canonical /> : <OperatorPortal />,
      );
      await screen.findByRole("button", { name: "Sign out" });
      return { fetcher, timers, deadline };
    }
    it("revokes server access on manual sign-out and returns to Google sign-in", async () => {
      const { fetcher } = await connected();
      fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
      await screen.findByRole("button", { name: "Sign in with Google" });
      expect(
        fetcher.mock.calls.some(([url]) => url.endsWith("/auth/logout")),
      ).toBe(true);
      expect(localStorage.length).toBeLessThanOrEqual(1);
      expect(
        [...Array(localStorage.length)]
          .map((_, index) => localStorage.getItem(localStorage.key(index)!))
          .join(""),
      ).not.toContain(token);
    });
    it("clears expired sessions without a server round trip or token-input fallback", async () => {
      const { timers, fetcher, deadline } = await connected();
      const expiry = await waitFor(() => {
        const timer = timers.mock.calls.find(
          ([, delay]) => Number(delay) > 290000 && Number(delay) <= 300000,
        )?.[0];
        expect(timer).toBeTypeOf("function");
        return timer as () => void;
      });
      vi.mocked(Date.now).mockReturnValue((deadline + 1) * 1000);
      act(expiry);
      await screen.findByRole("button", { name: "Sign in with Google" });
      expect(
        screen.getByText("Your session expired. Sign in again."),
      ).toBeInTheDocument();
      expect(
        fetcher.mock.calls.some(([url]) => url.endsWith("/auth/logout")),
      ).toBe(false);
      expect(
        screen.queryByPlaceholderText("Enter your access token"),
      ).not.toBeInTheDocument();
    });
    it("does not claim logout succeeded when server revocation fails", async () => {
      await connected(503);
      fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
      await screen.findByText(
        "Sign out could not be confirmed. Retry before closing this page.",
      );
      expect(
        screen.getByRole("button", { name: "Sign out" }),
      ).toBeInTheDocument();
    });
  },
);
