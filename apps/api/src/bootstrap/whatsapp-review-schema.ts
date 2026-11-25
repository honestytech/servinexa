import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool } from "pg";

const source = () =>
  readFileSync(
    new URL(
      "../../migrations/whatsapp-review/0001_test_sender.sql",
      import.meta.url,
    ),
    "utf8",
  );
const digest = () => createHash("sha256").update(source()).digest("hex");
export async function verifyWhatsAppReviewSchema(pool: Pool) {
  const marker = await pool.query(
    "SELECT digest FROM servinexa_whatsapp_review_metadata WHERE singleton=true",
  );
  const row = await pool.query(
    "SELECT singleton FROM servinexa_whatsapp_review WHERE singleton=true",
  );
  if (
    marker.rows.length !== 1 ||
    marker.rows[0].digest !== digest() ||
    row.rows.length !== 1
  )
    throw new Error("Explicit WhatsApp review schema provisioning required");
}
export async function provisionWhatsAppReviewSchema(pool: Pool) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout='3s'");
    await client.query("SELECT pg_advisory_xact_lock(770631)");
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
        "SELECT to_regclass('servinexa_whatsapp_review_metadata') marker",
      )
    ).rows[0].marker;
    if (marker) {
      const existing = await client.query(
        "SELECT digest FROM servinexa_whatsapp_review_metadata WHERE singleton=true",
      );
      if (existing.rows.length !== 1 || existing.rows[0].digest !== digest())
        throw new Error("WhatsApp review schema mismatch");
    } else {
      await client.query(source());
      await client.query(
        "CREATE TABLE servinexa_whatsapp_review_metadata(singleton boolean PRIMARY KEY CHECK(singleton),digest text NOT NULL)",
      );
      await client.query(
        "INSERT INTO servinexa_whatsapp_review_metadata VALUES(true,$1)",
        [digest()],
      );
      await client.query(`CREATE TRIGGER servinexa_whatsapp_review_metadata_immutable
        BEFORE UPDATE OR DELETE ON servinexa_whatsapp_review_metadata
        FOR EACH ROW EXECUTE FUNCTION studio_immutable_record()`);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  await verifyWhatsAppReviewSchema(pool);
}
