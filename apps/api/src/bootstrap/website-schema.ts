import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool } from "pg";

const source = () =>
  readFileSync(
    new URL(
      "../../migrations/website-chat/0001_anonymous_sessions.sql",
      import.meta.url,
    ),
    "utf8",
  );
const digest = () => createHash("sha256").update(source()).digest("hex");
export async function verifyWebsiteSchema(pool: Pool) {
  const rows = (
    await pool.query(
      "SELECT digest FROM servinexa_website_metadata WHERE singleton=true",
    )
  ).rows;
  if (rows.length !== 1 || rows[0].digest !== digest())
    throw new Error("Explicit website chat provisioning required");
}
export async function provisionWebsiteSchema(pool: Pool) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(770618)");
    const target = (
      await client.query("SELECT current_database() database,current_user role")
    ).rows[0];
    if (
      target.database !== "servinexa_demo" ||
      target.role !== "servinexa_demo"
    )
      throw new Error(
        "Existing dedicated Servinexa database and role required",
      );
    const exists = (
      await client.query(
        "SELECT to_regclass('servinexa_website_metadata') marker",
      )
    ).rows[0].marker;
    if (exists) {
      const current = (
        await client.query(
          "SELECT digest FROM servinexa_website_metadata WHERE singleton=true",
        )
      ).rows;
      if (current.length !== 1 || current[0].digest !== digest())
        throw new Error("Website chat schema mismatch");
    } else {
      await client.query(source());
      await client.query(
        "CREATE TABLE servinexa_website_metadata(singleton boolean PRIMARY KEY CHECK(singleton),digest text NOT NULL)",
      );
      await client.query(
        "INSERT INTO servinexa_website_metadata VALUES(true,$1)",
        [digest()],
      );
      await client.query(
        "CREATE TRIGGER servinexa_website_metadata_immutable BEFORE UPDATE OR DELETE ON servinexa_website_metadata FOR EACH ROW EXECUTE FUNCTION studio_immutable_record()",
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
