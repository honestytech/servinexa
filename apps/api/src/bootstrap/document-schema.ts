import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool } from "pg";

const source = () =>
  readFileSync(
    new URL(
      "../../migrations/documents/0001_private_payloads.sql",
      import.meta.url,
    ),
    "utf8",
  );
const digest = () => createHash("sha256").update(source()).digest("hex");
export async function verifyDocumentSchema(pool: Pool) {
  const rows = (
    await pool.query(
      "SELECT digest FROM servinexa_document_metadata WHERE singleton=true",
    )
  ).rows;
  if (rows.length !== 1 || rows[0].digest !== digest())
    throw new Error("Explicit private document schema provisioning required");
}
export async function provisionDocumentSchema(pool: Pool) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(770615)");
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
        "SELECT to_regclass('servinexa_document_metadata') marker",
      )
    ).rows[0].marker;
    if (exists) {
      const current = (
        await client.query(
          "SELECT digest FROM servinexa_document_metadata WHERE singleton=true",
        )
      ).rows;
      if (current.length !== 1 || current[0].digest !== digest())
        throw new Error("Private document schema mismatch");
    } else {
      await client.query(source());
      await client.query(
        "CREATE TABLE servinexa_document_metadata(singleton boolean PRIMARY KEY CHECK(singleton),digest text NOT NULL)",
      );
      await client.query(
        "INSERT INTO servinexa_document_metadata VALUES(true,$1)",
        [digest()],
      );
      await client.query(`CREATE TRIGGER servinexa_document_metadata_immutable BEFORE UPDATE OR DELETE ON servinexa_document_metadata
        FOR EACH ROW EXECUTE FUNCTION studio_immutable_record()`);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
