import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool } from "pg";

const source = () =>
  readFileSync(
    new URL(
      "../../migrations/email-auth/0001_email_codes.sql",
      import.meta.url,
    ),
    "utf8",
  );
const digest = () => createHash("sha256").update(source()).digest("hex");
export async function verifyEmailSchema(pool: Pool) {
  const result = await pool.query(
    "SELECT digest FROM servinexa_email_metadata WHERE singleton=true",
  );
  if (result.rows.length !== 1 || result.rows[0].digest !== digest())
    throw new Error("Explicit email schema provisioning required");
}
export async function provisionEmailSchema(pool: Pool) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(770620)");
    const target = (
      await client.query(
        "SELECT current_database() AS database,current_user AS role",
      )
    ).rows[0];
    if (
      target.database !== "servinexa_demo" ||
      target.role !== "servinexa_demo"
    )
      throw new Error("Dedicated Servinexa database and role required");
    const marker = (
      await client.query(
        "SELECT to_regclass('servinexa_email_metadata') AS marker",
      )
    ).rows[0].marker;
    if (marker) {
      const current = await client.query(
        "SELECT digest FROM servinexa_email_metadata WHERE singleton=true",
      );
      if (current.rows.length !== 1 || current.rows[0].digest !== digest())
        throw new Error("Email schema mismatch");
    } else {
      await client.query(source());
      await client.query(
        "CREATE TABLE servinexa_email_metadata(singleton boolean PRIMARY KEY CHECK(singleton),digest text NOT NULL)",
      );
      await client.query(
        "INSERT INTO servinexa_email_metadata VALUES(true,$1)",
        [digest()],
      );
      await client.query(
        "CREATE TRIGGER servinexa_email_metadata_immutable BEFORE UPDATE OR DELETE ON servinexa_email_metadata FOR EACH ROW EXECUTE FUNCTION studio_immutable_record()",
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
