import { describe, expect, it, vi } from "vitest";
import { Api, ApiError } from "../lib/api";
import { fixtureMenu } from "./fixtures";

describe("API contract", () => {
  it("sends in-memory bearer auth, exact JSON, optimistic version and no-store requests", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ version: 8, menu: fixtureMenu() })));
    vi.stubGlobal("fetch", fetchMock);
    const menu = fixtureMenu();
    await new Api("test-only-token", "/backend/").request("/menu", { version: 7, menu }, "PUT");
    expect(fetchMock).toHaveBeenCalledWith("/backend/admin/api/menu", expect.objectContaining({
      method: "PUT", cache: "no-store",
      headers: { Authorization: "Bearer test-only-token", "Content-Type": "application/json" },
      body: JSON.stringify({ version: 7, menu }),
    }));
  });
  it.each([
    [401, "Token rejected"], [403, "Your role"], [409, "Version conflict"], [503, "AI unavailable"],
  ])("shows actionable errors for HTTP %s", async (status, message) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response('{"error":"detail"}', { status })));
    await expect(new Api("fixture-token").request("/menu")).rejects.toThrow(message);
  });
  it("handles unavailable networks and non-JSON responses rather than inventing data", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    await expect(new Api("fixture-token").request("/overview")).rejects.toBeInstanceOf(ApiError);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("<html>not JSON</html>")));
    await expect(new Api("fixture-token").request("/menu")).rejects.toThrow("invalid JSON");
  });
  it("scopes every workspace API while keeping identity and app management unscoped", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}"));
    // Each fetch must return a fresh response because JSON consumes its body.
    fetchMock.mockImplementation(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);
    const scoped = new Api("fixture-token").forApplication("customer-app");
    for (const path of ["/menu", "/versions/1", "/drafts", "/audit", "/overview", "/preview", "/ai/propose", "/outbox"]) await scoped.request(path);
    for (const [, request] of fetchMock.mock.calls) expect(request.headers["X-USSD-Application-ID"]).toBe("customer-app");
    fetchMock.mockClear();
    for (const path of ["/me", "/apps", "/apps/customer-app"]) await scoped.request(path);
    for (const [, request] of fetchMock.mock.calls) expect(request.headers["X-USSD-Application-ID"]).toBeUndefined();
    await scoped.forApplication(null).request("/menu");
    expect(fetchMock.mock.lastCall![1].headers["X-USSD-Application-ID"]).toBeUndefined();
  });
});
