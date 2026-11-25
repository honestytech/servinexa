import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { ControlRejected } from "../application/control-policy.js";

export const META_REVIEW_COOKIE = "__Host-servinexa-meta-review-session";
export const META_REVIEW_TOKEN = /^mr1_[a-f0-9]{64}$/;
export const metaReviewHash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export const metaReviewPasswordHash = (
  password: string,
  salt: string,
): Promise<Buffer> =>
  new Promise((resolve, reject) =>
    scrypt(
      password,
      Buffer.from(salt, "hex"),
      64,
      { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 },
      (error, hash) => (error ? reject(error) : resolve(hash)),
    ),
  );

export interface ReviewPrincipal {
  readonly accountId: string;
  readonly sessionHash: string;
}
export interface ReviewSandbox {
  label: string;
  descriptor: { synthetic: true; read_only: true; record: string };
}
const denied = () => new ControlRejected(401, "META_REVIEW_LOGIN_REQUIRED");
const limited = () => new ControlRejected(429, "META_REVIEW_LOGIN_LIMIT");
const dummySalt = "00".repeat(32),
  dummyHash = Buffer.alloc(64);
let hashing = 0;

export class MetaReviewAuth {
  constructor(private readonly pool: Pool) {}
  private async transaction<T>(work: (client: PoolClient) => Promise<T>) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL lock_timeout='2s'");
      await client.query("SET LOCAL statement_timeout='5s'");
      const result = await work(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  private async reserve(username: string) {
    return this.transaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(770633)");
      const now = Number(
        (
          await client.query(
            "SELECT extract(epoch FROM clock_timestamp())::double precision AS now",
          )
        ).rows[0].now,
      );
      await client.query(
        `DELETE FROM servinexa_meta_review_throttle WHERE key IN
        (SELECT key FROM servinexa_meta_review_throttle WHERE key NOT IN ('!schema','!global')
         AND touched_at<$1 ORDER BY touched_at,key LIMIT 100)`,
        [now - 3600],
      );
      const key = metaReviewHash(username);
      const rows = (
        await client.query(
          "SELECT key,failures,next_allowed FROM servinexa_meta_review_throttle WHERE key IN ('!global',$1)",
          [key],
        )
      ).rows;
      if (rows.some((row) => Number(row.next_allowed) > now)) throw limited();
      if (!rows.some((row) => row.key === key)) {
        const size = Number(
          (
            await client.query(
              "SELECT count(*) AS count FROM servinexa_meta_review_throttle",
            )
          ).rows[0].count,
        );
        if (size >= 1026) throw limited();
      }
      const failures = Math.min(
        16,
        Number(rows.find((row) => row.key === key)?.failures ?? 0) + 1,
      );
      await client.query(
        `INSERT INTO servinexa_meta_review_throttle(key,next_allowed,touched_at)
        VALUES('!global',$1,$2) ON CONFLICT(key) DO UPDATE SET next_allowed=$1,touched_at=$2`,
        [now + 0.25, now],
      );
      await client.query(
        `INSERT INTO servinexa_meta_review_throttle(key,failures,next_allowed,touched_at)
        VALUES($1,$2,$3,$4) ON CONFLICT(key) DO UPDATE SET failures=$2,next_allowed=$3,touched_at=$4`,
        [
          key,
          failures,
          now + (failures <= 3 ? 0.25 : Math.min(60, 2 ** (failures - 3))),
          now,
        ],
      );
    });
  }
  async login(input: unknown): Promise<string> {
    const body = input as Record<string, unknown> | null;
    if (
      !body ||
      Array.isArray(body) ||
      Object.keys(body).sort().join(",") !== "password,username" ||
      typeof body.username !== "string" ||
      !/^review_[a-f0-9]{32}$/.test(body.username) ||
      typeof body.password !== "string" ||
      body.password.length < 1 ||
      body.password.length > 256 ||
      !body.password.isWellFormed()
    )
      throw new ControlRejected(422, "META_REVIEW_INVALID_LOGIN");
    if (hashing >= 4) throw limited();
    hashing++;
    try {
      const candidate = (
        await this.pool.query(
          "SELECT id,salt,password_hash FROM servinexa_meta_review_account WHERE username=$1",
          [body.username],
        )
      ).rows[0];
      if (candidate) await this.reserve(body.username);
      const hash = await metaReviewPasswordHash(
        body.password,
        candidate?.salt ?? dummySalt,
      );
      const equal = timingSafeEqual(
        hash,
        candidate ? Buffer.from(candidate.password_hash, "hex") : dummyHash,
      );
      if (!candidate || !equal) throw denied();
      return this.transaction(async (client) => {
        const account = (
          await client.query(
            `SELECT id,valid_until FROM servinexa_meta_review_account WHERE id=$1
          AND NOT disabled AND valid_until>extract(epoch FROM clock_timestamp()) FOR UPDATE`,
            [candidate.id],
          )
        ).rows[0];
        if (!account) throw denied();
        const now = Number(
          (
            await client.query(
              "SELECT extract(epoch FROM clock_timestamp())::double precision AS now",
            )
          ).rows[0].now,
        );
        if (Number(account.valid_until) <= now) throw denied();
        await client.query(
          `DELETE FROM servinexa_meta_review_session WHERE token_hash IN
          (SELECT token_hash FROM servinexa_meta_review_session WHERE expires_at<=$1 ORDER BY expires_at,token_hash LIMIT 100 FOR UPDATE SKIP LOCKED)`,
          [now],
        );
        await client.query(
          `DELETE FROM servinexa_meta_review_session WHERE account_id=$1 AND token_hash NOT IN
          (SELECT token_hash FROM servinexa_meta_review_session WHERE account_id=$1 ORDER BY created_at DESC,token_hash DESC LIMIT 4)`,
          [account.id],
        );
        const token = "mr1_" + randomBytes(32).toString("hex");
        await client.query(
          "INSERT INTO servinexa_meta_review_session VALUES($1,$2,$3,$4)",
          [metaReviewHash(token), account.id, now, now + 3600],
        );
        await client.query(
          "UPDATE servinexa_meta_review_throttle SET failures=0 WHERE key=$1",
          [metaReviewHash(body.username as string)],
        );
        return token;
      });
    } finally {
      hashing--;
    }
  }
  async principal(token: string | undefined): Promise<ReviewPrincipal> {
    if (!token || !META_REVIEW_TOKEN.test(token)) throw denied();
    const sessionHash = metaReviewHash(token);
    const row = (
      await this.pool.query(
        "SELECT account_id FROM servinexa_meta_review_session WHERE token_hash=$1",
        [sessionHash],
      )
    ).rows[0];
    if (!row) throw denied();
    const principal = Object.freeze({
      accountId: String(row.account_id),
      sessionHash,
    });
    await this.validate(principal);
    return principal;
  }
  async guard(principal: ReviewPrincipal, client: PoolClient): Promise<string> {
    if (
      !/^[a-f0-9-]{36}$/.test(principal.accountId) ||
      !/^[a-f0-9]{64}$/.test(principal.sessionHash)
    )
      throw denied();
    // Lock account before session before the shared sender singleton, also on revoke.
    const account = (
      await client.query(
        `SELECT id FROM servinexa_meta_review_account
      WHERE id=$1 AND NOT disabled AND valid_until>extract(epoch FROM clock_timestamp()) FOR SHARE`,
        [principal.accountId],
      )
    ).rows[0];
    if (!account) throw denied();
    const session = (
      await client.query(
        `SELECT token_hash FROM servinexa_meta_review_session
      WHERE token_hash=$1 AND account_id=$2 AND expires_at>extract(epoch FROM clock_timestamp()) FOR SHARE`,
        [principal.sessionHash, principal.accountId],
      )
    ).rows[0];
    if (!session) throw denied();
    // Recheck time after waiting for locks, not a transaction-start timestamp.
    const valid = (
      await client.query(
        `SELECT 1 FROM servinexa_meta_review_account a JOIN servinexa_meta_review_session s ON s.account_id=a.id
      WHERE a.id=$1 AND s.token_hash=$2 AND NOT a.disabled AND
      least(a.valid_until,s.expires_at)>extract(epoch FROM clock_timestamp())`,
        [principal.accountId, principal.sessionHash],
      )
    ).rows[0];
    if (!valid) throw denied();
    return "meta-review:" + principal.accountId;
  }
  async validate(principal: ReviewPrincipal) {
    await this.transaction((client) => this.guard(principal, client));
  }
  async sandbox(principal: ReviewPrincipal): Promise<ReviewSandbox> {
    return this.transaction(async (client) => {
      await this.guard(principal, client);
      const row = (
        await client.query(
          "SELECT label,descriptor FROM servinexa_meta_review_account WHERE id=$1",
          [principal.accountId],
        )
      ).rows[0];
      return { label: row.label, descriptor: row.descriptor };
    });
  }
  async logout(principal: ReviewPrincipal) {
    await this.transaction(async (client) => {
      await this.guard(principal, client);
      await client.query(
        "DELETE FROM servinexa_meta_review_session WHERE token_hash=$1 AND account_id=$2",
        [principal.sessionHash, principal.accountId],
      );
    });
  }
}
