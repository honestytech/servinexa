import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool } from "pg";

const source = () =>
  readFileSync(
    new URL(
      "../../migrations/billing/0001_invoice_ledger.sql",
      import.meta.url,
    ),
    "utf8",
  );
const digest = () => createHash("sha256").update(source()).digest("hex");
const updateVersion = "0002_period_indexes";
const updateSource = () =>
  readFileSync(
    new URL(
      "../../migrations/billing/0002_period_indexes.sql",
      import.meta.url,
    ),
    "utf8",
  );
const updateDigest = () =>
  createHash("sha256").update(updateSource()).digest("hex");
export async function verifyBillingSchema(pool: Pool) {
  const result = await pool.query(
    "SELECT digest FROM servinexa_billing_metadata WHERE singleton=true",
  );
  if (result.rows.length !== 1 || result.rows[0].digest !== digest())
    throw new Error("Explicit billing schema provisioning required");
  const update = await pool.query(
    "SELECT digest FROM servinexa_billing_migrations WHERE version=$1",
    [updateVersion],
  );
  if (update.rows.length !== 1 || update.rows[0].digest !== updateDigest())
    throw new Error("Explicit billing index migration provisioning required");
}
export async function provisionBillingSchema(pool: Pool) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(770618)");
    const target = (
      await client.query(
        "SELECT current_database() AS database,current_user AS role",
      )
    ).rows[0];
    if (
      target.database !== "servinexa_demo" ||
      target.role !== "servinexa_demo"
    )
      throw new Error(
        "Existing dedicated Servinexa database and role required",
      );
    const marker = (
      await client.query(
        "SELECT to_regclass('servinexa_billing_metadata') AS marker",
      )
    ).rows[0].marker;
    if (marker) {
      const current = await client.query(
        "SELECT digest FROM servinexa_billing_metadata WHERE singleton=true",
      );
      if (current.rows.length !== 1 || current.rows[0].digest !== digest())
        throw new Error("Billing schema mismatch");
    } else {
      await client.query(source());
      await client.query(
        "CREATE TABLE servinexa_billing_metadata(singleton boolean PRIMARY KEY CHECK(singleton),digest text NOT NULL)",
      );
      await client.query(
        "INSERT INTO servinexa_billing_metadata VALUES(true,$1)",
        [digest()],
      );
      await client.query(`CREATE TRIGGER servinexa_billing_metadata_immutable BEFORE UPDATE OR DELETE ON servinexa_billing_metadata
        FOR EACH ROW EXECUTE FUNCTION studio_immutable_record()`);
    }
    const updates = (
      await client.query(
        "SELECT to_regclass('servinexa_billing_migrations') AS marker",
      )
    ).rows[0].marker;
    if (!updates) {
      await client.query(
        "CREATE TABLE servinexa_billing_migrations(version text PRIMARY KEY,digest text NOT NULL)",
      );
      await client.query(`CREATE TRIGGER servinexa_billing_migrations_immutable BEFORE UPDATE OR DELETE ON servinexa_billing_migrations
        FOR EACH ROW EXECUTE FUNCTION studio_immutable_record()`);
    }
    const update = await client.query(
      "SELECT digest FROM servinexa_billing_migrations WHERE version=$1",
      [updateVersion],
    );
    if (update.rows.length) {
      if (update.rows.length !== 1 || update.rows[0].digest !== updateDigest())
        throw new Error("Billing index migration mismatch");
    } else {
      await client.query(updateSource());
      await client.query(
        "INSERT INTO servinexa_billing_migrations(version,digest) VALUES($1,$2)",
        [updateVersion, updateDigest()],
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
