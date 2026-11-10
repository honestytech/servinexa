import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { canonicalJson, type ExperienceDocument } from "@servinexa/contracts";
import { ControlWorkspace, displayMenu } from "../lib/control-workspace";

const appId = "a".repeat(32),
  draftId = "d".repeat(32);
const fixture = JSON.parse(
  readFileSync("../demos/status-inquiry.mock.json", "utf8"),
);
const document: ExperienceDocument = {
  definition: canonicalJson(fixture.experience),
  capabilities: canonicalJson(fixture.capabilities, false),
  canvas: {
    names: { identifier: "Synthetic identifier" },
    positions: { identifier: { x: 21, y: 42 } },
  },
};
const app = {
  id: appId,
  tenant_id: "default",
  name: "Synthetic app",
  description: "",
  status: "active",
  version: 0,
  created_at: 1700000000,
};
const draft = {
  ...document,
  id: draftId,
  title: "Synthetic draft",
  base_version: 0,
  revision: 1,
  status: "draft",
  created_at: 1700000000,
};
const page = (items: unknown[]) => ({
  items,
  total: items.length,
  limit: 50,
  offset: 0,
});

function backend(extra: Record<string, unknown> = {}) {
  const routes: Record<string, unknown> = {
    [`GET /studio/apps/${appId}`]: app,
    [`GET /studio/apps/${appId}/versions?offset=0`]: page([]),
    [`GET /studio/apps/${appId}/drafts?offset=0`]: page([draft]),
    ...extra,
  };
  const fetcher = vi.fn(async (url: string, init: RequestInit) => {
    expect(url.startsWith("/servinexa-api/control/api/")).toBe(true);
    expect(init.cache).toBe("no-store");
    const key = `${init.method ?? "GET"} ${url.replace("/servinexa-api/control/api", "")}`;
    if (!(key in routes))
      throw new Error("Unexpected canonical request: " + key);
    return new Response(JSON.stringify(routes[key]), { status: 200 });
  });
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}
afterEach(() => vi.unstubAllGlobals());

describe("legacy customer UI canonical transport", () => {
  it("preserves collect/action definitions, capability contracts and canvas through draft saving", async () => {
    const fetcher = backend({ [`POST /studio/apps/${appId}/drafts`]: draft });
    const api = new ControlWorkspace("fixture-ui-token").forApplication(appId);
    const loaded = await api.request<{
      experience: ExperienceDocument;
      generic: boolean;
    }>("/menu");
    expect(loaded.generic).toBe(true);
    expect(loaded.experience).toMatchObject(document);
    await api.request("/drafts", {
      experience: loaded.experience,
      version: 0,
      title: "Synthetic draft",
    });
    const [, init] = fetcher.mock.calls.find(
      ([, init]) => init.method === "POST",
    )!;
    expect(JSON.parse(init.body as string)).toMatchObject({
      ...document,
      title: "Synthetic draft",
      base_version: 0,
    });
  });

  it("rejects saving a display-only menu projection over a canonical workflow", async () => {
    const fetcher = backend();
    const api = new ControlWorkspace("fixture-ui-token", appId);
    await expect(
      api.request("/drafts", { menu: displayMenu(document), version: 0 }),
    ).rejects.toMatchObject({ status: 422 });
    expect(
      fetcher.mock.calls.every(
        ([, init]) => !init.method || init.method === "GET",
      ),
    ).toBe(true);
  });

  it("publishes exactly the loaded draft revision and preserves backend conflict rejection", async () => {
    const fetcher = vi.fn(async (_url: string, init: RequestInit) => {
      expect(JSON.parse(init.body as string)).toEqual({ revision: 1 });
      return new Response(JSON.stringify({ error: "DRAFT_CONFLICT" }), {
        status: 409,
      });
    });
    vi.stubGlobal("fetch", fetcher);
    const api = new ControlWorkspace("fixture-ui-token", appId);
    await expect(
      api.request(`/drafts/${draftId}/publish`, {}),
    ).rejects.toMatchObject({ status: 409 });
    expect(fetcher).not.toHaveBeenCalled();
    await expect(
      api.request(`/drafts/${draftId}/publish`, { revision: 1 }),
    ).rejects.toMatchObject({ status: 409 });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("maps real viewer identity without granting editing, publication or production access", async () => {
    backend({
      "GET /platform/me": {
        role: "viewer",
        tenant_id: "default",
        actor_id: "synthetic-viewer",
      },
      "GET /platform/onboarding": { profile: { name: "Synthetic tenant" } },
    });
    expect(
      await new ControlWorkspace("fixture-viewer").request("/me"),
    ).toMatchObject({
      role: "viewer",
      can_edit: false,
      can_publish: false,
      production_allowed: false,
      customer: { id: "default", name: "Synthetic tenant" },
    });
  });

  it("rejects operator identity from the customer workspace without contacting a legacy service", async () => {
    const fetcher = backend({
      "GET /platform/me": { role: "operator", tenant_id: null },
    });

    await expect(
      new ControlWorkspace("fixture-operator").request("/me"),
    ).rejects.toMatchObject({ status: 403 });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])(
    "distinguishes configured production from tenant approval (%s)",
    async (allowed) => {
      backend({
        "GET /platform/me": { role: "admin", tenant_id: "default" },
        "GET /platform/onboarding": {
          profile: { name: "Synthetic tenant" },
          production_configured: true,
          production_allowed: allowed,
        },
      });
      expect(
        await new ControlWorkspace("fixture-admin").request("/me"),
      ).toMatchObject({
        production_configured: true,
        production_allowed: allowed,
      });
    },
  );

  it("rejects unavailable operations and document bytes without network fallback", async () => {
    const fetcher = backend(),
      api = new ControlWorkspace("fixture-ui-token", appId);
    for (const path of ["/outbox", "/ai/usage", "/onboarding/documents"])
      await expect(api.request(path)).rejects.toMatchObject({ status: 501 });
    await expect(
      api.upload(
        "/unsupported",
        new File(["synthetic"], "test.pdf", { type: "application/pdf" }),
      ),
    ).rejects.toMatchObject({ status: 501 });
    await expect(
      api.download("/unsupported", "test.pdf"),
    ).rejects.toMatchObject({ status: 501 });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("loads every canonical catalogue page instead of silently hiding later applications", async () => {
    const other = { ...app, id: "b".repeat(32) };
    backend({
      "GET /studio/apps?limit=100&offset=0": { ...page([app]), total: 2 },
      "GET /studio/apps?limit=100&offset=1": {
        ...page([other]),
        total: 2,
        offset: 1,
      },
      [`GET /connect/apps/${appId}/bindings`]: page([]),
      [`GET /connect/apps/${other.id}/bindings`]: page([]),
    });
    const result = await new ControlWorkspace("fixture-ui-token").request<{
      items: { id: string; short_code: string }[];
    }>("/apps");
    expect(result.items.map((item) => item.id)).toEqual([appId, other.id]);
    expect(result.items.every((item) => item.short_code === "")).toBe(true);
  });

  it("translates legacy history sorting and pagination without unsupported canonical query parameters", async () => {
    backend({
      [`GET /studio/apps/${appId}/drafts?limit=100&offset=0`]: page([
        { ...draft, title: "Zulu" },
        { ...draft, id: "e".repeat(32), title: "Alpha" },
      ]),
    });
    const result = await new ControlWorkspace(
      "fixture-ui-token",
      appId,
    ).request<{ items: { title: string }[]; total: number }>(
      "/drafts?sort=title&order=asc&limit=1&offset=1",
    );
    expect(result.items.map((item) => item.title)).toEqual(["Zulu"]);
    expect(result.total).toBe(2);
  });
});
