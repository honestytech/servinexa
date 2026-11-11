import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool } from "pg";
import type { ProductionConfig } from "../../apps/api/src/config/production.js";

// Raw, source-hashed fixture DDL is deliberately separate from production provisioning.
export async function provisionCommercialBrowser(
  pool: Pool,
): Promise<
  Required<Pick<ProductionConfig, "billing" | "commercialOnboarding">>
> {
  const client = await pool.connect();
  try {
    const target = (
      await client.query(
        "SELECT current_database() AS database,current_user AS role,current_schema() AS schema,host(inet_server_addr()) AS host,current_setting('server_version') AS version",
      )
    ).rows[0];
    if (
      target.database !== "servinexa_phase2" ||
      target.role !== "servinexa_fixture" ||
      target.host !== "127.0.0.1" ||
      !/^test_[a-z0-9_]{1,58}$/.test(target.schema as string)
    )
      throw new Error(
        "Owned loopback commercial fixture schema required: " +
          JSON.stringify({
            database_matches: target.database === "servinexa_phase2",
            role_matches: target.role === "servinexa_fixture",
            loopback_matches: target.host === "127.0.0.1",
            schema_matches: /^test_[a-z0-9_]{1,58}$/.test(
              target.schema as string,
            ),
          }),
      );
    console.info(
      "Owned loopback commercial fixture PostgreSQL",
      target.version,
    );
    const source = (migration: string) =>
      readFileSync(`apps/api/migrations/${migration}.sql`, "utf8");
    const digest = (migration: string) =>
      createHash("sha256").update(source(migration)).digest("hex");
    await client.query("BEGIN");
    for (const migration of [
      "billing/0001_invoice_ledger",
      "billing/0002_period_indexes",
      "billing/0003_runtime_usage",
      "billing/0004_invoice_snapshots",
      "commercial/0001_workspace_commercial",
    ])
      await client.query(source(migration));
    await client.query(
      "CREATE TABLE servinexa_billing_metadata(singleton boolean PRIMARY KEY CHECK(singleton),digest text NOT NULL)",
    );
    await client.query(
      "INSERT INTO servinexa_billing_metadata VALUES(true,$1)",
      [digest("billing/0001_invoice_ledger")],
    );
    await client.query(
      "CREATE TABLE servinexa_billing_migrations(version text PRIMARY KEY,digest text NOT NULL)",
    );
    for (const version of ["0002_period_indexes", "0003_runtime_usage", "0004_invoice_snapshots"])
      await client.query(
        "INSERT INTO servinexa_billing_migrations VALUES($1,$2)",
        [version, digest("billing/" + version)],
      );
    for (const table of [
      "servinexa_billing_metadata",
      "servinexa_billing_migrations",
    ])
      await client.query(`CREATE TRIGGER ${table}_immutable BEFORE UPDATE OR DELETE ON ${table}
        FOR EACH ROW EXECUTE FUNCTION studio_immutable_record()`);
    await client.query(
      "CREATE TABLE servinexa_commercial_metadata(singleton boolean PRIMARY KEY CHECK(singleton),digest text NOT NULL)",
    );
    await client.query(
      "INSERT INTO servinexa_commercial_metadata VALUES(true,$1)",
      [digest("commercial/0001_workspace_commercial")],
    );
    await client.query(`CREATE TRIGGER servinexa_commercial_metadata_immutable
      BEFORE UPDATE OR DELETE ON servinexa_commercial_metadata
      FOR EACH ROW EXECUTE FUNCTION servinexa_commercial_immutable()`);
    await client.query("COMMIT");
    return {
      billing: { enforceProductionAdmission: true },
      commercialOnboarding: true,
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function assertCommercialBrowserEvidence(pool: Pool) {
  const commercial = await pool.query<{ kind: string; document: string }>(
    "SELECT kind,document FROM servinexa_commercial_records WHERE customer_id='default' ORDER BY sequence",
  );
  if (!commercial.rowCount) return { exercised: false as const };
  const billing = await pool.query<{ kind: string; document: string }>(
    "SELECT kind,document FROM servinexa_billing_records WHERE customer_id='default' ORDER BY sequence",
  );
  const count = (rows: { kind: string }[], kind: string) =>
    rows.filter((row) => row.kind === kind).length;
  const completions = commercial.rows
    .filter((row) => row.kind === "completion")
    .map(
      (row) =>
        JSON.parse(row.document) as {
          data: { phase: string; state: string; period: { id: string } };
        },
    );
  const audit = commercial.rows
    .filter((row) => row.kind === "audit")
    .map((row) => row.document)
    .join("\n");
  const profiles = commercial.rows
    .filter((row) => row.kind === "profile")
    .map((row) => row.document)
    .join("\n");
  const entitlements = billing.rows
    .filter((row) => row.kind === "entitlement")
    .map(
      (row) =>
        JSON.parse(row.document) as {
          data: { state: string; period: { id: string } };
        },
    );
  const head = (
    await pool.query<{ document: string }>(
      "SELECT document FROM servinexa_commercial_heads WHERE customer_id='default'",
    )
  ).rows[0];
  if (
    count(commercial.rows, "offer") !== 1 ||
    count(commercial.rows, "acceptance") !== 1 ||
    completions.length !== 2 ||
    completions.some((row) => row.data.phase !== "completed") ||
    completions[0]?.data.state !== "active" ||
    completions[1]?.data.state !== "suspended" ||
    completions[0].data.period.id !== completions[1].data.period.id ||
    count(billing.rows, "plan") !== 1 ||
    count(billing.rows, "period") !== 1 ||
    entitlements.length !== 2 ||
    entitlements[1]?.data.state !== "suspended" ||
    entitlements.some(
      (row) => row.data.period.id !== completions[0]!.data.period.id,
    ) ||
    count(billing.rows, "invoice") !== 0 ||
    !profiles.includes("Synthetic server-only commercial business metadata") ||
    audit.includes("server-only") ||
    !head ||
    JSON.parse(head.document).pending_id !== null
  )
    throw new Error("Persisted commercial browser evidence did not reconcile");
  return {
    exercised: true as const,
    immutable_offers: 1,
    exact_acceptances: 1,
    completed_operations: 2,
    immutable_plans: 1,
    billing_periods: 1,
    entitlement_changes: 2,
    final_state: "suspended" as const,
    private_metadata_retained: true,
    audit_private_metadata_absent: true,
    invoices_created: 0,
    pending_operations: 0,
  };
}
