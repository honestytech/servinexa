import {
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes,
  randomUUID,
} from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type {
  ControlIdentity,
  ProviderConnectionChange,
  StudioApplication,
} from "@servinexa/contracts";
import { ProviderOnboarding } from "../../apps/api/src/infrastructure/provider-onboarding.js";
import {
  PostgresProviderSecrets,
  ProviderMetaSecrets,
} from "../../apps/api/src/infrastructure/provider-secrets.js";
import { metaConnection } from "../../apps/api/src/application/meta-whatsapp.js";
import {
  verifyProviderSchema,
  provisionProviderSchema,
} from "../../apps/api/src/bootstrap/provider-schema.js";
import { fixtureUrl, poolFor, prepare } from "./support.js";

describe("owned PostgreSQL provider onboarding", () => {
  let pool: Pool, service: ProviderOnboarding, schema: string;
  const key = randomBytes(32);
  let tenant: string, app: string, actor: ControlIdentity, revoked: boolean;
  const clock = () => 1000;
  const id = () => randomUUID().replaceAll("-", "");
  const change = (revision = 0): ProviderConnectionChange => ({
    revision,
    name: "Synthetic carrier",
    provider: "ussd_xmlrpc",
    assets: { service_key: "123" },
    provider_reference: "synthetic-contract",
    provider_approved: true,
    expires_at: 2000,
  });
  beforeAll(async () => {
    schema = await prepare();
    pool = poolFor(schema);
    await pool.query(
      readFileSync("apps/api/migrations/0001_control_plane.sql", "utf8"),
    );
    const source = readFileSync(
      "apps/api/migrations/providers/0001_onboarding.sql",
      "utf8",
    );
    await pool.query(source);
    await pool.query(
      "CREATE TABLE servinexa_provider_metadata(singleton boolean PRIMARY KEY,digest text,key_digest text)",
    );
    await pool.query(
      "INSERT INTO servinexa_provider_metadata VALUES(true,$1,$2)",
      [
        createHash("sha256").update(source).digest("hex"),
        createHash("sha256").update("providers.v1\0").update(key).digest("hex"),
      ],
    );
  });
  afterAll(async () => {
    await pool?.end();
  });
  beforeEach(async () => {
    tenant = "provider-" + id();
    app = id();
    revoked = false;
    await pool.query("INSERT INTO customers(id,name) VALUES($1,$2)", [
      tenant,
      "Synthetic workspace",
    ]);
    const application: StudioApplication = {
      id: app,
      tenant_id: tenant,
      name: "Owned Sandbox",
      description: "",
      status: "active",
      version: 1,
      created_at: clock(),
      environment: "sandbox",
    };
    await pool.query("INSERT INTO studio_applications VALUES($1,$2,$3)", [
      app,
      tenant,
      JSON.stringify(application),
    ]);
    actor = {
      actor_id: "synthetic-developer",
      tenant_id: tenant,
      role: "admin",
      development: false,
      production_allowed: false,
      session_expires_at: 3000,
    };
    service = new ProviderOnboarding(
      pool,
      key,
      clock,
      async (_actor, client) => {
        await client.query("SELECT 1");
        if (revoked) throw new Error("SYNTHETIC_SESSION_REVOKED");
      },
      (value) => value === "synthetic-private-credential",
    );
  });
  it("derives environment and scope server-side, with no execution or grant", async () => {
    const saved = await service.save(actor, app, id(), change());
    expect(saved).toMatchObject({
      environment: "sandbox",
      revision: 1,
      execution_enabled: false,
    });
    expect((await service.list(actor, app)).items).toEqual([saved]);
    await expect(
      service.list({ ...actor, tenant_id: "another-workspace" }, app),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      service.save(actor, app, id(), {
        ...change(),
        environment: "production",
      } as ProviderConnectionChange),
    ).rejects.toMatchObject({ code: "INVALID_PROVIDER_CONFIGURATION" });
    expect(
      (
        await pool.query(
          "SELECT count(*)::integer count FROM connect_bindings WHERE application_id=$1",
          [app],
        )
      ).rows[0].count,
    ).toBe(0);
  });
  it("fences competing edits and does not permit provider-kind replacement", async () => {
    const connection = id();
    await service.save(actor, app, connection, change());
    const results = await Promise.allSettled([
      service.save(actor, app, connection, { ...change(1), name: "First" }),
      service.save(actor, app, connection, { ...change(1), name: "Second" }),
    ]);
    expect(
      results.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    expect(
      results.find((result) => result.status === "rejected"),
    ).toMatchObject({ reason: { code: "PROVIDER_REVISION_CONFLICT" } });
    await expect(
      service.save(actor, app, connection, {
        ...change(2),
        provider: "whatsapp_bsp",
        assets: { provider_id: "synthetic", account_id: "test" },
      }),
    ).rejects.toMatchObject({ code: "PROVIDER_KIND_IMMUTABLE" });
  });
  it("reports actual credential readiness and fences native Meta resolution by app, environment, assets and revision", async () => {
    const connection = id();
    const assets = {
      app_id: "123",
      waba_id: "456",
      phone_number_id: "789",
      graph_version: "v23.0",
    };
    await service.save(actor, app, connection, {
      ...change(),
      provider: "meta_cloud",
      assets,
    });
    expect(await service.readiness(actor, app, connection)).toMatchObject({
      configuration_ready: false,
      missing_credentials: ["app_secret", "verify_token", "access_token"],
      execution_enabled: false,
    });
    const secrets = new PostgresProviderSecrets(pool, key, clock);
    let revision = 1;
    for (const slot of ["app_secret", "verify_token", "access_token"])
      revision = (
        await service.credential(
          actor,
          app,
          connection,
          revision,
          slot,
          "owned-synthetic-" + slot,
        )
      ).revision;
    const scope = {
      tenant,
      application: app,
      connection,
      revision,
      environment: "sandbox" as const,
    };
    const expected = { provider: "meta_cloud" as const, assets };
    expect(await secrets.resolve(scope, "access_token", expected)).toBe(
      "owned-synthetic-access_token",
    );
    const readiness = await service.readiness(actor, app, connection);
    expect(readiness).toMatchObject({
      configuration_ready: true,
      revision: 4,
      missing_credentials: [],
      execution_enabled: false,
    });
    expect(JSON.stringify(readiness)).not.toContain("owned-synthetic");
    for (const changed of [
      { ...scope, tenant: "another-workspace" },
      { ...scope, application: id() },
      { ...scope, revision: 3 },
      { ...scope, environment: "production" as const },
    ])
      await expect(
        secrets.resolve(changed, "access_token", expected),
      ).rejects.toBeDefined();
    await expect(
      secrets.resolve(scope, "access_token", {
        ...expected,
        assets: { ...assets, phone_number_id: "999" },
      }),
    ).rejects.toMatchObject({ code: "PROVIDER_RUNTIME_SCOPE_DENIED" });
    await pool.query(
      "UPDATE studio_applications SET document=jsonb_set(document::jsonb,'{environment}','\"production\"')::text WHERE id=$1",
      [app],
    );
    await pool.query(
      "UPDATE servinexa_provider_connections SET document=jsonb_set(document,'{environment}','\"production\"') WHERE id=$1",
      [connection],
    );
    // Re-seal through the existing rotation path so the credential AAD matches the new fixture environment.
    for (const slot of ["app_secret", "verify_token", "access_token"])
      revision = (
        await service.credential(
          actor,
          app,
          connection,
          revision,
          slot,
          "owned-synthetic-" + slot,
        )
      ).revision;
    const native = metaConnection({
      id: connection,
      tenant_id: tenant,
      application_id: app,
      binding_id: id(),
      version_id: id(),
      fingerprint: "a".repeat(64),
      ownership: "business_owned",
      app_slot: "owned",
      ...assets,
      graph_addresses: ["157.240.1.1"],
      locale: "en",
      enabled: true,
      approved_test_sender: true,
      capabilities: "mock",
      expires_at: 2000,
      max_turns: 32,
      recipients: [{ id: id(), phone: "12025550129", consent: true }],
      secrets: {
        app_secret: "app-secret",
        verify_token: "verify-token",
        access_token: "access-token",
      },
    });
    const bridge = new ProviderMetaSecrets(secrets, connection, revision);
    expect(await bridge.resolve(native, "access-token")).toBe(
      "owned-synthetic-access_token",
    );
    await service.credential(
      actor,
      app,
      connection,
      revision,
      "access_token",
      null,
    );
    await expect(bridge.resolve(native, "access-token")).rejects.toBeDefined();
    expect(
      (await service.readiness(actor, app, connection)).configuration_ready,
    ).toBe(false);
  });
  it.each([
    { vendor: "twilio", missing: [] },
    { vendor: "owned-provider", missing: ["api_key"] },
  ])(
    "requires the actual $vendor transport credentials",
    async ({ vendor, missing }) => {
      const connection = id();
      const assets = { provider_id: vendor, account_id: "AC" + "1".repeat(32) };
      await service.save(actor, app, connection, {
        ...change(),
        provider: "whatsapp_bsp",
        assets,
      });
      const saved = await service.credential(
        actor,
        app,
        connection,
        1,
        "webhook_secret",
        "owned-synthetic-auth-token",
      );
      expect(await service.readiness(actor, app, connection)).toMatchObject({
        configuration_ready: missing.length === 0,
        missing_credentials: missing,
        execution_enabled: false,
      });
      const result = new PostgresProviderSecrets(pool, key, clock).resolve(
        {
          tenant,
          application: app,
          connection,
          revision: saved.revision,
          environment: "sandbox",
        },
        "webhook_secret",
        { provider: "whatsapp_bsp", assets },
      );
      if (missing.length)
        await expect(result).rejects.toMatchObject({
          code: "PROVIDER_RUNTIME_SCOPE_DENIED",
        });
      else await expect(result).resolves.toBe("owned-synthetic-auth-token");
    },
  );
  it.each([
    {
      provider: "meta_cloud" as const,
      assets: {
        app_id: "123",
        waba_id: "456",
        phone_number_id: "789",
        graph_version: "v23.0",
      },
      slot: "access_token",
    },
    {
      provider: "whatsapp_bsp" as const,
      assets: { provider_id: "owned-provider", account_id: "owned-account" },
      slot: "api_key",
    },
  ])(
    "validates $provider assets without activating it or mixing credential kinds",
    async ({ provider, assets, slot }) => {
      const connection = id();
      const saved = await service.save(actor, app, connection, {
        ...change(),
        provider,
        assets,
      });
      expect(saved).toMatchObject({ provider, execution_enabled: false });
      await service.credential(
        actor,
        app,
        connection,
        1,
        slot,
        "owned-synthetic-provider-secret",
      );
      await expect(
        service.credential(
          actor,
          app,
          connection,
          2,
          "gateway_secret",
          "owned-synthetic-provider-secret",
        ),
      ).rejects.toMatchObject({ code: "INVALID_PROVIDER_CREDENTIAL" });
      expect(
        (await service.list(actor, app)).items[0]!.credential_slots,
      ).toEqual([slot]);
    },
  );
  it("encrypts write-only credentials, survives reconstruction and audits rotation/revocation without secrets", async () => {
    const connection = id(),
      secret = "owned-synthetic-provider-secret";
    await service.save(actor, app, connection, change());
    const saved = await service.credential(
      actor,
      app,
      connection,
      1,
      "gateway_secret",
      secret,
    );
    expect(saved).toMatchObject({
      revision: 2,
      credential_slots: ["gateway_secret"],
      execution_enabled: false,
    });
    const stored = await pool.query(
      "SELECT ciphertext FROM servinexa_provider_credentials WHERE connection_id=$1",
      [connection],
    );
    expect(Buffer.isBuffer(stored.rows[0].ciphertext)).toBe(true);
    expect(stored.rows[0].ciphertext.includes(Buffer.from(secret))).toBe(false);
    const rebuilt = new ProviderOnboarding(
      pool,
      key,
      clock,
      async () => {},
      () => false,
    );
    expect(JSON.stringify(await rebuilt.list(actor, app))).not.toContain(
      secret,
    );
    await expect(
      rebuilt.credential(
        actor,
        app,
        connection,
        1,
        "gateway_secret",
        "another-synthetic-secret",
      ),
    ).rejects.toMatchObject({ code: "PROVIDER_REVISION_CONFLICT" });
    await pool.query(
      'UPDATE studio_applications SET document=(document::jsonb||\'{"status":"archived"}\'::jsonb)::text WHERE id=$1',
      [app],
    );
    await expect(
      rebuilt.credential(
        actor,
        app,
        connection,
        2,
        "gateway_secret",
        "replacement-synthetic-secret",
      ),
    ).rejects.toMatchObject({ code: "APP_ARCHIVED" });
    await rebuilt.credential(actor, app, connection, 2, "gateway_secret", null);
    expect((await rebuilt.list(actor, app)).items[0]!.credential_slots).toEqual(
      [],
    );
    expect(
      (
        await pool.query(
          "SELECT count(*)::integer count FROM servinexa_provider_credentials WHERE connection_id=$1",
          [connection],
        )
      ).rows[0].count,
    ).toBe(0);
    const events = (
      await pool.query(
        "SELECT * FROM servinexa_provider_events WHERE connection_id=$1 ORDER BY revision",
        [connection],
      )
    ).rows;
    expect(events.map((event) => event.action)).toEqual([
      "configuration",
      "credential_rotated",
      "credential_revoked",
    ]);
    expect(JSON.stringify(events)).not.toContain(secret);
    await expect(
      pool.query(
        "DELETE FROM servinexa_provider_events WHERE connection_id=$1",
        [connection],
      ),
    ).rejects.toThrow("immutable");
  });
  it("requires the current non-development Developer account and rejects foreign or unknown credential slots", async () => {
    const connection = id();
    for (const role of ["viewer", "editor", "operator"] as const)
      await expect(
        service.save({ ...actor, role }, app, connection, change()),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      service.save({ ...actor, development: true }, app, connection, change()),
    ).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    await expect(
      service.save(
        { ...actor, session_expires_at: 999 },
        app,
        connection,
        change(),
      ),
    ).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    await service.save(actor, app, connection, change());
    await expect(
      service.credential(
        actor,
        app,
        connection,
        1,
        "access_token",
        "synthetic-secret",
      ),
    ).rejects.toMatchObject({ code: "INVALID_PROVIDER_CREDENTIAL" });
    revoked = true;
    await expect(
      service.credential(
        actor,
        app,
        connection,
        1,
        "gateway_secret",
        "synthetic-secret",
      ),
    ).rejects.toThrow("SYNTHETIC_SESSION_REVOKED");
    expect(
      (
        await pool.query(
          "SELECT count(*)::integer count FROM servinexa_provider_credentials WHERE connection_id=$1",
          [connection],
        )
      ).rows[0].count,
    ).toBe(0);
  });
  it("checks provider-specific assets, safe public metadata, expiry and bounded workspace storage", async () => {
    await expect(
      service.save(actor, app, id(), {
        ...change(),
        assets: { service_key: "https://not-a-service-key" },
      }),
    ).rejects.toMatchObject({ code: "INVALID_PROVIDER_ASSETS" });
    await expect(
      service.save(actor, app, id(), {
        ...change(),
        name: "synthetic-private-credential",
      }),
    ).rejects.toMatchObject({ code: "SECRET_PAYLOAD" });
    await expect(
      service.save(actor, app, id(), { ...change(), expires_at: 1000 }),
    ).rejects.toMatchObject({ code: "INVALID_PROVIDER_CONFIGURATION" });
    for (let index = 0; index < 20; index++)
      await service.save(actor, app, id(), change());
    await expect(
      service.save(actor, app, id(), change()),
    ).rejects.toMatchObject({ code: "PROVIDER_CONNECTION_LIMIT" });
  });
  it("verifies retained key/schema identity and refuses provisioning the wrong database", async () => {
    await verifyProviderSchema(pool, key);
    await expect(verifyProviderSchema(pool, randomBytes(32))).rejects.toThrow(
      "original key",
    );
    await expect(provisionProviderSchema(pool, key)).rejects.toThrow(
      "dedicated Servinexa",
    );
  });
  it("recovers encrypted credentials and audit from an actual owned database backup without granting execution", async () => {
    const connection = id(),
      secret = "owned-recovery-provider-secret";
    await service.save(actor, app, connection, change());
    await service.credential(
      actor,
      app,
      connection,
      1,
      "gateway_secret",
      secret,
    );
    const source = new URL(fixtureUrl());
    const targetDatabase =
      "servinexa_provider_restore_" + randomBytes(6).toString("hex");
    const directory = mkdtempSync(
      path.join(tmpdir(), "servinexa-provider-backup-"),
    );
    const backup = path.join(directory, "owned.dump");
    const target = new URL(source);
    target.pathname = "/" + targetDatabase;
    let restored: Pool | undefined,
      created = false;
    try {
      execFileSync(
        "pg_dump",
        ["--format=custom", "--no-owner", "--file", backup, source.href],
        { stdio: "pipe" },
      );
      execFileSync(
        "createdb",
        [
          "--host=127.0.0.1",
          "--port=" + source.port,
          "--username=servinexa_fixture",
          targetDatabase,
        ],
        { stdio: "pipe" },
      );
      created = true;
      execFileSync(
        "pg_restore",
        ["--no-owner", "--exit-on-error", "--dbname", target.href, backup],
        { stdio: "pipe" },
      );
      restored = new Pool({
        connectionString: target.href,
        options: "-csearch_path=" + schema,
        max: 1,
      });
      await verifyProviderSchema(restored, key);
      const rebuilt = new ProviderOnboarding(
        restored,
        key,
        clock,
        async () => {},
        () => false,
      );
      expect((await rebuilt.list(actor, app)).items[0]).toMatchObject({
        revision: 2,
        execution_enabled: false,
        credential_slots: ["gateway_secret"],
      });
      const payload = (
        await restored.query(
          "SELECT ciphertext FROM servinexa_provider_credentials WHERE connection_id=$1",
          [connection],
        )
      ).rows[0].ciphertext as Buffer;
      const decipher = createDecipheriv(
        "aes-256-gcm",
        Buffer.from(
          hkdfSync("sha256", key, "", "servinexa.provider-credentials.v1", 32),
        ),
        payload.subarray(0, 12),
      );
      decipher.setAAD(
        Buffer.from(
          JSON.stringify([
            "providers.v1",
            "sandbox",
            tenant,
            app,
            connection,
            "gateway_secret",
          ]),
        ),
      );
      decipher.setAuthTag(payload.subarray(-16));
      expect(
        Buffer.concat([
          decipher.update(payload.subarray(12, -16)),
          decipher.final(),
        ]).toString("utf8"),
      ).toBe(secret);
      expect(
        (
          await restored.query(
            "SELECT count(*)::integer count FROM servinexa_provider_events WHERE connection_id=$1",
            [connection],
          )
        ).rows[0].count,
      ).toBe(2);
      await rebuilt.credential(
        actor,
        app,
        connection,
        2,
        "gateway_secret",
        null,
      );
      expect(
        (
          await restored.query(
            "SELECT count(*)::integer count FROM servinexa_provider_credentials WHERE connection_id=$1",
            [connection],
          )
        ).rows[0].count,
      ).toBe(0);
    } finally {
      await restored?.end();
      if (created)
        execFileSync(
          "dropdb",
          [
            "--host=127.0.0.1",
            "--port=" + source.port,
            "--username=servinexa_fixture",
            targetDatabase,
          ],
          { stdio: "pipe" },
        );
      rmSync(directory, { recursive: true, force: true });
    }
  }, 180000);
});
