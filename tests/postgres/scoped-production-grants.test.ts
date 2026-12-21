import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type {
  ControlIdentity,
  ScopedProductionTarget,
} from "@servinexa/contracts";
import {
  ScopedProductionGrantService,
  type ProductionGrantContext,
} from "../../apps/api/src/application/scoped-production-grants.js";
import {
  PostgresScopedProductionGrantRepository,
  provisionScopedProductionGrantSchema,
  verifyScopedProductionGrantSchema,
} from "../../apps/api/src/infrastructure/scoped-production-grants.js";
import { fixtureUrl } from "./support.js";

describe("owned PostgreSQL independent Production grants", () => {
  const suffix = randomUUID().replaceAll("-", "");
  const schema = "test_phase2_" + suffix;
  const applicationName = "scoped_grants_" + suffix;
  let pool: Pool, administration: Pool;
  let service: ScopedProductionGrantService;
  const target: ScopedProductionTarget = {
    tenant_id: "default",
    application_id: "app",
    binding_id: "binding",
    publication_id: "publication",
  };
  const developer: ControlIdentity = {
    actor_id: "fixture-developer",
    tenant_id: "default",
    role: "admin",
    development: false,
    production_allowed: false,
  };
  const operator: ControlIdentity = {
    ...developer,
    tenant_id: null,
    role: "operator",
    actor_id: "fixture-operator",
  };
  const context: ProductionGrantContext = {
    target,
    market_profile_id: "approved-market",
    fingerprint: "immutable-publication",
    market: {
      country: "CD",
      sector: "generic",
      channel: "web_chat",
      provider: "none",
      runtime_placement: "managed_gcp",
      processing_region: "europe-west1",
    },
    production: true,
    workspace_verified: true,
    verification_revision: 1,
    verification_digest: "workspace-1",
    eligibility_digest: "provider-market-sector-1",
    verification_expires_at: 9000,
    tenant_suspended: false,
    application_active: true,
    publication_current: true,
    provider_eligible: true,
    market_eligible: true,
    capability_free: true,
    low_risk: true,
  };
  const input = (request_id: string, expected_revision = 0) => ({
    request_id,
    expected_revision,
    expires_at: 4000,
    reason: "Synthetic explicit request",
  });
  beforeAll(async () => {
    administration = new Pool({ connectionString: fixtureUrl(), ssl: false });
    await administration.query(`CREATE SCHEMA ${schema}`);
    pool = new Pool({
      connectionString: fixtureUrl(),
      ssl: false,
      options: "-csearch_path=" + schema,
      application_name: applicationName,
    });
    await pool.query(
      readFileSync("apps/api/migrations/demo/0000_baseline.sql", "utf8"),
    );
    await pool.query(
      readFileSync("apps/api/migrations/0001_control_plane.sql", "utf8"),
    );
    await pool.query(readFileSync("apps/api/migrations/0002_canonical_ussd.sql", "utf8"));
    await pool.query(readFileSync("apps/api/migrations/0003_omnichannel.sql", "utf8"));
    await pool.query(
      "INSERT INTO customers VALUES('default','Synthetic workspace')",
    );
    await provisionScopedProductionGrantSchema(
      pool,
      "scoped-production-grants-additive-v1",
    );
    await verifyScopedProductionGrantSchema(pool);
    service = new ScopedProductionGrantService(
      new PostgresScopedProductionGrantRepository(pool),
      {
        validateGlobalOperator: async (actor) => {
          if (actor.actor_id !== operator.actor_id)
            throw new Error("Non-fixture Operator refused");
        },
        validateMarketProfile: async (profileId) => {
          if (profileId !== "approved-market")
            throw new Error("Non-fixture profile refused");
        },
        validateActor: async () => {},
        validateOperator: async (actor) => {
          if (actor.actor_id !== operator.actor_id)
            throw new Error("Non-fixture Operator refused");
        },
        validateWorkspace: async (tenant, tx) => {
          const result = await (tx.authority as PoolClient).query(
            "SELECT id FROM customers WHERE id=$1 FOR SHARE",
            [tenant],
          );
          if (result.rowCount !== 1) throw new Error("Workspace absent");
        },
        context: async (scope) =>
          structuredClone({ ...context, target: scope }),
      },
      () => 1000,
      { enabled: true, schema_qualified: true },
    );
  });
  afterAll(async () => {
    await pool?.end();
    if (administration) {
      try {
        await administration.query(`DROP SCHEMA ${schema} CASCADE`);
      } finally {
        await administration.end();
      }
    }
  });
  it("provisions additively/idempotently and rejects unapproved schema operations", async () => {
    await expect(
      provisionScopedProductionGrantSchema(pool, "unapproved"),
    ).rejects.toThrow("Explicit");
    await provisionScopedProductionGrantSchema(
      pool,
      "scoped-production-grants-additive-v1",
    );
    await expect(
      pool.query(
        "UPDATE servinexa_scoped_production_metadata SET digest='changed'",
      ),
    ).rejects.toThrow("immutable");
    await expect(
      pool.query(
        "UPDATE servinexa_production_suspension_metadata SET digest='changed'",
      ),
    ).rejects.toThrow("immutable");
    await expect(
      pool.query(
        "UPDATE servinexa_production_global_rule_metadata SET digest='changed'",
      ),
    ).rejects.toThrow("immutable");
  });
  it("rejects a missing or incompatible live-session index even with a retained migration marker", async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("DROP INDEX connect_channel_live_binding_expiry");
      await expect(verifyScopedProductionGrantSchema(client)).rejects.toMatchObject({
        code: "SCOPED_PRODUCTION_SCHEMA_NOT_QUALIFIED",
      });
      await client.query("CREATE INDEX connect_channel_live_binding_expiry ON connect_channel_sessions(binding_id,application_id)");
      await expect(verifyScopedProductionGrantSchema(client)).rejects.toMatchObject({
        code: "SCOPED_PRODUCTION_SCHEMA_NOT_QUALIFIED",
      });
    } finally { await client.query("ROLLBACK"); client.release(); }
  });
  it("qualifies the additive publication-history index and rejects drift without rewriting retained metadata", async () => {
    const source = readFileSync("apps/api/migrations/scoped-production/0010_binding_history.sql", "utf8");
    expect((await pool.query("SELECT digest FROM servinexa_binding_history_metadata")).rows)
      .toEqual([{digest: createHash("sha256").update(source).digest("hex")}]);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("DROP INDEX connect_binding_publication_history");
      await expect(verifyScopedProductionGrantSchema(client)).rejects.toMatchObject({code: "SCOPED_PRODUCTION_SCHEMA_NOT_QUALIFIED"});
      await client.query("CREATE INDEX connect_binding_publication_history ON connect_bindings(application_id,version_id,id)");
      await expect(verifyScopedProductionGrantSchema(client)).rejects.toMatchObject({code: "SCOPED_PRODUCTION_SCHEMA_NOT_QUALIFIED"});
    } finally { await client.query("ROLLBACK"); client.release(); }
  });
  it("retains and qualifies the publication-privacy lookup index, rejecting index drift", async () => {
    const source = readFileSync("apps/api/migrations/scoped-production/0011_publication_privacy.sql", "utf8");
    expect((await pool.query("SELECT digest FROM servinexa_publication_privacy_metadata")).rows)
      .toEqual([{digest: createHash("sha256").update(source).digest("hex")}]);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL enable_seqscan=off");
      const plan = (await client.query(
        "EXPLAIN SELECT id FROM studio_versions WHERE application_id=$1 AND studio_publication_privacy_digest(document::jsonb->>'definition')=$2",
        ["a".repeat(32), "b".repeat(64)],
      )).rows;
      expect(JSON.stringify(plan)).toContain("studio_version_publication_privacy");
      await client.query("SAVEPOINT privacy_function");
      await client.query(`CREATE OR REPLACE FUNCTION studio_publication_privacy_digest(source text)
        RETURNS text LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$ SELECT source $$`);
      await expect(verifyScopedProductionGrantSchema(client)).rejects.toMatchObject({code: "SCOPED_PRODUCTION_SCHEMA_NOT_QUALIFIED"});
      await client.query("ROLLBACK TO SAVEPOINT privacy_function");
      await client.query("DROP INDEX studio_version_publication_privacy");
      await expect(verifyScopedProductionGrantSchema(client)).rejects.toMatchObject({code: "SCOPED_PRODUCTION_SCHEMA_NOT_QUALIFIED"});
      await client.query("CREATE INDEX studio_version_publication_privacy ON studio_versions(application_id,id)");
      await expect(verifyScopedProductionGrantSchema(client)).rejects.toMatchObject({code: "SCOPED_PRODUCTION_SCHEMA_NOT_QUALIFIED"});
    } finally { await client.query("ROLLBACK"); client.release(); }
  });
  it.each(["missing", "disabled", "function", "index"])("rejects an incompatible %s ownership guard with intact migration markers", async mode => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      if (mode === "missing") await client.query("DROP TRIGGER connect_channel_owner ON connect_bindings");
      if (mode === "disabled") await client.query("ALTER TABLE connect_bindings DISABLE TRIGGER connect_channel_owner");
      if (mode === "function") await client.query(`CREATE OR REPLACE FUNCTION connect_channel_owner_guard()
        RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END; $$`);
      if (mode === "index") await client.query(`DROP INDEX connect_binding_account_version;
        CREATE INDEX connect_binding_account_version ON connect_bindings(version_id)`);
      await expect(verifyScopedProductionGrantSchema(client)).rejects.toMatchObject({
        code: "SCOPED_PRODUCTION_SCHEMA_NOT_QUALIFIED",
      });
    } finally { await client.query("ROLLBACK"); client.release(); }
  });
  it.each([
    ["menu heads", "DROP TABLE servinexa_ussd_menu_heads"],
    ["channel controls", "DROP TABLE servinexa_channel_controls"],
    ["control events", "DROP TABLE servinexa_channel_control_events CASCADE"],
    ["head identity", "ALTER TABLE servinexa_ussd_menu_heads DROP CONSTRAINT servinexa_ussd_menu_heads_pkey"],
    ["head revision", "ALTER TABLE servinexa_ussd_menu_heads DROP CONSTRAINT servinexa_ussd_menu_heads_channel_revision_check"],
    ["channel scope", "ALTER TABLE servinexa_channel_controls DROP CONSTRAINT servinexa_channel_controls_channel_check"],
    ["event revision", "ALTER TABLE servinexa_channel_control_events DROP CONSTRAINT servinexa_channel_control_events_revision_check"],
    ["nullable restriction", "ALTER TABLE servinexa_channel_controls ALTER COLUMN restricted DROP NOT NULL"],
    ["missing audit trigger", "DROP TRIGGER servinexa_channel_control_events_immutable ON servinexa_channel_control_events"],
    ["disabled audit trigger", "ALTER TABLE servinexa_channel_control_events DISABLE TRIGGER servinexa_channel_control_events_immutable"],
    ["replaced audit guard", "CREATE OR REPLACE FUNCTION studio_immutable_record() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END; $$"],
  ])("rejects %s schema drift with intact menu migration markers", async (_name, sql) => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(sql);
      await expect(verifyScopedProductionGrantSchema(client)).rejects.toMatchObject({
        code: "SCOPED_PRODUCTION_SCHEMA_NOT_QUALIFIED",
      });
    } finally { await client.query("ROLLBACK"); client.release(); }
  });
  it.each([
    ["servinexa_ussd_menu_heads", "servinexa_production_scoped_grants", "drop"],
    ["servinexa_channel_controls", "servinexa_channel_control_events", "drop"],
    ["servinexa_channel_control_events", "servinexa_production_activation_decisions", "drop"],
    ["servinexa_channel_control_events", "servinexa_production_activation_decisions", "immediate"],
  ])("requires the %s to %s foreign-key safeguard (%s)", async (table, reference, mode) => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const constraint = (await client.query<{conname: string}>(
        "SELECT conname FROM pg_constraint WHERE conrelid=to_regclass($1) AND confrelid=to_regclass($2)",
        [table, reference],
      )).rows[0]!.conname.replace(/"/g, '""');
      await client.query(`ALTER TABLE ${table} ${mode === "drop" ? "DROP" : "ALTER"} CONSTRAINT "${constraint}"` +
        (mode === "immediate" ? " NOT DEFERRABLE" : ""));
      await expect(verifyScopedProductionGrantSchema(client)).rejects.toMatchObject({
        code: "SCOPED_PRODUCTION_SCHEMA_NOT_QUALIFIED",
      });
    } finally { await client.query("ROLLBACK"); client.release(); }
  });
  it("adds suspension schema without rewriting the existing immutable grant-schema digest", async () => {
    const upgradeSchema = schema + "_upgrade";
    await administration.query(`CREATE SCHEMA ${upgradeSchema}`);
    const upgrade = new Pool({
      connectionString: fixtureUrl(),
      ssl: false,
      options: "-csearch_path=" + upgradeSchema,
    });
    try {
      await upgrade.query(
        readFileSync("apps/api/migrations/demo/0000_baseline.sql", "utf8"),
      );
      await upgrade.query(
        readFileSync("apps/api/migrations/0001_control_plane.sql", "utf8"),
      );
      await upgrade.query(readFileSync("apps/api/migrations/0002_canonical_ussd.sql", "utf8"));
      await upgrade.query(readFileSync("apps/api/migrations/0003_omnichannel.sql", "utf8"));
      await upgrade.query(`
        INSERT INTO customers VALUES('default','Existing owner');
        INSERT INTO studio_applications VALUES('old-app','default','{}'),('other-app','default','{}');
        INSERT INTO studio_drafts VALUES('old-draft','old-app','{}'),('next-draft','old-app','{}');
        INSERT INTO studio_versions VALUES('old-version','old-app','{"immutable":"original"}',1,'old-draft'),
          ('next-version','old-app','{"immutable":"successor"}',2,'next-draft');
        INSERT INTO connect_bindings VALUES('old-phone','old-app',
          '{"channel":"whatsapp","account_id":"owned-phone","account_mode":"business_owned","version_id":"old-version"}',
          'default',NULL,'old-version');
        INSERT INTO connect_bindings VALUES('old-code','old-app',
          '{"channel":"ussd","execution_mode":"production","service_key":"779","version_id":"old-version"}','default','779','old-version');
      `);
      const retained = (await upgrade.query("SELECT * FROM connect_bindings ORDER BY id")).rows;
      const source = readFileSync(
        "apps/api/migrations/scoped-production/0001_grants.sql",
        "utf8",
      );
      await upgrade.query(source);
      const digest = createHash("sha256").update(source).digest("hex");
      await upgrade.query(
        "INSERT INTO servinexa_scoped_production_metadata VALUES(true,$1)",
        [digest],
      );
      await expect(verifyScopedProductionGrantSchema(upgrade)).rejects.toThrow(
        "does not exist",
      );
      for (const [file, table] of [
        ["0005_customer_channel_menus.sql", "servinexa_customer_channel_menu_metadata"],
        ["0006_local_ussd_identity.sql", "servinexa_local_ussd_identity_metadata"],
      ]) {
        const migration = readFileSync("apps/api/migrations/scoped-production/" + file, "utf8");
        await upgrade.query(migration);
        await upgrade.query(`INSERT INTO ${table} VALUES(true,$1)`,
          [createHash("sha256").update(migration).digest("hex")]);
      }
      await upgrade.query(`INSERT INTO connect_bindings VALUES('next-code','old-app',
        '{"channel":"ussd","execution_mode":"production","service_key":"779","version_id":"next-version"}',
        'default','779','next-version');
        INSERT INTO servinexa_production_scoped_grants VALUES
        ('default','old-app','old-code','old-version',1,'active',5000,
          '{"tenant_id":"default","application_id":"old-app","binding_id":"old-code","publication_id":"old-version","channel_revision":7}'),
        ('default','old-app','next-code','next-version',1,'revoked',5000,
          '{"tenant_id":"default","application_id":"old-app","binding_id":"next-code","publication_id":"next-version","channel_revision":8}');
      `);
      const grantsBefore = (await upgrade.query("SELECT * FROM servinexa_production_scoped_grants ORDER BY binding_id")).rows;
      await provisionScopedProductionGrantSchema(
        upgrade,
        "scoped-production-grants-additive-v1",
      );
      await verifyScopedProductionGrantSchema(upgrade);
      expect((await upgrade.query(
        "SELECT digest FROM servinexa_meta_runtime_cache_metadata",
      )).rows).toEqual([{digest: createHash("sha256").update(readFileSync(
        "apps/api/migrations/scoped-production/0009_meta_runtime_cache.sql",
      )).digest("hex")}]);
      const explain = await upgrade.connect();
      try {
        await explain.query("SET enable_seqscan=off");
        const plan = await explain.query(`EXPLAIN (FORMAT JSON) SELECT 1 FROM connect_channel_sessions
          WHERE binding_id='old-phone' AND (document::jsonb->>'expires_at')::double precision>1
          AND document::jsonb#>>'{last,interaction,type}' IS DISTINCT FROM 'end' LIMIT 1`);
        expect(JSON.stringify(plan.rows)).toContain("connect_channel_live_binding_expiry");
      } finally { await explain.query("RESET enable_seqscan"); explain.release(); }
      expect((await upgrade.query("SELECT * FROM connect_bindings WHERE id<>'next-code' ORDER BY id")).rows).toEqual(retained);
      expect((await upgrade.query("SELECT * FROM servinexa_production_scoped_grants ORDER BY binding_id")).rows).toEqual(grantsBefore);
      expect((await upgrade.query("SELECT binding_id,channel_revision FROM servinexa_ussd_menu_heads")).rows)
        .toEqual([{binding_id: "next-code", channel_revision: 8}]);
      expect((await upgrade.query(
        "SELECT channel,asset,restricted FROM servinexa_channel_controls",
      )).rows).toEqual([{channel: "ussd", asset: "779", restricted: true}]);
      await expect(upgrade.query("DELETE FROM servinexa_channel_control_events"))
        .rejects.toThrow("immutable control-plane record");
      await provisionScopedProductionGrantSchema(upgrade, "scoped-production-grants-additive-v1");
      await upgrade.query(`
        INSERT INTO connect_bindings VALUES('next-phone','old-app',
          '{"channel":"whatsapp","account_id":"owned-phone","account_mode":"business_owned","version_id":"next-version"}',
          'default',NULL,'next-version');
      `);
      await upgrade.query(`INSERT INTO connect_bindings VALUES('local-code','old-app',
        '{"channel":"ussd","local_active":true,"enabled":false,"service_key":"778","version_id":"old-version"}',
        'default','778','old-version')`);
      await expect(upgrade.query(`INSERT INTO connect_bindings SELECT 'duplicate-local','old-app',
        document,tenant_id,service_key,'next-version' FROM connect_bindings WHERE id='local-code'`))
        .rejects.toMatchObject({constraint: "connect_binding_local_code"});
      await expect(upgrade.query(`INSERT INTO connect_bindings SELECT 'stolen-phone','other-app',document,tenant_id,service_key,version_id
        FROM connect_bindings WHERE id='old-phone'`)).rejects.toThrow("channel account belongs to another application");
      await expect(upgrade.query(`INSERT INTO connect_bindings SELECT 'stolen-code','other-app',document,tenant_id,service_key,version_id
        FROM connect_bindings WHERE id='old-code'`)).rejects.toThrow("USSD service belongs to another application");
      await expect(upgrade.query("UPDATE connect_bindings SET version_id='next-version' WHERE id='old-phone'"))
        .rejects.toThrow("channel binding identity is immutable");
      expect(
        (
          await upgrade.query(
            "SELECT digest FROM servinexa_scoped_production_metadata",
          )
        ).rows,
      ).toEqual([{ digest }]);
    } finally {
      await upgrade.end();
      await administration.query(`DROP SCHEMA ${upgradeSchema} CASCADE`);
    }
  });
  it("atomically deduplicates concurrent requests, enforces CAS and retains immutable audits", async () => {
    await service.setGlobalRule(
      operator,
      context.market_profile_id,
      context.market,
      {
        expected_revision: 0,
        state: "approved",
        expires_at: 8000,
        max_grant_seconds: 5000,
        reason: "Synthetic market rule",
      },
    );
    const [one, two] = await Promise.all([
      service.change(developer, target, input("same")),
      service.change(developer, target, input("same")),
    ]);
    expect(one).toEqual(two);
    expect(one.outcome).toBe("active");
    expect(
      (
        await pool.query(
          "SELECT count(*)::int count FROM servinexa_production_activation_decisions",
        )
      ).rows[0].count,
    ).toBe(1);
    await expect(
      service.change(developer, target, input("stale")),
    ).rejects.toMatchObject({ status: 409 });
    expect(
      (
        await pool.query(
          "SELECT count(*)::int count FROM servinexa_production_activation_requests",
        )
      ).rows[0].count,
    ).toBe(1);
    await expect(
      pool.query("DELETE FROM servinexa_production_activation_decisions"),
    ).rejects.toThrow("immutable");
    await expect(
      pool.query(
        "UPDATE servinexa_production_activation_requests SET actor_id='fabricated'",
      ),
    ).rejects.toThrow("immutable");
    await expect(
      pool.query(
        "DELETE FROM servinexa_production_global_standing_rule_events",
      ),
    ).rejects.toThrow("immutable");
    const page = await service.list(developer, "default", "app", 1);
    expect(page.grants).toHaveLength(1);
    expect(page.next_cursor).toBeNull();
    expect(
      (
        await pool.query(
          "SELECT count(*)::int count FROM servinexa_production_standing_rules",
        )
      ).rows[0].count,
    ).toBe(0);
  });
  it("holds the admission callback and workspace lock against revocation then preserves tombstones", async () => {
    let entered!: () => void, release!: () => void;
    const enteredPromise = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const guard = service.guard(target, async (admission) => {
      expect(admission).toBe("allowed");
      entered();
      await hold;
    });
    await enteredPromise;
    const revoke = service.change(
      operator,
      target,
      input("revoke", 1),
      "revoke",
    );
    try {
      let blocked = false;
      for (let attempt = 0; attempt < 100; attempt++) {
        const result = await administration.query(
          "SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock' AND wait_event='advisory'",
          [applicationName],
        );
        if (result.rowCount) {
          blocked = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(blocked).toBe(true);
    } finally {
      release();
      await guard;
      await revoke;
    }
    expect(await service.guard(target, async (admission) => admission)).toBe(
      "denied",
    );
    expect(
      (
        await pool.query(
          "SELECT state,revision FROM servinexa_production_scoped_grants",
        )
      ).rows,
    ).toEqual([{ state: "revoked", revision: 2 }]);
  });
  it("rolls back a grant if its append-only decision cannot be written", async () => {
    const other = { ...target, publication_id: "rollback-publication" };
    const repo = new PostgresScopedProductionGrantRepository(pool);
    const current = (await service.list(developer, "default", "app"))
      .grants[0]!;
    await expect(
      repo.transaction("default", async (tx) => {
        await tx.saveGrant({ ...current, ...other, revision: 1 }, 0);
        throw new Error("Synthetic decision-write failure");
      }),
    ).rejects.toThrow("Synthetic decision-write failure");
    expect(await service.guard(other, async (admission) => admission)).toBe(
      "absent",
    );
  });
  it("atomically rolls back a failed commitGrant binding projection with its grant and decision", async () => {
    await pool.query(
      "CREATE TABLE scoped_fixture_binding_projection (publication_id text PRIMARY KEY, state text NOT NULL)",
    );
    const failing = new ScopedProductionGrantService(
      new PostgresScopedProductionGrantRepository(pool),
      {
        ...service.authority,
        commitGrant: async (grant, tx) => {
          await (tx.authority as PoolClient).query(
            "INSERT INTO scoped_fixture_binding_projection VALUES($1,$2)",
            [grant.publication_id, grant.state],
          );
          throw new Error("Synthetic projection commit failure");
        },
      },
      () => 1000,
      { enabled: true, schema_qualified: true },
    );
    const other = { ...target, publication_id: "atomic-projection" };
    const before = (
      await pool.query(
        "SELECT count(*)::int count FROM servinexa_production_activation_decisions",
      )
    ).rows[0].count;
    await expect(
      failing.change(operator, other, input("atomic-projection"), "approve"),
    ).rejects.toThrow("Synthetic projection commit failure");
    expect(await service.getGrant(developer, other)).toBeNull();
    expect(
      (
        await pool.query(
          "SELECT count(*)::int count FROM scoped_fixture_binding_projection",
        )
      ).rows[0].count,
    ).toBe(0);
    expect(
      (
        await pool.query(
          "SELECT count(*)::int count FROM servinexa_production_activation_decisions",
        )
      ).rows[0].count,
    ).toBe(before);
  });
  it("persists independent Operator suspension, CAS and immutable audit without changing exact grants", async () => {
    const absent = { ...target, publication_id: "suspension-legacy-fallback" };
    const grants = (
      await pool.query(
        "SELECT document FROM servinexa_production_scoped_grants",
      )
    ).rows;
    await service.setWorkspaceSuspension(operator, "default", {
      expected_revision: 0,
      state: "suspended",
      reason: "Synthetic independent suspension",
    });
    expect(await service.guard(absent, async (admission) => admission)).toBe(
      "denied",
    );
    expect(
      await service.workspaceSuspension(developer, "default"),
    ).toMatchObject({ state: "suspended", revision: 1 });
    await expect(
      service.setWorkspaceSuspension(developer, "default", {
        expected_revision: 1,
        state: "active",
        reason: "Not Operator",
      }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      service.setWorkspaceSuspension(operator, "default", {
        expected_revision: 0,
        state: "active",
        reason: "Stale",
      }),
    ).rejects.toMatchObject({ status: 409 });
    await service.setWorkspaceSuspension(operator, "default", {
      expected_revision: 1,
      state: "active",
      reason: "Synthetic explicit resume",
    });
    expect(await service.guard(absent, async (admission) => admission)).toBe(
      "absent",
    );
    expect(
      (
        await pool.query(
          "SELECT document FROM servinexa_production_scoped_grants",
        )
      ).rows,
    ).toEqual(grants);
    await expect(
      pool.query(
        "DELETE FROM servinexa_production_workspace_suspension_events",
      ),
    ).rejects.toThrow("immutable");
  });
  it("rolls back suspension, immutable audit and transaction-bound invalidation on either suspension/resume hook failure", async () => {
    const tenant = "suspension-hook";
    await pool.query(
      "INSERT INTO customers VALUES($1,'Synthetic hook workspace')",
      [tenant],
    );
    await pool.query(
      "CREATE TABLE scoped_fixture_suspension_projection (tenant_id text PRIMARY KEY, state text NOT NULL)",
    );
    let fail = true;
    const hooked = new ScopedProductionGrantService(
      new PostgresScopedProductionGrantRepository(pool),
      {
        ...service.authority,
        commitWorkspaceSuspension: async (record, tx) => {
          const client = tx.authority as PoolClient;
          expect(
            (
              await client.query(
                "SELECT revision,state FROM servinexa_production_workspace_suspensions WHERE tenant_id=$1",
                [record.tenant_id],
              )
            ).rows[0],
          ).toEqual({ revision: record.revision, state: record.state });
          await client.query(
            "INSERT INTO scoped_fixture_suspension_projection VALUES($1,$2) ON CONFLICT(tenant_id) DO UPDATE SET state=excluded.state",
            [record.tenant_id, record.state],
          );
          if (fail) throw new Error("Synthetic workspace invalidation failure");
        },
      },
      () => 1000,
      { enabled: true, schema_qualified: true },
    );
    const suspend = {
      expected_revision: 0,
      state: "suspended" as const,
      reason: "Synthetic suspension",
    };
    await expect(
      hooked.setWorkspaceSuspension(operator, tenant, suspend),
    ).rejects.toThrow("Synthetic workspace invalidation failure");
    expect(await hooked.workspaceSuspension(operator, tenant)).toBeNull();
    expect(
      (
        await pool.query(
          "SELECT count(*)::int count FROM scoped_fixture_suspension_projection",
        )
      ).rows[0].count,
    ).toBe(0);
    expect(
      (
        await pool.query(
          "SELECT count(*)::int count FROM servinexa_production_workspace_suspension_events WHERE tenant_id=$1",
          [tenant],
        )
      ).rows[0].count,
    ).toBe(0);
    fail = false;
    await hooked.setWorkspaceSuspension(operator, tenant, suspend);
    const resume = {
      expected_revision: 1,
      state: "active" as const,
      reason: "Synthetic resume",
    };
    fail = true;
    await expect(
      hooked.setWorkspaceSuspension(operator, tenant, resume),
    ).rejects.toThrow("Synthetic workspace invalidation failure");
    expect(await hooked.workspaceSuspension(operator, tenant)).toMatchObject({
      revision: 1,
      state: "suspended",
    });
    expect(
      (
        await pool.query(
          "SELECT state FROM scoped_fixture_suspension_projection WHERE tenant_id=$1",
          [tenant],
        )
      ).rows,
    ).toEqual([{ state: "suspended" }]);
    expect(
      (
        await pool.query(
          "SELECT count(*)::int count FROM servinexa_production_workspace_suspension_events WHERE tenant_id=$1",
          [tenant],
        )
      ).rows[0].count,
    ).toBe(1);
    fail = false;
    await hooked.setWorkspaceSuspension(operator, tenant, resume);
    expect(await hooked.workspaceSuspension(operator, tenant)).toMatchObject({
      revision: 2,
      state: "active",
    });
    expect(
      (
        await pool.query(
          "SELECT state FROM scoped_fixture_suspension_projection WHERE tenant_id=$1",
          [tenant],
        )
      ).rows,
    ).toEqual([{ state: "active" }]);
  });
  it("permits concurrent shared admission guards including absent legacy fallback", async () => {
    const absent = { ...target, publication_id: "legacy-fallback" };
    let first!: () => void, second!: () => void;
    const firstEntered = new Promise<void>((resolve) => {
      first = resolve;
    });
    const secondEntered = new Promise<void>((resolve) => {
      second = resolve;
    });
    await Promise.all([
      service.guard(absent, async (admission) => {
        expect(admission).toBe("absent");
        first();
        await secondEntered;
      }),
      service.guard(absent, async (admission) => {
        expect(admission).toBe("absent");
        second();
        await firstEntered;
      }),
    ]);
    await service.guard(absent, async () => {
      expect(await service.list(developer, "default", "app", 1)).toMatchObject({
        state_basis: "recorded",
      });
    });
  });
  it("holds the reusable global policy lock through admitted work before revoking grants without a tenant scan", async () => {
    const other = { ...target, publication_id: "global-policy-guard" };
    await service.change(developer, other, input("global-policy-guard"));
    let entered!: () => void, release!: () => void;
    const enteredPromise = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const guard = service.guard(other, async (admission) => {
      expect(admission).toBe("allowed");
      entered();
      await hold;
    });
    await enteredPromise;
    const revoke = service.setGlobalRule(
      operator,
      context.market_profile_id,
      context.market,
      {
        expected_revision: 1,
        state: "revoked",
        expires_at: 8000,
        max_grant_seconds: 5000,
        reason: "Synthetic global policy revocation",
      },
    );
    let reader: Promise<"absent" | "allowed" | "denied"> | undefined;
    try {
      let blocked = false;
      for (let attempt = 0; attempt < 100; attempt++) {
        const result = await administration.query(
          "SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock' AND wait_event='advisory' AND query LIKE '%pg_advisory_xact_lock(%770623%'",
          [applicationName],
        );
        if (result.rowCount) {
          blocked = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(blocked).toBe(true);
      reader = service.guard(other, async (admission) => admission);
      let queuedBehindWriter = false;
      for (let attempt = 0; attempt < 100; attempt++) {
        const result = await administration.query(
          "SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock' AND wait_event='advisory' AND query LIKE '%pg_advisory_xact_lock_shared(%770623%'",
          [applicationName],
        );
        if (result.rowCount) {
          queuedBehindWriter = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(queuedBehindWriter).toBe(true);
    } finally {
      release();
      await guard;
      await revoke;
      if (reader) expect(await reader).toBe("denied");
    }
    expect(await service.guard(other, async (admission) => admission)).toBe(
      "denied",
    );
    expect((await service.getGrant(developer, other))?.state).toBe("active");
    expect(await service.inspectGrant(developer, other)).toMatchObject({
      grant: { state: "active" },
      admission: "denied",
    });
  });
  it("bounds advisory-lock contention and sets transaction-local statement limits", async () => {
    const absent = { ...target, publication_id: "bounded-contention" };
    const repository = new PostgresScopedProductionGrantRepository(pool);
    let entered!: () => void,
      release!: () => void,
      callbackRan = false;
    const enteredPromise = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const guard = service.guard(absent, async (_admission, tx) => {
      expect(
        (
          await (tx.authority as PoolClient).query(
            "SELECT current_setting('lock_timeout') lock_timeout,current_setting('statement_timeout') statement_timeout",
          )
        ).rows[0],
      ).toEqual({ lock_timeout: "3s", statement_timeout: "10s" });
      entered();
      await hold;
    });
    await enteredPromise;
    try {
      await expect(
        repository.transaction("default", async () => {
          callbackRan = true;
        }),
      ).rejects.toMatchObject({
        status: 409,
        code: "SCOPED_PRODUCTION_RETRY_REQUIRED",
        retryable: true,
      });
      expect(callbackRan).toBe(false);
    } finally {
      release();
      await guard;
    }
    await repository.globalTransaction(
      context.market_profile_id,
      context.market,
      async (tx) => {
        expect(
          (
            await (tx.authority as PoolClient).query(
              "SELECT current_setting('lock_timeout') lock_timeout,current_setting('statement_timeout') statement_timeout",
            )
          ).rows[0],
        ).toEqual({ lock_timeout: "8s", statement_timeout: "10s" });
      },
    );
  });
});
