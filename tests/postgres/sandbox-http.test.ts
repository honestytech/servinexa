import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Pool } from "pg";
import {
  canonicalJson,
  parseCapability,
  parseJson,
  type ConnectIntegration,
  type ControlIdentity,
} from "@servinexa/contracts";
import { createApp } from "../../apps/api/src/app.js";
import { ControlPlane } from "../../apps/api/src/application/control-plane.js";
import { SandboxHttp } from "../../apps/api/src/infrastructure/sandbox-http.js";
import {
  PostgresSandboxHttpStore,
  sandboxHttpLimits,
} from "../../apps/api/src/infrastructure/sandbox-http-store.js";
import { PostgresInvocationJournal } from "../../apps/api/src/infrastructure/postgres-journal.js";
import { parseConnector } from "../../apps/api/src/application/connectors.js";
import { sandboxHttpConfiguration } from "../../apps/api/src/config/sandbox-http.js";
import {
  GoogleControlIdentity,
  GoogleOidcProvider,
} from "../../apps/api/src/infrastructure/google-identity.js";
import {
  googleIssuer,
  PostgresGoogleAuthStore,
} from "../../apps/api/src/infrastructure/google-auth-store.js";
import {
  provisionSandboxHttpSchema,
  verifySandboxHttpSchema,
} from "../../apps/api/src/bootstrap/sandbox-http-schema.js";
import { controlSystem } from "../control/support.js";
import { fixture, SECRET } from "../http/fixtures.js";

describe("bounded genuine Sandbox HTTP dispatch", () => {
  let base: Awaited<ReturnType<typeof controlSystem>>;
  let provider: Awaited<ReturnType<typeof fixture>>;
  let portal: ReturnType<typeof createApp>;
  let control: ControlPlane;
  let actor: ControlIdentity;
  let appId: string;
  let integration: ConnectIntegration;
  let now: number;
  let google: GoogleControlIdentity;
  let sessions: PostgresGoogleAuthStore;
  let tokens: Record<"admin" | "viewer" | "outsider", string>;
  let revalidations: number;
  const encryptionKey = randomBytes(32);
  const id = () => randomUUID().replaceAll("-", "");
  const service = (limits = { ...sandboxHttpLimits }) =>
    new SandboxHttp({
      store: new PostgresSandboxHttpStore(
        base.pool,
        encryptionKey,
        () => now,
        async (current, client) => {
          revalidations++;
          await google.revalidate(current, {
            session: (hash, time) => sessions.session(hash, time, client),
          });
        },
        limits,
      ),
      journal: new PostgresInvocationJournal(base.pool),
      key: encryptionKey,
      clock: () => now,
      origins: [
        {
          origin: provider.origin,
          addresses: ["127.0.0.1"],
          local_fixture: true,
        },
      ],
      fixtureCertificate: provider.certificate!,
    });
  const scope = () => ({ actor, app: appId, integration: integration.id });
  const test = (test_id = id()) => ({
    test_id,
    confirmed: true as const,
    inputs: '{"identifier":"synthetic"}',
  });
  const path = () =>
    `/control/api/connect/apps/${appId}/integrations/${integration.id}`;
  const request = (
    suffix: string,
    payload: object,
    token = tokens.admin,
    method: "POST" | "PUT" = "POST",
  ) =>
    portal.inject({
      method,
      url: path() + suffix,
      headers: { authorization: "Bearer " + token },
      payload,
    });
  beforeEach(async () => {
    base = await controlSystem();
    provider = await fixture(true);
    await base.pool.query(
      readFileSync("apps/api/migrations/sandbox/0002_http_tests.sql", "utf8"),
    );
    await base.pool.query(
      readFileSync("apps/api/migrations/auth/0001_google_sessions.sql", "utf8"),
    );
    now = Math.floor(Date.now() / 1000);
    revalidations = 0;
    const config = {
      clientId: "owned-fixture.apps.googleusercontent.com",
      clientSecret: "owned-fixture-google-secret",
      redirects: {
        customer: "https://owned.example.test/studio",
        operator: "https://owned.example.test/admin",
      },
      operatorSubjects: ["owned-operator"],
      operatorDomains: ["example.test"],
      sessionSeconds: 300,
    };
    sessions = new PostgresGoogleAuthStore(base.pool);
    google = new GoogleControlIdentity(
      config,
      sessions,
      new GoogleOidcProvider(config),
      () => now,
    );
    tokens = {} as typeof tokens;
    for (const role of ["admin", "viewer", "outsider"] as const) {
      const member = id(),
        subject = "owned-sandbox-" + role;
      const token = "svx_session_" + randomBytes(32).toString("base64url");
      tokens[role] = token;
      await base.pool.query(
        "INSERT INTO customer_members(id,customer_id,email,role,identity,created_at) VALUES($1,$2,$3,$4,$5,$6)",
        [
          member,
          role === "outsider" ? "other" : "default",
          role + "@owned.example.test",
          role === "viewer" ? "viewer" : "admin",
          googleIssuer + "|" + subject,
          now,
        ],
      );
      await sessions.issue({
        token_hash: createHash("sha256").update(token).digest("hex"),
        member_id: member,
        subject,
        operator_domain: null,
        created_at: now,
        expires_at: now + 300,
      });
    }
    actor = await google.verify(tokens.admin);
    control = new ControlPlane({
      ...base.control.options,
      identity: google,
    });
    appId = (await control.createApplication(actor, "HTTPS Sandbox", "")).id;
    const bundle = parseJson(
      readFileSync("demos/status-inquiry.mock.json", "utf8"),
    ) as { capabilities: unknown[] };
    const cap = parseCapability(bundle.capabilities[0]);
    if (cap.execution.kind !== "http")
      throw new Error("Owned fixture capability");
    cap.execution.integration_revision = "sandbox.fixture.v1";
    integration = {
      id: id(),
      name: "Owned HTTPS test",
      mode: "http",
      revision: 1,
      capability: canonicalJson(cap),
      response: "{}",
      approved: false,
      execution_enabled: false,
      configuration: canonicalJson({
        connector: parseConnector({
          name: "Owned HTTPS provider",
          base_url: provider.origin,
          auth_type: "bearer",
          auth_secret: "CONNECTOR_TEST_KEY",
          timeout_seconds: 1,
        }),
        egress: {
          origin: provider.origin,
          addresses: ["127.0.0.1"],
          local_fixture: true,
        },
        success_contract: "Owned provider test API returns a typed status.",
        query_parameters: { identifier: "identifier" },
        output_parameters: { status: "/result/state" },
      }),
    };
    // Fixture-only loopback registry cannot be authored through the public validator.
    await control.workspace(
      actor,
      appId,
      (workspace) => workspace.integrations.push(integration),
      true,
    );
    portal = createApp(control, { sandboxHttp: service() });
    await service().credential(scope(), "CONNECTOR_TEST_KEY", SECRET);
  });
  afterEach(async () => {
    await portal?.close();
    await provider?.close();
    await base?.app.close();
    if (base) {
      await base.pool.query(`DROP SCHEMA "${base.schema}" CASCADE`);
      await base.pool.end();
    }
  });

  it("calls an owned TLS endpoint with scoped credentials, returns no payload/secrets, and never redispatches a replay", async () => {
    const disabledProductionPath = await request("/test", {
      definition: "{}",
      capabilities: "[]",
      canvas: { positions: {}, names: {} },
    });
    expect(disabledProductionPath.statusCode).toBe(503);
    expect(disabledProductionPath.json()).toEqual({
      error: "HTTP_ACTIVATION_DISABLED",
    });
    expect(provider.requests).toHaveLength(0);
    const payload = test();
    const result = await request("/sandbox-test", payload);
    expect(result.statusCode).toBe(200);
    expect(result.json()).toMatchObject({
      status: "succeeded",
      environment: "sandbox",
      replay: false,
    });
    expect(provider.requests).toHaveLength(1);
    const inspection = await portal.inject({
      method: "GET",
      url: path() + "/sandbox-tests/" + payload.test_id,
      headers: { authorization: "Bearer " + tokens.admin },
    });
    expect(inspection.json()).toMatchObject({
      status: "succeeded",
      replay: true,
    });
    expect(provider.requests).toHaveLength(1);
    expect(provider.requests[0]!.headers.authorization).toBe(
      "Bearer " + SECRET,
    );
    expect(result.body).not.toContain(SECRET);
    expect(result.body).not.toContain("available");
    expect(result.body).not.toContain("outputs");
    const metadata = await base.repository.workspace(
      "default",
      appId,
      (workspace) =>
        workspace.integrations.find((item) => item.id === integration.id),
    );
    expect(metadata).toMatchObject({
      approved: false,
      execution_enabled: false,
    });
    expect(revalidations).toBeGreaterThan(3);
    const replay = await request("/sandbox-test", payload);
    expect(replay.json()).toMatchObject({ status: "succeeded", replay: true });
    expect(provider.requests).toHaveLength(1);
    const stored = await base.pool.query(
      "SELECT sealed FROM sandbox_http_credentials",
    );
    expect(stored.rows[0].sealed).not.toContain(SECRET);
  });

  it("reserves shared durable limits before any outgoing call across replicas and concurrent test IDs", async () => {
    const limits = {
      ...sandboxHttpLimits,
      tests_per_day: 2,
      tests_per_minute: 2,
    };
    const first = service(limits),
      second = service(limits);
    const results = await Promise.allSettled(
      [first, second, first, second].map((current) =>
        current.test(scope(), test()),
      ),
    );
    expect(
      results.filter((value) => value.status === "fulfilled"),
    ).toHaveLength(2);
    expect(
      results
        .filter((value) => value.status === "rejected")
        .map((value) => value.status === "rejected" && value.reason.code),
    ).toEqual(["SANDBOX_HTTP_LIMIT", "SANDBOX_HTTP_LIMIT"]);
    expect(provider.requests).toHaveLength(2);
    await expect(service(limits).test(scope(), test())).rejects.toMatchObject({
      code: "SANDBOX_HTTP_LIMIT",
    });
    now -= 60;
    await expect(service(limits).test(scope(), test())).rejects.toMatchObject({
      code: "SANDBOX_HTTP_LIMIT",
    });
    now += 60;
    const usage = await base.pool.query(
      "SELECT daily,minutely,stored_tests FROM sandbox_http_usage",
    );
    expect(usage.rows[0]).toEqual({ daily: 2, minutely: 2, stored_tests: 2 });
  });

  it("fences simultaneous replay and keeps unknown dispatches unknown without automatically retrying", async () => {
    provider.state.mode = "disconnect";
    await control.workspace(
      actor,
      appId,
      (workspace) => {
        const current = workspace.integrations.find(
          (item) => item.id === integration.id,
        )!;
        const capability = parseCapability(parseJson(current.capability));
        if (capability.execution.kind !== "http")
          throw new Error("Owned HTTP fixture");
        capability.execution.method = "POST";
        capability.policy = {
          effect: "write",
          risk: "R1",
          confirmation_required: true,
        };
        current.capability = canonicalJson(capability);
        const configuration = parseJson(current.configuration) as Record<
          string,
          unknown
        >;
        configuration.query_parameters = {};
        configuration.body_parameters = { identifier: "identifier" };
        current.configuration = canonicalJson(configuration);
      },
      true,
    );
    const payload = test();
    const results = await Promise.all([
      service().test(scope(), payload),
      service().test(scope(), payload),
    ]);
    expect(results.some((result) => result.replay)).toBe(true);
    expect(results.find((result) => !result.replay)?.status).toBe("unknown");
    expect(provider.requests).toHaveLength(1);
    expect(await service().test(scope(), payload)).toMatchObject({
      status: "unknown",
      replay: true,
    });
    expect(provider.requests).toHaveLength(1);
    await expect(
      service().test(scope(), {
        ...payload,
        inputs: '{"identifier":"changed"}',
      }),
    ).rejects.toMatchObject({ code: "SANDBOX_TEST_CONFLICT" });
  });

  it("enforces tenant, write role, real-session revalidation, consent and immutable environment before dispatch", async () => {
    expect(
      (await request("/sandbox-test", test(), tokens.outsider)).statusCode,
    ).toBe(404);
    expect(
      (await request("/sandbox-test", test(), tokens.viewer)).statusCode,
    ).toBe(403);
    expect(
      (await request("/sandbox-test", { ...test(), confirmed: false }))
        .statusCode,
    ).toBe(422);
    await base.pool.query(
      "UPDATE studio_applications SET document=jsonb_set(document::jsonb,'{environment}','\"production\"')::text WHERE id=$1",
      [appId],
    );
    expect((await request("/sandbox-test", test())).statusCode).toBe(403);
    expect(
      (
        await request(
          "/sandbox-credential",
          { reference: "CONNECTOR_TEST_KEY", value: SECRET },
          tokens.admin,
          "PUT",
        )
      ).statusCode,
    ).toBe(403);
    await google.revoke(tokens.admin);
    expect((await request("/sandbox-test", test())).statusCode).toBe(401);
    await expect(service().test(scope(), test())).rejects.toMatchObject({
      status: 401,
    });
    expect(provider.requests).toHaveLength(0);
  });

  it("does not borrow credentials from another app/integration, rejects unallowlisted egress, and never changes production metadata", async () => {
    const second = { ...integration, id: id() };
    await control.workspace(
      actor,
      appId,
      (workspace) => workspace.integrations.push(second),
      true,
    );
    const result = await service().test(
      { ...scope(), integration: second.id },
      test(),
    );
    expect(result.status).toBe("failed");
    expect(provider.requests).toHaveLength(0);
    const raw = parseJson(integration.configuration) as Record<string, unknown>;
    raw.egress = { origin: "https://api.example.com", addresses: ["8.8.8.8"] };
    await control.workspace(
      actor,
      appId,
      (workspace) => {
        workspace.integrations.find(
          (item) => item.id === integration.id,
        )!.configuration = canonicalJson(raw);
      },
      true,
    );
    await expect(service().test(scope(), test())).rejects.toMatchObject({
      code: "SANDBOX_TEST_ORIGIN_DENIED",
    });
    const metadata = await base.repository.workspace(
      "default",
      appId,
      (workspace) =>
        workspace.integrations.find((item) => item.id === integration.id),
    );
    expect(metadata).toMatchObject({
      approved: false,
      execution_enabled: false,
    });
    expect(provider.requests).toHaveLength(0);
  });

  it("keeps credential mutations write-only/redacted and public configuration rejects loopback, key reuse and fixture authority", async () => {
    const result = await request(
      "/sandbox-credential",
      { reference: "CONNECTOR_TEST_KEY", value: "owned-test-secret-new-value" },
      tokens.admin,
      "PUT",
    );
    expect(result.json()).toEqual({ configured: true });
    expect(result.body).not.toContain("owned-test");
    expect(
      (
        await request(
          "/sandbox-credential",
          { reference: "CONNECTOR_TEST_KEY", value: SECRET },
          tokens.outsider,
          "PUT",
        )
      ).statusCode,
    ).toBe(404);
    const env = {
      SERVINEXA_SANDBOX_HTTP: "bounded_https",
      SERVINEXA_SANDBOX_HTTP_KEY: encryptionKey.toString("hex"),
    };
    for (const origins of [
      [
        {
          origin: provider.origin,
          addresses: ["127.0.0.1"],
          local_fixture: true,
        },
      ],
      [{ origin: "https://api.example.com", addresses: ["169.254.169.254"] }],
    ])
      expect(() =>
        sandboxHttpConfiguration({
          ...env,
          SERVINEXA_SANDBOX_HTTP_ORIGINS: JSON.stringify(origins),
        }),
      ).toThrow();
    expect(() =>
      sandboxHttpConfiguration({
        ...env,
        SERVINEXA_EXECUTION_KEY: env.SERVINEXA_SANDBOX_HTTP_KEY,
        SERVINEXA_SANDBOX_HTTP_ORIGINS:
          '[{"origin":"https://api.example.com","addresses":["8.8.8.8"]}]',
      }),
    ).toThrow("Independent");
    expect(provider.requests).toHaveLength(0);
  });

  it("inspection of an unknown ID cannot dispatch, and minute/day resets do not erase retained storage limits", async () => {
    const inspection = await portal.inject({
      method: "GET",
      url: path() + "/sandbox-tests/" + id(),
      headers: { authorization: "Bearer " + tokens.admin },
    });
    expect(inspection.statusCode).toBe(404);
    expect(provider.requests).toHaveLength(0);
    const limits = {
      ...sandboxHttpLimits,
      tests_per_minute: 1,
      tests_per_day: 2,
      stored_tests: 2,
    };
    expect((await service(limits).test(scope(), test())).status).toBe(
      "succeeded",
    );
    await expect(service(limits).test(scope(), test())).rejects.toMatchObject({
      code: "SANDBOX_HTTP_LIMIT",
    });
    now += 60;
    expect((await service(limits).test(scope(), test())).status).toBe(
      "succeeded",
    );
    now += 86400;
    // Extend the same owned session without changing its actor/membership.
    await base.pool.query(
      "UPDATE servinexa_auth_sessions SET expires_at=$1 WHERE token_hash=$2",
      [now + 300, createHash("sha256").update(tokens.admin).digest("hex")],
    );
    actor = await google.verify(tokens.admin);
    await expect(service(limits).test(scope(), test())).rejects.toMatchObject({
      code: "SANDBOX_HTTP_LIMIT",
    });
    expect(provider.requests).toHaveLength(2);
  });

  it("preserves large integers and floating epochs through the public API and pinned transport", async () => {
    await control.workspace(
      actor,
      appId,
      (workspace) => {
        const current = workspace.integrations.find(
          (item) => item.id === integration.id,
        )!;
        const capability = parseCapability(parseJson(current.capability));
        capability.inputs.properties.identifier = {
          type: "number",
          minimum: 0,
          maximum: 9007199254740995n,
        };
        current.capability = canonicalJson(capability);
      },
      true,
    );
    for (const number of ["9007199254740993", "1700000000.25"]) {
      const payload = { ...test(), inputs: `{"identifier":${number}}` };
      const response = await request("/sandbox-test", payload);
      expect(response.json()).toMatchObject({ status: "succeeded" });
      expect(provider.requests.at(-1)!.path).toContain("identifier=" + number);
      const replay = await request("/sandbox-test", {
        ...payload,
        inputs: `{ "identifier": ${number} }`,
      });
      expect(replay.json()).toMatchObject({ replay: true });
    }
    expect(provider.requests).toHaveLength(2);
  });

  it("provisions only the owned dedicated database/role and pins immutable migration and Sandbox key digests", async () => {
    const url = new URL(process.env.SERVINEXA_DEMO_TEST_DATABASE_URL ?? "");
    if (
      url.protocol !== "postgresql:" ||
      url.hostname !== "127.0.0.1" ||
      url.username !== "servinexa_demo" ||
      url.pathname !== "/servinexa_demo" ||
      url.password ||
      url.search
    )
      throw new Error("Owned dedicated fixture required");
    const schema = "test_sandbox_http_" + id();
    const pool = new Pool({
      connectionString: url.href,
      ssl: false,
      options: "-csearch_path=" + schema,
    });
    try {
      await pool.query(`CREATE SCHEMA "${schema}";
        CREATE TABLE customers(id text PRIMARY KEY);
        CREATE TABLE studio_applications(id varchar(32) PRIMARY KEY);
        CREATE TABLE connect_integrations(id varchar(32) PRIMARY KEY);
        CREATE FUNCTION studio_immutable_record() RETURNS trigger LANGUAGE plpgsql
        AS $$ BEGIN RAISE EXCEPTION 'metadata is immutable'; END $$`);
      await expect(
        verifySandboxHttpSchema(pool, encryptionKey),
      ).rejects.toThrow();
      await provisionSandboxHttpSchema(pool, encryptionKey);
      await provisionSandboxHttpSchema(pool, encryptionKey);
      await verifySandboxHttpSchema(pool, encryptionKey);
      await expect(
        verifySandboxHttpSchema(pool, randomBytes(32)),
      ).rejects.toThrow("original key");
      await expect(
        pool.query(
          "UPDATE servinexa_sandbox_http_metadata SET digest='changed'",
        ),
      ).rejects.toThrow("immutable");
      await expect(
        provisionSandboxHttpSchema(base.pool, encryptionKey),
      ).rejects.toThrow("dedicated");
      expect(provider.requests).toHaveLength(0);
    } finally {
      await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await pool.end();
    }
  });
});
