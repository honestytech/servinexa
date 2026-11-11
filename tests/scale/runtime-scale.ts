import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";
import type { Pool } from "pg";
import {
  assertView,
  boundedInteger,
  definition,
  fixtureUrl,
  identifier,
  observePool,
  ownedPool,
  ownedPoolConfig,
  prepareSchema,
  withSaturatedPool,
  workers,
} from "./fixture.ts";

type Json = Record<string, unknown>;
type Workspace = {
  tenant: string;
  token: string;
  binding: string;
  version: string;
  admitted: string[];
};
type Replica = {
  pool: Pool;
  system: ReturnType<
    (typeof import("../../apps/api/dist/bootstrap/production.js"))["createProductionPlatform"]
  >;
  url: string;
};
type RequestSample = {
  mix: string;
  status: number;
  milliseconds: number;
  expected: boolean;
};
const root = "/control/api";
const channels = "/channels/web-chat/conversations";

export async function runRuntimeScale() {
  fixtureUrl();
  const conversations = boundedInteger(
    "SERVINEXA_SCALE_CONVERSATIONS",
    12,
    1,
    100,
  );
  const concurrency = boundedInteger("SERVINEXA_SCALE_CONCURRENCY", 4, 2, 4);
  const workspaceCount = boundedInteger("SERVINEXA_SCALE_WORKSPACES", 3, 2, 8);
  if (conversations * (workspaceCount - 1) > 300)
    throw new Error(
      "Scale fixture work budget exceeds 300 unique conversations",
    );
  const setupStart = performance.now();
  const schema = "test_scale_" + identifier();
  const admin = ownedPool(schema, 2);
  const replicas: Replica[] = [];
  const observations: ReturnType<typeof observePool>[] = [];
  const samples: RequestSample[] = [];
  const cleanupFailures: unknown[] = [];
  const poolMax = 8;
  let schemaCreated = false;
  let timed = false;
  let report: Json | undefined;
  const call = async (
    replica: number,
    token: string | undefined,
    route: string,
    payload?: object | Buffer,
    options: {
      method?: string;
      type?: string;
      mix?: string;
      status?: number | number[];
    } = {},
  ) => {
    const started = performance.now();
    let status = 0;
    let expected = false;
    try {
      const response = await fetch(replicas[replica]!.url + root + route, {
        method: options.method ?? (payload === undefined ? "GET" : "POST"),
        headers: {
          ...(token ? { authorization: "Bearer " + token } : {}),
          ...(payload === undefined
            ? {}
            : { "content-type": options.type ?? "application/json" }),
        },
        ...(payload === undefined
          ? {}
          : {
              body: Buffer.isBuffer(payload)
                ? new Uint8Array(payload)
                : JSON.stringify(payload),
            }),
        signal: AbortSignal.timeout(15000),
      });
      status = response.status;
      const body = (await response.json()) as Json;
      const allowed = options.status ?? 200;
      expected = Array.isArray(allowed)
        ? allowed.includes(status)
        : status === allowed;
      assert.ok(
        expected,
        `Unexpected HTTP status for ${options.mix ?? "setup"}: ${status}; code=${typeof body.error === "string" ? body.error : "none"}`,
      );
      return { status, body, retryAfter: response.headers.get("retry-after") };
    } finally {
      if (timed)
        samples.push({
          mix: options.mix ?? "unspecified",
          status,
          milliseconds: performance.now() - started,
          expected,
        });
    }
  };
  try {
    await admin.query(`CREATE SCHEMA ${schema}`);
    schemaCreated = true;
    await prepareSchema(admin);
    const { createProductionPlatform } =
      await import("../../apps/api/dist/bootstrap/production.js");
    const { BoundedPostgresPool } =
      await import("../../apps/api/dist/infrastructure/database-pool.js");
    const { PostgresGoogleAuthStore, googleIssuer } =
      await import("../../apps/api/dist/infrastructure/google-auth-store.js");
    const config = {
      google: {
        clientId: "synthetic-scale.apps.googleusercontent.com",
        clientSecret: "synthetic-unused-secret",
        redirects: {
          customer: "https://scale.example.test/studio",
          operator: "https://scale.example.test/admin",
        },
        operatorSubjects: ["90001"],
        operatorDomains: ["honestytech.cd"],
        sessionSeconds: 300,
      },
      executionKey: randomBytes(32),
      whatsappKey: randomBytes(32),
      deployment: "synthetic-owned-runtime-scale",
      billing: {
        enforceProductionAdmission: true,
        meterManagedConversations: true,
      },
      database: {
        host: "127.0.0.1",
        port: 1,
        database: "unused",
        user: "unused",
        password: "unused",
      },
    };
    const launch = async () => {
      const pool = new BoundedPostgresPool(
        ownedPoolConfig(schema, poolMax),
        32,
      );
      const system = createProductionPlatform(pool, config);
      const replica: Replica = { pool, system, url: "" };
      replicas.push(replica);
      replica.url = await system.app.listen({ host: "127.0.0.1", port: 0 });
      assert.equal(
        (
          await fetch(replica.url + "/health", {
            signal: AbortSignal.timeout(5000),
          })
        ).status,
        200,
      );
      return replica;
    };
    await launch();
    await launch();
    const now = Math.floor(Date.now() / 1000);
    const auth = new PostgresGoogleAuthStore(admin);
    const issue = async (subject: string, member: string | null) => {
      const token = "svx_session_" + randomBytes(32).toString("base64url");
      await auth.issue({
        token_hash: createHash("sha256").update(token).digest("hex"),
        member_id: member,
        subject,
        operator_domain: member ? null : "honestytech.cd",
        created_at: now,
        expires_at: now + 3600,
      });
      return token;
    };
    const operator = await issue("90001", null);
    const workspaces: Workspace[] = [];
    for (let index = 0; index < workspaceCount; index++) {
      const tenant = identifier(),
        member = identifier(),
        subject = String(91001 + index);
      await admin.query(
        "INSERT INTO customers(id,name) VALUES($1,'Synthetic scale workspace')",
        [tenant],
      );
      await admin.query(
        "INSERT INTO customer_onboarding(customer_id,profile,status,revision,updated_at) VALUES($1,'{}','draft',1,$2)",
        [tenant, now],
      );
      await admin.query(
        "INSERT INTO customer_members(id,customer_id,email,role,identity,created_at) VALUES($1,$2,$3,'admin',$4,$5)",
        [
          member,
          tenant,
          `scale-${index}@example.test`,
          googleIssuer + "|" + subject,
          now,
        ],
      );
      const token = await issue(subject, member);
      await call(0, operator, `/platform/tenants/${tenant}/workspace-approval`, {
        revision: 0,
        state: "approved",
        reference: "synthetic-scale-external-" + index,
        reason: "Synthetic external approval only",
        expires_at: now + 1800,
      });
      const eligibility = (await call(0, token, `/platform/tenants/${tenant}/production`)).body;
      assert.equal(eligibility.workspace_approval_current, true);
      assert.equal(eligibility.production_allowed, false);
      const planId = "synthetic-scale-v1";
      await call(0, operator, `/billing/tenants/${tenant}/plans`, {
        id: planId,
        version: "1",
        currency: "CDF",
        minor_unit_exponent: 2,
        subscription_minor: "0",
        included_usage_quantity: String(
          index === workspaceCount - 1 ? 1 : conversations + 1,
        ),
        usage_unit_minor: "1",
        usage_metric: "conversation",
        overage_enabled: false,
        overage_spend_cap_minor: "0",
        subscription_owner: "customer",
        usage_owner: "customer",
        terms: "Synthetic only; not commercial terms",
        tax_terms: "Synthetic only",
      });
      await call(0, operator, `/billing/tenants/${tenant}/entitlements`, {
        id: "synthetic-grant",
        revision: 0,
        period: {
          id: "synthetic-period",
          plan_id: planId,
          starts_at: now - 60,
          ends_at: now + 1800,
        },
        state: "active",
        reason: "Synthetic owned capacity fixture",
      });
      const app = (
        await call(
          0,
          token,
          "/studio/apps",
          {
            name: "Synthetic scale app",
            description: "",
            environment: "production",
          },
          { status: 201 },
        )
      ).body;
      const draft = (
        await call(
          0,
          token,
          `/studio/apps/${app.id}/drafts`,
          {
            definition: JSON.stringify(definition),
            capabilities: "[]",
            canvas: { positions: {}, names: {} },
            title: "Synthetic capability-free fixture",
            base_version: 0,
          },
          { status: 201 },
        )
      ).body;
      const publication = (
        await call(
          0,
          token,
          `/studio/apps/${app.id}/drafts/${draft.id}/publish`,
          { revision: draft.revision },
        )
      ).body;
      const binding = (
        await call(0, token, `/connect/apps/${app.id}/channel-bindings`, {
          channel: "web_chat",
          version_id: publication.id,
          name: "Synthetic approved binding",
        })
      ).body;
      const approved = await call(
        0,
        operator,
        `/platform/tenants/${tenant}/production`,
        {
          revision: 0,
          state: "active",
          reason: "Synthetic technical release approval",
          evidence_ref: "synthetic-owned-scale-only",
          expires_at: now + 1200,
          grants: [{ binding_id: binding.id, version_id: publication.id }],
        },
      );
      assert.equal(approved.body.production_allowed, true);
      const unapproved = (
        await call(0, token, `/connect/apps/${app.id}/channel-bindings`, {
          channel: "web_chat",
          version_id: publication.id,
          name: "Synthetic unapproved binding",
        })
      ).body;
      const rejected = await call(
        1,
        token,
        channels,
        { binding_id: unapproved.id, client_id: "unapproved", locale: "en" },
        { status: 403 },
      );
      assert.equal(rejected.body.error, "PRODUCTION_NOT_ALLOWED");
      workspaces.push({
        tenant,
        token,
        binding: String(binding.id),
        version: String(publication.id),
        admitted: [],
      });
    }
    const coldSetupMs = performance.now() - setupStart;
    observations.push(
      ...replicas.map((replica) => observePool(replica.pool, poolMax)),
    );
    timed = true;
    const timedStart = performance.now();
    const mains = workspaces.slice(0, -1),
      last = workspaces.at(-1)!;
    const start = async (
      workspace: Workspace,
      id: string,
      replica: number,
      status: number | number[] = 200,
      mix = "unique_start",
    ) =>
      call(
        replica,
        workspace.token,
        channels,
        { binding_id: workspace.binding, client_id: id, locale: "en" },
        { status, mix },
      );
    const choice = (message: string) => ({
      message_id: message,
      sequence: 1,
      input: { type: "selection", choice_id: "1" },
    });
    await workers(mains, 1, async (workspace) => {
      const views: Json[] = [];
      await workers([0, 1], 2, async (replica) => {
        views.push(
          (
            await start(
              workspace,
              "duplicate-start",
              replica,
              200,
              "duplicate_start",
            )
          ).body,
        );
      });
      assert.deepEqual(views[0], views[1]);
      workspace.admitted.push(
        assertView(views[0], workspace.binding, workspace.version, 0).id,
      );
    });
    const jobs = mains.flatMap((workspace) =>
      Array.from({ length: conversations }, (_, index) => ({
        workspace,
        index,
      })),
    );
    await workers(jobs, concurrency, async ({ workspace, index }, task) => {
      const replica = task % 2,
        other = 1 - replica;
      const initial = assertView(
        (await start(workspace, "unique-" + index, replica)).body,
        workspace.binding,
        workspace.version,
        0,
      );
      workspace.admitted.push(initial.id);
      const path = `${channels}/${initial.id}/messages`;
      const advanced = (
        await call(other, workspace.token, path, choice("choice-" + index), {
          mix: "continuation",
        })
      ).body;
      assertView(advanced, workspace.binding, workspace.version, 1);
      const replay = (
        await call(replica, workspace.token, path, choice("choice-" + index), {
          mix: "replay",
        })
      ).body;
      assert.deepEqual(replay, advanced);
      const read = (
        await call(
          other,
          workspace.token,
          `${channels}/${initial.id}`,
          undefined,
          { mix: "durable_read" },
        )
      ).body;
      assert.deepEqual(read, advanced);
    });
    const contenders: { status: number; body: Json }[] = [];
    await workers(
      Array.from({ length: 6 }, (_, index) => index),
      concurrency,
      async (index) => {
        contenders.push(
          await start(
            last,
            "last-allowance-" + index,
            index % 2,
            [200, 403, 429],
            "last_allowance_contender",
          ),
        );
      },
    );
    const winners = contenders.filter((entry) => entry.status === 200);
    assert.equal(winners.length, 1);
    for (const rejected of contenders.filter((entry) => entry.status !== 200))
      assert.equal(rejected.body.error, "BILLING_ALLOWANCE_EXHAUSTED");
    last.admitted.push(
      assertView(winners[0]!.body, last.binding, last.version, 0).id,
    );
    for (const [index, workspace] of workspaces.entries()) {
      const blocked = await start(
        workspace,
        "exhausted-new-start",
        index % 2,
        429,
        "exhausted_start",
      );
      assert.equal(blocked.body.error, "BILLING_ALLOWANCE_EXHAUSTED");
      const id = workspace.admitted[0]!;
      const continued = (
        await call(
          index % 2,
          workspace.token,
          `${channels}/${id}/messages`,
          choice("after-exhaustion"),
          { mix: "admitted_after_exhaustion" },
        )
      ).body;
      assertView(continued, workspace.binding, workspace.version, 1);
      const replay = (
        await call(
          1 - (index % 2),
          workspace.token,
          `${channels}/${id}/messages`,
          choice("after-exhaustion"),
          { mix: "after_exhaustion_replay" },
        )
      ).body;
      assert.deepEqual(replay, continued);
    }
    const first = mains[0]!,
      foreign = workspaces[1]!;
    const hidden = await call(
      1,
      foreign.token,
      `${channels}/${first.admitted[0]}`,
      undefined,
      { status: 404, mix: "tenant_isolation_read" },
    );
    assert.equal(hidden.body.error, "NOT_FOUND");
    await call(
      0,
      foreign.token,
      channels,
      { binding_id: first.binding, client_id: "foreign-start", locale: "en" },
      { status: 404, mix: "tenant_isolation_start" },
    );
    await call(
      1,
      first.token,
      `/billing/tenants/${foreign.tenant}`,
      undefined,
      { status: 403, mix: "billing_isolation" },
    );
    await call(0, undefined, `${channels}/${first.admitted[0]}`, undefined, {
      status: 401,
      mix: "unauthenticated",
    });
    await withSaturatedPool(replicas[0]!.pool, poolMax, 32, async () => {
      const overloaded = await call(
        0,
        first.token,
        `${channels}/${first.admitted[0]}`,
        undefined,
        { status: 503, mix: "injected_pool_saturation" },
      );
      assert.equal(overloaded.body.error, "DATABASE_BUSY");
      assert.equal(overloaded.retryAfter, "1");
      assertView(
        (
          await call(
            1,
            first.token,
            `${channels}/${first.admitted[0]}`,
            undefined,
            { mix: "independent_replica_during_saturation" },
          )
        ).body,
        first.binding,
        first.version,
        1,
      );
    });
    const timedDurationMs = performance.now() - timedStart;
    timed = false;
    observations.forEach((observation) => observation.stop());
    const expectedSessions = (workspaceCount - 1) * (conversations + 1) + 1;
    const verifyDurable = async () => {
      const totals = (
        await admin.query(
          "SELECT customer_id,quantity::text,managed_quantity::text FROM servinexa_billing_usage_totals ORDER BY customer_id",
        )
      ).rows as {
        customer_id: string;
        quantity: string;
        managed_quantity: string;
      }[];
      assert.equal(totals.length, workspaceCount);
      for (const workspace of workspaces) {
        const total = totals.find(
          (entry) => entry.customer_id === workspace.tenant,
        )!;
        assert.equal(total.quantity, String(workspace.admitted.length));
        assert.equal(total.managed_quantity, total.quantity);
        const sessions = (
          await admin.query(
            "SELECT id FROM connect_channel_sessions WHERE tenant_id=$1",
            [workspace.tenant],
          )
        ).rows as { id: string }[];
        assert.deepEqual(
          sessions.map((entry) => entry.id).sort(),
          [...workspace.admitted].sort(),
        );
      }
      assert.equal(
        Number(
          (
            await admin.query(
              "SELECT count(*) count FROM connect_channel_sessions",
            )
          ).rows[0].count,
        ),
        expectedSessions,
      );
      assert.equal(
        Number(
          (
            await admin.query(
              "SELECT count(*) count FROM runtime_conversations r JOIN connect_channel_sessions s ON s.id=r.id AND s.tenant_id=r.tenant_id",
            )
          ).rows[0].count,
        ),
        expectedSessions,
      );
      const candidates = Number(
        (
          await admin.query(
            "SELECT count(*) count FROM runtime_conversations r WHERE NOT EXISTS(SELECT 1 FROM connect_channel_sessions s WHERE s.id=r.id)",
          )
        ).rows[0].count,
      );
      const orphanedReceipts = Number(
        (
          await admin.query(
            `SELECT count(*) count FROM connect_channel_receipts r
         WHERE NOT EXISTS(SELECT 1 FROM connect_channel_sessions s WHERE s.id=r.session_id)`,
          )
        ).rows[0].count,
      );
      assert.equal(
        orphanedReceipts,
        0,
        "Rejected starts must not retain channel receipts",
      );
      assert.equal(
        candidates,
        0,
        "Rejected starts must not create Runtime conversations",
      );
      const ledger = (
        await admin.query(
          "SELECT customer_id,document FROM servinexa_billing_records WHERE kind='usage'",
        )
      ).rows as { customer_id: string; document: string }[];
      assert.equal(ledger.length, expectedSessions);
      const ids = new Set<string>();
      for (const row of ledger) {
        const entry = JSON.parse(row.document) as {
          data: {
            quantity: string;
            source: {
              tenant_id: string;
              conversation_id: string;
              binding_id: string;
              version_id: string;
            };
          };
        };
        const workspace = workspaces.find(
          (item) => item.tenant === row.customer_id,
        )!;
        assert.equal(entry.data.quantity, "1");
        assert.equal(entry.data.source.tenant_id, workspace.tenant);
        assert.equal(entry.data.source.binding_id, workspace.binding);
        assert.equal(entry.data.source.version_id, workspace.version);
        assert.ok(
          workspace.admitted.includes(entry.data.source.conversation_id),
        );
        ids.add(entry.data.source.conversation_id);
        for (const content of [
          "Fixture complete.",
          "Choose an option.",
          "Synthetic durable fixture",
        ])
          assert.ok(
            !row.document.includes(content),
            "Billing must not contain conversation content",
          );
      }
      assert.equal(ids.size, expectedSessions);
      assert.equal(
        Number(
          (await admin.query("SELECT count(*) count FROM runtime_invocations"))
            .rows[0].count,
        ),
        0,
      );
      return {
        totals: totals
          .map(({ quantity, managed_quantity }) => ({
            quantity,
            managed_quantity,
          }))
          .sort((a, b) => Number(a.quantity) - Number(b.quantity)),
        unadmitted_runtime_candidates: candidates,
        orphaned_channel_receipts: orphanedReceipts,
      };
    };
    const totals = await verifyDurable();
    const recoveryStart = performance.now();
    await replicas[0]!.system.app.close();
    await replicas[0]!.pool.end();
    replicas.shift();
    const reconstructed = await launch();
    replicas.reverse();
    assert.equal(replicas[0], reconstructed);
    for (const workspace of workspaces) {
      const id = workspace.admitted[0]!;
      assert.equal(
        assertView(
          (await call(0, workspace.token, `${channels}/${id}`)).body,
          workspace.binding,
          workspace.version,
          1,
        ).id,
        id,
      );
      const replay = await call(
        0,
        workspace.token,
        `${channels}/${id}/messages`,
        choice("after-exhaustion"),
      );
      assert.equal(
        assertView(replay.body, workspace.binding, workspace.version, 1).id,
        id,
      );
      const blocked = await start(workspace, "restart-blocked", 0, 429);
      assert.equal(blocked.body.error, "BILLING_ALLOWANCE_EXHAUSTED");
    }
    for (const workspace of mains) {
      const duplicate = await start(workspace, "duplicate-start", 0);
      assert.equal(
        assertView(duplicate.body, workspace.binding, workspace.version, 0).id,
        workspace.admitted[0],
      );
    }
    const resumed = await call(
      0,
      first.token,
      `${channels}/${first.admitted[0]}/messages`,
      {
        message_id: "restart-finish",
        sequence: 2,
        input: { type: "text", text: "Synthetic durable fixture" },
      },
    );
    assertView(resumed.body, first.binding, first.version, 2);
    const recovered = await verifyDurable();
    assert.deepEqual(recovered.totals, totals.totals);
    const recoveryMs = performance.now() - recoveryStart;
    const latency = samples
      .map((sample) => sample.milliseconds)
      .sort((a, b) => a - b);
    const percentile = (fraction: number) =>
      Number(
        latency[Math.max(0, Math.ceil(latency.length * fraction) - 1)]!.toFixed(
          3,
        ),
      );
    const mix: Record<
      string,
      { requests: number; completed: number; rejected: number }
    > = {};
    for (const sample of samples) {
      const counter = (mix[sample.mix] ??= {
        requests: 0,
        completed: 0,
        rejected: 0,
      });
      counter.requests++;
      if (sample.status >= 200 && sample.status < 300) counter.completed++;
      else counter.rejected++;
    }
    report = {
      kind: "synthetic_loopback_http_postgresql_characterization",
      measured_at: new Date().toISOString(),
      environment: {
        node: process.version,
        postgres: (await admin.query("SHOW server_version")).rows[0]
          .server_version,
      },
      correctness: "admission_billing_replay_isolation_recovery_passed",
      replicas: 2,
      reconstruction_count: 1,
      controls: {
        conversations_per_main_workspace: conversations,
        workspaces: workspaceCount,
        concurrency,
      },
      setup_ms: Number(coldSetupMs.toFixed(3)),
      timed_duration_ms: Number(timedDurationMs.toFixed(3)),
      recovery_ms: Number(recoveryMs.toFixed(3)),
      timed_requests: samples.length,
      completed: samples.filter(
        (sample) => sample.status >= 200 && sample.status < 300,
      ).length,
      rejected: samples.filter((sample) => sample.status >= 400).length,
      unexpected_errors: samples.filter((sample) => !sample.expected).length,
      request_throughput_per_second: Number(
        (samples.length / (timedDurationMs / 1000)).toFixed(3),
      ),
      latency_ms: {
        p50: percentile(0.5),
        p95: percentile(0.95),
        p99: percentile(0.99),
      },
      request_mix: mix,
      pools: observations.map((observation) => observation.samples),
      pool_observation:
        "2ms sampling; wait observations are not exact checkout wait durations",
      pool_waiter_limit_per_replica: 32,
      pool_saturation:
        "One deliberate local-pool saturation probe is included in request mix, not an organic saturation capacity measurement",
      durable: {
        exact_sessions: expectedSessions,
        exact_usage_receipts: expectedSessions,
        per_workspace_totals: totals.totals,
        capability_invocations: 0,
        unadmitted_runtime_candidates_before_restart:
          totals.unadmitted_runtime_candidates,
        unadmitted_runtime_candidates_after_restart:
          recovered.unadmitted_runtime_candidates,
      },
      admission_artifacts: {
        orphaned_channel_receipts_before_restart:
          totals.orphaned_channel_receipts,
        orphaned_channel_receipts_after_restart:
          recovered.orphaned_channel_receipts,
      },
      checks: [
        "Google server-session authorization (synthetic identities)",
        "exact approved binding/version",
        "cross-replica duplicate starts",
        "turn replay",
        "tenant and billing isolation",
        "last-allowance contenders",
        "admitted continuation after exhaustion",
        "new start blocked",
        "API/pool reconstruction retains session and usage",
        "no provider calls",
        "injected pool saturation returns DATABASE_BUSY/503/Retry-After=1 while independent replica serves",
      ],
      limitations: [
        "same-process replicas, independent Fastify instances and pools",
        "loopback and synthetic capability-free traffic only",
        "no TLS/proxy, real Google proof, provider, payment, failover, soak or SLA certification",
        "PostgreSQL crash recovery and host/network capacity not characterized",
      ],
    };
  } finally {
    timed = false;
    observations.forEach((observation) => observation.stop());
    const closed = await Promise.allSettled(
      replicas.map(async (replica) => {
        try {
          await replica.system.app.close();
        } finally {
          await replica.pool.end();
        }
      }),
    );
    try {
      if (schemaCreated) await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    } finally {
      await admin.end();
    }
    cleanupFailures.push(
      ...closed.filter((entry) => entry.status === "rejected"),
    );
  }
  assert.equal(
    cleanupFailures.length,
    0,
    "Owned scale API/pool cleanup failed",
  );
  assert.ok(report);
  report.cleanup =
    "both APIs/pools closed; unique fixture schema dropped; runner owns cluster cleanup";
  console.log(JSON.stringify(report));
  return report;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (process.argv.length !== 2)
    throw new Error(
      "Runtime scaling fixture accepts no CLI or database URL arguments",
    );
  await runRuntimeScale();
}
