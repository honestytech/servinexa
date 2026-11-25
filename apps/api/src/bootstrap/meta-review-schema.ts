import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool, PoolClient } from "pg";

const source = () =>
  readFileSync(
    new URL(
      "../../migrations/meta-review/0001_reviewer_grants.sql",
      import.meta.url,
    ),
    "utf8",
  );
const digest = () => createHash("sha256").update(source()).digest("hex");
export async function requireMetaReviewDatabase(client: PoolClient) {
  const row = (
    await client.query(
      "SELECT current_database() AS database,current_user AS role",
    )
  ).rows[0];
  if (row.database !== "servinexa_demo" || row.role !== "servinexa_demo")
    throw new Error("Dedicated Servinexa database and role required");
}
export async function verifyMetaReviewSchema(pool: Pool) {
  const marker = await pool.query(
    "SELECT schema_version,digest FROM servinexa_meta_review_throttle WHERE key='!schema'",
  );
  if (
    marker.rows.length !== 1 ||
    marker.rows[0].schema_version !== 1 ||
    marker.rows[0].digest !== digest()
  )
    throw new Error("Explicit Meta review schema provisioning required");
  await pool.query(
    "SELECT id,workspace_scope,label,descriptor,username,salt,password_hash,valid_until,disabled FROM servinexa_meta_review_account LIMIT 0",
  );
  await pool.query(
    "SELECT token_hash,account_id,created_at,expires_at FROM servinexa_meta_review_session LIMIT 0",
  );
  const trigger =
    await pool.query(`SELECT 1 FROM pg_trigger WHERE tgrelid='servinexa_meta_review_throttle'::regclass
    AND tgname='servinexa_meta_review_metadata_immutable' AND tgenabled='O' AND NOT tgisinternal
    AND tgfoid='studio_immutable_record()'::regprocedure`);
  if (trigger.rows.length !== 1)
    throw new Error("Meta review immutable metadata required");
  const tables = {
    servinexa_meta_review_account: [
      ["id", "uuid", true],
      ["workspace_scope", "uuid", true],
      ["label", "text", true],
      ["descriptor", "jsonb", true],
      ["username", "text", true],
      ["salt", "text", true],
      ["password_hash", "text", true],
      ["valid_until", "double precision", true],
      ["disabled", "boolean", true],
    ],
    servinexa_meta_review_session: [
      ["token_hash", "text", true],
      ["account_id", "uuid", true],
      ["created_at", "double precision", true],
      ["expires_at", "double precision", true],
    ],
    servinexa_meta_review_throttle: [
      ["key", "text", true],
      ["failures", "integer", true],
      ["next_allowed", "double precision", true],
      ["touched_at", "double precision", true],
      ["schema_version", "integer", false],
      ["digest", "text", false],
    ],
  };
  for (const [table, expected] of Object.entries(tables)) {
    const actual = await pool.query(
      `SELECT attname,format_type(atttypid,atttypmod) AS type,attnotnull
      FROM pg_attribute WHERE attrelid=$1::regclass AND attnum>0 AND NOT attisdropped ORDER BY attnum`,
      [table],
    );
    if (
      JSON.stringify(
        actual.rows.map((row) => [row.attname, row.type, row.attnotnull]),
      ) !== JSON.stringify(expected)
    )
      throw new Error("Meta review schema shape mismatch");
  }
  const index =
    await pool.query(`SELECT indisunique,pg_get_expr(indpred,indrelid) AS predicate
    FROM pg_index WHERE indexrelid=to_regclass('servinexa_meta_review_one_active_account')
    AND indrelid='servinexa_meta_review_account'::regclass`);
  if (
    index.rows.length !== 1 ||
    !index.rows[0].indisunique ||
    String(index.rows[0].predicate).replace(/[()\s]/g, "") !== "NOTdisabled"
  )
    throw new Error("Meta review single active grant index required");
}
export async function provisionMetaReviewSchema(pool: Pool) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout='3s'");
    await client.query("SELECT pg_advisory_xact_lock(770632)");
    await requireMetaReviewDatabase(client);
    const marker = (
      await client.query(
        "SELECT to_regclass('servinexa_meta_review_throttle') marker",
      )
    ).rows[0].marker;
    if (!marker) {
      await client.query(source());
      await client.query(
        "INSERT INTO servinexa_meta_review_throttle(key,schema_version,digest) VALUES('!schema',1,$1)",
        [digest()],
      );
    } else {
      const existing = await client.query(
        "SELECT schema_version,digest FROM servinexa_meta_review_throttle WHERE key='!schema'",
      );
      if (
        existing.rows.length !== 1 ||
        existing.rows[0].schema_version !== 1 ||
        existing.rows[0].digest !== digest()
      )
        throw new Error("Meta review schema mismatch");
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  await verifyMetaReviewSchema(pool);
}
