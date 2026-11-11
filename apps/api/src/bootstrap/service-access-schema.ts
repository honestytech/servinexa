import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool } from "pg";

const source = () =>
  readFileSync(
    new URL(
      "../../migrations/service-access/0001_service_credentials.sql",
      import.meta.url,
    ),
    "utf8",
  );
const digest = () => createHash("sha256").update(source()).digest("hex");

export async function verifyServiceAccessSchema(pool: Pick<Pool, "query">) {
  const result = await pool.query(
    "SELECT digest FROM servinexa_service_access_metadata WHERE singleton=true",
  );
  if (result.rows.length !== 1 || result.rows[0].digest !== digest())
    throw new Error("Explicit service-access schema provisioning required");
}

export async function provisionServiceAccessSchema(pool: Pool) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(770629)");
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
    const marker = (
      await client.query(
        "SELECT to_regclass('servinexa_service_access_metadata') marker",
      )
    ).rows[0].marker;
    if (marker) await verifyServiceAccessSchema(client);
    else {
      await client.query(source());
      await client.query(
        "CREATE TABLE servinexa_service_access_metadata(singleton boolean PRIMARY KEY CHECK(singleton),digest text NOT NULL)",
      );
      await client.query(
        "INSERT INTO servinexa_service_access_metadata VALUES(true,$1)",
        [digest()],
      );
      await client.query(
        `CREATE TRIGGER servinexa_service_access_metadata_immutable
        BEFORE UPDATE OR DELETE ON servinexa_service_access_metadata
        FOR EACH ROW EXECUTE FUNCTION studio_immutable_record()`,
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
