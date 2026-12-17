import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool } from "pg";
import { ControlRejected } from "../application/control-policy.js";
import { advisoryLockId } from "./postgres-journal.js";

const migration = () =>
  readFileSync(
    new URL("../../migrations/payments/0001_payments.sql", import.meta.url),
    "utf8",
  );
const digests = (key: Uint8Array) => ({
  schema: createHash("sha256").update(migration()).digest("hex"),
  key: createHash("sha256")
    .update("servinexa.payments.v1\0")
    .update(key)
    .digest("hex"),
});
const automationMigration = () =>
  readFileSync(
    new URL(
      "../../migrations/payments/0002_automatic_verification.sql",
      import.meta.url,
    ),
    "utf8",
  );
const automationDigest = () =>
  createHash("sha256").update(automationMigration()).digest("hex");
async function verifyBase(pool: Pick<Pool, "query">, key: Uint8Array) {
  const expected = digests(key),
    rows = (
      await pool.query(
        "SELECT digest,key_digest FROM servinexa_payments_metadata WHERE singleton=true",
      )
    ).rows;
  if (
    rows.length !== 1 ||
    rows[0].digest !== expected.schema ||
    rows[0].key_digest !== expected.key
  )
    throw new ControlRejected(503, "PAYMENT_SCHEMA_NOT_APPROVED");
}
export async function verifyPaymentSchema(
  pool: Pick<Pool, "query">,
  key: Uint8Array,
) {
  await verifyBase(pool, key);
  const marker = await pool.query(
    "SELECT digest FROM servinexa_payment_automation_metadata WHERE singleton=true",
  );
  if (marker.rows.length !== 1 || marker.rows[0].digest !== automationDigest())
    throw new ControlRejected(503, "PAYMENT_SCHEMA_NOT_APPROVED");
  await pool.query(`SELECT p.payload,p.request_id,p.request_digest,p.business_hash,p.binding,p.provider_namespace,
    p.provider_id_hash,p.state,p.created_at,p.callback_received,p.check_count,p.check_claim,p.check_until,p.auto_check_at,p.callback_generation,
    p.auto_observed_generation,p.auto_poll_count,p.auto_failures
    FROM servinexa_payments p LIMIT 0`);
  await pool.query(
    "SELECT payment_id,request_digest,state FROM servinexa_payment_checks LIMIT 0",
  );
  await pool.query(
    "SELECT minute,minute_count,day,day_count,payment_count FROM servinexa_payment_budgets LIMIT 0",
  );
  await pool.query(
    "SELECT minute,minute_count,day,day_count,payment_count FROM servinexa_payment_auto_budgets LIMIT 0",
  );
  await pool.query(
    "SELECT binding,id_hash,payload,received_at,next_attempt_at,lease,lease_until,attempts,completed_at,failed,generation FROM servinexa_payment_callback_jobs LIMIT 0",
  );
  await pool.query(
    "SELECT binding,minute,minute_count,day,day_count FROM servinexa_payment_callback_budgets LIMIT 0",
  );
}
export async function provisionPaymentSchema(
  pool: Pool,
  key: Uint8Array,
  approval: string,
) {
  if (approval !== "payments-additive-uat-v2" || key.length !== 32)
    throw new Error("Explicit additive UAT payments schema approval required");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "SET LOCAL lock_timeout='8s'; SET LOCAL statement_timeout='30s'",
    );
    await client.query("SELECT pg_advisory_xact_lock($1)", [
      advisoryLockId("servinexa.payments.schema.v1").toString(),
    ]);
    if (
      !(
        await client.query(
          "SELECT to_regclass('servinexa_payments_metadata') marker",
        )
      ).rows[0].marker
    ) {
      await client.query(migration());
      const expected = digests(key);
      await client.query(
        "INSERT INTO servinexa_payments_metadata VALUES(true,$1,$2)",
        [expected.schema, expected.key],
      );
    }
    await verifyBase(client, key);
    if (
      !(
        await client.query(
          "SELECT to_regclass('servinexa_payment_automation_metadata') marker",
        )
      ).rows[0].marker
    ) {
      await client.query(automationMigration());
      await client.query(
        "INSERT INTO servinexa_payment_automation_metadata VALUES(true,$1)",
        [automationDigest()],
      );
    }
    await verifyPaymentSchema(client, key);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
