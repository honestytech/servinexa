import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool } from "pg";
import { advisoryLockId } from "./postgres-journal.js";
import { verifyPaymentSchema } from "./payment-schema.js";

const migration = () =>
  readFileSync(
    new URL(
      "../../migrations/payments/0003_owner_receipts.sql",
      import.meta.url,
    ),
    "utf8",
  );
const digest = () => createHash("sha256").update(migration()).digest("hex");
const keyDigest = (key: Uint8Array) =>
  createHash("sha256")
    .update("servinexa.payments.receipts.v1\0")
    .update(key)
    .digest("hex");

export async function verifyPaymentReceiptSchema(
  pool: Pick<Pool, "query">,
  key: Uint8Array,
) {
  const { rows } = await pool.query(
    "SELECT digest,key_digest FROM servinexa_payment_receipts_metadata WHERE singleton=true",
  );
  if (
    rows.length !== 1 ||
    rows[0].digest !== digest() ||
    rows[0].key_digest !== keyDigest(key)
  )
    throw new Error(
      "Approved payment receipt schema and original key required",
    );
  await pool.query(`SELECT event_id,tenant_id,application_id,connection_id,payment_id,
    payment_state,authority,destination,payload,state,next_attempt_at,lease,lease_until,
    attempts,delivered_at FROM servinexa_payment_receipts LIMIT 0`);
}

export async function provisionPaymentReceiptSchema(
  pool: Pool,
  key: Uint8Array,
  approval: string,
) {
  if (approval !== "payments-receipts-additive-uat-v1" || key.length !== 32)
    throw new Error("Explicit additive UAT receipt schema approval required");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "SET LOCAL lock_timeout='8s'; SET LOCAL statement_timeout='30s'",
    );
    await client.query("SELECT pg_advisory_xact_lock($1)", [
      advisoryLockId("servinexa.payments.receipts.schema.v1").toString(),
    ]);
    await verifyPaymentSchema(client, key);
    if (
      !(
        await client.query(
          "SELECT to_regclass('servinexa_payment_receipts_metadata') marker",
        )
      ).rows[0].marker
    ) {
      await client.query(migration());
      await client.query(
        "INSERT INTO servinexa_payment_receipts_metadata VALUES(true,$1,$2)",
        [digest(), keyDigest(key)],
      );
    }
    await verifyPaymentReceiptSchema(client, key);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
