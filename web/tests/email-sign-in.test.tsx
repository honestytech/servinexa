import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { EmailSignIn, EmailSignInSetup } from "../components/email-sign-in";
import Dashboard from "../components/dashboard";
import OperatorPortal from "../../admin-web/components/legacy-operator";
import { ControlWorkspace } from "../lib/control-workspace";
import { render } from "./render";
import { openAccountMenu } from "./account-menu";

const credential = "svx_email_session_" + "e".repeat(43);
const challenge = {
  challenge_id: "c".repeat(43),
  expires_in: 600,
  retry_after: 60,
};
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
});
async function enterEmail() {
  fireEvent.click(screen.getByRole("button", { name: "Continue with email" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Email address" }), {
    target: { value: "Developer@Example.test" },
  });
  await act(async () => {
    fireEvent.click(
      screen.getByRole("button", { name: "Send verification code" }),
    );
  });
  return screen.findByRole("textbox", { name: "Verification code" });
}
it.each(["login", "signup"] as const)(
  "verifies %s with an email code, preserving leading zeros and keeping credentials out of storage",
  async (intent) => {
    const complete = vi.fn();
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(Response.json(challenge, { status: 202 }))
      .mockResolvedValueOnce(Response.json({ token: credential }));
    vi.stubGlobal("fetch", fetcher);
    render(<EmailSignIn intent={intent} onComplete={complete} />);
    const code = await enterEmail();
    expect(JSON.parse(fetcher.mock.calls[0]![1].body)).toEqual({
      email: "developer@example.test",
      intent,
      language: "en",
    });
    expect(code).toHaveFocus();
    fireEvent.change(code, { target: { value: "001234" } });
    expect(
      screen.getByRole("button", { name: "Verify and continue" }),
    ).toBeDisabled();
    fireEvent.change(code, { target: { value: "00123456" } });
    fireEvent.keyDown(code, { key: "Enter" });
    await waitFor(() => expect(complete).toHaveBeenCalledWith(credential));
    expect(JSON.parse(fetcher.mock.calls[1]![1].body)).toEqual({
      challenge_id: challenge.challenge_id,
      code: "00123456",
    });
    expect(sessionStorage.length).toBe(0);
    expect(
      [...Array(localStorage.length)]
        .map((_, index) => localStorage.getItem(localStorage.key(index)!))
        .join(""),
    ).not.toContain(credential);
  },
);
it("keeps a rejected code recoverable without exposing provider response details", async () => {
  const complete = vi.fn();
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(Response.json(challenge, { status: 202 }))
      .mockResolvedValueOnce(
        Response.json({ error: "private provider failure" }, { status: 401 }),
      ),
  );
  render(<EmailSignIn intent="login" onComplete={complete} />);
  fireEvent.change(await enterEmail(), { target: { value: "87654321" } });
  fireEvent.click(screen.getByRole("button", { name: "Verify and continue" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "The code could not be verified. Check it or request a new one.",
  );
  expect(
    screen.queryByText("private provider failure"),
  ).not.toBeInTheDocument();
  expect(complete).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Change email" })).toBeEnabled();
});
it("expires the code and permits resending without requiring the old code", async () => {
  let time = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => time);
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json(challenge, { status: 202 }))
    .mockResolvedValueOnce(
      Response.json(
        { ...challenge, challenge_id: "d".repeat(43) },
        { status: 202 },
      ),
    );
  vi.stubGlobal("fetch", fetcher);
  render(<EmailSignIn intent="login" onComplete={vi.fn()} />);
  const code = await enterEmail();
  expect(code).toHaveValue("");
  expect(screen.getByRole("button", { name: "Resend in 60s" })).toBeDisabled();
  time += 601000;
  expect(
    await screen.findByText(
      "This code has expired. Request a new code.",
      {},
      { timeout: 2000 },
    ),
  ).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Verify and continue" }),
  ).toBeDisabled();
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Send a new code" }));
  });
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(
    screen.queryByText("This code has expired. Request a new code."),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("textbox", { name: "Verification code" }),
  ).toHaveValue("");
  fireEvent.click(screen.getByRole("button", { name: "Change email" }));
  expect(
    screen.queryByRole("textbox", { name: "Verification code" }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Email address" })).toHaveFocus();
});
it("does not claim delivery succeeded when the mail service rejects the request", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValue(Response.json({ code: "12345678" }, { status: 503 })),
  );
  render(<EmailSignIn intent="signup" onComplete={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: "Continue with email" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Email address" }), {
    target: { value: "new@example.test" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Send verification code" }),
  );
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "The code could not be sent.",
  );
  expect(
    screen.queryByRole("textbox", { name: "Verification code" }),
  ).not.toBeInTheDocument();
  expect(screen.queryByText("12345678")).not.toBeInTheDocument();
});
it("links email to the authenticated account without exchanging or replacing its session", async () => {
  const googleCredential = "svx_session_" + "g".repeat(43);
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json(challenge, { status: 202 }))
    .mockResolvedValueOnce(Response.json({ linked: true }));
  vi.stubGlobal("fetch", fetcher);
  render(<EmailSignInSetup client={new ControlWorkspace(googleCredential)} />);
  fireEvent.click(screen.getByRole("button", { name: "Email sign-in" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Email address" }), {
    target: { value: "developer@example.test" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Send verification code" }),
  );
  fireEvent.change(
    await screen.findByRole("textbox", { name: "Verification code" }),
    {
      target: { value: "00123456" },
    },
  );
  fireEvent.click(screen.getByRole("button", { name: "Enable email sign-in" }));
  expect(
    await screen.findByText(
      "Email sign-in is enabled for your existing account and workspace.",
    ),
  ).toBeVisible();
  for (const [url, init] of fetcher.mock.calls) {
    expect(url).toMatch(/\/auth\/email\/link\/(start|verify)$/);
    expect(new Headers(init.headers).get("Authorization")).toBe(
      "Bearer " + googleCredential,
    );
    expect(JSON.parse(init.body)).not.toHaveProperty("intent");
  }
});
it("connects the email session to the existing customer workspace flow and revokes it on sign-out", async () => {
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/auth/config"))
      return Response.json({
        configured: true,
        development: false,
        provider: "google",
        signup_enabled: true,
        email_code: { configured: true, code_length: 8 },
      });
    if (url.endsWith("/auth/email/start"))
      return Response.json(challenge, { status: 202 });
    if (url.endsWith("/auth/email/verify"))
      return Response.json({ token: credential });
    expect(new Headers(init?.headers).get("Authorization")).toBe(
      "Bearer " + credential,
    );
    if (url.endsWith("/platform/me"))
      return Response.json({
        role: "admin",
        actor_id: "member.email",
        tenant_id: "default",
        session_expires_at: Math.floor(Date.now() / 1000) + 3600,
      });
    if (url.endsWith("/platform/onboarding"))
      return Response.json({
        profile: { name: "Email workspace" },
      });
    if (url.includes("/studio/apps"))
      return Response.json({ items: [], total: 0, limit: 50, offset: 0 });
    if (url.endsWith("/auth/logout"))
      return Response.json({ signed_out: true });
    throw new Error("Unexpected request: " + url);
  });
  vi.stubGlobal("fetch", fetcher);
  render(<Dashboard canonical />);
  await screen.findByRole("button", { name: "Continue with email" });
  fireEvent.change(await enterEmail(), { target: { value: "00123456" } });
  fireEvent.click(screen.getByRole("button", { name: "Verify and continue" }));
  await screen.findByRole("button", { name: "Sign out", hidden: true });
  openAccountMenu();
  fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
  await screen.findByRole("button", { name: "Sign in with Google" });
  expect(fetcher.mock.calls.some(([url]) => url.endsWith("/auth/logout"))).toBe(
    true,
  );
});
it("never displays customer email sign-in on the Operator portal", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      Response.json({
        configured: true,
        development: false,
        provider: "google",
        email_code: { configured: true, code_length: 8 },
      }),
    ),
  );
  render(<OperatorPortal />);
  await screen.findByRole("button", { name: "Sign in with Google" });
  expect(
    screen.queryByRole("button", { name: "Continue with email" }),
  ).not.toBeInTheDocument();
});
