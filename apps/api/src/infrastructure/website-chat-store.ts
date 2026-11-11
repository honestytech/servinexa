import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import type { Pool } from "pg";
import { canonicalJson } from "@servinexa/contracts";
import { ControlRejected } from "../application/control-plane.js";
import { advisoryLockId } from "./postgres-journal.js";
import type {
  WebsiteSession,
  WebsiteChatStore,
} from "../application/website-chat.js";
import type { MeterConversation } from "./runtime-meter.js";

export class PostgresWebsiteChatStore implements WebsiteChatStore {
  private readonly key: Buffer;
  private readonly proofKey: Uint8Array;
  constructor(
    private readonly pool: Pool,
    key: Uint8Array,
    private readonly meter?: MeterConversation,
  ) {
    if (key.length !== 32)
      throw new Error("Website chat encryption key required");
    this.proofKey = key.slice();
    this.key = Buffer.from(
      hkdfSync(
        "sha256",
        key,
        Buffer.alloc(0),
        "servinexa.website-chat.storage.v1",
        32,
      ),
    );
  }
  identify(purpose: string, value: unknown) {
    return createHmac("sha256", this.proofKey)
      .update(
        "servinexa.website-chat." + purpose + ".v1\0" + canonicalJson(value),
      )
      .digest("hex");
  }
  token(row: Omit<WebsiteSession, "payload">) {
    return (
      "svx_public_" +
      row.id +
      "." +
      this.identify("proof", [
        row.id,
        row.binding_id,
        row.origin,
        row.fingerprint,
        row.expires_at,
      ])
    );
  }
  validToken(row: WebsiteSession, token: string) {
    const expected = this.token(row);
    return (
      /^svx_public_[a-f0-9]{32}\.[a-f0-9]{64}$/.test(token) &&
      token.length === expected.length &&
      timingSafeEqual(Buffer.from(token), Buffer.from(expected))
    );
  }
  private aad(row: Omit<WebsiteSession, "payload">) {
    return Buffer.from(
      JSON.stringify([
        row.id,
        row.binding_id,
        row.origin,
        row.fingerprint,
        row.locale,
        row.created_at,
        row.expires_at,
      ]),
    );
  }
  encrypt(row: Omit<WebsiteSession, "payload">, value: unknown): Buffer {
    const bytes = Buffer.from(JSON.stringify(value));
    if (bytes.length > 131072)
      throw new ControlRejected(409, "WEBSITE_CHAT_STORAGE_LIMIT");
    const nonce = randomBytes(12),
      cipher = createCipheriv("aes-256-gcm", this.key, nonce);
    cipher.setAAD(this.aad(row));
    const encrypted = Buffer.concat([cipher.update(bytes), cipher.final()]);
    return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]);
  }
  decrypt<T>(row: WebsiteSession): T {
    const cipher = createDecipheriv(
      "aes-256-gcm",
      this.key,
      row.payload.subarray(0, 12),
    );
    cipher.setAAD(this.aad(row));
    cipher.setAuthTag(row.payload.subarray(12, 28));
    return JSON.parse(
      Buffer.concat([
        cipher.update(row.payload.subarray(28)),
        cipher.final(),
      ]).toString("utf8"),
    ) as T;
  }
  async session<T>(
    id: string,
    now: number,
    work: (
      row: WebsiteSession | undefined,
      save: (row: WebsiteSession) => Promise<void>,
    ) => Promise<T>,
  ) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL lock_timeout='2s'");
      await client.query("SELECT pg_advisory_xact_lock($1::bigint)", [
        advisoryLockId("website:" + id).toString(),
      ]);
      const current = (
        await client.query<WebsiteSession>(
          "SELECT * FROM servinexa_website_sessions WHERE id=$1 FOR UPDATE",
          [id],
        )
      ).rows[0];
      let admitted = !!current;
      const result = await work(current, async (row) => {
        if (row.id !== id) throw new ControlRejected(403, "FORBIDDEN");
        if (!admitted) {
          await client.query("SELECT pg_advisory_xact_lock(770617)");
          const limits = (
            await client.query(
              `SELECT count(*) total,
             count(*) FILTER(WHERE binding_id=$1) binding,
             count(*) FILTER(WHERE binding_id=$1 AND created_at>$2::double precision-60) recent
             FROM servinexa_website_sessions`,
              [row.binding_id, now],
            )
          ).rows[0];
          if (
            Number(limits.total) >= 1000 ||
            Number(limits.binding) >= 100 ||
            Number(limits.recent) >= 20
          )
            throw new ControlRejected(429, "WEBSITE_CHAT_QUOTA");
          if (this.meter) {
            const publication = (await client.query<{
              tenant_id: string; application_id: string; version_id: string;
            }>(
              `SELECT a.tenant_id,a.id AS application_id,b.version_id
               FROM connect_bindings b JOIN studio_applications a ON a.id=b.application_id
               WHERE b.id=$1 AND coalesce(a.document::jsonb->>'environment','production')='production'
                 AND b.document::jsonb->>'execution_mode'='production'`,
              [row.binding_id],
            )).rows[0];
            if (!publication) throw new ControlRejected(409, "PRODUCTION_EXECUTION_DENIED");
            await this.meter(client, {
              ...publication, binding_id: row.binding_id,
              conversation_id: id, channel: "web_chat", surface: "website",
            });
          }
        }
        await client.query(
          `INSERT INTO servinexa_website_sessions(id,binding_id,origin,fingerprint,locale,created_at,expires_at,payload)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(id) DO UPDATE SET payload=EXCLUDED.payload`,
          [
            row.id,
            row.binding_id,
            row.origin,
            row.fingerprint,
            row.locale,
            row.created_at,
            row.expires_at,
            row.payload,
          ],
        );
        admitted = true;
      });
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      if ((error as { code?: string }).code === "55P03")
        throw new ControlRejected(409, "WEBSITE_CHAT_BUSY");
      throw error;
    } finally {
      client.release();
    }
  }
  async purge(now: number) {
    await this.pool.query(
      "DELETE FROM servinexa_website_sessions WHERE expires_at<=$1",
      [now],
    );
  }
}
