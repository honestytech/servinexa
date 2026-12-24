import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSsoClient } from "@servinexa/api-client";
import type { ExperienceDocument } from "@servinexa/contracts";
import { canvasDefinition, editCanvas } from "../lib/canvas-editing";
import { menuDocument } from "../lib/control-workspace";
import { fixtureMenu } from "./fixtures";
import Dashboard from "../components/dashboard";
import OperatorPortal from "../../admin-web/components/legacy-operator";
import { render } from "./render";
import { openAccountMenu } from "./account-menu";

vi.mock("../components/experience-canvas", () => ({
  default: ({
    document,
    onChange,
  }: {
    document: ExperienceDocument;
    onChange: (value: ExperienceDocument) => void;
  }) => (
    <div>
      <p data-testid="working-copy">
        {canvasDefinition(document).messages.entry}
      </p>
      <button
        onClick={() =>
          onChange(
            editCanvas(document, (value) => {
              value.messages.entry = "Unsaved authoring survives expiry";
            }),
          )
        }
      >
        Apply fixture edit
      </button>
    </div>
  ),
}));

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
  it.each(["customer", "operator"] as const)(
    "restores the %s portal only through the advertised same-origin endpoint",
    async (portal) => {
      const client = createSsoClient({
        endpoint: () => "/auth",
        storageKey: "restore-test",
        portal,
      });
      const config = {
        configured: true,
        development: false,
        session_restore: true,
      };
      const fetcher = vi.fn(async () =>
        reply({
          token,
          expires_at: Math.floor(Date.now() / 1000) + 300,
        }),
      );
      vi.stubGlobal("fetch", fetcher);
      expect(
        await client.complete({ ...config, session_restore: false }),
      ).toBeNull();
      expect(fetcher).not.toHaveBeenCalled();
      expect(await client.complete(config)).toBe(token);
      expect(fetcher).toHaveBeenLastCalledWith(
        "/auth/session",
        expect.objectContaining({
          method: "POST",
          credentials: "same-origin",
          cache: "no-store",
          redirect: "error",
          body: JSON.stringify({ portal }),
        }),
      );
      expect(localStorage.length).toBe(0);
      expect(sessionStorage.length).toBe(0);
      fetcher.mockImplementationOnce(async () => reply({}, 401));
      expect(await client.complete(config)).toBeNull();
      fetcher.mockImplementationOnce(async () => reply({}, 503));
      await expect(client.complete(config)).rejects.toThrow(
        "could not be restored",
      );
      for (const result of [
        { token, expires_at: Math.floor(Date.now() / 1000) - 1 },
        { token: "provider.jwt.token", expires_at: Date.now() },
        ...(portal === "operator"
          ? [
              {
                token: "svx_email_session_" + "e".repeat(43),
                expires_at: Date.now(),
              },
            ]
          : []),
      ]) {
        fetcher.mockImplementationOnce(async () => reply(result));
        await expect(client.complete(config)).rejects.toThrow(
          "SSO sign-in was rejected.",
        );
      }
    },
  );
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
    async function connected(
      logoutStatus = 200,
      workspace = false,
      actor = "member.synthetic",
      restored = false,
    ) {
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
      if (restored)
        window.history.replaceState(
          null,
          "",
          portal === "customer" ? "/studio" : "/admin",
        );
      else callback(portal);
      const deadline = Math.floor(now / 1000) + 300;
      const timers = vi.spyOn(globalThis, "setTimeout");
      const app = {
        id: "a".repeat(32),
        tenant_id: "default",
        name: "Synthetic app",
        description: "",
        status: "active",
        environment: "sandbox",
        version: 0,
        created_at: 1700000000,
      };
      const document = menuDocument({
        ...fixtureMenu(),
        invalid_choice_text: "",
      });
      const page = (items: unknown[]) => ({
        items,
        total: items.length,
        limit: 50,
        offset: 0,
      });
      const fetcher = vi.fn(async (url: string) => {
        const path = new URL(url, window.location.origin).pathname;
        if (path.endsWith("/auth/config"))
          return reply({
            configured: true,
            development: false,
            provider: "google",
            ...(restored ? { session_restore: true } : {}),
          });
        if (path.endsWith("/auth/session"))
          return reply({ token, expires_at: deadline });
        if (path.endsWith("/auth/exchange")) return reply({ token });
        if (path.endsWith("/auth/logout"))
          return reply({ signed_out: true }, logoutStatus);
        if (path.endsWith("/platform/me"))
          return reply({
            role: portal === "operator" ? "operator" : "admin",
            actor_id: actor,
            tenant_id: portal === "operator" ? null : "default",
            session_expires_at: deadline,
          });
        if (path.endsWith("/platform/onboarding"))
          return reply({ profile: { name: "Synthetic workspace" } });
        if (path.endsWith("/platform/tenants") || path.endsWith("/studio/apps"))
          return reply(page(workspace ? [app] : []));
        if (workspace) {
          if (path.endsWith("/studio/sandbox-usage")) return reply(null);
          if (path.endsWith("/studio/apps/" + app.id)) return reply(app);
          if (path.endsWith("/drafts"))
            return reply(
              page([
                {
                  ...document,
                  id: "d".repeat(32),
                  title: "Initial draft",
                  base_version: 0,
                  revision: 1,
                  status: "draft",
                  created_at: 1700000000,
                },
              ]),
            );
          if (path.endsWith("/versions") || path.endsWith("/audit"))
            return reply(page([]));
          if (path.endsWith("/usage"))
            return reply({ requests: "0", sessions: "0" });
        }
        throw new Error("Unexpected Google UI request: " + path);
      });
      vi.stubGlobal("fetch", fetcher);
      const view = render(
        portal === "customer" ? <Dashboard canonical /> : <OperatorPortal />,
      );
      // The workspace keeps Sign out in its closed account menu.
      await screen.findByRole("button", { name: "Sign out", hidden: true });
      return { fetcher, timers, deadline, view };
    }
    it("opens the authorized workspace after a fresh mount without another Google exchange", async () => {
      const { fetcher } = await connected(200, false, "member.synthetic", true);
      expect(
        fetcher.mock.calls.some(([url]) => url.endsWith("/auth/session")),
      ).toBe(true);
      expect(
        fetcher.mock.calls.some(([url]) => url.endsWith("/auth/exchange")),
      ).toBe(false);
      expect(
        screen.queryByRole("button", { name: "Sign in with Google" }),
      ).not.toBeInTheDocument();
    });
    it("revokes server access on manual sign-out and returns to Google sign-in", async () => {
      const { fetcher } = await connected();
      openAccountMenu();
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
      openAccountMenu();
      fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
      await screen.findByText(
        "Sign out could not be confirmed. Retry before closing this page.",
      );
      expect(
        screen.getByRole("button", { name: "Sign out", hidden: true }),
      ).toBeInTheDocument();
    });
    if (portal === "customer") {
      it("warns when tab recovery storage is unavailable without blocking app editing", async () => {
        await connected(200, true);
        vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
          throw new DOMException("Quota exceeded", "QuotaExceededError");
        });
        fireEvent.click(
          await screen.findByRole("button", {
            name: "Open workspace for Synthetic app",
          }),
        );
        await screen.findByText(
          "Browser recovery is unavailable. Save your draft before your session expires.",
        );
        await waitFor(() =>
          expect(
            screen.getByRole("button", { name: "Refresh data" }),
          ).toBeEnabled(),
        );
        fireEvent.click(screen.getByRole("button", { name: "Menu Studio" }));
        fireEvent.click(
          screen.getByRole("button", { name: "Apply fixture edit" }),
        );
        expect(screen.getByTestId("working-copy")).toHaveTextContent(
          "Unsaved authoring survives expiry",
        );
      });
      it.each([true, false])(
        "recovers applied edits across expiry and a real callback remount only for the same author (%s)",
        async (sameAuthor) => {
          const first = await connected(200, true);
          fireEvent.click(
            await screen.findByRole("button", {
              name: "Open workspace for Synthetic app",
            }),
          );
          await waitFor(() =>
            expect(
              screen.getByRole("button", { name: "Refresh data" }),
            ).toBeEnabled(),
          );
          fireEvent.click(screen.getByRole("button", { name: "Menu Studio" }));
          fireEvent.click(
            screen.getByRole("button", { name: "Apply fixture edit" }),
          );
          expect(screen.getByTestId("working-copy")).toHaveTextContent(
            "Unsaved authoring survives expiry",
          );
          const expiry = first.timers.mock.calls.find(
            ([, delay]) => Number(delay) > 290000 && Number(delay) <= 300000,
          )![0] as () => void;
          vi.mocked(Date.now).mockReturnValue((first.deadline + 1) * 1000);
          act(expiry);
          await screen.findByRole("button", { name: "Sign in with Google" });
          expect(sessionStorage.getItem("servinexa-studio-recovery")).toContain(
            "Unsaved authoring survives expiry",
          );
          expect(
            sessionStorage.getItem("servinexa-studio-recovery"),
          ).not.toContain(token);
          first.view.unmount();
          const second = await connected(
            200,
            true,
            sameAuthor ? "member.synthetic" : "member.other",
          );
          if (sameAuthor) {
            await waitFor(() =>
              expect(screen.getByTestId("working-copy")).toHaveTextContent(
                "Unsaved authoring survives expiry",
              ),
            );
            await waitFor(() =>
              expect(
                screen.getByRole("button", { name: "Refresh data" }),
              ).toBeEnabled(),
            );
            vi.spyOn(window, "confirm").mockReturnValue(true);
            fireEvent.click(
              screen.getByRole("button", {
                name: /^Account: workspace, language, sign out/,
              }),
            );
            fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
            await screen.findByRole("button", { name: "Sign in with Google" });
            expect(
              sessionStorage.getItem("servinexa-studio-recovery"),
            ).toBeNull();
          } else {
            await screen.findByRole("button", {
              name: "Open workspace for Synthetic app",
            });
            expect(
              screen.queryByTestId("working-copy"),
            ).not.toBeInTheDocument();
            expect(
              second.fetcher.mock.calls.some(([url]) =>
                url.endsWith("/studio/apps/" + "a".repeat(32)),
              ),
            ).toBe(false);
          }
        },
      );
    }
  },
);
