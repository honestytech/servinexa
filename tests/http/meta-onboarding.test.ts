import { randomBytes } from "node:crypto";
import { createApp } from "../../apps/api/src/app.js";
import type { Pool, PoolClient } from "pg";
import { describe, expect, it, vi } from "vitest";
import {
  MetaOnboardingService,
  type MetaOnboardingBinding,
  type MetaOnboardingRecord,
  type MetaOnboardingRepository,
  type MetaOnboardingCommitAuthorization,
} from "../../apps/api/src/application/meta-onboarding.js";
import {
  metaOnboardingConfiguration,
  metaOnboardingSettings,
} from "../../apps/api/src/config/meta-onboarding.js";
import { registerMetaOnboarding } from "../../apps/api/src/http/meta-onboarding.js";
import { MetaOnboardingGraphClient } from "../../apps/api/src/infrastructure/meta-onboarding-graph.js";
import {
  metaOnboardingCryptography,
  metaOnboardingCredentialScope,
  PostgresMetaOnboardingRepository,
} from "../../apps/api/src/infrastructure/meta-onboarding.js";
import { MetaProtection } from "../../apps/api/src/infrastructure/meta-graph.js";
import type {
  EgressPolicy,
  PinnedTransport,
} from "../../apps/api/src/infrastructure/http-egress.js";
import type { PreparedRequest } from "../../apps/api/src/application/connectors.js";
import { ControlRejected } from "../../apps/api/src/application/control-policy.js";

const config = {
  appId: "123456",
  configurationId: "789012",
  appSecret: "a".repeat(32),
  debugToken: "server-debug-token".repeat(2),
  graphVersion: "v27.0",
  graphAddresses: ["157.240.1.1"],
  studioOrigin: "https://studio.example.com",
  approvalReference: "actual-app-review-reference",
};
const scope = { tenantId: "customer-a", applicationId: "a".repeat(32) };
const assets = {
  metaAppId: config.appId,
  wabaId: "234567",
  phoneNumberId: "345678",
  graphVersion: "v27.0",
  expiresAt: 9000,
};
class MemoryRepository implements MetaOnboardingRepository {
  readonly transaction = Object.freeze({ kind: "synthetic-transaction" });
  records = new Map<string, MetaOnboardingRecord>();
  codes = new Set<string>();
  private matching(binding: MetaOnboardingBinding, id: string) {
    const record = this.records.get(id);
    return record && JSON.stringify(record.binding) === JSON.stringify(binding)
      ? record
      : undefined;
  }
  async create(record: MetaOnboardingRecord) {
    if (
      [...this.records.values()].some(
        (item) => item.idempotencyKey === record.idempotencyKey,
      )
    )
      throw new ControlRejected(409, "META_ONBOARDING_IDEMPOTENCY_CONFLICT");
    this.records.set(record.id, structuredClone(record));
  }
  async get(binding: MetaOnboardingBinding, id: string) {
    return structuredClone(this.matching(binding, id));
  }
  async claim(
    binding: MetaOnboardingBinding,
    id: string,
    state: string,
    code: string,
    now: number,
  ) {
    const record = this.matching(binding, id);
    if (
      !record ||
      record.phase !== "pending" ||
      record.stateDigest !== state ||
      record.expiresAt <= now ||
      this.codes.has(code)
    )
      return false;
    this.codes.add(code);
    record.phase = "exchange_claimed";
    return true;
  }
  async prepareSubscription(
    binding: MetaOnboardingBinding,
    id: string,
    verified: typeof assets,
  ) {
    Object.assign(this.matching(binding, id)!, {
      phase: "subscription_claimed",
      assets: verified,
    });
  }
  async subscribed(binding: MetaOnboardingBinding, id: string) {
    this.matching(binding, id)!.phase = "ready_to_commit";
  }
  async uncertain(binding: MetaOnboardingBinding, id: string) {
    const record = this.matching(binding, id)!;
    if (["exchange_claimed", "subscription_claimed"].includes(record.phase))
      record.phase = "recovery_required";
  }
  async cancel(binding: MetaOnboardingBinding, id: string) {
    const record = this.matching(binding, id);
    if (!record || !["pending", "cancelled"].includes(record.phase))
      return false;
    record.phase = "cancelled";
    return true;
  }
  commit = vi.fn(
    async (
      binding: MetaOnboardingBinding,
      id: string,
      _now: number,
      authorize: MetaOnboardingCommitAuthorization,
    ) => {
      await authorize(this.transaction);
      this.matching(binding, id)!.phase = "connected";
    },
  );
}
function fixture() {
  let now = 1000;
  const repository = new MemoryRepository();
  const authority = {
    requireDeveloper: vi.fn(async (actor: string, requested: typeof scope) => {
      if (
        actor !== "developer" ||
        requested.tenantId !== scope.tenantId ||
        requested.applicationId !== scope.applicationId
      )
        throw new ControlRejected(403, "FORBIDDEN");
      return { actorId: actor };
    }),
  };
  const graph = {
    exchange: vi.fn(async () => "customer-business-token"),
    verify: vi.fn(async () => assets),
    subscribe: vi.fn(async () => {}),
  };
  const service = new MetaOnboardingService(
    metaOnboardingSettings(config),
    authority,
    repository,
    graph,
    metaOnboardingCryptography,
    () => now,
  );
  const startBody = {
    idempotencyKey: randomBytes(16).toString("hex"),
    confirmProviderCalls: true,
  };
  const start = () => service.start("developer", scope, startBody);
  const completeBody = (state: string) => ({
    state,
    code: "one-use-exchange-code",
    confirmProviderCalls: true,
  });
  return {
    service,
    repository,
    authority,
    graph,
    startBody,
    start,
    completeBody,
    setNow: (value: number) => {
      now = value;
    },
  };
}
describe("customer-authorized Embedded Signup", () => {
  it("only starts on confirmation and returns cryptographic state without making provider calls", async () => {
    const f = fixture();
    await expect(
      f.service.start("developer", scope, {
        ...f.startBody,
        confirmProviderCalls: false,
      }),
    ).rejects.toMatchObject({ status: 422 });
    const launch = await f.start();
    expect(launch.state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(launch).toMatchObject({
      embeddedSignupVersion: "v4",
      status: "pending",
      expiresAt: 1300,
    });
    expect(f.repository.records.get(launch.id)?.stateDigest).not.toBe(
      launch.state,
    );
    expect(f.graph.exchange).not.toHaveBeenCalled();
    await expect(f.start()).rejects.toMatchObject({ status: 409 });
  });
  it("claims before both external writes and returns only safe assets; completion replay never calls Meta", async () => {
    const f = fixture(),
      launch = await f.start();
    f.graph.exchange.mockImplementation(async () => {
      expect(f.repository.records.get(launch.id)?.phase).toBe(
        "exchange_claimed",
      );
      return "customer-business-token";
    });
    f.graph.subscribe.mockImplementation(async () => {
      expect(f.repository.records.get(launch.id)?.phase).toBe(
        "subscription_claimed",
      );
    });
    const result = await f.service.complete(
      "developer",
      scope,
      launch.id,
      f.completeBody(launch.state),
    );
    expect(result).toEqual({
      id: launch.id,
      status: "connected",
      expiresAt: 1300,
      assets,
    });
    expect(JSON.stringify(result)).not.toMatch(/token|payload|code|credential/);
    await f.service.complete(
      "developer",
      scope,
      launch.id,
      f.completeBody(launch.state),
    );
    expect(f.graph.exchange).toHaveBeenCalledTimes(1);
    expect(f.graph.subscribe).toHaveBeenCalledTimes(1);
  });
  it("rejects cross-tenant/app/actor/configuration and forged browser asset hints", async () => {
    const f = fixture(),
      launch = await f.start();
    for (const [actor, target] of [
      ["viewer", scope],
      ["developer", { ...scope, tenantId: "customer-b" }],
      ["developer", { ...scope, applicationId: "b".repeat(32) }],
    ] as const) {
      await expect(
        f.service.complete(
          actor,
          target,
          launch.id,
          f.completeBody(launch.state),
        ),
      ).rejects.toMatchObject({ status: 403 });
    }
    await expect(
      f.service.complete("developer", scope, launch.id, {
        ...f.completeBody(launch.state),
        wabaId: "attacker-waba",
      }),
    ).rejects.toMatchObject({ status: 422 });
    const changed = new MetaOnboardingService(
      metaOnboardingSettings({ ...config, configurationId: "999999" }),
      f.authority,
      f.repository,
      f.graph,
      metaOnboardingCryptography,
      () => 1000,
    );
    await expect(
      changed.complete(
        "developer",
        scope,
        launch.id,
        f.completeBody(launch.state),
      ),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      f.service.complete(
        "developer",
        scope,
        launch.id,
        f.completeBody(metaOnboardingCryptography.newState()),
      ),
    ).rejects.toMatchObject({ status: 403 });
    expect(f.graph.exchange).not.toHaveBeenCalled();
  });
  it("expires state and lets cancellation consume pending state without remote operations", async () => {
    const f = fixture(),
      launch = await f.start();
    await f.service.cancel("developer", scope, launch.id, {});
    await expect(
      f.service.complete(
        "developer",
        scope,
        launch.id,
        f.completeBody(launch.state),
      ),
    ).rejects.toMatchObject({ status: 409 });
    const other = fixture(),
      expired = await other.start();
    other.setNow(1300);
    expect(
      await other.service.status("developer", scope, expired.id),
    ).toMatchObject({ status: "expired" });
    await expect(
      other.service.complete(
        "developer",
        scope,
        expired.id,
        other.completeBody(expired.state),
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(f.graph.exchange).not.toHaveBeenCalled();
    expect(other.graph.exchange).not.toHaveBeenCalled();
  });
  it("rechecks Developer authority after asset verification before subscribing", async () => {
    const f = fixture(),
      launch = await f.start();
    f.graph.verify.mockImplementationOnce(async () => {
      f.authority.requireDeveloper.mockRejectedValueOnce(
        new ControlRejected(403, "FORBIDDEN"),
      );
      return assets;
    });
    await expect(
      f.service.complete(
        "developer",
        scope,
        launch.id,
        f.completeBody(launch.state),
      ),
    ).rejects.toMatchObject({ code: "META_ONBOARDING_RECOVERY_REQUIRED" });
    expect(f.graph.subscribe).not.toHaveBeenCalled();
    expect(f.repository.commit).not.toHaveBeenCalled();
  });
  it.each(["exchange", "subscribe"] as const)(
    "never retries uncertain %s, even with a fresh session using the same code",
    async (operation) => {
      const f = fixture(),
        launch = await f.start();
      f.graph[operation].mockRejectedValueOnce(
        new Error("sensitive provider payload"),
      );
      await expect(
        f.service.complete(
          "developer",
          scope,
          launch.id,
          f.completeBody(launch.state),
        ),
      ).rejects.toMatchObject({ code: "META_ONBOARDING_RECOVERY_REQUIRED" });
      await expect(
        f.service.complete(
          "developer",
          scope,
          launch.id,
          f.completeBody(launch.state),
        ),
      ).rejects.toMatchObject({ status: 409 });
      expect(
        await f.service.status("developer", scope, launch.id),
      ).toMatchObject({ status: "recovery_required" });
      await expect(
        f.service.cancel("developer", scope, launch.id, {}),
      ).rejects.toMatchObject({ status: 409 });
      const second = await f.service.start("developer", scope, {
        ...f.startBody,
        idempotencyKey: "b".repeat(32),
      });
      await expect(
        f.service.complete(
          "developer",
          scope,
          second.id,
          f.completeBody(second.state),
        ),
      ).rejects.toMatchObject({ status: 409 });
      expect(f.graph.exchange).toHaveBeenCalledTimes(1);
      expect(f.graph.subscribe).toHaveBeenCalledTimes(
        operation === "exchange" ? 0 : 1,
      );
    },
  );
  it.each(["exchange", "subscribe"] as const)(
    "classifies known %s permission rejection without retry or leaking provider errors",
    async (operation) => {
      const f = fixture(),
        launch = await f.start();
      f.graph[operation].mockRejectedValueOnce(
        new ControlRejected(403, "META_ONBOARDING_PERMISSION_DENIED"),
      );
      await expect(
        f.service.complete(
          "developer",
          scope,
          launch.id,
          f.completeBody(launch.state),
        ),
      ).rejects.toMatchObject({
        status: 403,
        code: "META_ONBOARDING_PERMISSION_DENIED",
      });
      expect(
        await f.service.status("developer", scope, launch.id),
      ).toMatchObject({ status: "recovery_required" });
      await expect(
        f.service.complete(
          "developer",
          scope,
          launch.id,
          f.completeBody(launch.state),
        ),
      ).rejects.toMatchObject({ code: "META_ONBOARDING_RECOVERY_REQUIRED" });
      expect(f.graph.exchange).toHaveBeenCalledTimes(1);
      expect(f.graph.subscribe).toHaveBeenCalledTimes(
        operation === "exchange" ? 0 : 1,
      );
    },
  );
  it("carries the original opaque actor into transaction-bound authorization and rejects a session revoked just before commit", async () => {
    const f = fixture();
    const actor = Object.freeze({ member: "synthetic" });
    const sessions = new WeakMap<object, boolean>([[actor, true]]);
    const authority = {
      requireDeveloper: vi.fn(
        async (
          original: object,
          _scope: typeof scope,
          transaction?: unknown,
        ) => {
          expect(original).toBe(actor);
          if (transaction !== undefined)
            expect(transaction).toBe(f.repository.transaction);
          if (!sessions.get(original))
            throw new ControlRejected(403, "SESSION_REVOKED");
          return { actorId: "member.synthetic" };
        },
      ),
    };
    const service = new MetaOnboardingService(
      metaOnboardingSettings(config),
      authority,
      f.repository,
      f.graph,
      metaOnboardingCryptography,
      () => 1000,
    );
    const launch = await service.start(actor, scope, f.startBody);
    const commit = f.repository.commit.getMockImplementation()!;
    f.repository.commit.mockImplementationOnce(async (...args) => {
      sessions.delete(actor);
      return commit(...args);
    });
    await expect(
      service.complete(actor, scope, launch.id, f.completeBody(launch.state)),
    ).rejects.toMatchObject({ code: "SESSION_REVOKED" });
    expect(authority.requireDeveloper).toHaveBeenLastCalledWith(
      actor,
      scope,
      f.repository.transaction,
    );
    expect(f.repository.records.get(launch.id)?.phase).toBe("ready_to_commit");
    expect(
      Object.keys(f.repository.records.get(launch.id)!.binding).sort(),
    ).toEqual(["actorId", "applicationId", "configurationDigest", "tenantId"]);
    expect(f.graph.exchange).toHaveBeenCalledTimes(1);
    expect(f.graph.subscribe).toHaveBeenCalledTimes(1);
  });
  it("fences concurrent completion and safely retries local commit without redispatch", async () => {
    const f = fixture(),
      launch = await f.start();
    f.repository.commit.mockRejectedValueOnce(
      new ControlRejected(409, "META_ONBOARDING_LOCAL_COMMIT_PENDING"),
    );
    const results = await Promise.allSettled([
      f.service.complete(
        "developer",
        scope,
        launch.id,
        f.completeBody(launch.state),
      ),
      f.service.complete(
        "developer",
        scope,
        launch.id,
        f.completeBody(launch.state),
      ),
    ]);
    expect(results.every((result) => result.status === "rejected")).toBe(true);
    expect(await f.service.status("developer", scope, launch.id)).toMatchObject(
      { status: "ready_to_commit" },
    );
    expect(
      await f.service.complete(
        "developer",
        scope,
        launch.id,
        f.completeBody(launch.state),
      ),
    ).toMatchObject({ status: "connected" });
    expect(f.graph.exchange).toHaveBeenCalledTimes(1);
    expect(f.graph.subscribe).toHaveBeenCalledTimes(1);
  });
  it("requires authenticated same-origin JSON requests and hides unknown errors", async () => {
    const f = fixture(),
      app = createApp();
    registerMetaOnboarding(app, {
      origin: config.studioOrigin,
      service: f.service,
      principal: async (request) => {
        if (request.headers.authorization !== "Bearer synthetic")
          throw new ControlRejected(401, "UNAUTHENTICATED");
        return "developer";
      },
    });
    const url = `/control/api/tenants/${scope.tenantId}/applications/${scope.applicationId}/meta-onboarding`;
    const headers = {
      origin: config.studioOrigin,
      "sec-fetch-site": "same-origin",
      authorization: "Bearer synthetic",
    };
    try {
      expect(
        (
          await app.inject({
            method: "POST",
            url,
            headers,
            payload: f.startBody,
          })
        ).statusCode,
      ).toBe(200);
      expect(
        (
          await app.inject({
            method: "POST",
            url,
            headers: { ...headers, origin: "https://attacker.example" },
            payload: f.startBody,
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (
          await app.inject({
            method: "POST",
            url,
            headers: { ...headers, authorization: "" },
            payload: f.startBody,
          })
        ).statusCode,
      ).toBe(401);
      expect(
        (
          await app.inject({
            method: "POST",
            url: url + "?code=forbidden",
            headers,
            payload: f.startBody,
          })
        ).statusCode,
      ).toBe(403);
      expect(f.graph.exchange).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });
});

function graphFixture() {
  const debug = {
    is_valid: true,
    app_id: config.appId,
    type: "SYSTEM_USER",
    expires_at: 9000,
    data_access_expires_at: 0,
    scopes: ["whatsapp_business_management", "whatsapp_business_messaging"],
    granular_scopes: [
      "whatsapp_business_management",
      "whatsapp_business_messaging",
    ].map((scope) => ({ scope, target_ids: [assets.wabaId] })),
  };
  const replies: Record<string, unknown> = {
    "oauth/access_token": {
      access_token: "customer-business-token",
      token_type: "bearer",
    },
    debug_token: { data: debug },
    [assets.wabaId]: { id: assets.wabaId },
    [`${assets.wabaId}/phone_numbers`]: {
      data: [{ id: assets.phoneNumberId }],
    },
    [`${assets.wabaId}/subscribed_apps`]: { success: true },
  };
  const request = vi.fn(
    async (policy: EgressPolicy, prepared: PreparedRequest) => {
      expect(policy.origin).toBe("https://graph.facebook.com");
      expect(policy.addresses).toEqual(config.graphAddresses);
      const url = new URL(prepared.url);
      expect(url.origin).toBe("https://graph.facebook.com");
      const path = url.pathname.replace("/v27.0/", "");
      expect(Object.hasOwn(replies, path)).toBe(true);
      return {
        status: 200,
        headers: { "content-type": "application/json" },
        payload: Buffer.from(JSON.stringify(replies[path])),
      };
    },
  );
  return {
    debug,
    replies,
    request,
    graph: new MetaOnboardingGraphClient(config, {
      request,
    } as unknown as PinnedTransport),
  };
}
describe("bounded Graph onboarding adapter", () => {
  it("rejects a legitimate never-expiring SYSTEM_USER configuration without inventing a finite expiry or claiming permission revocation", async () => {
    const f = graphFixture();
    f.debug.expires_at = 0;
    await expect(
      f.graph.verify("customer-business-token", 1000),
    ).rejects.toMatchObject({
      status: 403,
      code: "META_ONBOARDING_ASSET_PROOF_REJECTED",
    });
    expect(f.request).toHaveBeenCalledTimes(1);
  });
  it.each([3, 10, 102, 190, 200, 299])(
    "maps Graph permission code %s to a safe permanent denial",
    async (code) => {
      const request = vi.fn(async () => ({
        status: 400,
        headers: { "content-type": "application/json" },
        payload: Buffer.from(
          JSON.stringify({
            error: {
              code,
              message: "private-provider-response",
              fbtrace_id: "private-trace",
            },
          }),
        ),
      }));
      const graph = new MetaOnboardingGraphClient(config, {
        request,
      } as unknown as PinnedTransport);
      await expect(graph.exchange("one-use-code")).rejects.toMatchObject({
        status: 403,
        code: "META_ONBOARDING_PERMISSION_DENIED",
      });
      expect(request).toHaveBeenCalledTimes(1);
    },
  );
  it.each([401, 403])(
    "classifies HTTP %s and missing granted permissions without redispatch",
    async (status) => {
      const request = vi.fn(async () => ({
        status,
        headers: { "content-type": "text/plain" },
        payload: Buffer.from("must-not-be-returned"),
      }));
      await expect(
        new MetaOnboardingGraphClient(config, {
          request,
        } as unknown as PinnedTransport).subscribe("customer-token", assets),
      ).rejects.toMatchObject({ code: "META_ONBOARDING_PERMISSION_DENIED" });
      expect(request).toHaveBeenCalledTimes(1);
      const f = graphFixture();
      f.debug.scopes = ["whatsapp_business_management"];
      await expect(
        f.graph.verify("customer-token", 1000),
      ).rejects.toMatchObject({ code: "META_ONBOARDING_PERMISSION_DENIED" });
    },
  );
  it("keeps unknown Graph failures uncertain and never surfaces provider response fields", async () => {
    const request = vi.fn(async () => ({
      status: 400,
      headers: { "content-type": "application/json" },
      payload: Buffer.from(
        JSON.stringify({
          error: { code: 1, message: "private-provider-response" },
        }),
      ),
    }));
    await expect(
      new MetaOnboardingGraphClient(config, {
        request,
      } as unknown as PinnedTransport).exchange("one-use-code"),
    ).rejects.toMatchObject({
      status: 502,
      code: "META_ONBOARDING_PROVIDER_REJECTED",
    });
    expect(request).toHaveBeenCalledTimes(1);
  });
  it("uses only documented exchange/debug/read/subscription endpoints and verifies server-derived assets", async () => {
    const f = graphFixture();
    const token = await f.graph.exchange("synthetic-oauth-code");
    expect(await f.graph.verify(token, 1000)).toEqual(assets);
    await f.graph.subscribe(token, assets);
    expect(
      f.request.mock.calls.map(([, request]) => [
        request.method,
        new URL(request.url).pathname,
      ]),
    ).toEqual([
      ["GET", "/v27.0/oauth/access_token"],
      ["GET", "/v27.0/debug_token"],
      ["GET", `/v27.0/${assets.wabaId}`],
      ["GET", `/v27.0/${assets.wabaId}/phone_numbers`],
      ["POST", `/v27.0/${assets.wabaId}/subscribed_apps`],
    ]);
  });
  it.each([
    { app_id: "another-app" },
    { type: "USER" },
    { expires_at: 999 },
    { is_valid: false },
    { scopes: ["whatsapp_business_management"] },
    {
      granular_scopes: [
        { scope: "whatsapp_business_management", target_ids: ["999999"] },
      ],
    },
  ])(
    "rejects invalid app/type/expiry/permissions before trusting any asset: %j",
    async (change) => {
      const f = graphFixture();
      Object.assign(f.debug, change);
      await expect(
        f.graph.verify("customer-business-token", 1000),
      ).rejects.toBeInstanceOf(ControlRejected);
      expect(f.request).toHaveBeenCalledTimes(1);
    },
  );
  it.each([
    { data: [{ id: "345678" }, { id: "456789" }] },
    {
      data: [{ id: "345678" }],
      paging: { next: "https://attacker.example/steal-token" },
    },
  ])("fails closed on ambiguous or paginated phone assets", async (phones) => {
    const f = graphFixture();
    f.replies[`${assets.wabaId}/phone_numbers`] = phones;
    await expect(
      f.graph.verify("customer-business-token", 1000),
    ).rejects.toMatchObject({ code: "META_ONBOARDING_AMBIGUOUS_ASSETS" });
    expect(f.request).toHaveBeenCalledTimes(3);
  });
});

describe("durable onboarding credential commit", () => {
  it("encrypts tokens before subscription and supplies only ciphertext to an atomic SQL writer", async () => {
    const key = randomBytes(32);
    const binding = {
      ...scope,
      actorId: "developer",
      configurationDigest: "a".repeat(64),
    };
    const id = "b".repeat(32),
      statements: string[] = [];
    let cipher = "";
    const query = vi.fn(async (sql: string, parameters?: unknown[]) => {
      statements.push(sql);
      if (sql.includes("SET phase='subscription_claimed'"))
        cipher = parameters![6] as string;
      return {
        rowCount: 1,
        rows: sql.includes("FOR UPDATE")
          ? [{ phase: "ready_to_commit", assets, encrypted_credential: cipher }]
          : [],
      };
    });
    const client = { query, release: vi.fn() } as unknown as PoolClient;
    const pool = { query, connect: async () => client } as unknown as Pool;
    const writer = {
      commitVerified: vi.fn(
        async (
          transaction: PoolClient,
          input: { encryptedCredential: string; credentialScope: string },
        ) => {
          expect(transaction).toBe(client);
          expect(input.encryptedCredential).not.toContain(
            "customer-business-token",
          );
          expect(
            new MetaProtection(key).open(
              input.credentialScope,
              input.encryptedCredential,
            ),
          ).toEqual({ token: "customer-business-token", assets });
          expect(() =>
            new MetaProtection(key).open(
              metaOnboardingCredentialScope(
                { ...binding, tenantId: "other" },
                id,
              ),
              input.encryptedCredential,
            ),
          ).toThrow();
        },
      ),
    };
    const repo = new PostgresMetaOnboardingRepository(pool, key, writer);
    await repo.prepareSubscription(
      binding,
      id,
      assets,
      "customer-business-token",
    );
    await repo.commit(binding, id, 1000, async (transaction) => {
      expect(transaction).toBe(client);
    });
    expect(writer.commitVerified).toHaveBeenCalledTimes(1);
    expect(statements.at(-1)).toBe("COMMIT");
    expect(
      statements.some((sql) =>
        sql.includes("SET phase='connected',encrypted_credential=NULL"),
      ),
    ).toBe(true);
  });
});
describe("approved disabled-by-default configuration", () => {
  const enabled = {
    SERVINEXA_META_ONBOARDING: "enabled",
    DEPLOY_ID: "owned",
    SERVINEXA_META_ONBOARDING_APPROVED: "owned",
    SERVINEXA_META_ONBOARDING_APPROVAL_REFERENCE: config.approvalReference,
    SERVINEXA_META_ONBOARDING_APP_ID: config.appId,
    SERVINEXA_META_ONBOARDING_LOGIN_CONFIGURATION_ID: config.configurationId,
    SERVINEXA_META_ONBOARDING_APP_SECRET: config.appSecret,
    SERVINEXA_META_ONBOARDING_DEBUG_TOKEN: config.debugToken,
    SERVINEXA_META_ONBOARDING_GRAPH_VERSION: config.graphVersion,
    SERVINEXA_META_ONBOARDING_GRAPH_ADDRESSES: config.graphAddresses.join(","),
    SERVINEXA_META_ONBOARDING_STUDIO_ORIGIN: config.studioOrigin,
  };
  it("stays off without explicit enabled configuration; rejects partial/unsafe approval and private pins", () => {
    expect(metaOnboardingConfiguration({})).toBeUndefined();
    expect(() =>
      metaOnboardingConfiguration({
        SERVINEXA_META_ONBOARDING_APPROVED: "owned",
      }),
    ).toThrow("while disabled");
    expect(() =>
      metaOnboardingConfiguration({
        SERVINEXA_META_ONBOARDING: "disabled",
        SERVINEXA_META_ONBOARDING_APP_SECRET: config.appSecret,
      }),
    ).toThrow("while disabled");
    expect(() =>
      metaOnboardingConfiguration({
        SERVINEXA_META_ONBOARDING_DEBUG_TOKEN: config.debugToken,
      }),
    ).toThrow("while disabled");
    expect(metaOnboardingConfiguration(enabled)).toEqual(config);
    for (const change of [
      { SERVINEXA_META_ONBOARDING_LOGIN_CONFIGURATION_ID: "" },
      { SERVINEXA_META_ONBOARDING_APP_ID: "" },
      { SERVINEXA_META_ONBOARDING_APPROVED: "different" },
      { SERVINEXA_META_ONBOARDING_GRAPH_ADDRESSES: "127.0.0.1" },
      { SERVINEXA_META_ONBOARDING_GRAPH_ADDRESSES: "10.0.0.1" },
      { SERVINEXA_META_ONBOARDING_STUDIO_ORIGIN: "https://localhost" },
      { SERVINEXA_META_ONBOARDING_STUDIO_ORIGIN: "https://127.0.0.1" },
      { SERVINEXA_META_ONBOARDING_STUDIO_ORIGIN: "https://[::1]" },
      { SERVINEXA_META_ONBOARDING_APP_ID: config.appId + "\n" },
      { SERVINEXA_META_ONBOARDING_GRAPH_VERSION: config.graphVersion + "\n" },
    ])
      expect(() =>
        metaOnboardingConfiguration({ ...enabled, ...change }),
      ).toThrow("Approved Meta app");
  });
});
