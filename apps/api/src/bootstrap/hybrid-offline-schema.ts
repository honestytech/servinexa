import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool } from "pg";
const source = () =>
  readFileSync(
    new URL(
      "../../migrations/hybrid-offline/0001_reservations.sql",
      import.meta.url,
    ),
    "utf8",
  );
const hash = () => createHash("sha256").update(source()).digest("hex");
export async function verifyHybridOfflineSchema(pool: Pool) {
  const rows = (
    await pool.query(
      "SELECT digest FROM servinexa_hybrid_offline_metadata WHERE singleton=true",
    )
  ).rows;
  if (rows.length !== 1 || rows[0].digest !== hash())
    throw new Error("Explicit offline allowance provisioning required");
}
export async function provisionHybridOfflineSchema(pool: Pool) {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query("SELECT pg_advisory_xact_lock(770641)");
    const identity = (
      await c.query(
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
      await c.query(
        "SELECT to_regclass('servinexa_hybrid_offline_metadata') AS marker",
      )
    ).rows[0].marker;
    if (marker) {
      const current = (
        await c.query(
          "SELECT digest FROM servinexa_hybrid_offline_metadata WHERE singleton=true",
        )
      ).rows;
      if (current.length !== 1 || current[0].digest !== hash())
        throw new Error("Offline allowance schema mismatch");
    } else {
      await c.query(source());
      await c.query(
        "CREATE TABLE servinexa_hybrid_offline_metadata(singleton boolean PRIMARY KEY CHECK(singleton),digest text NOT NULL)",
      );
      await c.query(
        "INSERT INTO servinexa_hybrid_offline_metadata VALUES(true,$1)",
        [hash()],
      );
      await c.query(
        "CREATE TRIGGER servinexa_hybrid_offline_metadata_immutable BEFORE UPDATE OR DELETE ON servinexa_hybrid_offline_metadata FOR EACH ROW EXECUTE FUNCTION studio_immutable_record()",
      );
    }
    await c.query("COMMIT");
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    c.release();
  }
}
