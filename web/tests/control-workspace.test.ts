import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  canonicalJson,
  parseCapability,
  type ExperienceDocument,
} from "@servinexa/contracts";
import { openApiEvidence } from "../../tests/fixtures/openapi";
import {
  ControlWorkspace,
  DraftNotSavedError,
  RecoveryEndedError,
  displayMenu,
} from "../lib/control-workspace";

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
    expect(url.startsWith("/servinexa-api/api/v1/control/")).toBe(true);
    expect(init.cache).toBe("no-store");
    const key = `${init.method ?? "GET"} ${url.replace("/servinexa-api/api/v1/control", "")}`;
    if (!(key in routes))
      throw new Error("Unexpected canonical request: " + key);
    return new Response(JSON.stringify(routes[key]), { status: 200 });
  });
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}
afterEach(() => vi.unstubAllGlobals());

describe("legacy customer UI canonical transport", () => {
  it("keeps the overview available without inventing usage when USSD is not configured", async () => {
    backend({
      [`GET /studio/apps/${appId}/usage`]: { configured: false },
      [`GET /studio/apps/${appId}`]: { ...app, version: 3 },
    });
    const result = await new ControlWorkspace(
      "fixture-ui-token",
      appId,
    ).request("/overview");
    expect(result).toEqual({ published_version: 3, ussd_configured: false });
  });
  it("retains real USSD counters when the channel is configured", async () => {
    backend({
      [`GET /studio/apps/${appId}/usage`]: {
        requests: "12",
        sessions: "4",
        response_characters: "120",
        billing_enabled: false,
      },
    });
    expect(
      await new ControlWorkspace("fixture-ui-token", appId).request(
        "/overview",
      ),
    ).toEqual({
      requests_total: 12,
      sessions_total: 4,
      published_version: 0,
      counter_scope: "selected_app_local_ussd",
    });
  });
  it.each([401, 403, 503])(
    "does not hide usage failures as an unconfigured channel (%s)",
    async (status) => {
      const fetcher = vi.fn(async (url: string) =>
        url.endsWith("/usage")
          ? new Response(JSON.stringify({ error: "ACCESS_DENIED" }), {
              status,
            })
          : new Response(JSON.stringify(app)),
      );
      vi.stubGlobal("fetch", fetcher);
      await expect(
        new ControlWorkspace("fixture-ui-token", appId).request("/overview"),
      ).rejects.toMatchObject({ status });
    },
  );
  it.each([false, true])(
    "preserves explicit native candidate support without deriving execution approval (%s)",
    async (native) => {
      backend({
        "GET /platform/me": {
          role: "admin",
          tenant_id: "default",
          ...(native
            ? {
                native_ussd_configured: true,
                scoped_production_configured: true,
                meta_onboarding_configured: true,
              }
            : {}),
        },
        "GET /platform/onboarding": {
          profile: { name: "Native candidate workspace" },
          production_configured: true,
          production_allowed: false,
        },
      });
      const identity = await new ControlWorkspace("fixture-admin").request<{
        native_ussd_configured?: true;
        scoped_production_configured?: true;
        meta_onboarding_configured?: true;
        production_allowed: boolean;
      }>("/me");
      expect(identity).toMatchObject({
        production_allowed: false,
      });
      expect(identity.native_ussd_configured).toBe(native ? true : undefined);
      expect(identity.scoped_production_configured).toBe(
        native ? true : undefined,
      );
      expect(identity.meta_onboarding_configured).toBe(
        native ? true : undefined,
      );
    },
  );
  it("preserves collect/action definitions, capability contracts, public API evidence and canvas through draft saving", async () => {
    const capability = parseCapability(fixture.capabilities[0]);
    const authored = {
      ...document,
      api_imports: {
        [`${capability.id}:${capability.contract_version}`]:
          openApiEvidence(capability),
      },
      api_connections: {
        [`${capability.id}:${capability.contract_version}`]: "a".repeat(32),
      },
    };
    const saved = { ...draft, ...authored };
    const fetcher = backend({
      [`GET /studio/apps/${appId}/drafts?offset=0`]: page([saved]),
      [`POST /studio/apps/${appId}/drafts`]: saved,
    });
    const api = new ControlWorkspace("fixture-ui-token").forApplication(appId);
    const loaded = await api.request<{
      experience: ExperienceDocument;
      generic: boolean;
    }>("/menu");
    expect(loaded.generic).toBe(true);
    expect(loaded.experience).toMatchObject(authored);
    await api.request("/drafts", {
      experience: loaded.experience,
      version: 0,
      title: "Synthetic draft",
    });
    const [, init] = fetcher.mock.calls.find(
      ([, init]) => init.method === "POST",
    )!;
    expect(JSON.parse(init.body as string)).toMatchObject({
      ...authored,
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

  it("keeps sandbox filtering on later catalogue pages without reading channel bindings", async () => {
    const first = { ...app, environment: "sandbox" };
    const second = { ...first, id: "b".repeat(32) };
    const fetcher = backend({
      "GET /studio/apps?environment=sandbox&limit=100&offset=0": {
        ...page([first]),
        total: 2,
      },
      "GET /studio/apps?environment=sandbox&limit=100&offset=1": {
        ...page([second]),
        total: 2,
      },
    });
    const result = await new ControlWorkspace("fixture-ui-token").request<{
      items: { id: string; environment: string }[];
    }>("/apps?environment=sandbox");
    expect(result.items.map((item) => [item.id, item.environment])).toEqual([
      [first.id, "sandbox"],
      [second.id, "sandbox"],
    ]);
    expect(
      fetcher.mock.calls.every(([url]) =>
        url.includes("/studio/apps?environment=sandbox"),
      ),
    ).toBe(true);
  });

  it("preserves production provenance and never forwards an attempted environment edit", async () => {
    const production = {
      ...app,
      environment: "production",
      source_application_id: "b".repeat(32),
    };
    const fetcher = backend({
      [`GET /studio/apps/${appId}`]: production,
      [`PATCH /studio/apps/${appId}`]: production,
      [`GET /connect/apps/${appId}/bindings`]: page([]),
    });
    const api = new ControlWorkspace("fixture-ui-token");
    const result = await api.request(
      `/apps/${appId}`,
      { name: "Renamed", environment: "sandbox" },
      "PATCH",
    );
    expect(result).toMatchObject({
      environment: "production",
      source_application_id: production.source_application_id,
    });
    const edit = fetcher.mock.calls.find(
      ([, init]) => init.method === "PATCH",
    )!;
    expect(JSON.parse(edit[1].body as string)).toEqual({
      name: "Renamed",
      description: "",
      status: "active",
    });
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

  it("retains canonical version IDs through numeric sorting and pagination for availability controls", async () => {
    backend({
      [`GET /studio/apps/${appId}/versions?limit=100&offset=0`]: page([
        {
          id: "version-three",
          version: 3,
          published_by: "Synthetic admin",
          published_at: 30,
        },
        {
          id: "version-one",
          version: 1,
          published_by: "Synthetic admin",
          published_at: 10,
        },
        {
          id: "version-two",
          version: 2,
          published_by: "Synthetic admin",
          published_at: 20,
        },
      ]),
    });
    const result = await new ControlWorkspace(
      "fixture-ui-token",
      appId,
    ).request<{
      items: { id: string; version: number }[];
      total: number;
    }>("/versions?sort=version&order=asc&limit=1&offset=1");
    expect(result.items).toMatchObject([{ id: "version-two", version: 2 }]);
    expect(result.total).toBe(3);
  });

  it.each(["active", "paused", "unpublished"] as const)(
    "projects app-level %s availability without equating publication with serving state",
    async (state) => {
      backend({
        "GET /studio/apps?limit=100&offset=0": page([
          {
            ...app,
            version: 3,
            availability: {
              state,
              revision: 2,
              changed_at: 1700000000,
              changed_by: "Synthetic admin",
              reason: "Synthetic reason",
            },
          },
        ]),
        [`GET /connect/apps/${appId}/bindings`]: page([]),
      });
      const result = await new ControlWorkspace("fixture-ui-token").request<{
        items: { status: string; published_version: number }[];
      }>("/apps");
      expect(result.items).toMatchObject([
        { status: state, published_version: 3 },
      ]);
    },
  );

  it("keeps an archived app paused even when its availability record is active", async () => {
    backend({
      "GET /studio/apps?limit=100&offset=0": page([
        {
          ...app,
          status: "archived",
          version: 3,
          availability: {
            state: "active",
            revision: 2,
            changed_at: 1700000000,
            changed_by: "Synthetic admin",
            reason: "Synthetic reason",
          },
        },
      ]),
      [`GET /connect/apps/${appId}/bindings`]: page([]),
    });
    const response = await new ControlWorkspace("fixture-ui-token").request<{
      items: { status: string; published_version: number }[];
    }>("/apps");
    expect(response.items).toMatchObject([
      { status: "paused", published_version: 3 },
    ]);
  });

  it("preserves scoped availability audit reasons and canonical version references", async () => {
    const details = {
      scope: "version",
      version_id: "immutable-version-two",
      previous_state: "active",
      state: "paused",
      reason: "Exact audit reason\nSecond line",
    };
    backend({
      [`GET /studio/apps/${appId}/audit`]: page([
        {
          id: "audit-entry",
          action: "version.availability.paused",
          actor_id: "Synthetic admin",
          resource_id: "immutable-version-two",
          created_at: 1700000000,
          details,
        },
      ]),
    });
    const response = await new ControlWorkspace(
      "fixture-ui-token",
      appId,
    ).request<{
      items: { details: typeof details }[];
    }>("/audit");
    expect(response.items[0].details).toEqual(details);
  });
});

describe("guided starter draft recovery", () => {
  const template = {
    ...document,
    name: "Synthetic guided starter",
    responses: {},
  };
  const created = { ...app, environment: "sandbox" };
  type Outcome = number | "network";
  function fixture(
    outcomes: Outcome[],
    existing: {
      drafts?: number;
      versions?: number;
      items?: unknown[];
      gone?: boolean;
    } = {},
  ) {
    const calls: string[] = [];
    const bodies: unknown[] = [];
    sent = bodies;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        const key = `${init.method ?? "GET"} ${url.replace("/servinexa-api/api/v1/control", "")}`;
        calls.push(key);
        const json = (value: unknown, status = 200) =>
          new Response(JSON.stringify(value), { status });
        if (key === "GET /studio/templates") return json({ items: [template] });
        if (key === "POST /studio/apps") return json(created, 201);
        if (key === `GET /studio/apps/${appId}`)
          return existing.gone
            ? json({ error: "NOT_FOUND" }, 404)
            : json(created);
        if (key === `GET /studio/apps/${appId}/versions?offset=0`)
          return json(page(existing.versions ? [{ id: "v", version: 1 }] : []));
        if (key === `GET /studio/apps/${appId}/drafts?offset=0`)
          return json(page(existing.items ?? (existing.drafts ? [draft] : [])));
        if (key === `POST /studio/apps/${appId}/drafts`) {
          bodies.push(JSON.parse(String(init.body)));
          const outcome = outcomes.shift() ?? 201;
          if (outcome === "network")
            throw new TypeError("synthetic network failure");
          return json(
            outcome === 201 ? draft : { error: "SECRET_PAYLOAD" },
            outcome,
          );
        }
        throw new Error("Unexpected canonical request: " + key);
      }),
    );
    return calls;
  }
  let sent: unknown[] = [];
  const drafts = (calls: string[]) =>
    calls.filter((call) => call === `POST /studio/apps/${appId}/drafts`).length;
  it("keeps the created empty app when the first draft is rejected and saves the corrected draft there", async () => {
    const calls = fixture([422]);
    const api = new ControlWorkspace("fixture-ui-token");
    const failure = await api
      .request("/apps", { name: "Shop", description: "", template: 0 })
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(DraftNotSavedError);
    expect(failure).toMatchObject({
      status: 422,
      application_id: appId,
      outcome: "rejected",
    });
    await api.request("/apps", {
      retry_application_id: appId,
      retry_mode: "save",
      name: "Shop",
      description: "",
      template: 0,
    });
    expect(calls.filter((call) => call === "POST /studio/apps")).toHaveLength(
      1,
    );
    expect(drafts(calls)).toBe(2);
    // Every first-draft insert carries the server-enforced guard.
    expect(sent).toHaveLength(2);
    expect(
      sent.every(
        (body) => (body as { first_draft?: boolean }).first_draft === true,
      ),
    ).toBe(true);
  });
  it("refuses to report another draft as this form's corrected draft", async () => {
    const calls = fixture([], { drafts: 1 });
    await expect(
      new ControlWorkspace("fixture-ui-token").request("/apps", {
        retry_application_id: appId,
        retry_mode: "save",
        name: "Shop",
        template: 0,
      }),
    ).rejects.toBeInstanceOf(RecoveryEndedError);
    expect(drafts(calls)).toBe(0);
  });
  it("ends recovery when a concurrent first draft wins the server guard", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        const key = `${init.method ?? "GET"} ${url.replace("/servinexa-api/api/v1/control", "")}`;
        if (key === `POST /studio/apps/${appId}/drafts`)
          return new Response(
            JSON.stringify({ error: "FIRST_DRAFT_CONFLICT" }),
            { status: 409 },
          );
        if (key === "GET /studio/templates")
          return new Response(JSON.stringify({ items: [template] }));
        if (key === "POST /studio/apps")
          return new Response(JSON.stringify(created), { status: 201 });
        throw new Error("Unexpected canonical request: " + key);
      }),
    );
    const failure = await new ControlWorkspace("fixture-ui-token")
      .request("/apps", { name: "Shop", template: 0 })
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(RecoveryEndedError);
    expect(failure).toMatchObject({ status: 409, application_id: appId });
  });
  it("keeps the created app ID for an unconfirmed save of a document near the size limit", async () => {
    const large = {
      ...template,
      canvas: {
        ...(template as { canvas: object }).canvas,
        notes: Array.from({ length: 1200 }, () => '"'.repeat(200)),
      },
    };
    fixture(["network"]);
    const base = globalThis.fetch as ReturnType<typeof vi.fn>;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) =>
        url.endsWith("/studio/templates")
          ? new Response(JSON.stringify({ items: [large] }))
          : base(url, init),
      ),
    );
    const failure = await new ControlWorkspace("fixture-ui-token")
      .request("/apps", { name: "Shop", template: 0 })
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(DraftNotSavedError);
    expect(failure).toMatchObject({
      application_id: appId,
      outcome: "unconfirmed",
    });
    expect((failure as DraftNotSavedError).attempt!.length).toBeGreaterThan(
      262144,
    );
  });
  it("ends recovery only for the pending app's own 404", async () => {
    fixture([], { gone: true });
    await expect(
      new ControlWorkspace("fixture-ui-token").request("/apps", {
        retry_application_id: appId,
        retry_mode: "save",
        name: "Shop",
        template: 0,
      }),
    ).rejects.toBeInstanceOf(RecoveryEndedError);
    // A missing clone source is an ordinary error that keeps recovery.
    fixture([]);
    const failure = await new ControlWorkspace("fixture-ui-token")
      .request("/apps", {
        retry_application_id: appId,
        retry_mode: "save",
        name: "Shop",
        template_application_id: "b".repeat(32),
      })
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect(failure).not.toBeInstanceOf(RecoveryEndedError);
  });
  it("never resends an unconfirmed draft and only reconciles what the server holds", async () => {
    let calls = fixture(["network"]);
    const failure = await new ControlWorkspace("fixture-ui-token")
      .request("/apps", { name: "Shop", template: 0 })
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(DraftNotSavedError);
    expect(failure).toMatchObject({
      status: 503,
      application_id: appId,
      outcome: "unconfirmed",
    });
    calls = fixture([]);
    await expect(
      new ControlWorkspace("fixture-ui-token").request("/apps", {
        retry_application_id: appId,
        retry_mode: "reconcile",
      }),
    ).rejects.toMatchObject({ status: 503, outcome: "unconfirmed" });
    expect(drafts(calls)).toBe(0);
    const attempt = (failure as DraftNotSavedError).attempt!;
    expect(attempt).toEqual(expect.any(String));
    // A draft from another tab is not attributed to this attempt.
    calls = fixture([], { drafts: 1 });
    await expect(
      new ControlWorkspace("fixture-ui-token").request("/apps", {
        retry_application_id: appId,
        retry_mode: "reconcile",
        retry_attempt: attempt,
      }),
    ).rejects.toBeInstanceOf(RecoveryEndedError);
    expect(drafts(calls)).toBe(0);
    // The attempt's own committed draft resolves recovery without a resend.
    calls = fixture([], {
      items: [{ ...draft, ...JSON.parse(attempt), id: "c".repeat(32) }],
    });
    await expect(
      new ControlWorkspace("fixture-ui-token").request("/apps", {
        retry_application_id: appId,
        retry_mode: "reconcile",
        retry_attempt: attempt,
      }),
    ).resolves.toMatchObject({ id: appId });
    expect(drafts(calls)).toBe(0);
    expect(calls).not.toContain("POST /studio/apps");
    expect(calls).not.toContain("GET /studio/templates");
  });
  it.each(["save", "reconcile"])(
    "refuses to reuse an app that already has a published version (%s)",
    async (mode) => {
      const calls = fixture([], { versions: 1 });
      await expect(
        new ControlWorkspace("fixture-ui-token").request("/apps", {
          retry_application_id: appId,
          retry_mode: mode,
          name: "Shop",
          template: 0,
        }),
      ).rejects.toBeInstanceOf(RecoveryEndedError);
      expect(drafts(calls)).toBe(0);
      expect(calls).not.toContain("POST /studio/apps");
    },
  );
});
