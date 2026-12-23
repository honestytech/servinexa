import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool } from "pg";
import { advisoryLockId } from "./postgres-journal.js";
import { verifyPaymentSchema } from "./payment-schema.js";
import type { PaymentRecord } from "../application/payment-service.js";
import { PaymentProtection } from "./payment-protection.js";
import { paymentBusinessIdentity } from "./payment-business-identity.js";

const migration = () =>
  readFileSync(
    new URL(
      "../../migrations/payments/0003_owner_receipts.sql",
      import.meta.url,
    ),
    "utf8",
  );
const digest = () => createHash("sha256").update(migration()).digest("hex");
const identityMigration = () =>
  readFileSync(
    new URL(
      "../../migrations/payments/0004_business_identities.sql",
      import.meta.url,
    ),
    "utf8",
  );
const identityDigest = () =>
  createHash("sha256").update(identityMigration()).digest("hex");
const keyDigest = (key: Uint8Array) =>
  createHash("sha256")
    .update("servinexa.payments.receipts.v1\0")
    .update(key)
    .digest("hex");

async function verifyReceiptBase(pool: Pick<Pool, "query">, key: Uint8Array) {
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

export async function verifyPaymentReceiptSchema(
  pool: Pick<Pool, "query">,
  key: Uint8Array,
) {
  await verifyReceiptBase(pool, key);
  const { rows } = await pool.query(
    "SELECT digest FROM servinexa_payment_identity_metadata WHERE singleton=true",
  );
  if (rows.length !== 1 || rows[0].digest !== identityDigest())
    throw new Error("Approved payment business identity schema required");
  await pool.query(
    "SELECT tenant_id,application_id,identity_hash,payment_id FROM servinexa_payment_business_identities LIMIT 0",
  );
}

export async function verifyOptionalPaymentReceiptSchema(
  pool: Pick<Pool, "query">,
  key: Uint8Array,
  required: boolean,
) {
  if (!required) {
    const { rows } = await pool.query(
      `SELECT to_regclass('servinexa_payment_receipts_metadata') IS NOT NULL
      OR to_regclass('servinexa_payment_identity_metadata') IS NOT NULL
      OR to_regclass('servinexa_payment_business_identities') IS NOT NULL AS installed`,
    );
    if (!rows[0].installed) return;
  }
  await verifyPaymentReceiptSchema(pool, key);
}

async function backfillBusinessIdentities(
  pool: Pick<Pool, "query">,
  key: Uint8Array,
) {
  const protection = new PaymentProtection(key);
  let cursor = ["", "", ""];
  for (;;) {
    const { rows } = await pool.query<{
      tenant_id: string;
      application_id: string;
      connection_id: string;
      id: string;
      request_id: string;
      state: string;
      business_hash: string;
      payload: Buffer;
    }>(
      `SELECT tenant_id,application_id,connection_id,id,request_id,state,business_hash,payload
      FROM servinexa_payments WHERE (tenant_id,application_id,id)>($1,$2,$3)
      ORDER BY tenant_id,application_id,id LIMIT 100`,
      cursor,
    );
    if (!rows.length) return;
    for (const row of rows) {
      const record = protection.open<PaymentRecord>(
        [
          "payments.v1",
          row.tenant_id,
          row.application_id,
          row.connection_id,
          row.id,
        ],
        row.payload,
      );
      if (
        record.view.id !== row.id ||
        record.view.connection_id !== row.connection_id ||
        record.view.state !== row.state ||
        record.input.request_id !== row.request_id ||
        record.view.business_reference !== record.input.business_reference
      )
        throw new Error("Valid original payment record required");
      // Retried attempts have moved hashes; their replacement owns the current slot.
      if (
        row.business_hash !==
        protection.hash([
          "business",
          row.tenant_id,
          row.application_id,
          record.input.business_reference,
        ])
      )
        continue;
      const identity = paymentBusinessIdentity(
        protection,
        row.tenant_id,
        row.application_id,
        record.input.business_reference,
      );
      if (!identity) continue;
      const inserted = await pool.query(
        `INSERT INTO servinexa_payment_business_identities VALUES($1,$2,$3,$4)
        ON CONFLICT(tenant_id,application_id,identity_hash) DO NOTHING RETURNING payment_id`,
        [row.tenant_id, row.application_id, identity, row.id],
      );
      if (!inserted.rowCount)
        throw new Error(
          "Conflicting legacy charge identities require reconciliation",
        );
    }
    const last = rows.at(-1)!;
    cursor = [last.tenant_id, last.application_id, last.id];
  }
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
    await verifyReceiptBase(client, key);
    if (
      !(
        await client.query(
          "SELECT to_regclass('servinexa_payment_identity_metadata') marker",
        )
      ).rows[0].marker
    ) {
      await client.query(
        "LOCK TABLE servinexa_payments IN ACCESS EXCLUSIVE MODE",
      );
      await client.query(identityMigration());
      await backfillBusinessIdentities(client, key);
      await client.query(
        "INSERT INTO servinexa_payment_identity_metadata VALUES(true,$1)",
        [identityDigest()],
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
