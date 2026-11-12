import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool } from "pg";
const source = () =>
  readFileSync(
    new URL(
      "../../migrations/hybrid-web-chat/0001_broker_sessions.sql",
      import.meta.url,
    ),
    "utf8",
  );
const digest = () => createHash("sha256").update(source()).digest("hex");
const lifecycleSource = () =>
  readFileSync(
    new URL(
      "../../migrations/hybrid-web-chat/0002_local_lifecycle.sql",
      import.meta.url,
    ),
    "utf8",
  );
const lifecycleDigest = () =>
  createHash("sha256").update(lifecycleSource()).digest("hex");
const evidenceSource = () =>
  readFileSync(
    new URL(
      "../../migrations/hybrid-web-chat/0003_evidence_retention.sql",
      import.meta.url,
    ),
    "utf8",
  );
const evidenceDigest = () =>
  createHash("sha256").update(evidenceSource()).digest("hex");
export async function verifyHybridWebChatSchema(pool: Pool) {
  const marker = await pool.query(
    "SELECT digest FROM servinexa_hybrid_web_chat_metadata WHERE singleton=true",
  );
  if (marker.rows.length !== 1 || marker.rows[0].digest !== digest())
    throw new Error("Explicit hybrid WebChat schema provisioning required");
  if (
    !(
      await pool.query(
        "SELECT to_regclass('servinexa_hybrid_web_chat_sessions') AS sessions",
      )
    ).rows[0].sessions
  )
    throw new Error("Explicit hybrid WebChat session table required");
  const lifecycle = await pool.query(
    "SELECT digest FROM servinexa_hybrid_web_chat_lifecycle_metadata WHERE singleton=true",
  );
  if (
    lifecycle.rows.length !== 1 ||
    lifecycle.rows[0].digest !== lifecycleDigest()
  )
    throw new Error("Explicit local hybrid lifecycle provisioning required");
  const evidence = await pool.query(
    "SELECT digest FROM servinexa_hybrid_web_chat_evidence_metadata WHERE singleton=true",
  );
  if (
    evidence.rows.length !== 1 ||
    evidence.rows[0].digest !== evidenceDigest()
  )
    throw new Error("Explicit hybrid evidence retention provisioning required");
}
export async function provisionHybridWebChatSchema(pool: Pool) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(770634)");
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
        "SELECT to_regclass('servinexa_hybrid_web_chat_metadata') AS marker",
      )
    ).rows[0].marker;
    if (marker) {
      const current = await client.query(
        "SELECT digest FROM servinexa_hybrid_web_chat_metadata WHERE singleton=true",
      );
      if (current.rows.length !== 1 || current.rows[0].digest !== digest())
        throw new Error("Hybrid WebChat schema mismatch");
    } else {
      await client.query(source());
      await client.query(
        "CREATE TABLE servinexa_hybrid_web_chat_metadata(singleton boolean PRIMARY KEY CHECK(singleton),digest text NOT NULL)",
      );
      await client.query(
        "INSERT INTO servinexa_hybrid_web_chat_metadata VALUES(true,$1)",
        [digest()],
      );
      await client.query(
        "CREATE TRIGGER servinexa_hybrid_web_chat_metadata_immutable BEFORE UPDATE OR DELETE ON servinexa_hybrid_web_chat_metadata FOR EACH ROW EXECUTE FUNCTION studio_immutable_record()",
      );
    }
    const lifecycle = (
      await client.query(
        "SELECT to_regclass('servinexa_hybrid_web_chat_lifecycle_metadata') AS marker",
      )
    ).rows[0].marker;
    if (!lifecycle) {
      await client.query(lifecycleSource());
      await client.query(
        "CREATE TABLE servinexa_hybrid_web_chat_lifecycle_metadata(singleton boolean PRIMARY KEY CHECK(singleton),digest text NOT NULL)",
      );
      await client.query(
        "INSERT INTO servinexa_hybrid_web_chat_lifecycle_metadata VALUES(true,$1)",
        [lifecycleDigest()],
      );
      await client.query(
        "CREATE TRIGGER servinexa_hybrid_web_chat_lifecycle_metadata_immutable BEFORE UPDATE OR DELETE ON servinexa_hybrid_web_chat_lifecycle_metadata FOR EACH ROW EXECUTE FUNCTION studio_immutable_record()",
      );
    } else {
      const current = await client.query(
        "SELECT digest FROM servinexa_hybrid_web_chat_lifecycle_metadata WHERE singleton=true",
      );
      if (
        current.rows.length !== 1 ||
        current.rows[0].digest !== lifecycleDigest()
      )
        throw new Error("Hybrid lifecycle schema mismatch");
    }
    const evidence = (
      await client.query(
        "SELECT to_regclass('servinexa_hybrid_web_chat_evidence_metadata') AS marker",
      )
    ).rows[0].marker;
    if (!evidence) {
      await client.query(evidenceSource());
      await client.query(
        "CREATE TABLE servinexa_hybrid_web_chat_evidence_metadata(singleton boolean PRIMARY KEY CHECK(singleton),digest text NOT NULL)",
      );
      await client.query(
        "INSERT INTO servinexa_hybrid_web_chat_evidence_metadata VALUES(true,$1)",
        [evidenceDigest()],
      );
      await client.query(
        "CREATE TRIGGER servinexa_hybrid_web_chat_evidence_metadata_immutable BEFORE UPDATE OR DELETE ON servinexa_hybrid_web_chat_evidence_metadata FOR EACH ROW EXECUTE FUNCTION studio_immutable_record()",
      );
    } else {
      const current = await client.query(
        "SELECT digest FROM servinexa_hybrid_web_chat_evidence_metadata WHERE singleton=true",
      );
      if (
        current.rows.length !== 1 ||
        current.rows[0].digest !== evidenceDigest()
      )
        throw new Error("Hybrid evidence retention schema mismatch");
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
