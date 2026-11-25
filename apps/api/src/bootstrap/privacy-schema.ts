import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool } from "pg";

const source = () =>
  readFileSync(
    new URL("../../migrations/privacy/0001_requests.sql", import.meta.url),
    "utf8",
  );
const schemaDigest = () => createHash("sha256").update(source()).digest("hex");

export async function verifyPrivacySchema(pool: Pool): Promise<void> {
  const marker = await pool.query(
    "SELECT digest FROM servinexa_privacy_metadata WHERE singleton=true",
  );
  const triggers = await pool.query(`SELECT count(*)::int count FROM pg_trigger
    WHERE NOT tgisinternal AND tgenabled='O'
      AND (tgrelid='servinexa_privacy_events'::regclass
        AND tgname IN ('servinexa_privacy_events_immutable','servinexa_privacy_events_no_truncate')
      OR tgrelid='servinexa_privacy_requests'::regclass
        AND tgname IN ('servinexa_privacy_requests_no_delete','servinexa_privacy_requests_no_truncate'))`);
  const indexes = await pool.query(`SELECT count(*)::int count FROM pg_index i
    JOIN pg_class c ON c.oid=i.indexrelid
    WHERE i.indisvalid AND i.indisready AND c.relnamespace=current_schema()::regnamespace
      AND c.relname IN ('servinexa_privacy_requests_scope','servinexa_privacy_held_scopes',
        'servinexa_privacy_simulations_scope')`);
  if (
    marker.rowCount !== 1 ||
    marker.rows[0].digest !== schemaDigest() ||
    triggers.rows[0].count !== 4 ||
    indexes.rows[0].count !== 3
  )
    throw new Error(
      "Explicit privacy schema provisioning and immutable audit guards required",
    );
}

export async function provisionPrivacySchema(pool: Pool): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout='3s'");
    await client.query("SELECT pg_advisory_xact_lock(770624)");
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
        "SELECT to_regclass('servinexa_privacy_metadata') marker",
      )
    ).rows[0].marker;
    if (marker) {
      const existing = await client.query(
        "SELECT digest FROM servinexa_privacy_metadata WHERE singleton=true",
      );
      if (existing.rowCount !== 1 || existing.rows[0].digest !== schemaDigest())
        throw new Error("Privacy schema mismatch");
    } else {
      await client.query(source());
      await client.query(`CREATE TABLE servinexa_privacy_metadata(
        singleton boolean PRIMARY KEY CHECK(singleton),digest text NOT NULL)`);
      await client.query(
        "INSERT INTO servinexa_privacy_metadata VALUES(true,$1)",
        [schemaDigest()],
      );
      await client.query(`CREATE TRIGGER servinexa_privacy_metadata_immutable
        BEFORE UPDATE OR DELETE ON servinexa_privacy_metadata
        FOR EACH ROW EXECUTE FUNCTION studio_immutable_record()`);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  await verifyPrivacySchema(pool);
}
