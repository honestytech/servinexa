import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool } from "pg";
import { canonicalJson } from "@servinexa/contracts";
import type { ChannelSession } from "../application/channels.js";
import type { CanonicalChannels } from "../application/channels.js";
import { channelSessionId } from "../application/channels.js";
import { ControlRejected } from "../application/control-plane.js";
import { randomIdentifier } from "./development-auth.js";

type Prepared = Parameters<CanonicalChannels["publishedNativeTurn"]>[1];
type EventRow = {
  peer_hash: string;
  scope_digest: string;
  request_digest: string;
  payload: string;
  response: string | null;
  claim: string;
  lease_until: string;
};
const migration = () =>
  readFileSync(
    new URL(
      "../../migrations/native-whatsapp/0001_twilio_ingress.sql",
      import.meta.url,
    ),
    "utf8",
  );
const schemaDigest = () =>
  createHash("sha256").update(migration()).digest("hex");
const fail = (status: number, code: string): never => {
  throw new ControlRejected(status, code);
};
export async function verifyNativeWhatsAppSchema(pool: Pool) {
  const rows = (
    await pool.query(
      "SELECT digest FROM native_whatsapp_schema WHERE singleton=true",
    )
  ).rows;
  if (rows.length !== 1 || rows[0].digest !== schemaDigest())
    fail(503, "NATIVE_WHATSAPP_SCHEMA_NOT_APPROVED");
  await pool.query(
    `SELECT p.connection_id,p.peer_hash,p.conversation_id,p.session_id,p.pending_message,
       e.message_id,e.scope_digest,e.request_digest,e.payload,e.response,e.claim,e.lease_until
     FROM native_whatsapp_peers p JOIN native_whatsapp_events e USING(connection_id,peer_hash)
     LIMIT 0`,
  );
}
export async function provisionNativeWhatsAppSchema(
  pool: Pool,
  approval: string,
) {
  if (approval !== "native-twilio-whatsapp-additive-v1")
    throw new Error(
      "Explicit additive native WhatsApp schema approval required",
    );
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended('native.whatsapp.schema',770621))",
    );
    const marker = (
      await client.query("SELECT to_regclass('native_whatsapp_schema') marker")
    ).rows[0].marker;
    if (marker) {
      const rows = (
        await client.query(
          "SELECT digest FROM native_whatsapp_schema WHERE singleton=true",
        )
      ).rows;
      if (rows.length !== 1 || rows[0].digest !== schemaDigest())
        fail(409, "NATIVE_WHATSAPP_SCHEMA_CONFLICT");
    } else {
      await client.query(migration());
      await client.query("INSERT INTO native_whatsapp_schema VALUES(true,$1)", [
        schemaDigest(),
      ]);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
export class PostgresNativeWhatsAppStore {
  readonly #key: Buffer;
  constructor(
    private readonly pool: Pool,
    key: Uint8Array,
    private readonly clock: () => number,
  ) {
    if (key.length !== 32)
      throw new Error("Durable native WhatsApp key required");
    this.#key = Buffer.from(
      hkdfSync("sha256", key, "", "servinexa.native-whatsapp.v1", 32),
    );
  }
  private seal(purpose: string, value: unknown) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.#key, nonce);
    cipher.setAAD(Buffer.from(purpose));
    const bytes = Buffer.concat([
      cipher.update(canonicalJson(value), "utf8"),
      cipher.final(),
    ]);
    return Buffer.concat([nonce, cipher.getAuthTag(), bytes]).toString(
      "base64",
    );
  }
  private open<T>(purpose: string, value: string): T {
    const bytes = Buffer.from(value, "base64");
    const cipher = createDecipheriv(
      "aes-256-gcm",
      this.#key,
      bytes.subarray(0, 12),
    );
    cipher.setAAD(Buffer.from(purpose));
    cipher.setAuthTag(bytes.subarray(12, 28));
    return JSON.parse(
      Buffer.concat([
        cipher.update(bytes.subarray(28)),
        cipher.final(),
      ]).toString("utf8"),
    ) as T;
  }
  async claim(source: {
    connection: string;
    peer: string;
    message: string;
    scope: string;
    request: string;
    binding: string;
    version: string;
    identify: CanonicalChannels["options"]["identify"];
    prepare(
      session: ChannelSession | undefined,
    ): Omit<Prepared, "conversation" | "owner">;
  }): Promise<{ response: string } | { payload: Prepared; claim: string }> {
    const client = await this.pool.connect();
    const purpose = source.connection + ":" + source.message;
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL lock_timeout='2s'");
      await client.query("SET LOCAL statement_timeout='3s'");
      const initial = randomIdentifier();
      const owner = source.identify(
        "native.whatsapp.owner",
        source.connection + ":" + source.peer,
      );
      const sessionId = (conversation: string) =>
        channelSessionId(
          source.identify,
          "whatsapp",
          source.binding,
          owner,
          conversation,
        );
      await client.query(
        `INSERT INTO native_whatsapp_peers(connection_id,peer_hash,conversation_id,session_id)
         VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
        [source.connection, source.peer, initial, sessionId(initial)],
      );
      const peer = (
        await client.query<{
          conversation_id: string;
          session_id: string;
          pending_message: string | null;
        }>(
          "SELECT * FROM native_whatsapp_peers WHERE connection_id=$1 AND peer_hash=$2 FOR UPDATE",
          [source.connection, source.peer],
        )
      ).rows[0]!;
      const previous = (
        await client.query<EventRow>(
          "SELECT * FROM native_whatsapp_events WHERE connection_id=$1 AND message_id=$2 FOR UPDATE",
          [source.connection, source.message],
        )
      ).rows[0];
      if (
        previous &&
        (previous.peer_hash !== source.peer ||
          previous.scope_digest !== source.scope ||
          previous.request_digest !== source.request)
      )
        fail(409, "NATIVE_WHATSAPP_REPLAY_CONFLICT");
      if (previous?.response) {
        const response = this.open<string>(
          purpose + ":response",
          previous.response,
        );
        await client.query("COMMIT");
        return { response };
      }
      if (
        (peer.pending_message && peer.pending_message !== source.message) ||
        (previous && Number(previous.lease_until) > this.clock())
      )
        fail(409, "NATIVE_WHATSAPP_BUSY");
      let payload: Prepared;
      if (previous)
        payload = this.open<Prepared>(purpose + ":payload", previous.payload);
      else {
        const document = (
          await client.query<{ document: string }>(
            "SELECT document FROM connect_channel_sessions WHERE id=$1",
            [peer.session_id],
          )
        ).rows[0]?.document;
        let session = document
          ? (JSON.parse(document) as ChannelSession)
          : undefined;
        const changed =
          session &&
          (session.binding.id !== source.binding ||
            session.version.id !== source.version);
        if (
          session &&
          (changed || session.expires_at <= this.clock()) &&
          (session.prepared || session.last?.interaction.type === "pending")
        )
          fail(409, "NATIVE_WHATSAPP_RECOVERY_REQUIRED");
        if (
          changed ||
          session?.last?.interaction.type === "end" ||
          (session && session.expires_at <= this.clock())
        ) {
          peer.conversation_id = randomIdentifier();
          peer.session_id = sessionId(peer.conversation_id);
          session = undefined;
        }
        payload = {
          ...source.prepare(session),
          owner,
          conversation: peer.conversation_id,
        };
      }
      const claim = randomIdentifier();
      await client.query(
        `INSERT INTO native_whatsapp_events
         (connection_id,message_id,peer_hash,scope_digest,request_digest,payload,claim,lease_until)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT(connection_id,message_id)
         DO UPDATE SET claim=EXCLUDED.claim,lease_until=EXCLUDED.lease_until`,
        [
          source.connection,
          source.message,
          source.peer,
          source.scope,
          source.request,
          previous?.payload ?? this.seal(purpose + ":payload", payload),
          claim,
          Math.ceil(this.clock() + 120),
        ],
      );
      await client.query(
        `UPDATE native_whatsapp_peers SET conversation_id=$3,session_id=$4,pending_message=$5
         WHERE connection_id=$1 AND peer_hash=$2`,
        [
          source.connection,
          source.peer,
          peer.conversation_id,
          peer.session_id,
          source.message,
        ],
      );
      await client.query("COMMIT");
      return { payload, claim };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  async complete(
    connection: string,
    message: string,
    claim: string,
    response: string,
  ) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const peer = (
        await client.query<{ peer_hash: string }>(
          "SELECT peer_hash FROM native_whatsapp_events WHERE connection_id=$1 AND message_id=$2",
          [connection, message],
        )
      ).rows[0];
      if (!peer) fail(409, "NATIVE_WHATSAPP_LEASE_LOST");
      await client.query(
        "SELECT 1 FROM native_whatsapp_peers WHERE connection_id=$1 AND peer_hash=$2 FOR UPDATE",
        [connection, peer!.peer_hash],
      );
      const row = (
        await client.query<{ peer_hash: string }>(
          `UPDATE native_whatsapp_events SET response=$4,lease_until=0
         WHERE connection_id=$1 AND message_id=$2 AND claim=$3 AND response IS NULL
         RETURNING peer_hash`,
          [
            connection,
            message,
            claim,
            this.seal(connection + ":" + message + ":response", response),
          ],
        )
      ).rows[0];
      if (!row) return fail(409, "NATIVE_WHATSAPP_LEASE_LOST");
      await client.query(
        `UPDATE native_whatsapp_peers SET pending_message=NULL
         WHERE connection_id=$1 AND peer_hash=$2 AND pending_message=$3`,
        [connection, row.peer_hash, message],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  async release(connection: string, message: string, claim: string) {
    await this.pool.query(
      `UPDATE native_whatsapp_events SET lease_until=0
       WHERE connection_id=$1 AND message_id=$2 AND claim=$3 AND response IS NULL`,
      [connection, message, claim],
    );
  }
}
