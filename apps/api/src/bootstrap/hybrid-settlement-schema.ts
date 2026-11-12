import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool } from "pg";

const source = () =>
  readFileSync(
    new URL(
      "../../migrations/hybrid-usage/0002_managed_conversation_settlement.sql",
      import.meta.url,
    ),
    "utf8",
  );
const digest = () => createHash("sha256").update(source()).digest("hex");
export async function verifyHybridSettlementSchema(pool: Pool) {
  const marker = await pool.query(
    "SELECT digest FROM servinexa_hybrid_settlement_metadata WHERE singleton=true",
  );
  if (marker.rows.length !== 1 || marker.rows[0].digest !== digest())
    throw new Error("Explicit hybrid settlement schema provisioning required");
}
export async function provisionHybridSettlementSchema(pool: Pool) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(770633)");
    const identity = (
      await client.query(
        "SELECT current_database() AS database,current_user AS role",
      )
    ).rows[0];
    if (
      identity.database !== "servinexa_demo" ||
      identity.role !== "servinexa_demo"
    )
      throw new Error(
        "Existing dedicated Servinexa database and role required",
      );
    const marker = (
      await client.query(
        "SELECT to_regclass('servinexa_hybrid_settlement_metadata') AS marker",
      )
    ).rows[0].marker;
    if (marker) {
      const current = await client.query(
        "SELECT digest FROM servinexa_hybrid_settlement_metadata WHERE singleton=true",
      );
      if (current.rows.length !== 1 || current.rows[0].digest !== digest())
        throw new Error("Hybrid settlement schema mismatch");
    } else {
      await client.query(source());
      await client.query(
        "CREATE TABLE servinexa_hybrid_settlement_metadata(singleton boolean PRIMARY KEY CHECK(singleton),digest text NOT NULL)",
      );
      await client.query(
        "INSERT INTO servinexa_hybrid_settlement_metadata VALUES(true,$1)",
        [digest()],
      );
      await client.query(
        "CREATE TRIGGER servinexa_hybrid_settlement_metadata_immutable BEFORE UPDATE OR DELETE ON servinexa_hybrid_settlement_metadata FOR EACH ROW EXECUTE FUNCTION studio_immutable_record()",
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
