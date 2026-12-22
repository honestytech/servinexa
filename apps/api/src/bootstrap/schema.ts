import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool } from "pg";
import { provisionManagedConnectionReads } from "../infrastructure/managed-connection-read-schema.js";

function migrations() {
  return [
    "demo/0000_baseline.sql",
    "0001_control_plane.sql",
    "0002_canonical_ussd.sql",
    "0003_omnichannel.sql",
  ].map((name) =>
    readFileSync(new URL("../../migrations/" + name, import.meta.url), "utf8"),
  );
}
function digest(sources: string[]) {
  return createHash("sha256").update(JSON.stringify(sources)).digest("hex");
}
export async function verifyDeploymentSchema(
  pool: Pool,
  deployment: string,
  keyDigest: string,
) {
  const result = await pool.query(
    "SELECT deployment,schema_digest,key_digest FROM servinexa_demo_metadata WHERE singleton=true",
  );
  if (
    result.rows.length !== 1 ||
    result.rows[0].deployment !== deployment ||
    result.rows[0].schema_digest !== digest(migrations()) ||
    result.rows[0].key_digest !== keyDigest
  )
    throw new Error("Matching explicitly provisioned demo schema required");
}
export async function provisionDeploymentSchema(
  pool: Pool,
  deployment: string,
  keyDigest: string,
) {
  if (
    !/^servinexa-demo-[a-z0-9-]{1,32}$/.test(deployment) ||
    !/^[a-f0-9]{64}$/.test(keyDigest)
  )
    throw new Error("Dedicated demo deployment required");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(770607)");
    const target = (
      await client.query(
        "SELECT current_database() AS database,current_user AS role",
      )
    ).rows[0];
    if (
      target.database !== "servinexa_demo" ||
      target.role !== "servinexa_demo"
    )
      throw new Error("Isolated demo database and role required");
    const marker = (
      await client.query(
        "SELECT to_regclass('public.servinexa_demo_metadata') AS marker",
      )
    ).rows[0].marker;
    const sources = migrations();
    if (marker) {
      const existing = (
        await client.query(
          "SELECT deployment,schema_digest,key_digest FROM servinexa_demo_metadata WHERE singleton=true",
        )
      ).rows;
      if (
        existing.length !== 1 ||
        existing[0].deployment !== deployment ||
        existing[0].schema_digest !== digest(sources) ||
        existing[0].key_digest !== keyDigest
      )
        throw new Error("Demo ownership or schema mismatch");
    } else {
      const objects =
        await client.query(`SELECT count(*)::int AS count FROM pg_class c
        JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema')
        AND n.nspname NOT LIKE 'pg_toast%'`);
      if (objects.rows[0].count !== 0)
        throw new Error("Empty dedicated demo database required");
      for (const source of sources) await client.query(source);
      await client.query(`CREATE TABLE servinexa_demo_metadata (
        singleton boolean PRIMARY KEY CHECK(singleton), deployment text NOT NULL, schema_digest text NOT NULL, key_digest text NOT NULL)`);
      await client.query(
        "INSERT INTO servinexa_demo_metadata VALUES(true,$1,$2,$3)",
        [deployment, digest(sources), keyDigest],
      );
      await client.query(`CREATE TRIGGER servinexa_demo_metadata_immutable BEFORE UPDATE OR DELETE ON servinexa_demo_metadata
        FOR EACH ROW EXECUTE FUNCTION studio_immutable_record()`);
      await client.query(
        "INSERT INTO customers(id,name) VALUES('default','Synthetic demonstration workspace')",
      );
      await client.query(
        `INSERT INTO customer_onboarding(customer_id,profile,status,revision,updated_at)
        VALUES('default',$1,'draft',1,$2)`,
        [
          JSON.stringify({
            name: "Synthetic demonstration workspace",
            country: "",
          }),
          Date.now() / 1000,
        ],
      );
    }
    await provisionManagedConnectionReads(client);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
