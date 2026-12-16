import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool, PoolClient } from "pg";
import type { MetaOnboardingAssets } from "@servinexa/contracts";
import {
  onboardingFail,
  type MetaOnboardingBinding,
  type MetaOnboardingRecord,
  type MetaOnboardingRepository,
  type MetaOnboardingCryptography,
  type MetaOnboardingCommitAuthorization,
} from "../application/meta-onboarding.js";
import { MetaProtection } from "./meta-graph.js";
import { ControlRejected } from "../application/control-policy.js";

function permanentCommitFailure(error: unknown): ControlRejected | undefined {
  if (
    error instanceof ControlRejected &&
    [
      "META_ACCOUNT_OWNERSHIP_CONFLICT",
      "META_ROUTE_OWNERSHIP_CONFLICT",
      "META_STATIC_ACCOUNT_MIGRATION_REQUIRED",
      "META_STATIC_ROUTE_RESERVED",
      "META_ONBOARDING_REONBOARDING_REQUIRES_REVIEW",
      "PROVIDER_CONNECTION_LIMIT",
    ].includes(error.code)
  )
    return error;
  if ((error as { code?: unknown } | null)?.code === "23505")
    return new ControlRejected(409, "META_ONBOARDING_CONNECTION_CONFLICT");
  return undefined;
}

export const metaOnboardingCryptography: MetaOnboardingCryptography = {
  randomId: () => randomBytes(16).toString("hex"),
  newState: () => randomBytes(32).toString("base64url"),
  stateDigest: (state) => createHash("sha256").update(state).digest("hex"),
};

export interface VerifiedMetaOnboardingCommit {
  binding: MetaOnboardingBinding;
  sessionId: string;
  assets: MetaOnboardingAssets;
  encryptedCredential: string;
  credentialScope: string;
  committedAt: number;
  proof: {
    tokenAppMatches: true;
    tokenType: "SYSTEM_USER";
    managementAndMessagingTargetMatch: true;
    phoneBelongsToWaba: true;
    webhookSubscriptionConfirmed: true;
  };
}
export interface MetaOnboardingConnectionWriter {
  /** SQL only, same transaction. Fence ownership and store credential + receive-only route.
   * Never infer provider_approved, workspace verification or execution permission. */
  commitVerified(
    client: PoolClient,
    input: VerifiedMetaOnboardingCommit,
  ): Promise<void>;
}
const migration = () =>
  readFileSync(
    new URL(
      "../../migrations/meta-onboarding/0001_customer_embedded_signup.sql",
      import.meta.url,
    ),
    "utf8",
  );
const retentionMigration = () =>
  readFileSync(
    new URL(
      "../../migrations/meta-onboarding/0002_credential_retention.sql",
      import.meta.url,
    ),
    "utf8",
  );
const retentionDigest = () =>
  createHash("sha256").update(retentionMigration()).digest("hex");
const digests = (key: Uint8Array) => ({
  schema: createHash("sha256").update(migration()).digest("hex"),
  key: createHash("sha256")
    .update("meta.onboarding.v1\0")
    .update(key)
    .digest("hex"),
});
async function verifyBaseSchema(
  pool: Pick<Pool, "query">,
  key: Uint8Array,
) {
  const expected = digests(key);
  const result = await pool.query(
    "SELECT digest,key_digest FROM servinexa_meta_onboarding_metadata WHERE singleton=true",
  );
  if (
    result.rows.length !== 1 ||
    result.rows[0].digest !== expected.schema ||
    result.rows[0].key_digest !== expected.key
  )
    onboardingFail(503, "META_ONBOARDING_SCHEMA_NOT_APPROVED");
  await pool.query(
    "SELECT id,tenant_id,application_id,actor_id,configuration_digest,state_digest,code_digest,idempotency_key,phase,created_at,expires_at,assets,encrypted_credential FROM servinexa_meta_onboarding LIMIT 0",
  );
}
async function verifyRetentionSchema(pool: Pick<Pool, "query">) {
  const result = await pool.query(
    "SELECT digest FROM servinexa_meta_onboarding_retention_metadata WHERE singleton=true",
  );
  if (result.rows.length !== 1 || result.rows[0].digest !== retentionDigest())
    onboardingFail(503, "META_ONBOARDING_SCHEMA_NOT_APPROVED");
}
export async function verifyMetaOnboardingSchema(
  pool: Pick<Pool, "query">,
  key: Uint8Array,
) {
  await verifyBaseSchema(pool, key);
  await verifyRetentionSchema(pool);
}
export async function provisionMetaOnboardingSchema(
  pool: Pool,
  key: Uint8Array,
  approval: string,
) {
  if (key.length !== 32 || approval !== "meta-onboarding-additive-v2")
    throw new Error(
      "Explicit additive Meta onboarding schema approval required",
    );
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='30s'",
    );
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended('meta.onboarding.schema',770621))",
    );
    const marker = (
      await client.query(
        "SELECT to_regclass('servinexa_meta_onboarding_metadata') marker",
      )
    ).rows[0].marker;
    if (marker) await verifyBaseSchema(client, key);
    else {
      await client.query(migration());
      const expected = digests(key);
      await client.query(
        "INSERT INTO servinexa_meta_onboarding_metadata VALUES(true,$1,$2)",
        [expected.schema, expected.key],
      );
    }
    const retention = (
      await client.query(
        "SELECT to_regclass('servinexa_meta_onboarding_retention_metadata') marker",
      )
    ).rows[0].marker;
    if (retention) await verifyRetentionSchema(client);
    else {
      await client.query(retentionMigration());
      await client.query(
        "INSERT INTO servinexa_meta_onboarding_retention_metadata VALUES(true,$1)",
        [retentionDigest()],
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
const where =
  "tenant_id=$1 AND application_id=$2 AND actor_id=$3 AND configuration_digest=$4 AND id=$5";
const values = (binding: MetaOnboardingBinding, id: string) => [
  binding.tenantId,
  binding.applicationId,
  binding.actorId,
  binding.configurationDigest,
  id,
];
export const metaOnboardingCredentialScope = (
  binding: MetaOnboardingBinding,
  id: string,
) =>
  JSON.stringify([
    "meta.onboarding.credential.v1",
    binding.tenantId,
    binding.applicationId,
    binding.actorId,
    binding.configurationDigest,
    id,
  ]);

export class PostgresMetaOnboardingRepository implements MetaOnboardingRepository {
  private readonly protection: MetaProtection;
  constructor(
    private readonly pool: Pool,
    key: Uint8Array,
    private readonly writer: MetaOnboardingConnectionWriter,
  ) {
    if (key.length !== 32) throw new Error("Durable onboarding key required");
    this.protection = new MetaProtection(key);
  }
  private async query(text: string, parameters: unknown[]) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='5s'",
      );
      const result = await client.query(text, parameters);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  async create(record: MetaOnboardingRecord) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='5s'",
      );
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1,770621))",
        [
          JSON.stringify([
            "meta.onboarding.start",
            record.binding.tenantId,
            record.binding.applicationId,
          ]),
        ],
      );
      const recent = await client.query(
        "SELECT id FROM servinexa_meta_onboarding WHERE tenant_id=$1 AND application_id=$2 AND created_at >= $3 ORDER BY created_at DESC LIMIT 20",
        [
          record.binding.tenantId,
          record.binding.applicationId,
          record.createdAt - 3600,
        ],
      );
      if (recent.rows.length >= 20)
        onboardingFail(429, "META_ONBOARDING_START_LIMIT");
      await client
        .query(
          `INSERT INTO servinexa_meta_onboarding
        (tenant_id,application_id,actor_id,configuration_digest,id,state_digest,idempotency_key,phase,created_at,expires_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,'pending',$8,$9) ON CONFLICT DO NOTHING`,
          [
            ...values(record.binding, record.id),
            record.stateDigest,
            record.idempotencyKey,
            record.createdAt,
            record.expiresAt,
          ],
        )
        .then((result) => {
          if (result.rowCount !== 1)
            onboardingFail(409, "META_ONBOARDING_IDEMPOTENCY_CONFLICT");
        });
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  async get(
    binding: MetaOnboardingBinding,
    id: string,
  ): Promise<MetaOnboardingRecord | undefined> {
    const row = (
      await this.query(
        `SELECT id,state_digest,idempotency_key,phase,created_at,expires_at,assets
      FROM servinexa_meta_onboarding WHERE ${where}`,
        values(binding, id),
      )
    ).rows[0];
    if (!row) return undefined;
    return {
      id: row.id,
      binding,
      stateDigest: row.state_digest,
      idempotencyKey: row.idempotency_key,
      phase: row.phase,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      ...(row.assets ? { assets: row.assets } : {}),
    };
  }
  async claim(
    binding: MetaOnboardingBinding,
    id: string,
    stateDigest: string,
    codeDigest: string,
    now: number,
  ) {
    try {
      return (
        (
          await this.query(
            `UPDATE servinexa_meta_onboarding SET phase='exchange_claimed',code_digest=$7
        WHERE ${where} AND state_digest=$6 AND phase='pending' AND expires_at>$8`,
            [...values(binding, id), stateDigest, codeDigest, now],
          )
        ).rowCount === 1
      );
    } catch (error) {
      if ((error as { code?: string }).code === "23505") return false;
      throw error;
    }
  }
  async prepareSubscription(
    binding: MetaOnboardingBinding,
    id: string,
    assets: MetaOnboardingAssets,
    token: string,
  ) {
    const assigned = await this.query(
      `SELECT connection_id FROM servinexa_meta_webhook_routes
       WHERE app_id=$1 AND phone_number_id=$2`,
      [assets.metaAppId, assets.phoneNumberId],
    );
    if (assigned.rows.length)
      onboardingFail(409, "META_ONBOARDING_REONBOARDING_REQUIRES_REVIEW");
    const encrypted = this.protection.seal(
      metaOnboardingCredentialScope(binding, id),
      { token, assets },
    );
    const result = await this.query(
      // Share the application fence with offboarding so a late exchange cannot restore a swept token.
      `WITH active_application AS MATERIALIZED (
        SELECT id FROM studio_applications
        WHERE tenant_id=$1 AND id=$2
          AND document::jsonb->>'id'=$2
          AND document::jsonb->>'tenant_id'=$1
          AND document::jsonb->>'status'='active'
          AND COALESCE(document::jsonb->>'environment','production')='production'
          AND COALESCE(document::jsonb->'offboarding','null'::jsonb)='null'::jsonb
        FOR SHARE
      )
      UPDATE servinexa_meta_onboarding
      SET phase='subscription_claimed',assets=$6,encrypted_credential=$7
      WHERE ${where} AND phase='exchange_claimed'
        AND EXISTS(SELECT 1 FROM active_application)`,
      [...values(binding, id), JSON.stringify(assets), encrypted],
    );
    if (result.rowCount !== 1)
      onboardingFail(409, "META_ONBOARDING_STATE_CONSUMED");
  }
  async subscribed(binding: MetaOnboardingBinding, id: string) {
    const result = await this.query(
      `UPDATE servinexa_meta_onboarding SET phase='ready_to_commit'
      WHERE ${where} AND phase='subscription_claimed'`,
      values(binding, id),
    );
    if (result.rowCount !== 1)
      onboardingFail(409, "META_ONBOARDING_STATE_CONSUMED");
  }
  async uncertain(binding: MetaOnboardingBinding, id: string) {
    await this.query(
      `UPDATE servinexa_meta_onboarding SET phase='recovery_required'
      WHERE ${where} AND phase IN ('exchange_claimed','subscription_claimed')`,
      values(binding, id),
    );
  }
  async cancel(binding: MetaOnboardingBinding, id: string) {
    return (
      (
        await this.query(
          `UPDATE servinexa_meta_onboarding SET phase='cancelled'
      WHERE ${where} AND phase IN ('pending','cancelled')`,
          values(binding, id),
        )
      ).rowCount === 1
    );
  }
  async commit(
    binding: MetaOnboardingBinding,
    id: string,
    now: number,
    authorize: MetaOnboardingCommitAuthorization,
  ) {
    const client = await this.pool.connect();
    let terminal: ControlRejected | undefined;
    try {
      await client.query("BEGIN");
      await client.query(
        "SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='5s'",
      );
      await authorize(client);
      const row = (
        await client.query(
          `SELECT phase,assets,encrypted_credential FROM servinexa_meta_onboarding
        WHERE ${where} FOR UPDATE`,
          values(binding, id),
        )
      ).rows[0];
      if (row?.phase === "connected") {
        await client.query("COMMIT");
        return;
      }
      if (
        row?.phase !== "ready_to_commit" ||
        !row.assets ||
        row.assets.expiresAt <= now
      )
        onboardingFail(409, "META_ONBOARDING_NOT_COMMITTABLE");
      const protectedCredential = this.protection.open<{
        token: string;
        assets: MetaOnboardingAssets;
      }>(metaOnboardingCredentialScope(binding, id), row.encrypted_credential);
      if (
        !protectedCredential.assets ||
        ![
          "metaAppId",
          "wabaId",
          "phoneNumberId",
          "graphVersion",
          "expiresAt",
        ].every(
          (field) =>
            protectedCredential.assets[field as keyof MetaOnboardingAssets] ===
            row.assets[field],
        )
      )
        onboardingFail(409, "META_ONBOARDING_ASSET_PROOF_REJECTED");
      await client.query("SAVEPOINT meta_onboarding_writer");
      try {
        await this.writer.commitVerified(client, {
          binding,
          sessionId: id,
          assets: row.assets,
          encryptedCredential: row.encrypted_credential,
          credentialScope: metaOnboardingCredentialScope(binding, id),
          committedAt: now,
          proof: {
            tokenAppMatches: true,
            tokenType: "SYSTEM_USER",
            managementAndMessagingTargetMatch: true,
            phoneBelongsToWaba: true,
            webhookSubscriptionConfirmed: true,
          },
        });
      } catch (error) {
        terminal = permanentCommitFailure(error);
        if (!terminal) throw error;
        await client.query("ROLLBACK TO SAVEPOINT meta_onboarding_writer");
        await client.query(
          `UPDATE servinexa_meta_onboarding SET phase='recovery_required'
           WHERE ${where} AND phase='ready_to_commit'`,
          values(binding, id),
        );
      }
      if (!terminal) {
        await client.query(
          `UPDATE servinexa_meta_onboarding
           SET phase='connected',encrypted_credential=NULL WHERE ${where}`,
          values(binding, id),
        );
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      if (error instanceof ControlRejected) throw error;
      onboardingFail(409, "META_ONBOARDING_LOCAL_COMMIT_PENDING");
    } finally {
      client.release();
    }
    if (terminal) throw terminal;
  }
}
