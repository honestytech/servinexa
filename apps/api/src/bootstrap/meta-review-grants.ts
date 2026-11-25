import { randomBytes, randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { metaReviewPasswordHash } from "../infrastructure/meta-review-auth.js";
import {
  requireMetaReviewDatabase,
  verifyMetaReviewSchema,
} from "./meta-review-schema.js";

export interface ReviewCredential {
  account_id: string;
  username: string;
  password: string;
  valid_until: string;
}
export async function provisionMetaReviewGrant(
  pool: Pool,
  issuedAt: string,
  persist: (credential: ReviewCredential) => Promise<void>,
  discard?: () => Promise<void>,
) {
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.000Z$/.test(issuedAt) ||
    !Number.isFinite(Date.parse(issuedAt)) ||
    new Date(issuedAt).toISOString() !== issuedAt
  )
    throw new Error("Explicit canonical UTC issuance clock required");
  await verifyMetaReviewSchema(pool);
  const username = "review_" + randomBytes(16).toString("hex");
  const password = randomBytes(32).toString("base64url");
  const salt = randomBytes(32).toString("hex");
  const passwordHash = (await metaReviewPasswordHash(password, salt)).toString(
    "hex",
  );
  const client = await pool.connect();
  let commitAttempted = false;
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout='3s'");
    await client.query("SELECT pg_advisory_xact_lock(770634)");
    await requireMetaReviewDatabase(client);
    const now = Number(
      (
        await client.query(
          "SELECT extract(epoch FROM clock_timestamp())::double precision AS now",
        )
      ).rows[0].now,
    );
    if (Math.abs(now - Date.parse(issuedAt) / 1000) > 300)
      throw new Error(
        "Issuance clock must match database clock within five minutes",
      );
    if (
      (
        await client.query(
          "SELECT 1 FROM servinexa_meta_review_account WHERE NOT disabled LIMIT 1",
        )
      ).rows.length
    )
      throw new Error("Existing grant cannot be overwritten; revoke first");
    const count = Number(
      (
        await client.query(
          "SELECT count(*) AS count FROM servinexa_meta_review_account",
        )
      ).rows[0].count,
    );
    if (count >= 128) throw new Error("Review grant capacity exceeded");
    const id = randomUUID(),
      scope = randomUUID(),
      until = now + 365 * 86400;
    await client.query(
      `INSERT INTO servinexa_meta_review_account
      (id,workspace_scope,label,descriptor,username,salt,password_hash,valid_until) VALUES
      ($1,$2,'Synthetic Meta review sandbox','{"synthetic":true,"read_only":true,"record":"review-sample-001"}',$3,$4,$5,$6)`,
      [id, scope, username, salt, passwordHash, until],
    );
    await persist({
      account_id: id,
      username,
      password,
      valid_until: new Date(until * 1000).toISOString(),
    });
    commitAttempted = true;
    await client.query("COMMIT");
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } finally {
      // ROLLBACK cannot disprove a committed write after a lost COMMIT response.
      if (!commitAttempted) await discard?.();
    }
    throw error;
  } finally {
    client.release();
  }
}
export async function revokeMetaReviewGrant(pool: Pool, id: string) {
  if (
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
      id,
    )
  )
    throw new Error("Review grant UUID required");
  await verifyMetaReviewSchema(pool);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL lock_timeout='3s'");
    await client.query("SELECT pg_advisory_xact_lock(770634)");
    await requireMetaReviewDatabase(client);
    const row = (
      await client.query(
        "SELECT id FROM servinexa_meta_review_account WHERE id=$1 FOR UPDATE",
        [id],
      )
    ).rows[0];
    if (!row) throw new Error("Review grant not found");
    await client.query(
      "UPDATE servinexa_meta_review_account SET disabled=true WHERE id=$1",
      [id],
    );
    await client.query(
      "DELETE FROM servinexa_meta_review_session WHERE account_id=$1",
      [id],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
