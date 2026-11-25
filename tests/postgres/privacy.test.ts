import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  chmodSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { Pool } from "pg";
import { expect, it } from "vitest";
import type { PrivacyLedgerExport, PrivacyRequest } from "@servinexa/contracts";
import {
  PrivacyMaintenance,
  type PrivacyCommand,
  type PrivacyPolicy,
} from "../../apps/api/src/application/privacy.js";
import { PostgresPrivacyRepository } from "../../apps/api/src/infrastructure/privacy-repository.js";
import { PostgresRuntimeRetention } from "../../apps/api/src/infrastructure/runtime-retention.js";
import { AuthorPreviewRuntime } from "../../apps/api/src/infrastructure/studio-runtime.js";
import { provisionDeploymentSchema } from "../../apps/api/src/bootstrap/schema.js";
import { provisionRuntimeRetentionSchema } from "../../apps/api/src/bootstrap/runtime-retention-schema.js";
import {
  provisionPrivacySchema,
  verifyPrivacySchema,
} from "../../apps/api/src/bootstrap/privacy-schema.js";
import {
  privacyNow,
  privacyPolicy,
  privacyOperators,
} from "../fixtures/privacy.js";
import { fixtureUrl, start, system, TOKENS, snapshot } from "./support.js";
import {
  checkRestoreReconciliation,
  type BackupPolicy,
  type RestoreReconciliation,
} from "../../scripts/privacy-backup-policy.js";
import { createOwnedRetentionCluster } from "./owned-retention-cluster.ts";

const sha = (source: string | Buffer) =>
  createHash("sha256").update(source).digest("hex");
async function fixture(
  work: (f: {
    s: ReturnType<typeof system>;
    schema: string;
    run: (
      command: PrivacyCommand,
      operator?: number,
      policy?: PrivacyPolicy,
    ) => Promise<PrivacyRequest>;
    exported: () => Promise<PrivacyLedgerExport>;
  }) => Promise<void>,
) {
  const schema = "test_phase2_" + randomUUID().replaceAll("-", "");
  const admin = new Pool({ connectionString: fixtureUrl(), ssl: false });
  await admin.query(`CREATE SCHEMA ${schema}`);
  const s = system(schema);
  try {
    for (const migration of [
      "demo/0000_baseline",
      "0001_control_plane",
      "0002_canonical_ussd",
      "0003_omnichannel",
      "runtime/0002_journal_retention",
      "privacy/0001_requests",
    ])
      await s.pool.query(
        readFileSync(`apps/api/migrations/${migration}.sql`, "utf8"),
      );
    await s.pool.query(
      "INSERT INTO customers VALUES('default','Synthetic'),('other','Synthetic other')",
    );
    await s.pool.query(`INSERT INTO studio_applications VALUES
      ('app','default','{"environment":"sandbox"}'),
      ('otherapp','default','{"environment":"sandbox"}'),
      ('tenantapp','other','{"environment":"sandbox"}')`);
    const repository = new PostgresPrivacyRepository(s.pool, () => privacyNow);
    const service = (
      uid: number = privacyOperators[0].uid,
      policy = privacyPolicy(),
    ) =>
      new PrivacyMaintenance(
        repository,
        policy,
        () => uid,
        () => privacyNow,
      );
    await work({
      s,
      schema,
      run: async (
        command,
        uid = privacyOperators[0].uid,
        policy = privacyPolicy(),
      ) => (await service(uid, policy).execute(command)) as PrivacyRequest,
      exported: async () =>
        (await service().execute({ action: "export" })) as PrivacyLedgerExport,
    });
  } finally {
    await s.pool.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  }
}

async function terminal(
  s: ReturnType<typeof system>,
  id: string,
  app = "app",
  otherTenant = false,
) {
  const view = await start(
    s,
    "status-inquiry",
    id,
    otherTenant ? "outsider" : "customer",
  );
  const iid = view.outcome.state.pending!.request.invocation_id;
  await s.service.executeMock(
    otherTenant ? TOKENS.outsider : TOKENS.worker,
    id,
    iid,
    s.executor,
  );
  await s.pool.query("INSERT INTO studio_simulations VALUES($1,$2,$3)", [
    id,
    app,
    JSON.stringify({
      id,
      actor_id: otherTenant ? "outsider" : "customer",
      responses: { sensitive: "synthetic-private-value" },
    }),
  ]);
  return iid;
}

async function verified(
  run: (command: PrivacyCommand, uid?: number) => Promise<PrivacyRequest>,
) {
  const request = await run({
    action: "create",
    requestId: randomUUID(),
    evidenceRef: randomUUID(),
    scope: {
      tenantId: "default",
      applicationId: "app",
      environment: "sandbox",
    },
  });
  return run(
    {
      action: "verify",
      requestId: request.requestId,
      revision: request.revision,
      evidenceRef: randomUUID(),
    },
    privacyOperators[1].uid,
  );
}

it("dry-runs, deletes actual preview payloads atomically, preserves other scopes and permanent replay protection, and reports only partial completion", async () => {
  await fixture(async ({ s, run, exported }) => {
    const iid = await terminal(s, "old");
    await terminal(s, "other-application", "otherapp");
    await terminal(s, "other-tenant", "tenantapp", true);
    await s.pool.query(
      `INSERT INTO runtime_confirmations
      (id,invocation_id,tenant_id,actor_id,request_digest,created_at,expires_at,consumed_at)
      VALUES('confirmation',$1,'default','customer',$2,1000,1100,1050)`,
      [iid, "a".repeat(64)],
    );
    await s.pool.query(
      `INSERT INTO studio_drafts VALUES('draft','app','{"authored":"preserved"}')`,
    );
    await s.pool.query(
      `INSERT INTO studio_versions VALUES('published','app','{"immutable":true}',1,'draft')`,
    );
    await s.pool.query(
      `INSERT INTO studio_audit VALUES('audit','app','{"immutable":true}')`,
    );
    await s.pool.query(
      readFileSync(
        "apps/api/migrations/billing/0001_invoice_ledger.sql",
        "utf8",
      ),
    );
    await s.pool
      .query(`INSERT INTO servinexa_billing_records(customer_id,kind,id,document)
      VALUES('default','usage','old','{"tenant_id":"default","kind":"usage","id":"old"}')`);
    const before = await snapshot(s.pool);
    const conversation = (
      await s.pool.query("SELECT * FROM runtime_conversations WHERE id='old'")
    ).rows[0];
    const invocation = (
      await s.pool.query("SELECT * FROM runtime_invocations WHERE id=$1", [iid])
    ).rows[0];
    const request = await verified(run);
    const plan = await run({
      action: "plan",
      requestId: request.requestId,
      revision: request.revision,
    });
    expect(await snapshot(s.pool)).toBe(before);
    expect(plan.plan!.report).toMatchObject({
      scope: "application-preview-retention",
      deleteCounts: {
        conversations: 1,
        simulations: 1,
        invocations: 1,
        confirmations: 1,
      },
      replayFences: 4,
    });
    expect(plan.plan!.report.deleteCounts.turns).toBeGreaterThan(0);
    expect(plan.removed).toBeNull();
    const apply: PrivacyCommand = {
      action: "apply",
      requestId: request.requestId,
      revision: plan.revision,
      confirmDigest: plan.plan!.digest,
    };
    await expect(
      run({ ...apply, confirmDigest: "a".repeat(64) }),
    ).rejects.toThrow("exact_plan");
    expect(await snapshot(s.pool)).toBe(before);
    const applied = await run(apply);
    expect(applied.status).toBe("partial");
    expect(applied.removed).toEqual(plan.plan!.report.deleteCounts);
    expect(applied.plan!.report.unsupported).toContain(
      "channel-and-provider-personal-data",
    );
    expect(
      (await s.pool.query("SELECT id FROM runtime_conversations ORDER BY id"))
        .rows,
    ).toEqual([{ id: "other-application" }, { id: "other-tenant" }]);
    expect(
      (await s.pool.query("SELECT id FROM studio_simulations ORDER BY id"))
        .rows,
    ).toEqual([{ id: "other-application" }, { id: "other-tenant" }]);
    for (const table of [
      "studio_drafts",
      "studio_versions",
      "studio_audit",
      "servinexa_billing_records",
    ])
      expect(
        (await s.pool.query(`SELECT count(*)::int count FROM ${table}`)).rows[0]
          .count,
      ).toBe(1);
    const current = await exported();
    expect(await run(apply)).toEqual(applied);
    expect(await exported()).toEqual(current);
    const serialized = JSON.stringify(current);
    expect(serialized).not.toContain("synthetic-private-value");
    expect(serialized).not.toContain("customer");
    expect(current.replayFenceCount).toBe(4);
    expect(current.sequence).toBe(4);
    await expect(
      s.pool.query(
        `INSERT INTO runtime_conversations
      SELECT * FROM json_populate_record(NULL::runtime_conversations,$1::json)`,
        [JSON.stringify(conversation)],
      ),
    ).rejects.toThrow("replay refused");
    await expect(
      s.pool.query(
        `INSERT INTO runtime_conversations
      SELECT * FROM json_populate_record(NULL::runtime_conversations,$1::json)`,
        [JSON.stringify({ ...conversation, id: "different-parent" })],
      ),
    ).rejects.toThrow("replay refused");
    for (const patch of [
      { id: iid, idempotency_key: "new-key" },
      { id: "new-invocation", idempotency_key: invocation.idempotency_key },
    ])
      await expect(
        s.pool.query(
          `INSERT INTO runtime_invocations
        SELECT * FROM json_populate_record(NULL::runtime_invocations,$1::json)`,
          [
            JSON.stringify({
              ...invocation,
              conversation_id: "other-application",
              ...patch,
            }),
          ],
        ),
      ).rejects.toThrow("replay refused");
    await expect(
      s.pool.query("DELETE FROM servinexa_privacy_events"),
    ).rejects.toThrow("immutable");
    await expect(
      s.pool.query("TRUNCATE servinexa_privacy_events"),
    ).rejects.toThrow("immutable");
    await expect(
      s.pool.query("DELETE FROM servinexa_privacy_requests"),
    ).rejects.toThrow("immutable");
    await expect(
      s.pool.query("DELETE FROM servinexa_runtime_replay_fences"),
    ).rejects.toThrow("immutable");
  });
});

it("requires independent verification, valid tenant/application authority, and honors request, scope and protected policy holds", async () => {
  await fixture(async ({ s, run, exported }) => {
    await terminal(s, "old");
    const create = {
      action: "create" as const,
      requestId: randomUUID(),
      evidenceRef: randomUUID(),
      scope: {
        tenantId: "default",
        applicationId: "app",
        environment: "sandbox" as const,
      },
    };
    await expect(run(create, 99999)).rejects.toThrow(
      "operator_authority_required",
    );
    await expect(
      run({
        ...create,
        scope: { ...create.scope, applicationId: "tenantapp" },
      }),
    ).rejects.toThrow("approved_scope_required");
    const request = await run(create);
    await expect(
      run({
        action: "verify",
        requestId: request.requestId,
        revision: 1,
        evidenceRef: randomUUID(),
      }),
    ).rejects.toThrow("independent_verifier_required");
    await expect(
      run({ action: "plan", requestId: request.requestId, revision: 1 }),
    ).rejects.toThrow("independent_verification_required");
    const approved = await run(
      {
        action: "verify",
        requestId: request.requestId,
        revision: 1,
        evidenceRef: randomUUID(),
      },
      privacyOperators[1].uid,
    );
    const held = await run({
      action: "hold",
      requestId: request.requestId,
      revision: approved.revision,
      hold: true,
      evidenceRef: randomUUID(),
    });
    expect(
      (
        await new PostgresRuntimeRetention(
          s.pool,
          privacyPolicy().retention,
          () => privacyNow,
        ).purge()
      ).purged,
    ).toBe(0);
    await expect(
      run({
        action: "plan",
        requestId: request.requestId,
        revision: held.revision,
      }),
    ).rejects.toThrow("legal_hold");
    const another = await verified(run);
    await expect(
      run({
        action: "plan",
        requestId: another.requestId,
        revision: another.revision,
      }),
    ).rejects.toThrow("legal_hold");
    const released = await run({
      action: "hold",
      requestId: request.requestId,
      revision: held.revision,
      hold: false,
      evidenceRef: randomUUID(),
    });
    const heldPolicy = structuredClone(privacyPolicy());
    heldPolicy.retention.markets[0]!.legalHold = true;
    await expect(
      run(
        {
          action: "plan",
          requestId: request.requestId,
          revision: released.revision,
        },
        privacyOperators[0].uid,
        heldPolicy,
      ),
    ).rejects.toThrow("legal_hold");
    const plan = await run({
      action: "plan",
      requestId: request.requestId,
      revision: released.revision,
    });
    const holdAfterPlan = await run({
      action: "hold",
      requestId: request.requestId,
      revision: plan.revision,
      hold: true,
      evidenceRef: randomUUID(),
    });
    expect(holdAfterPlan.plan).toBeNull();
    await expect(
      run({
        action: "apply",
        requestId: request.requestId,
        revision: plan.revision,
        confirmDigest: plan.plan!.digest,
      }),
    ).rejects.toThrow("legal_hold");
    expect((await exported()).replayFenceCount).toBe(0);
    expect(
      (
        await s.pool.query(
          "SELECT count(*)::int count FROM runtime_conversations",
        )
      ).rows[0].count,
    ).toBe(1);
  });
});

it("deletes correctly attributed author-preview namespaces but retains younger completed histories", async () => {
  await fixture(async ({ s, run }) => {
    const simulation = {
      id: randomUUID().replaceAll("-", ""),
      actor_id: "author",
      definition: JSON.stringify({
        schema_version: "1.1",
        id: "privacy.preview",
        name: "Synthetic end",
        entry: "done",
        default_locale: "en",
        messages: { done: "Done" },
        variables: {},
        capability_refs: {},
        nodes: { done: { type: "end", message: "done" } },
      }),
      capabilities: "[]",
      canvas: { positions: {}, names: {} },
      responses: {},
    };
    const runtime = new AuthorPreviewRuntime(
      s.journal,
      s.options.resultKey,
      () => 1000,
      async () => {},
    );
    await runtime.run(
      {
        actor_id: "author",
        tenant_id: "default",
        role: "admin",
        development: false,
        production_allowed: false,
        session_expires_at: 20000,
      },
      simulation,
      "create",
    );
    await s.pool.query("INSERT INTO studio_simulations VALUES($1,'app',$2)", [
      simulation.id,
      JSON.stringify(simulation),
    ]);
    await terminal(s, "young");
    await s.pool.query(
      "UPDATE runtime_conversations SET updated_at=$1 WHERE id='young'",
      [privacyNow - 50],
    );
    const request = await verified(run);
    const plan = await run({
      action: "plan",
      requestId: request.requestId,
      revision: request.revision,
    });
    expect(plan.plan!.report).toMatchObject({
      youngerPreviews: 1,
      deleteCounts: { conversations: 1, invocations: 0, simulations: 1 },
    });
    await run({
      action: "apply",
      requestId: request.requestId,
      revision: plan.revision,
      confirmDigest: plan.plan!.digest,
    });
    expect(
      (await s.pool.query("SELECT id FROM runtime_conversations")).rows,
    ).toEqual([{ id: "young" }]);
    await expect(
      runtime.run(
        {
          actor_id: "author",
          tenant_id: "default",
          role: "admin",
          development: false,
          production_allowed: false,
          session_expires_at: 20000,
        },
        simulation,
        "create",
      ),
    ).rejects.toThrow();
  });
});

it("rolls deletion, capacity, replay fences and request state back together if the immutable audit append fails", async () => {
  await fixture(async ({ s, run }) => {
    await terminal(s, "old");
    const request = await verified(run);
    const plan = await run({
      action: "plan",
      requestId: request.requestId,
      revision: request.revision,
    });
    const before = await snapshot(s.pool);
    await s.pool
      .query(`CREATE FUNCTION synthetic_audit_failure() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'synthetic audit unavailable'; END; $$`);
    await s.pool
      .query(`CREATE TRIGGER synthetic_audit_failure BEFORE INSERT ON servinexa_privacy_events
      FOR EACH ROW WHEN(NEW.revision=4) EXECUTE FUNCTION synthetic_audit_failure()`);
    const apply: PrivacyCommand = {
      action: "apply",
      requestId: request.requestId,
      revision: plan.revision,
      confirmDigest: plan.plan!.digest,
    };
    await expect(run(apply)).rejects.toThrow("synthetic audit unavailable");
    expect(await snapshot(s.pool)).toBe(before);
    expect(
      (await s.pool.query("SELECT count(*)::int count FROM studio_simulations"))
        .rows[0].count,
    ).toBe(1);
    expect(
      (
        await s.pool.query(
          "SELECT count(*)::int count FROM servinexa_runtime_replay_fences",
        )
      ).rows[0].count,
    ).toBe(0);
    expect(
      (
        await s.pool.query(
          "SELECT used FROM servinexa_runtime_retention_capacity",
        )
      ).rows[0].used,
    ).toBe("0");
    expect(
      (await run({ action: "show", requestId: request.requestId })).revision,
    ).toBe(plan.revision);
    await s.pool.query(
      "DROP TRIGGER synthetic_audit_failure ON servinexa_privacy_events",
    );
    expect((await run(apply)).status).toBe("partial");
  });
});

it("refuses unknown, pending, active-lease and unsupported mappings without deleting any histories", async () => {
  await fixture(async ({ s, run }) => {
    const iid = await terminal(s, "old");
    const original = (
      await s.pool.query("SELECT * FROM runtime_invocations WHERE id=$1", [iid])
    ).rows[0];
    const request = await verified(run);
    const plan = {
      action: "plan" as const,
      requestId: request.requestId,
      revision: request.revision,
    };
    for (const patch of [
      { status: "unknown" },
      { status: "claimed" },
      { status: "ready" },
      { lease_until: privacyNow + 100 },
      { result_digest: "0".repeat(64) },
    ]) {
      await s.pool.query(
        `UPDATE runtime_invocations SET status=$2,lease_until=$3,result_digest=$4 WHERE id=$1`,
        [
          iid,
          patch.status ?? original.status,
          "lease_until" in patch ? patch.lease_until : original.lease_until,
          "result_digest" in patch
            ? patch.result_digest
            : original.result_digest,
        ],
      );
      await expect(run(plan)).rejects.toThrow(
        "pending_unknown_or_active_history",
      );
    }
    await s.pool.query(
      "UPDATE runtime_invocations SET status=$2,lease_until=$3,result_digest=$4 WHERE id=$1",
      [iid, original.status, original.lease_until, original.result_digest],
    );
    await s.pool.query(
      `UPDATE studio_simulations SET document='{"actor_id":"wrong-actor"}' WHERE id='old'`,
    );
    await expect(run(plan)).rejects.toThrow("preview_mapping_unsupported");
    await s.pool.query(
      `UPDATE studio_simulations SET document='{"actor_id":"customer"}' WHERE id='old'`,
    );
    await s.pool.query(
      `INSERT INTO connect_bindings VALUES('channel','app','{}')`,
    );
    await expect(run(plan)).rejects.toThrow("channel_scope_unsupported");
    const refused = await run({ action: "show", requestId: request.requestId });
    expect(refused.status).toBe("verified");
    expect(refused.removed).toBeNull();
    expect(refused.inventory.unsupported).toContain(
      "channel-and-provider-personal-data",
    );
    expect(
      (
        await s.pool.query(
          "SELECT count(*)::int count FROM runtime_conversations",
        )
      ).rows[0].count,
    ).toBe(1);
    expect(
      (
        await s.pool.query(
          "SELECT count(*)::int count FROM servinexa_runtime_replay_fences",
        )
      ).rows[0].count,
    ).toBe(0);
  });
});

it("refuses stale scope revisions, changed content, expiry, policy changes, capacity and bounded-scope overflows atomically", async () => {
  await fixture(async ({ s, run }) => {
    await terminal(s, "old");
    const request = await verified(run);
    let plan = await run({
      action: "plan",
      requestId: request.requestId,
      revision: request.revision,
    });
    await expect(
      run({
        action: "plan",
        requestId: request.requestId,
        revision: request.revision,
      }),
    ).rejects.toThrow("revision_conflict");
    await s.pool.query(
      `UPDATE studio_simulations SET document='{"actor_id":"customer","edited":true}' WHERE id='old'`,
    );
    await expect(
      run({
        action: "apply",
        requestId: request.requestId,
        revision: plan.revision,
        confirmDigest: plan.plan!.digest,
      }),
    ).rejects.toThrow("stale_plan");
    plan = await run({
      action: "plan",
      requestId: request.requestId,
      revision: plan.revision,
    });
    const changed = structuredClone(privacyPolicy());
    changed.planSeconds++;
    await expect(
      run(
        {
          action: "apply",
          requestId: request.requestId,
          revision: plan.revision,
          confirmDigest: plan.plan!.digest,
        },
        privacyOperators[0].uid,
        changed,
      ),
    ).rejects.toThrow("stale_plan");
    const late = new PrivacyMaintenance(
      new PostgresPrivacyRepository(s.pool, () => privacyNow + 101),
      privacyPolicy(),
      () => privacyOperators[0].uid,
      () => privacyNow + 101,
    );
    await expect(
      late.execute({
        action: "apply",
        requestId: request.requestId,
        revision: plan.revision,
        confirmDigest: plan.plan!.digest,
      }),
    ).rejects.toThrow("stale_plan");
    await s.pool.query(
      "UPDATE servinexa_runtime_retention_capacity SET used=1000",
    );
    await expect(
      run({
        action: "apply",
        requestId: request.requestId,
        revision: plan.revision,
        confirmDigest: plan.plan!.digest,
      }),
    ).rejects.toThrow("replay_capacity_exhausted");
    expect(
      (await run({ action: "show", requestId: request.requestId })).revision,
    ).toBe(plan.revision);
    await terminal(s, "second");
    const small = structuredClone(privacyPolicy());
    small.retention.batchSize = 1;
    await expect(
      run(
        {
          action: "plan",
          requestId: request.requestId,
          revision: plan.revision,
        },
        privacyOperators[0].uid,
        small,
      ),
    ).rejects.toThrow("scope_exceeds_bounded_batch");
    small.retention.batchSize = 10;
    small.retention.rowBudget = 4;
    await expect(
      run(
        {
          action: "plan",
          requestId: request.requestId,
          revision: plan.revision,
        },
        privacyOperators[0].uid,
        small,
      ),
    ).rejects.toThrow("scope_exceeds_row_budget");
    expect(
      (
        await s.pool.query(
          "SELECT count(*)::int count FROM runtime_conversations",
        )
      ).rows[0].count,
    ).toBe(2);
  });
});

it("rejects stale ledger/evidence after a real PostgreSQL restore and verifies reapplication before fresh operator attestation", async () => {
  await fixture(async ({ s, schema, run, exported }) => {
    await terminal(s, "old");
    const directory = `${process.cwd()}/test-results/privacy-restore-${randomUUID()}`;
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const archive = `${directory}/older.dump`;
    try {
      execFileSync(
        "pg_dump",
        [
          "--dbname",
          fixtureUrl(),
          "--schema",
          schema,
          "--format=custom",
          "--file",
          archive,
        ],
        { stdio: "pipe" },
      );
      chmodSync(archive, 0o600);
      const oldExport = Buffer.from(JSON.stringify(await exported()));
      const created: PrivacyCommand = {
        action: "create",
        requestId: randomUUID(),
        evidenceRef: randomUUID(),
        scope: {
          tenantId: "default",
          applicationId: "app",
          environment: "sandbox",
        },
      };
      const verifyEvidence = randomUUID();
      const applyDecision = async () => {
        await run(created);
        const verified = await run(
          {
            action: "verify",
            requestId: created.requestId,
            revision: 1,
            evidenceRef: verifyEvidence,
          },
          privacyOperators[1].uid,
        );
        const plan = await run({
          action: "plan",
          requestId: created.requestId,
          revision: verified.revision,
        });
        await run({
          action: "apply",
          requestId: created.requestId,
          revision: plan.revision,
          confirmDigest: plan.plan!.digest,
        });
      };
      await applyDecision();
      const currentExport = Buffer.from(JSON.stringify(await exported()));
      expect(sha(currentExport)).not.toBe(sha(oldExport));
      writeFileSync(`${directory}/latest-ledger.json`, currentExport, {
        mode: 0o600,
      });
      const backup: BackupPolicy = {
        version: 1,
        deployment: privacyPolicy().deployment,
        directory,
        retentionSeconds: 100,
        restoreEvidenceMaxAgeSeconds: 1000,
        approval: {
          reference: "synthetic-approval",
          approvedBy: "synthetic-reviewer",
          approvedAt: 1,
          expiresAt: 20000,
        },
        backups: [
          {
            name: "older.dump",
            sha256: sha(readFileSync(archive)),
            createdAt: 9000,
            legalHold: false,
            restoredAt: null,
            restoreEvidence: null,
          },
        ],
      };
      const evidence: RestoreReconciliation = {
        version: 1,
        deployment: backup.deployment,
        backupSha256: backup.backups[0]!.sha256,
        deletionLedgerSha256: sha(oldExport),
        completedAt: privacyNow,
        completedBy: "synthetic-independent-reviewer",
        reference: "synthetic-reconciliation",
        result: "reconciled",
        unresolved: 0,
      };
      await s.pool.query(`DROP SCHEMA ${schema} CASCADE`);
      execFileSync(
        "pg_restore",
        ["--dbname", fixtureUrl(), "--exit-on-error", archive],
        { stdio: "pipe" },
      );
      expect(
        (
          await s.pool.query(
            "SELECT count(*)::int count FROM runtime_conversations",
          )
        ).rows[0].count,
      ).toBe(1);
      expect((await exported()).replayFenceCount).toBe(0);
      expect(() =>
        checkRestoreReconciliation(
          backup,
          "older.dump",
          oldExport,
          sha(currentExport),
          evidence,
          privacyNow,
        ),
      ).toThrow();
      expect(() =>
        checkRestoreReconciliation(
          backup,
          "older.dump",
          currentExport,
          sha(currentExport),
          evidence,
          privacyNow,
        ),
      ).toThrow();
      await applyDecision();
      expect(Buffer.from(JSON.stringify(await exported()))).toEqual(
        currentExport,
      );
      expect(
        (
          await s.pool.query(
            "SELECT count(*)::int count FROM runtime_conversations",
          )
        ).rows[0].count,
      ).toBe(0);
      expect(
        checkRestoreReconciliation(
          backup,
          "older.dump",
          currentExport,
          sha(currentExport),
          { ...evidence, deletionLedgerSha256: sha(currentExport) },
          privacyNow,
        ),
      ).toMatchObject({ reconciliationAttestationAccepted: true });
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

it("explicitly provisions only the dedicated existing identity and verifies immutable schema digests and guards", async () => {
  const owned = await createOwnedRetentionCluster();
  const pool = new Pool({
    connectionString: owned.schemaDatabaseUrl,
    ssl: false,
  });
  try {
    await provisionDeploymentSchema(
      pool,
      privacyPolicy().deployment,
      "a".repeat(64),
    );
    await provisionRuntimeRetentionSchema(pool);
    await provisionPrivacySchema(pool);
    await provisionPrivacySchema(pool);
    await verifyPrivacySchema(pool);
    await pool.query("DROP INDEX servinexa_privacy_held_scopes");
    await expect(verifyPrivacySchema(pool)).rejects.toThrow(
      "Explicit privacy schema",
    );
  } finally {
    await pool.end();
    owned.close();
  }
});
