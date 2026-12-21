import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { Pool, type PoolClient, type PoolConfig } from "pg";
import { installManagedConnectionReads } from "../control/managed-connection-schema.ts";

export const identifier = () => randomBytes(16).toString("hex");

export function fixtureUrl() {
  if (process.env.NODE_ENV === "production")
    throw new Error("Runtime scaling fixture refuses NODE_ENV=production");
  const value = process.env.SERVINEXA_TEST_DATABASE_URL;
  if (!value) throw new Error("Run the owned PostgreSQL runner with --scale");
  const url = new URL(value);
  if (
    url.protocol !== "postgresql:" ||
    url.hostname !== "127.0.0.1" ||
    url.username !== "servinexa_fixture" ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/servinexa_phase2" ||
    !/^[1-9][0-9]{0,4}$/.test(url.port) ||
    Number(url.port) > 65535 ||
    [56158, 56166, 56226, 59743, 49702, 54917].includes(Number(url.port))
  )
    throw new Error("Non-owned fixture database refused");
  return value;
}

export function boundedInteger(
  name: string,
  fallback: number,
  min: number,
  max: number,
) {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  if (!/^[1-9][0-9]*$/.test(raw))
    throw new Error(`Invalid bounded scale control: ${name}`);
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max)
    throw new Error(`Out-of-range scale control: ${name}`);
  return value;
}

export function ownedPool(schema: string, max: number) {
  return new Pool(ownedPoolConfig(schema, max));
}

export function ownedPoolConfig(schema: string, max: number): PoolConfig {
  if (!/^test_scale_[a-f0-9]{32}$/.test(schema))
    throw new Error("Non-owned fixture schema refused");
  return {
    connectionString: fixtureUrl(),
    ssl: false,
    max,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 1000,
    statement_timeout: 8000,
    query_timeout: 10000,
    options: `-csearch_path=${schema} -clock_timeout=3000`,
    application_name: "servinexa_owned_runtime_scale",
  };
}

// Only this synthetic schema receives the fixture projection and raw DDL.
export async function prepareSchema(pool: Pool) {
  const files = [
    "tests/control/bootstrap.sql",
    ...[
      "0001_control_plane",
      "0002_canonical_ussd",
      "0003_omnichannel",
      "runtime/0001_hot_path_indexes",
      "sandbox/0001_usage",
      "auth/0001_google_sessions",
      "production/0001_activation",
      "documents/0001_private_payloads",
      "billing/0001_invoice_ledger",
      "billing/0002_period_indexes",
      "billing/0003_runtime_usage",
      "billing/0004_invoice_snapshots",
      "billing/0005_commercial_reconciliation",
    ].map((migration) => `apps/api/migrations/${migration}.sql`),
  ];
  for (const file of files) await pool.query(readFileSync(file, "utf8"));
  await installManagedConnectionReads(pool);
  await pool.query(
    "CREATE TABLE servinexa_billing_metadata(singleton boolean PRIMARY KEY CHECK(singleton),digest text NOT NULL)",
  );
  await pool.query(
    "CREATE TABLE servinexa_billing_migrations(version text PRIMARY KEY,digest text NOT NULL)",
  );
  for (const version of [
    "0001_invoice_ledger",
    "0002_period_indexes",
    "0003_runtime_usage",
    "0004_invoice_snapshots",
    "0005_commercial_reconciliation",
  ]) {
    const digest = createHash("sha256")
      .update(
        readFileSync(`apps/api/migrations/billing/${version}.sql`, "utf8"),
      )
      .digest("hex");
    if (version === "0001_invoice_ledger")
      await pool.query(
        "INSERT INTO servinexa_billing_metadata VALUES(true,$1)",
        [digest],
      );
    else
      await pool.query(
        "INSERT INTO servinexa_billing_migrations VALUES($1,$2)",
        [version, digest],
      );
  }
  for (const table of [
    "servinexa_billing_metadata",
    "servinexa_billing_migrations",
  ])
    await pool.query(`CREATE TRIGGER ${table}_immutable BEFORE UPDATE OR DELETE ON ${table}
      FOR EACH ROW EXECUTE FUNCTION studio_immutable_record()`);
}

export async function workers<T>(
  items: readonly T[],
  concurrency: number,
  work: (item: T, index: number) => Promise<void>,
) {
  let next = 0;
  const failures: unknown[] = [];
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (next < items.length) {
        const index = next++;
        try {
          await work(items[index]!, index);
        } catch (error) {
          failures.push(error);
        }
      }
    }),
  );
  if (failures.length) throw failures[0];
}

export interface PoolSamples {
  configured_max: number;
  connection_high_water: number;
  checked_out_high_water: number;
  waiting_high_water: number;
  waiting_samples: number;
  samples: number;
}
export function observePool(pool: Pool, max: number) {
  const samples: PoolSamples = {
    configured_max: max,
    connection_high_water: 0,
    checked_out_high_water: 0,
    waiting_high_water: 0,
    waiting_samples: 0,
    samples: 0,
  };
  const sample = () => {
    samples.samples++;
    samples.connection_high_water = Math.max(
      samples.connection_high_water,
      pool.totalCount,
    );
    samples.checked_out_high_water = Math.max(
      samples.checked_out_high_water,
      pool.totalCount - pool.idleCount,
    );
    samples.waiting_high_water = Math.max(
      samples.waiting_high_water,
      pool.waitingCount,
    );
    if (pool.waitingCount) samples.waiting_samples++;
  };
  const timer = setInterval(sample, 2);
  let stopped = false;
  return {
    samples,
    stop: () => {
      if (stopped) return;
      stopped = true;
      sample();
      clearInterval(timer);
    },
  };
}

export async function withSaturatedPool(
  pool: Pool,
  maximum: number,
  waiting: number,
  work: () => Promise<void>,
) {
  const held: PoolClient[] = [];
  const queued: Promise<void>[] = [];
  const queueErrors: unknown[] = [];
  try {
    await workers(Array.from({ length: maximum }), maximum, async () => {
      held.push(await pool.connect());
    });
    for (let index = 0; index < waiting; index++)
      queued.push(
        pool.connect().then(
          (client) => {
            client.release();
          },
          (error: unknown) => {
            queueErrors.push(error);
          },
        ),
      );
    assert.equal(pool.waitingCount, waiting);
    await work();
  } finally {
    held.forEach((client) => client.release());
    await Promise.all(queued);
  }
  assert.equal(queueErrors.length, 0, "Injected fixture waiters must drain");
}

export const definition = {
  schema_version: "1.1",
  id: "synthetic.scale",
  name: "Synthetic scale fixture",
  entry: "start",
  default_locale: "en",
  messages: {
    start: "Choose an option.",
    request: "Enter fixture value.",
    end: "Fixture complete.",
  },
  variables: {
    request: {
      type: "string",
      min_length: 1,
      max_length: 80,
      sensitivity: "internal",
      persistence: "conversation",
    },
  },
  capability_refs: {},
  nodes: {
    start: {
      type: "menu",
      message: "start",
      choices: [{ id: "1", label: "Continue", target: "request" }],
    },
    request: {
      type: "collect",
      message: "request",
      variable: "request",
      next: "end",
    },
    end: { type: "end", message: "end", display: ["request"] },
  },
};

export function assertView(
  value: unknown,
  binding: string,
  version: string,
  sequence: number,
) {
  assert.ok(value && typeof value === "object");
  const view = value as {
    id: string;
    binding_id: string;
    version_id: string;
    sequence: number;
    mode: string;
    interaction: unknown;
  };
  assert.match(view.id, /^[a-f0-9]{32}$/);
  assert.equal(view.binding_id, binding);
  assert.equal(view.version_id, version);
  assert.equal(view.sequence, sequence);
  assert.equal(view.mode, "production");
  assert.ok(view.interaction);
  return view;
}
