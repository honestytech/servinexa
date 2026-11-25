import { fireEvent, screen, waitFor } from "@testing-library/react";
import { randomBytes } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import MetaReviewPage from "../../admin-web/app/meta-review/page";
import { metaReviewApi } from "../../admin-web/lib/meta-review-api";
import { render } from "./render";

const fixturePassword = randomBytes(32).toString("hex");
beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
function fixture(failLogin = false) {
  let logged = false,
    outcome: string | null = null;
  const fetch = vi.fn(async (url: string, options: RequestInit) => {
    const path = new URL(url, "https://fixture.example").pathname;
    expect(path).toContain("/control/api/meta-review");
    expect(options.credentials).toBe("same-origin");
    expect(options.headers ?? {}).not.toHaveProperty("Authorization");
    if (path.endsWith("/login")) {
      if (failLogin) return new Response("{}", { status: 401 });
      logged = true;
      return Response.json({ authenticated: true });
    }
    if (path.endsWith("/logout")) {
      logged = false;
      return Response.json({ authenticated: false });
    }
    if (!logged) return new Response("{}", { status: 401 });
    if (path.endsWith("/session"))
      return Response.json({
        authenticated: true,
        sandbox: {
          label: "Synthetic Meta review sandbox",
          descriptor: {
            synthetic: true,
            read_only: true,
            record: "review-sample-001",
          },
        },
      });
    if (path.endsWith("/confirmations"))
      return Response.json({
        challenge: "00000000-0000-4000-8000-000000000001",
        expires_at: 500,
      });
    if (path.endsWith("/send")) {
      outcome = "accepted";
      return Response.json({ outcome });
    }
    return Response.json({
      configured: true,
      template: "review_fixture",
      language: "en_US",
      masked_recipient: "••••••99",
      outcome,
    });
  });
  vi.stubGlobal("fetch", fetch);
  render(<MetaReviewPage />);
  return fetch;
}
async function enterCredentials() {
  const username = await screen.findByRole("textbox", {
    name: "Reviewer username",
  });
  await waitFor(() => expect(username).toBeEnabled());
  fireEvent.change(username, { target: { value: "review_" + "a".repeat(32) } });
  fireEvent.change(screen.getByLabelText(/Reviewer password/), {
    target: { value: fixturePassword },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Sign in to review sandbox" }),
  );
}
describe("dedicated reviewer page with the existing confirmed send UI", () => {
  it("restores only the reviewer cookie, has no Google/OTP, confirms once and clears all local review state on logout", async () => {
    const fetch = fixture();
    await enterCredentials();
    await screen.findByText("review_fixture", {}, { timeout: 5000 });
    expect(
      screen.queryByText(/allowlisted Servinexa Google operators/),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText("Reviewer password"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(/shared last outcome may originate from an Operator/),
    ).toBeInTheDocument();
    expect(fetch.mock.calls.some(([path]) => path.includes("/send"))).toBe(
      false,
    );
    fireEvent.click(screen.getByRole("button", { name: "Send test message" }));
    await screen.findByRole("dialog");
    expect(fetch.mock.calls.some(([path]) => path.includes("/send"))).toBe(
      false,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Confirm and send once" }),
    );
    await screen.findByText(/Meta accepted the request/);
    fireEvent.click(
      screen.getByRole("button", { name: "Sign out of review sandbox" }),
    );
    const username = await screen.findByRole("textbox", {
      name: "Reviewer username",
    });
    await waitFor(() => expect(username).toBeEnabled());
    expect(username).toHaveValue("");
    expect(screen.getByLabelText(/Reviewer password/)).toHaveValue("");
    expect(screen.queryByText("review_fixture")).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    for (const [path, options] of fetch.mock.calls) {
      expect(path).not.toMatch(/auth\/|google|otp|platform\/|tenants/);
      expect(options.headers ?? {}).not.toHaveProperty("Authorization");
    }
    const stored = JSON.stringify(window.localStorage);
    expect(stored).not.toContain(fixturePassword);
    expect(stored).not.toContain("mr1_");
  }, 15000);
  it("shows safe failed-login feedback and clears passwords without provider details", async () => {
    fixture(true);
    await enterCredentials();
    await screen.findByText(/Login unavailable/);
    expect(screen.getByLabelText(/Reviewer password/)).toHaveValue("");
    expect(
      screen.queryByRole("button", { name: "Send test message" }),
    ).not.toBeInTheDocument();
  });
  it("its request port cannot access any normal Operator/customer route", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const api = metaReviewApi(vi.fn());
    for (const path of [
      "/platform/me",
      "/operator/whatsapp-review",
      "/meta-review?tenant_id=customer",
      "/meta-review/../platform/me",
    ])
      await expect(api.request(path)).rejects.toThrow(
        "outside dedicated sandbox",
      );
    expect(fetch).not.toHaveBeenCalled();
  });
});
