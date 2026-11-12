import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool } from "pg";

const source = () => readFileSync(
  new URL("../../migrations/runtime/0002_journal_retention.sql", import.meta.url),
  "utf8",
);
const digest = () => createHash("sha256").update(source()).digest("hex");

export async function verifyRuntimeRetentionSchema(pool: Pool) {
  const result = await pool.query(
    "SELECT digest FROM servinexa_runtime_retention_metadata WHERE singleton=true",
  );
  const guards = await pool.query(`SELECT count(*)::int count FROM pg_trigger
    WHERE NOT tgisinternal AND tgenabled='O' AND
    (tgrelid='runtime_conversations'::regclass AND tgname='servinexa_runtime_conversation_replay_guard'
     OR tgrelid='runtime_invocations'::regclass AND tgname='servinexa_runtime_invocation_replay_guard'
     OR tgrelid='servinexa_runtime_replay_fences'::regclass AND
       tgname IN ('servinexa_runtime_replay_fences_immutable','servinexa_runtime_replay_fences_no_truncate'))`);
  const indexes = await pool.query(`SELECT count(*)::int count FROM pg_index i
    JOIN pg_class c ON c.oid=i.indexrelid
    WHERE i.indisvalid AND i.indisready AND c.relnamespace=current_schema()::regnamespace
    AND c.relname IN ('servinexa_runtime_retention_age',
      'servinexa_runtime_retention_invocations','servinexa_runtime_retention_confirmations',
      'servinexa_runtime_retention_channel_app','servinexa_runtime_retention_ussd_app')`);
  if (result.rows.length !== 1 || result.rows[0].digest !== digest() ||
    guards.rows[0].count !== 4 || indexes.rows[0].count !== 5)
    throw new Error("Explicit Runtime retention provisioning and replay guards required");
}

export async function provisionRuntimeRetentionSchema(pool: Pool) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout='3s'");
    await client.query("SELECT pg_advisory_xact_lock(770622)");
    const target = (await client.query(
      "SELECT current_database() AS database,current_user AS role",
    )).rows[0];
    if (target.database !== "servinexa_demo" || target.role !== "servinexa_demo")
      throw new Error("Existing dedicated Servinexa database and role required");
    const marker = (await client.query(
      "SELECT to_regclass('servinexa_runtime_retention_metadata') marker",
    )).rows[0].marker;
    if (marker) {
      const existing = await client.query(
        "SELECT digest FROM servinexa_runtime_retention_metadata WHERE singleton=true",
      );
      if (existing.rows.length !== 1 || existing.rows[0].digest !== digest())
        throw new Error("Runtime retention schema mismatch");
    } else {
      await client.query(source());
      await client.query(`CREATE TABLE servinexa_runtime_retention_metadata(
        singleton boolean PRIMARY KEY CHECK(singleton),digest text NOT NULL)`);
      await client.query(
        "INSERT INTO servinexa_runtime_retention_metadata VALUES(true,$1)", [digest()],
      );
      await client.query(`CREATE TRIGGER servinexa_runtime_retention_metadata_immutable
        BEFORE UPDATE OR DELETE ON servinexa_runtime_retention_metadata
        FOR EACH ROW EXECUTE FUNCTION studio_immutable_record()`);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  await verifyRuntimeRetentionSchema(pool);
}
