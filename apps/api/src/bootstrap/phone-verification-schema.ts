import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool } from "pg";

const source = () =>
  readFileSync(
    new URL(
      "../../migrations/phone-verification/0001_twilio_verify.sql",
      import.meta.url,
    ),
    "utf8",
  );
const digests = (key: Uint8Array) => ({
  schema: createHash("sha256").update(source()).digest("hex"),
  key: createHash("sha256")
    .update("phone-verification.v1\0")
    .update(key)
    .digest("hex"),
});
export async function verifyPhoneVerificationSchema(
  pool: Pick<Pool, "query">,
  key: Uint8Array,
) {
  const expected = digests(key);
  const result = await pool.query(
    "SELECT digest,key_digest FROM servinexa_phone_verification_metadata WHERE singleton=true",
  );
  if (
    result.rows.length !== 1 ||
    result.rows[0].digest !== expected.schema ||
    result.rows[0].key_digest !== expected.key
  )
    throw new Error(
      "Explicit phone verification provisioning and original key required",
    );
}
export async function provisionPhoneVerificationSchema(
  pool: Pool,
  key: Uint8Array,
) {
  if (key.length !== 32)
    throw new Error("Durable phone verification key required");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout='3s'");
    await client.query("SELECT pg_advisory_xact_lock(770625)");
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
        "SELECT to_regclass('servinexa_phone_verification_metadata') marker",
      )
    ).rows[0].marker;
    if (marker) await verifyPhoneVerificationSchema(client, key);
    else {
      await client.query(source());
      await client.query(
        "CREATE TABLE servinexa_phone_verification_metadata(singleton boolean PRIMARY KEY CHECK(singleton),digest text NOT NULL,key_digest text NOT NULL)",
      );
      const expected = digests(key);
      await client.query(
        "INSERT INTO servinexa_phone_verification_metadata VALUES(true,$1,$2)",
        [expected.schema, expected.key],
      );
      await client.query(
        "CREATE TRIGGER servinexa_phone_verification_metadata_immutable BEFORE UPDATE OR DELETE ON servinexa_phone_verification_metadata FOR EACH ROW EXECUTE FUNCTION studio_immutable_record()",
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
