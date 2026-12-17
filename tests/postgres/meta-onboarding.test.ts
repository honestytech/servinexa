import { createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool } from "pg";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  MetaOnboardingService,
  type MetaOnboardingRecord,
} from "../../apps/api/src/application/meta-onboarding.js";
import {
  PostgresMetaOnboardingRepository,
  provisionMetaOnboardingSchema,
  verifyMetaOnboardingSchema,
  type MetaOnboardingConnectionWriter,
  metaOnboardingCryptography,
  metaOnboardingCredentialScope,
} from "../../apps/api/src/infrastructure/meta-onboarding.js";
import { MetaProtection } from "../../apps/api/src/infrastructure/meta-graph.js";
import {
  PostgresMetaOnboardingWriter,
  type MetaOnboardingRouteWriter,
} from "../../apps/api/src/infrastructure/meta-onboarding-writer.js";
import { PostgresProviderSecrets } from "../../apps/api/src/infrastructure/provider-secrets.js";
import { ProviderOnboarding } from "../../apps/api/src/infrastructure/provider-onboarding.js";
import { ControlRejected } from "../../apps/api/src/application/control-policy.js";
import { provisionMetaWebhookSchema } from "../../apps/api/src/infrastructure/meta-webhook-ingress.js";
import {
  createOwnedRetentionCluster,
  createOwnedRetentionPool,
  type OwnedRetentionCluster,
} from "./owned-retention-cluster.js";

describe("owned PostgreSQL customer Meta onboarding claims", () => {
  let cluster: OwnedRetentionCluster;
  let pool: Pool;
  let ownedPool: ReturnType<typeof createOwnedRetentionPool>;
  let repository: PostgresMetaOnboardingRepository;
  const key = randomBytes(32);
  const authorize = async (_transaction: unknown) => {};
  const binding = {
    tenantId: "synthetic-customer",
    applicationId: "a".repeat(32),
    actorId: "synthetic-developer",
    configurationDigest: "b".repeat(64),
  };
  const assets = {
    metaAppId: "123456",
    wabaId: "234567",
    phoneNumberId: "345678",
    graphVersion: "v27.0",
    expiresAt: 9000,
  };
  const application = {
    id: binding.applicationId,
    tenant_id: binding.tenantId,
    status: "active",
    environment: "production",
    name: "Synthetic app",
    description: "",
    version: 1,
    created_at: 1000,
  };
  const writer: MetaOnboardingConnectionWriter = {
    commitVerified: vi.fn(async (client, input) => {
      expect(
        new MetaProtection(key).open(
          input.credentialScope,
          input.encryptedCredential,
        ),
      ).toEqual({ token: "synthetic-customer-business-token", assets });
      await client.query(
        "INSERT INTO synthetic_meta_connections(id) VALUES($1)",
        [input.sessionId],
      );
    }),
  };
  function record(
    overrides: Partial<MetaOnboardingRecord> = {},
  ): MetaOnboardingRecord {
    return {
      id: randomBytes(16).toString("hex"),
      binding,
      stateDigest: randomBytes(32).toString("hex"),
      idempotencyKey: randomBytes(16).toString("hex"),
      phase: "pending",
      createdAt: 1000.25,
      expiresAt: 1300.25,
      ...overrides,
    };
  }
  beforeAll(async () => {
    cluster = await createOwnedRetentionCluster();
    ownedPool = createOwnedRetentionPool({
      connectionString: cluster.databaseUrl,
      max: 4,
      connectionTimeoutMillis: 3000,
      options: "-c statement_timeout=5000 -c lock_timeout=2000",
    });
    pool = ownedPool.pool;
    for (const path of [
      "apps/api/migrations/demo/0000_baseline.sql",
      "apps/api/migrations/0001_control_plane.sql",
      "apps/api/migrations/providers/0001_onboarding.sql",
    ])
      await pool.query(readFileSync(path, "utf8"));
    await provisionMetaWebhookSchema(
      pool,
      key,
      "meta-webhook-ingress-additive-v1",
    );
    await provisionMetaOnboardingSchema(
      pool,
      key,
      "meta-onboarding-additive-v2",
    );
    await pool.query("INSERT INTO customers VALUES($1,$2)", [
      binding.tenantId,
      "Synthetic workspace",
    ]);
    await pool.query("INSERT INTO studio_applications VALUES($1,$2,$3)", [
      binding.applicationId,
      binding.tenantId,
      JSON.stringify(application),
    ]);
    await pool.query(
      "CREATE TABLE synthetic_meta_connections(id text PRIMARY KEY)",
    );
    await pool.query(`CREATE TABLE synthetic_meta_routes(
      tenant_id text NOT NULL,application_id text NOT NULL,connection_id text NOT NULL,
      waba_id text NOT NULL,phone_number_id text PRIMARY KEY)`);
    await pool.query(`CREATE TABLE synthetic_meta_authority(
      actor_id text PRIMARY KEY,tenant_id text NOT NULL,role text NOT NULL,expires_at double precision NOT NULL)`);
  });
  afterAll(async () => {
    await ownedPool?.close();
    cluster?.close();
  });
  beforeEach(async () => {
    await pool.query(`TRUNCATE servinexa_meta_onboarding,synthetic_meta_connections,
      synthetic_meta_routes,synthetic_meta_authority,servinexa_provider_credentials,servinexa_provider_connections,
      servinexa_meta_webhook_inbox,servinexa_meta_webhook_budgets,
      servinexa_meta_webhook_routes,servinexa_meta_webhook_accounts`);
    await pool.query("UPDATE studio_applications SET document=$2 WHERE id=$1", [
      binding.applicationId,
      JSON.stringify(application),
    ]);
    await pool.query(
      "INSERT INTO synthetic_meta_authority VALUES($1,$2,'admin',9000)",
      [binding.actorId, binding.tenantId],
    );
    vi.mocked(writer.commitVerified).mockClear();
    repository = new PostgresMetaOnboardingRepository(pool, key, writer);
  });
  it("awaits every owned pool client disconnection before teardown completes", async () => {
    const owned = createOwnedRetentionPool({
      connectionString: cluster.databaseUrl,
      max: 2,
    });
    const clients = await Promise.all([
      owned.pool.connect(),
      owned.pool.connect(),
    ]);
    const ended = vi.fn();
    const disconnected = clients.map(
      (client) =>
        new Promise<void>((resolve) => {
          client.once("end", () => {
            ended();
            resolve();
          });
        }),
    );
    for (const client of clients) client.release();
    try {
      await owned.close();
      expect(ended).toHaveBeenCalledTimes(clients.length);
    } finally {
      await Promise.all(disconnected);
    }
  });
  async function hostWriter(registryOverride?: MetaOnboardingRouteWriter) {
    const registry =
      registryOverride ??
      ({
        registerRoute: vi.fn(async (client, account) => {
          await client.query(
            "INSERT INTO synthetic_meta_routes VALUES($1,$2,$3,$4,$5)",
            [
              account.tenantId,
              account.applicationId,
              account.connectionId,
              account.wabaId,
              account.phoneNumberId,
            ],
          );
          await client.query(
            "INSERT INTO servinexa_meta_webhook_accounts VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
            [assets.metaAppId, account.wabaId, account.tenantId],
          );
          await client.query(
            "INSERT INTO servinexa_meta_webhook_routes VALUES($1,$2,$3,$4,$5,$6)",
            [
              assets.metaAppId,
              account.wabaId,
              account.phoneNumberId,
              account.tenantId,
              account.applicationId,
              account.connectionId,
            ],
          );
        }),
      } satisfies MetaOnboardingRouteWriter);
    const revalidate = vi.fn(
      async (scope: typeof binding, client: import("pg").PoolClient) => {
        const current = (
          await client.query(
            "SELECT tenant_id,role,expires_at FROM synthetic_meta_authority WHERE actor_id=$1 FOR SHARE",
            [scope.actorId],
          )
        ).rows[0];
        if (
          !current ||
          current.tenant_id !== scope.tenantId ||
          current.role !== "admin" ||
          current.expires_at <= 1000.25
        )
          throw new ControlRejected(403, "FORBIDDEN");
      },
    );
    const adapter = new PostgresMetaOnboardingWriter(
      key,
      () => 1000.25,
      registry,
      revalidate,
    );
    const store = new PostgresMetaOnboardingRepository(pool, key, adapter);
    const session = record();
    await store.create(session);
    await store.claim(
      binding,
      session.id,
      session.stateDigest,
      randomBytes(32).toString("hex"),
      1000.25,
    );
    await store.prepareSubscription(
      binding,
      session.id,
      assets,
      "synthetic-customer-business-token",
    );
    await store.subscribed(binding, session.id);
    return { store, session, registry, revalidate };
  }
  it("atomically commits host metadata, legacy-format ciphertext, immutable event and receive-only route", async () => {
    const f = await hostWriter();
    await f.store.commit(binding, f.session.id, 1000.25, authorize);
    expect(f.revalidate).toHaveBeenCalledTimes(1);
    const document = (
      await pool.query(
        "SELECT document FROM servinexa_provider_connections WHERE id=$1",
        [f.session.id],
      )
    ).rows[0].document;
    expect(document).toMatchObject({
      id: f.session.id,
      application_id: binding.applicationId,
      provider: "meta_cloud",
      environment: "production",
      revision: 1,
      credential_slots: ["access_token"],
      provider_approved: false,
      execution_enabled: false,
      assets: {
        app_id: assets.metaAppId,
        waba_id: assets.wabaId,
        phone_number_id: assets.phoneNumberId,
        graph_version: assets.graphVersion,
      },
    });
    const sealed = (
      await pool.query(
        "SELECT ciphertext FROM servinexa_provider_credentials WHERE connection_id=$1",
        [f.session.id],
      )
    ).rows[0].ciphertext as Buffer;
    expect(sealed.toString("utf8")).not.toContain(
      "synthetic-customer-business-token",
    );
    // Independent legacy-format decode guards the helper extraction's persisted wire compatibility.
    const decipher = createDecipheriv(
      "aes-256-gcm",
      Buffer.from(
        hkdfSync("sha256", key, "", "servinexa.provider-credentials.v1", 32),
      ),
      sealed.subarray(0, 12),
    );
    decipher.setAAD(
      Buffer.from(
        JSON.stringify([
          "providers.v1",
          "production",
          binding.tenantId,
          binding.applicationId,
          f.session.id,
          "access_token",
        ]),
      ),
    );
    decipher.setAuthTag(sealed.subarray(-16));
    expect(
      Buffer.concat([
        decipher.update(sealed.subarray(12, -16)),
        decipher.final(),
      ]).toString("utf8"),
    ).toBe("synthetic-customer-business-token");
    const events = (
      await pool.query(
        "SELECT actor_id,action FROM servinexa_provider_events WHERE connection_id=$1",
        [f.session.id],
      )
    ).rows;
    expect(events).toEqual([
      { actor_id: binding.actorId, action: "embedded_signup" },
    ]);
    expect(
      (await pool.query("SELECT connection_id FROM synthetic_meta_routes"))
        .rows,
    ).toEqual([{ connection_id: f.session.id }]);
    expect(await f.store.get(binding, f.session.id)).toMatchObject({
      phase: "connected",
      assets,
    });
    expect(
      (
        await pool.query(
          "SELECT encrypted_credential FROM servinexa_meta_onboarding WHERE id=$1",
          [f.session.id],
        )
      ).rows,
    ).toEqual([{ encrypted_credential: null }]);
    await expect(
      new PostgresProviderSecrets(pool, key, () => 1000.25).resolve(
        {
          tenant: binding.tenantId,
          application: binding.applicationId,
          connection: f.session.id,
          environment: "production",
          revision: 1,
        },
        "access_token",
        {
          provider: "meta_cloud",
          assets: document.assets,
          requiredSlots: ["access_token"],
        },
      ),
    ).rejects.toMatchObject({ code: "PROVIDER_RUNTIME_SCOPE_DENIED" });
    expect(
      (await pool.query("SELECT customer_id FROM customer_onboarding")).rows,
    ).toEqual([]);
  });
  it("preserves existing provider onboarding credential writes and runtime secret reads after cipher extraction", async () => {
    const service = new ProviderOnboarding(
      pool,
      key,
      () => 1000.25,
      async (_actor, client) => {
        await client.query("SELECT 1");
      },
      () => false,
    );
    const actor = {
      actor_id: binding.actorId,
      tenant_id: binding.tenantId,
      role: "admin" as const,
      development: false,
      production_allowed: false,
      session_expires_at: 3000,
    };
    const id = randomBytes(16).toString("hex");
    const connection = await service.save(actor, binding.applicationId, id, {
      revision: 0,
      name: "Synthetic carrier",
      provider: "ussd_xmlrpc",
      assets: { service_key: "123" },
      provider_reference: "synthetic-contract",
      provider_approved: true,
      expires_at: 3000,
    });
    const changed = await service.credential(
      actor,
      binding.applicationId,
      id,
      connection.revision,
      "gateway_secret",
      "synthetic-gateway-secret",
    );
    expect(
      await new PostgresProviderSecrets(pool, key, () => 1000.25).resolve(
        {
          tenant: binding.tenantId,
          application: binding.applicationId,
          connection: id,
          environment: "production",
          revision: changed.revision,
        },
        "gateway_secret",
        { provider: "ussd_xmlrpc", assets: connection.assets },
      ),
    ).toBe("synthetic-gateway-secret");
  });
  it("rolls back before the writer when exact-request session authorization is revoked at final commit", async () => {
    const f = await hostWriter();
    const requestActor = Object.freeze({ member: binding.actorId });
    const sessions = new WeakMap<object, boolean>([[requestActor, true]]);
    const denied = new ControlRejected(403, "SESSION_REVOKED");
    const validate = vi.fn(async (transaction: unknown) => {
      const client = transaction as import("pg").PoolClient;
      expect(
        (await client.query("SELECT txid_current_if_assigned() transaction"))
          .rows,
      ).toHaveLength(1);
      if (!sessions.get(requestActor)) throw denied;
    });
    sessions.delete(requestActor);
    await expect(
      f.store.commit(binding, f.session.id, 1000.25, validate),
    ).rejects.toBe(denied);
    expect(validate).toHaveBeenCalledTimes(1);
    expect(f.revalidate).not.toHaveBeenCalled();
    expect(
      (await pool.query("SELECT id FROM servinexa_provider_connections")).rows,
    ).toHaveLength(0);
    expect(
      (await pool.query("SELECT connection_id FROM synthetic_meta_routes"))
        .rows,
    ).toHaveLength(0);
    expect(await f.store.get(binding, f.session.id)).toMatchObject({
      phase: "ready_to_commit",
    });
    sessions.set(requestActor, true);
    await f.store.commit(binding, f.session.id, 1000.25, validate);
    expect(await f.store.get(binding, f.session.id)).toMatchObject({
      phase: "connected",
    });
  });
  it.each([
    "META_STATIC_ACCOUNT_MIGRATION_REQUIRED",
    "META_STATIC_ROUTE_RESERVED",
    "META_ROUTE_OWNERSHIP_CONFLICT",
    "META_ACCOUNT_OWNERSHIP_CONFLICT",
    "PROVIDER_CONNECTION_LIMIT",
  ])(
    "rolls back metadata, credential, event and completion on %s route ownership conflicts",
    async (code) => {
      const f = await hostWriter({
        registerRoute: async (client, account) => {
          expect(
            (
              await client.query(
                "SELECT id FROM servinexa_provider_connections WHERE id=$1",
                [account.connectionId],
              )
            ).rows,
          ).toHaveLength(1);
          throw new ControlRejected(409, code);
        },
      });
      await expect(
        f.store.commit(binding, f.session.id, 1000.25, authorize),
      ).rejects.toMatchObject({ code });
      for (const table of [
        "servinexa_provider_connections",
        "servinexa_provider_credentials",
        "servinexa_provider_events",
        "synthetic_meta_routes",
      ]) {
        const keyColumn =
          table === "servinexa_provider_connections" ? "id" : "connection_id";
        expect(
          (
            await pool.query(
              `SELECT ${keyColumn} FROM ${table} WHERE ${keyColumn}=$1`,
              [f.session.id],
            )
          ).rows,
        ).toHaveLength(0);
      }
      expect(await f.store.get(binding, f.session.id)).toMatchObject({
        phase: "recovery_required",
      });
      await expect(
        f.store.commit(binding, f.session.id, 1000.25, authorize),
      ).rejects.toMatchObject({
        status: 409,
        code: "META_ONBOARDING_NOT_COMMITTABLE",
      });
    },
  );
  it("makes a genuine provider connection limit terminal rather than repeatedly offering a local retry", async () => {
    const f = await hostWriter();
    for (let index = 0; index < 20; index++)
      await pool.query(
        "INSERT INTO servinexa_provider_connections VALUES($1,$2,$3,$4)",
        [
          binding.tenantId,
          binding.applicationId,
          randomBytes(16).toString("hex"),
          {
            provider: "meta_cloud",
            assets: { phone_number_id: String(700000 + index) },
          },
        ],
      );
    await expect(
      f.store.commit(binding, f.session.id, 1000.25, authorize),
    ).rejects.toMatchObject({ code: "PROVIDER_CONNECTION_LIMIT" });
    expect(await f.store.get(binding, f.session.id)).toMatchObject({
      phase: "recovery_required",
    });
    expect(
      (await pool.query("SELECT id FROM servinexa_provider_connections")).rows,
    ).toHaveLength(20);
    expect(
      (
        await pool.query(
          "SELECT connection_id FROM servinexa_meta_webhook_routes",
        )
      ).rows,
    ).toHaveLength(0);
  });
  it("gates re-onboarding the same verified phone before subscription without replacing credentials or route ownership", async () => {
    const existing = await hostWriter();
    await existing.store.commit(
      binding,
      existing.session.id,
      1000.25,
      authorize,
    );
    const before = (
      await pool.query(
        "SELECT ciphertext FROM servinexa_provider_credentials WHERE connection_id=$1",
        [existing.session.id],
      )
    ).rows[0].ciphertext;
    const graph = {
      exchange: vi.fn(async () => "another-customer-business-token"),
      verify: vi.fn(async () => assets),
      subscribe: vi.fn(async () => {}),
    };
    const service = new MetaOnboardingService(
      {
        appId: assets.metaAppId,
        configurationId: "1234567",
        graphVersion: assets.graphVersion,
        configurationDigest: binding.configurationDigest,
      },
      { requireDeveloper: async () => ({ actorId: binding.actorId }) },
      existing.store,
      graph,
      metaOnboardingCryptography,
      () => 1000.25,
    );
    const launch = await service.start("developer", binding, {
      idempotencyKey: randomBytes(16).toString("hex"),
      confirmProviderCalls: true,
    });
    const body = {
      state: launch.state,
      code: "fresh-code-for-same-phone",
      confirmProviderCalls: true,
    };
    await expect(
      service.complete("developer", binding, launch.id, body),
    ).rejects.toMatchObject({
      code: "META_ONBOARDING_REONBOARDING_REQUIRES_REVIEW",
    });
    expect(await service.status("developer", binding, launch.id)).toMatchObject(
      { status: "recovery_required" },
    );
    await expect(
      service.complete("developer", binding, launch.id, body),
    ).rejects.toMatchObject({ code: "META_ONBOARDING_RECOVERY_REQUIRED" });
    expect(graph.exchange).toHaveBeenCalledTimes(1);
    expect(graph.subscribe).not.toHaveBeenCalled();
    expect(
      (
        await pool.query(
          "SELECT connection_id FROM servinexa_meta_webhook_routes",
        )
      ).rows,
    ).toEqual([{ connection_id: existing.session.id }]);
    expect(
      (
        await pool.query(
          "SELECT ciphertext FROM servinexa_provider_credentials WHERE connection_id=$1",
          [existing.session.id],
        )
      ).rows[0].ciphertext,
    ).toEqual(before);
    expect(
      (await pool.query("SELECT id FROM servinexa_provider_connections")).rows,
    ).toHaveLength(1);
  });
  it("persists recovery if another local completion reserves the phone after both sessions were verified", async () => {
    const first = await hostWriter(),
      second = await hostWriter();
    await first.store.commit(binding, first.session.id, 1000.25, authorize);
    await expect(
      second.store.commit(binding, second.session.id, 1000.25, authorize),
    ).rejects.toMatchObject({ code: "META_ONBOARDING_CONNECTION_CONFLICT" });
    expect(await second.store.get(binding, second.session.id)).toMatchObject({
      phase: "recovery_required",
    });
    expect(
      (await pool.query("SELECT id FROM servinexa_provider_connections")).rows,
    ).toEqual([{ id: first.session.id }]);
    expect(
      (
        await pool.query(
          "SELECT connection_id FROM servinexa_meta_webhook_routes",
        )
      ).rows,
    ).toEqual([{ connection_id: first.session.id }]);
  });
  it.each(["viewer", "editor", "operator", "expired", "other-tenant"])(
    "revalidates current %s authority before any provider persistence",
    async (denial) => {
      const f = await hostWriter();
      await pool.query(
        "UPDATE synthetic_meta_authority SET role=$1,expires_at=$2,tenant_id=$3",
        [
          ["viewer", "editor", "operator"].includes(denial) ? denial : "admin",
          denial === "expired" ? 999 : 9000,
          denial === "other-tenant" ? "other" : binding.tenantId,
        ],
      );
      await expect(
        f.store.commit(binding, f.session.id, 1000.25, authorize),
      ).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
      expect(
        (await pool.query("SELECT id FROM servinexa_provider_connections"))
          .rows,
      ).toHaveLength(0);
      expect(await f.store.get(binding, f.session.id)).toMatchObject({
        phase: "ready_to_commit",
      });
    },
  );
  it.each(["archived", "offboarding", "sandbox", "document-scope"])(
    "rejects %s app state without broadening app scope",
    async (denial) => {
      const f = await hostWriter();
      await pool.query(
        "UPDATE studio_applications SET document=$2 WHERE id=$1",
        [
          binding.applicationId,
          JSON.stringify({
            ...application,
            ...(denial === "archived" ? { status: "archived" } : {}),
            ...(denial === "offboarding"
              ? { offboarding: { requested_at: 1000 } }
              : {}),
            ...(denial === "sandbox" ? { environment: "sandbox" } : {}),
            ...(denial === "document-scope" ? { tenant_id: "other" } : {}),
          }),
        ],
      );
      await expect(
        f.store.commit(binding, f.session.id, 1000.25, authorize),
      ).rejects.toMatchObject({
        status: 403,
        code: "META_ONBOARDING_APPLICATION_DENIED",
      });
      expect(
        (await pool.query("SELECT id FROM servinexa_provider_connections"))
          .rows,
      ).toHaveLength(0);
    },
  );
  it("verifies idempotent additive schema/key identity and enforces tenant/app foreign keys", async () => {
    await provisionMetaOnboardingSchema(
      pool,
      key,
      "meta-onboarding-additive-v2",
    );
    await verifyMetaOnboardingSchema(pool, key);
    await expect(
      verifyMetaOnboardingSchema(pool, randomBytes(32)),
    ).rejects.toMatchObject({ code: "META_ONBOARDING_SCHEMA_NOT_APPROVED" });
    await expect(
      repository.create(
        record({ binding: { ...binding, tenantId: "other-customer" } }),
      ),
    ).rejects.toMatchObject({ code: "23503" });
    await expect(
      pool.query(
        "UPDATE servinexa_meta_onboarding_metadata SET digest='invalid'",
      ),
    ).rejects.toThrow("immutable");
  });
  it("upgrades immutable v1 metadata and scrubs transferred or previously offboarded envelopes without losing proof", async () => {
    const schema = "meta_retention_" + randomBytes(16).toString("hex");
    await pool.query(`CREATE SCHEMA ${schema}`);
    const ownedUpgrade = createOwnedRetentionPool({
      connectionString: cluster.databaseUrl,
      options: "-csearch_path=" + schema,
      max: 1,
    });
    const upgrade = ownedUpgrade.pool;
    try {
      for (const migration of [
        "demo/0000_baseline",
        "0001_control_plane",
        "meta-onboarding/0001_customer_embedded_signup",
      ])
        await upgrade.query(
          readFileSync(`apps/api/migrations/${migration}.sql`, "utf8"),
        );
      const metadata = {
        singleton: true,
        digest: createHash("sha256")
          .update(
            readFileSync(
              "apps/api/migrations/meta-onboarding/0001_customer_embedded_signup.sql",
            ),
          )
          .digest("hex"),
        key_digest: createHash("sha256")
          .update("meta.onboarding.v1\0")
          .update(key)
          .digest("hex"),
      };
      await upgrade.query(
        "INSERT INTO servinexa_meta_onboarding_metadata VALUES(true,$1,$2)",
        [metadata.digest, metadata.key_digest],
      );
      await upgrade.query("INSERT INTO customers VALUES($1,'Synthetic')", [
        binding.tenantId,
      ]);
      for (const [id, offboarding] of [
        [binding.applicationId, undefined],
        ["c".repeat(32), { credentials_revoked_at: 1001 }],
      ] as const)
        await upgrade.query("INSERT INTO studio_applications VALUES($1,$2,$3)", [
          id,
          binding.tenantId,
          JSON.stringify({ ...application, id, offboarding }),
        ]);
      for (const [app, phase] of [
        [binding.applicationId, "connected"],
        [binding.applicationId, "ready_to_commit"],
        ["c".repeat(32), "recovery_required"],
      ]) {
        const session = record();
        await upgrade.query(
          `INSERT INTO servinexa_meta_onboarding
           (id,tenant_id,application_id,actor_id,configuration_digest,state_digest,
            idempotency_key,phase,created_at,expires_at,assets,encrypted_credential)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'synthetic-old-envelope')`,
          [
            session.id, binding.tenantId, app, binding.actorId,
            binding.configurationDigest, session.stateDigest,
            session.idempotencyKey, phase, session.createdAt, session.expiresAt,
            assets,
          ],
        );
      }
      await expect(verifyMetaOnboardingSchema(upgrade, key)).rejects.toThrow();
      await provisionMetaOnboardingSchema(
        upgrade, key, "meta-onboarding-additive-v2",
      );
      await verifyMetaOnboardingSchema(upgrade, key);
      expect(
        (await upgrade.query("SELECT * FROM servinexa_meta_onboarding_metadata"))
          .rows,
      ).toEqual([metadata]);
      expect(
        (
          await upgrade.query(
            "SELECT phase,assets,encrypted_credential FROM servinexa_meta_onboarding ORDER BY phase",
          )
        ).rows,
      ).toEqual([
        { phase: "connected", assets, encrypted_credential: null },
        { phase: "ready_to_commit", assets, encrypted_credential: "synthetic-old-envelope" },
        { phase: "recovery_required", assets, encrypted_credential: null },
      ]);
      await expect(
        upgrade.query(
          "UPDATE servinexa_meta_onboarding SET encrypted_credential='forbidden-second-copy' WHERE phase='connected'",
        ),
      ).rejects.toMatchObject({ code: "23514" });
      await expect(
        upgrade.query(
          "UPDATE servinexa_meta_onboarding SET expires_at=created_at WHERE phase='connected'",
        ),
      ).rejects.toMatchObject({ code: "23514" });
      await expect(
        upgrade.query(
          "UPDATE servinexa_meta_onboarding_retention_metadata SET digest='invalid'",
        ),
      ).rejects.toThrow("immutable");
    } finally {
      await ownedUpgrade.close();
      await pool.query(`DROP SCHEMA ${schema} CASCADE`);
    }
  });
  it("does not restore an exchanged token after offboarding wins the application fence", async () => {
    const session = record();
    await repository.create(session);
    await repository.claim(
      binding, session.id, session.stateDigest,
      randomBytes(32).toString("hex"), 1000.25,
    );
    const exit = await pool.connect();
    try {
      await exit.query("BEGIN");
      await exit.query(
        "UPDATE studio_applications SET document=$2 WHERE id=$1",
        [
          binding.applicationId,
          JSON.stringify({
            ...application,
            status: "archived",
            offboarding: { credentials_revoked_at: 1001 },
          }),
        ],
      );
      const preparation = repository.prepareSubscription(
        binding, session.id, assets, "synthetic-customer-business-token",
      );
      await vi.waitFor(async () => {
        expect(
          (
            await pool.query(
              `SELECT count(*)::int blocked FROM pg_stat_activity
               WHERE datname=current_database() AND wait_event_type='Lock'
                 AND query LIKE 'WITH active_application AS%'`,
            )
          ).rows[0].blocked,
        ).toBe(1);
      }, { timeout: 1000, interval: 10 });
      // The uncommitted offboarding fence must be visible after its row lock is released.
      await exit.query("COMMIT");
      await expect(preparation).rejects.toMatchObject({
        code: "META_ONBOARDING_STATE_CONSUMED",
      });
      expect(
        (
          await pool.query(
            "SELECT phase,assets,encrypted_credential FROM servinexa_meta_onboarding WHERE id=$1",
            [session.id],
          )
        ).rows,
      ).toEqual([
        { phase: "exchange_claimed", assets: null, encrypted_credential: null },
      ]);
    } finally {
      await exit.query("ROLLBACK");
      exit.release();
    }
  });
  it("bounds indexed start queries and fences duplicate idempotency keys", async () => {
    const first = record();
    await repository.create(first);
    await expect(
      repository.create({ ...first, id: randomBytes(16).toString("hex") }),
    ).rejects.toMatchObject({ code: "META_ONBOARDING_IDEMPOTENCY_CONFLICT" });
    for (let i = 1; i < 20; i++) await repository.create(record());
    await expect(repository.create(record())).rejects.toMatchObject({
      status: 429,
    });
  });
  it("atomically claims once and never allows cancellation or same-code exchange replay afterward", async () => {
    const first = record(),
      second = record(),
      codeDigest = "c".repeat(64);
    await repository.create(first);
    await repository.create(second);
    const claims = await Promise.all([
      repository.claim(binding, first.id, first.stateDigest, codeDigest, 1001),
      repository.claim(binding, first.id, first.stateDigest, codeDigest, 1001),
    ]);
    expect(claims.filter(Boolean)).toHaveLength(1);
    expect(await repository.cancel(binding, first.id)).toBe(false);
    expect(
      await repository.claim(
        binding,
        second.id,
        second.stateDigest,
        codeDigest,
        1001,
      ),
    ).toBe(false);
    // A replacement worker sees a durable consumed claim, not permission to redispatch.
    const restarted = new PostgresMetaOnboardingRepository(pool, key, writer);
    expect(
      await restarted.claim(
        binding,
        first.id,
        first.stateDigest,
        "d".repeat(64),
        1002,
      ),
    ).toBe(false);
    expect(await restarted.get(binding, first.id)).toMatchObject({
      phase: "exchange_claimed",
    });
  });
  it("rejects cross-tenant/app/actor/config access, expired states, and cancelled replay", async () => {
    const session = record();
    await repository.create(session);
    for (const changed of [
      { tenantId: "other-customer" },
      { applicationId: "e".repeat(32) },
      { actorId: "other-actor" },
      { configurationDigest: "f".repeat(64) },
    ]) {
      expect(
        await repository.get({ ...binding, ...changed }, session.id),
      ).toBeUndefined();
      expect(
        await repository.claim(
          { ...binding, ...changed },
          session.id,
          session.stateDigest,
          "c".repeat(64),
          1001,
        ),
      ).toBe(false);
      expect(
        await repository.cancel({ ...binding, ...changed }, session.id),
      ).toBe(false);
    }
    expect(
      await repository.claim(
        binding,
        session.id,
        session.stateDigest,
        "c".repeat(64),
        1300.25,
      ),
    ).toBe(false);
    expect(await repository.cancel(binding, session.id)).toBe(true);
    expect(
      await repository.claim(
        binding,
        session.id,
        session.stateDigest,
        "c".repeat(64),
        1001,
      ),
    ).toBe(false);
  });
  it("persists only scoped ciphertext and atomically rolls back/retries local connection+route commits", async () => {
    const session = record();
    await repository.create(session);
    expect(
      await repository.claim(
        binding,
        session.id,
        session.stateDigest,
        "c".repeat(64),
        1001,
      ),
    ).toBe(true);
    await repository.prepareSubscription(
      binding,
      session.id,
      assets,
      "synthetic-customer-business-token",
    );
    const row = (
      await pool.query("SELECT * FROM servinexa_meta_onboarding WHERE id=$1", [
        session.id,
      ])
    ).rows[0];
    expect(JSON.stringify(row)).not.toContain(
      "synthetic-customer-business-token",
    );
    expect(await repository.get(binding, session.id)).not.toHaveProperty(
      "encryptedCredential",
    );
    await repository.subscribed(binding, session.id);
    await pool.query(
      "UPDATE servinexa_meta_onboarding SET assets=jsonb_set(assets,'{phoneNumberId}','\"999999\"') WHERE id=$1",
      [session.id],
    );
    await expect(
      repository.commit(binding, session.id, 1002, authorize),
    ).rejects.toMatchObject({
      status: 409,
      code: "META_ONBOARDING_ASSET_PROOF_REJECTED",
    });
    expect(writer.commitVerified).not.toHaveBeenCalled();
    await pool.query(
      "UPDATE servinexa_meta_onboarding SET assets=$2 WHERE id=$1",
      [session.id, JSON.stringify(assets)],
    );
    const failing = new PostgresMetaOnboardingRepository(pool, key, {
      commitVerified: async (client, input) => {
        await writer.commitVerified(client, input);
        throw new Error("local synthetic failure");
      },
    });
    await expect(
      failing.commit(binding, session.id, 1002, authorize),
    ).rejects.toMatchObject({ code: "META_ONBOARDING_LOCAL_COMMIT_PENDING" });
    expect(
      (await pool.query("SELECT id FROM synthetic_meta_connections")).rows,
    ).toHaveLength(0);
    expect(await repository.get(binding, session.id)).toMatchObject({
      phase: "ready_to_commit",
    });
    const retained = (
      await pool.query(
        "SELECT encrypted_credential FROM servinexa_meta_onboarding WHERE id=$1",
        [session.id],
      )
    ).rows[0].encrypted_credential;
    expect(
      new MetaProtection(key).open(
        metaOnboardingCredentialScope(binding, session.id),
        retained,
      ),
    ).toEqual({ token: "synthetic-customer-business-token", assets });
    await repository.commit(binding, session.id, 1003, authorize);
    await repository.commit(binding, session.id, 1004, authorize);
    expect(
      (await pool.query("SELECT id FROM synthetic_meta_connections")).rows,
    ).toEqual([{ id: session.id }]);
    expect(await repository.get(binding, session.id)).toMatchObject({
      phase: "connected",
    });
  });
});
