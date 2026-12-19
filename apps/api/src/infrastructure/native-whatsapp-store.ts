import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool, PoolClient } from "pg";
import { canonicalJson } from "@servinexa/contracts";
import type { ChannelSession } from "../application/channels.js";
import type { CanonicalChannels } from "../application/channels.js";
import { channelSessionId } from "../application/channels.js";
import { ControlRejected } from "../application/control-plane.js";
import { randomIdentifier } from "./development-auth.js";
import { advisoryLockId } from "./postgres-journal.js";
import { isTransientInput, TransientInputProtection, type TransientInputEnvelope } from "./transient-input-protection.js";

type Prepared = Parameters<CanonicalChannels["publishedNativeTurn"]>[1];
type MetaClaimScope = {appSlot: string; tenant: string; application: string};
type ProtectedPrepared = TransientInputEnvelope & {
  metadata: Pick<Prepared, "owner" | "conversation" | "message" | "sequence">;
};
type RecoverableSession = ChannelSession & {
  native_input_recovery?: "restart" | "required";
};
type RetiredInput = { abandoned_protected_input: true; recovery_required?: boolean };
type EventRow = {
  peer_hash: string;
  scope_digest: string;
  request_digest: string;
  payload: string;
  response: string | null;
  claim: string;
  lease_until: string;
  abandoned?: boolean;
};
export class NativeWhatsAppLeaseBusy extends ControlRejected {
  constructor(readonly dueAt: number) {
    super(409, "NATIVE_WHATSAPP_BUSY");
  }
}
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
  readonly #peers: string;
  readonly #events: string;
  constructor(
    private readonly pool: Pool,
    key: Uint8Array,
    private readonly clock: () => number,
    protocol: "twilio" | "meta" = "twilio",
    private readonly transient: TransientInputProtection = new TransientInputProtection(),
  ) {
    if (key.length !== 32 || !["twilio", "meta"].includes(protocol))
      throw new Error("Durable native WhatsApp key required");
    const prefix =
      protocol === "meta" ? "servinexa_meta_workflow" : "native_whatsapp";
    this.#peers = prefix + "_peers";
    this.#events = prefix + "_events";
    this.#key = Buffer.from(
      hkdfSync(
        "sha256",
        key,
        "",
        protocol === "meta"
          ? "servinexa.meta-workflow.v1"
          : "servinexa.native-whatsapp.v1",
        32,
      ),
    );
  }
  private payload(purpose: string, ciphertext: string, protectedInputs = false): Prepared {
    const stored = this.open<Prepared | ProtectedPrepared>(purpose + ":payload", ciphertext);
    if (isTransientInput(stored))
      return JSON.parse(this.transient.open(purpose, stored)) as Prepared;
    if (protectedInputs) fail(409, "TRANSIENT_INPUT_UNAVAILABLE");
    return stored as Prepared;
  }
  private metadata(purpose: string, ciphertext: string) {
    const stored = this.open<Prepared | ProtectedPrepared>(purpose + ":payload", ciphertext);
    return isTransientInput(stored) ? (stored as ProtectedPrepared).metadata : stored;
  }
  private retirePayload(purpose: string, ciphertext: string) {
    const stored = this.open<Prepared | ProtectedPrepared>(purpose + ":payload", ciphertext);
    if (isTransientInput(stored)) this.transient.retireGeneration(stored.generation);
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
  async admitted(source: {
    connection: string; peer: string; tenant: string; application: string;
    binding: string; version: string; locale: string;
  }): Promise<boolean> {
    const row = (await this.pool.query<{ document: string }>(
      `SELECT s.document FROM ${this.#peers} p
       JOIN connect_channel_sessions s ON s.id=p.session_id
       WHERE p.connection_id=$1 AND p.peer_hash=$2`,
      [source.connection, source.peer],
    )).rows[0];
    if (!row) return false;
    const session = JSON.parse(row.document) as ChannelSession;
    return session.tenant_id === source.tenant &&
      session.application_id === source.application &&
      session.binding.id === source.binding &&
      session.version.id === source.version && session.locale === source.locale &&
      session.expires_at > this.clock() && !!session.last &&
      session.last.interaction.type !== "end";
  }
  async claim(source: {
    connection: string;
    peer: string;
    message: string;
    scope: string;
    request: string;
    binding: string;
    version: string;
    locale?: string;
    identify: CanonicalChannels["options"]["identify"];
    prepare(
      session: ChannelSession | undefined,
    ): Omit<Prepared, "conversation" | "owner">;
    restart?: boolean;
    /** Requires tenant; only safe recovery metadata survives input-key retirement. */
    protectedInputs?: boolean;
    tenant?: string;
  }): Promise<{ response: string } | { payload: Prepared; claim: string }> {
    const client = await this.pool.connect();
    const purpose = source.connection + ":" + source.message;
    let created: TransientInputEnvelope | undefined;
    let committedRecovery = false;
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
        `INSERT INTO ${this.#peers}(connection_id,peer_hash,conversation_id,session_id)
         VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
        [source.connection, source.peer, initial, sessionId(initial)],
      );
      const peer = (
        await client.query<{
          conversation_id: string;
          session_id: string;
          pending_message: string | null;
        }>(
          `SELECT * FROM ${this.#peers} WHERE connection_id=$1 AND peer_hash=$2 FOR UPDATE`,
          [source.connection, source.peer],
        )
      ).rows[0]!;
      const retireUnavailable = async (message: string, row: EventRow, error: unknown): Promise<never> => {
        if (this.#events !== "native_whatsapp_events" ||
          !(error instanceof ControlRejected) || error.code !== "TRANSIENT_INPUT_UNAVAILABLE" ||
          peer.pending_message !== message || row.peer_hash !== source.peer ||
          row.scope_digest !== source.scope || Number(row.lease_until) > this.clock() ||
          !isTransientInput(this.open<unknown>(source.connection + ":" + message + ":payload", row.payload)))
          throw error;
        const recoveryRequired = await this.abandonProtectedInput(client, {
          connection: source.connection, message, claim: row.claim, peer: source.peer,
          session: peer.session_id, payload: row.payload,
        });
        if (!recoveryRequired) {
          const conversation = randomIdentifier();
          await client.query(
            `UPDATE ${this.#peers} SET conversation_id=$3,session_id=$4
             WHERE connection_id=$1 AND peer_hash=$2 AND pending_message IS NULL`,
            [source.connection, source.peer, conversation, sessionId(conversation)],
          );
        }
        await client.query("COMMIT");
        committedRecovery = true;
        return fail(409, recoveryRequired
          ? "NATIVE_WHATSAPP_RECOVERY_REQUIRED" : "TRANSIENT_INPUT_UNAVAILABLE");
      };
      const previous = (
        await client.query<EventRow>(
          `SELECT * FROM ${this.#events} WHERE connection_id=$1 AND message_id=$2 FOR UPDATE`,
          [source.connection, source.message],
        )
      ).rows[0];
      if (
        previous &&
        (previous.abandoned ||
          previous.peer_hash !== source.peer ||
          previous.scope_digest !== source.scope ||
          previous.request_digest !== source.request)
      )
        fail(409, "NATIVE_WHATSAPP_REPLAY_CONFLICT");
      if (previous?.response) {
        const response = this.open<string | RetiredInput>(
          purpose + ":response",
          previous.response,
        );
        if (typeof response !== "string")
          return fail(409, response.recovery_required
            ? "NATIVE_WHATSAPP_RECOVERY_REQUIRED" : "NATIVE_WHATSAPP_REPLAY_CONFLICT");
        await client.query("COMMIT");
        return { response };
      }
      if (peer.pending_message && peer.pending_message !== source.message) {
        const pending = (await client.query<EventRow>(
          `SELECT * FROM ${this.#events} WHERE connection_id=$1 AND message_id=$2 FOR UPDATE`,
          [source.connection, peer.pending_message],
        )).rows[0];
        if (pending?.response) {
          const retired = this.open<string | RetiredInput>(
            source.connection + ":" + peer.pending_message + ":response", pending.response);
          if (typeof retired !== "string" && retired.recovery_required)
            fail(409, "NATIVE_WHATSAPP_RECOVERY_REQUIRED");
        }
        if (pending && !pending.response && Number(pending.lease_until) <= this.clock() &&
          this.#events === "native_whatsapp_events" &&
          isTransientInput(this.open<unknown>(
            source.connection + ":" + peer.pending_message + ":payload", pending.payload))) {
          if (pending.peer_hash !== source.peer || pending.scope_digest !== source.scope)
            fail(409, "NATIVE_WHATSAPP_RECOVERY_REQUIRED");
          try {
            this.payload(source.connection + ":" + peer.pending_message, pending.payload);
          } catch (error) {
            return await retireUnavailable(peer.pending_message, pending, error);
          }
        }
      }
      if (
        (peer.pending_message && peer.pending_message !== source.message) ||
        (previous && Number(previous.lease_until) > this.clock())
      )
        fail(409, "NATIVE_WHATSAPP_BUSY");
      let payload: Prepared;
      if (previous) {
        try {
          payload = this.payload(purpose, previous.payload, source.protectedInputs);
        } catch (error) {
          return await retireUnavailable(source.message, previous, error);
        }
      }
      else {
        const document = (
          await client.query<{ document: string }>(
            "SELECT document FROM connect_channel_sessions WHERE id=$1",
            [peer.session_id],
          )
        ).rows[0]?.document;
        let session = document
          ? (JSON.parse(document) as RecoverableSession)
          : undefined;
        if (session?.native_input_recovery === "required")
          fail(409, "NATIVE_WHATSAPP_RECOVERY_REQUIRED");
        const retiredRestart = session?.native_input_recovery === "restart";
        const restart = source.restart || retiredRestart;
        const changed =
          session &&
          (session.binding.id !== source.binding ||
            session.version.id !== source.version ||
            (source.locale !== undefined && session.locale !== source.locale));
        if (
          session &&
          !retiredRestart &&
          (restart || changed || session.expires_at <= this.clock()) &&
          (session.prepared || session.last?.interaction.type === "pending")
        )
          fail(409, "NATIVE_WHATSAPP_RECOVERY_REQUIRED");
        if (
          restart ||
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
      let sealed = previous?.payload;
      if (sealed) {
        const stored = this.open<unknown>(purpose + ":payload", sealed);
        if (isTransientInput(stored)) created = stored;
      }
      if (!sealed) {
        if (source.protectedInputs) {
          if (!source.tenant) fail(503, "TRANSIENT_INPUT_CAPACITY");
          created = this.transient.seal(source.tenant!, purpose, canonicalJson(payload));
          sealed = this.seal(purpose + ":payload", {
            ...created,
            metadata: {
              owner: payload.owner, conversation: payload.conversation,
              message: payload.message, sequence: payload.sequence,
            },
          });
        } else sealed = this.seal(purpose + ":payload", payload);
      }
      await client.query(
        `INSERT INTO ${this.#events}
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
          sealed,
          claim,
          Math.ceil(this.clock() + 120),
        ],
      );
      await client.query(
        `UPDATE ${this.#peers} SET conversation_id=$3,session_id=$4,pending_message=$5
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
      if (created) this.transient.fence(purpose, created.generation, claim);
      return { payload, claim };
    } catch (error) {
      if (created) this.transient.retireGeneration(created.generation);
      if (!committedRecovery) await client.query("ROLLBACK");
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
    commit?: (client: PoolClient) => Promise<void>,
  ) {
    const client = await this.pool.connect().catch((error: unknown) => {
      this.transient.retire(connection + ":" + message, claim);
      throw error;
    });
    let retiring: string | undefined;
    try {
      await client.query("BEGIN");
      const peer = (
        await client.query<{ peer_hash: string }>(
          `SELECT peer_hash FROM ${this.#events} WHERE connection_id=$1 AND message_id=$2`,
          [connection, message],
        )
      ).rows[0];
      if (!peer) fail(409, "NATIVE_WHATSAPP_LEASE_LOST");
      await client.query(
        `SELECT 1 FROM ${this.#peers} WHERE connection_id=$1 AND peer_hash=$2 FOR UPDATE`,
        [connection, peer!.peer_hash],
      );
      const row = (
        await client.query<{ peer_hash: string; payload: string }>(
          `UPDATE ${this.#events} SET response=$4,lease_until=0
         WHERE connection_id=$1 AND message_id=$2 AND claim=$3 AND response IS NULL
         RETURNING peer_hash,payload`,
          [
            connection,
            message,
            claim,
            this.seal(connection + ":" + message + ":response", response),
          ],
        )
      ).rows[0];
      if (!row) return fail(409, "NATIVE_WHATSAPP_LEASE_LOST");
      retiring = row.payload;
      await commit?.(client);
      await client.query(
        `UPDATE ${this.#peers} SET pending_message=NULL
         WHERE connection_id=$1 AND peer_hash=$2 AND pending_message=$3`,
        [connection, row.peer_hash, message],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      if (retiring) this.retirePayload(connection + ":" + message, retiring);
      this.transient.retire(connection + ":" + message, claim);
      client.release();
    }
  }
  private async reconcileFailedPrivateSession(client: PoolClient, sessionId: string, message: string) {
    await client.query("SELECT pg_advisory_xact_lock($1::bigint)", [
      advisoryLockId("channel:" + sessionId).toString(),
    ]);
    const row = (await client.query<{document: string}>(
      "SELECT document FROM connect_channel_sessions WHERE id=$1 FOR UPDATE", [sessionId],
    )).rows[0];
    if (!row) return false;
    const session = JSON.parse(row.document) as RecoverableSession;
    const runtimeId = "native.whatsapp." + session.simulation.id;
    await client.query("SELECT pg_advisory_xact_lock($1::bigint)", [
      advisoryLockId("canonical:" + runtimeId).toString(),
    ]);
    const unsafe = (await client.query(
      `SELECT 1 FROM runtime_invocations WHERE conversation_id=$1 AND tenant_id=$2
       AND status IN ('claimed','unknown') FOR UPDATE`,
      [runtimeId, session.tenant_id],
    )).rowCount !== 0 || !!(session.prepared && session.prepared.message_id !== message);
    session.native_input_recovery = unsafe ? "required" : "restart";
    if (!unsafe && session.prepared?.message_id === message) delete session.prepared;
    await client.query("UPDATE connect_channel_sessions SET document=$2 WHERE id=$1", [
      sessionId, JSON.stringify(session),
    ]);
    return unsafe;
  }
  private async abandonProtectedInput(client: PoolClient, source: {
    connection: string; message: string; claim: string; peer: string; session: string; payload: string;
  }) {
    const recoveryRequired = await this.reconcileFailedPrivateSession(client, source.session, source.message);
    // The existing response column fences a terminal input without replaying a turn.
    const retired = await client.query(
      `UPDATE ${this.#events} SET response=$4,claim=$5,lease_until=0
       WHERE connection_id=$1 AND message_id=$2 AND claim=$3 AND response IS NULL RETURNING message_id`,
      [source.connection, source.message, source.claim,
        this.seal(source.connection + ":" + source.message + ":response", {
          abandoned_protected_input: true, ...(recoveryRequired ? { recovery_required: true } : {}),
        }),
        randomIdentifier()],
    );
    if (retired.rowCount !== 1) fail(409, "NATIVE_WHATSAPP_LEASE_LOST");
    if (!recoveryRequired) await client.query(
      `UPDATE ${this.#peers} SET pending_message=NULL
       WHERE connection_id=$1 AND peer_hash=$2 AND pending_message=$3`,
      [source.connection, source.peer, source.message],
    );
    this.retirePayload(source.connection + ":" + source.message, source.payload);
    return recoveryRequired;
  }
  async release(connection: string, message: string, claim: string) {
    let client: PoolClient | undefined;
    try {
      client = await this.pool.connect();
      await client.query("BEGIN");
      const peer = (await client.query<{peer_hash: string}>(
        `SELECT peer_hash FROM ${this.#events} WHERE connection_id=$1 AND message_id=$2`,
        [connection, message],
      )).rows[0];
      const currentPeer = peer ? (await client.query<{session_id: string}>(
        `SELECT session_id FROM ${this.#peers} WHERE connection_id=$1 AND peer_hash=$2 FOR UPDATE`,
        [connection, peer.peer_hash],
      )).rows[0] : undefined;
      const row = (await client.query<{payload: string}>(
        `SELECT payload FROM ${this.#events}
         WHERE connection_id=$1 AND message_id=$2 AND claim=$3 AND response IS NULL FOR UPDATE`,
        [connection, message, claim],
      )).rows[0];
      if (row) {
        const protectedInput = isTransientInput(this.open<unknown>(connection + ":" + message + ":payload", row.payload));
        if (protectedInput && this.#events === "native_whatsapp_events") {
          if (!currentPeer || !peer) fail(409, "NATIVE_WHATSAPP_LEASE_LOST");
          await this.abandonProtectedInput(client, {
            connection, message, claim, peer: peer!.peer_hash, session: currentPeer!.session_id, payload: row.payload,
          });
        } else await client.query(
          `UPDATE ${this.#events} SET lease_until=0
           WHERE connection_id=$1 AND message_id=$2 AND claim=$3 AND response IS NULL`,
          [connection, message, claim],
        );
        this.retirePayload(connection + ":" + message, row.payload);
      }
      await client.query("COMMIT");
    } catch (error) {
      await client?.query("ROLLBACK");
      throw error;
    } finally {
      this.transient.retire(connection + ":" + message, claim);
      client?.release();
    }
  }
  async reconcileCancelled(source: {
    appSlot: string;
    tenant: string;
    application: string;
    connection: string;
    peer: string;
    binding: string;
    message: string;
    restart: boolean;
    identify: CanonicalChannels["options"]["identify"];
  }) {
    if (this.#events !== "servinexa_meta_workflow_events")
      throw new Error("Meta workflow recovery requires its isolated store");
    const client = await this.pool.connect();
    const scope = [source.appSlot, source.tenant, source.application, source.connection, source.peer];
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL lock_timeout='2s'");
      await client.query("SET LOCAL statement_timeout='3s'");
      const finish = async (result: "abandoned" | "restarted" | "recovery_required") => {
        await client.query("COMMIT");
        return result;
      };
      const pending = (await client.query<{
        session_id: string; conversation_id: string; message_id: string; payload: string;
        lease_until: number; response: string | null; abandoned: boolean;
      }>(
        `SELECT p.session_id,p.conversation_id,e.message_id,e.payload,e.lease_until,e.response,e.abandoned
         FROM ${this.#peers} p JOIN ${this.#events} e
           ON e.connection_id=p.connection_id AND e.peer_hash=p.peer_hash AND e.message_id=p.pending_message
         JOIN servinexa_meta_workflow_queue q
           ON q.connection_id=e.connection_id AND q.peer_hash=e.peer_hash AND q.event_key=e.message_id
         WHERE q.app_slot=$1 AND q.tenant_id=$2 AND q.application_id=$3 AND p.connection_id=$4 AND p.peer_hash=$5
           AND ((q.state='blocked' AND q.code='NATIVE_WHATSAPP_RECOVERY_REQUIRED')
             OR (q.state='quarantined' AND q.code='META_WORKFLOW_EXECUTION_CHANGED'))
         FOR UPDATE OF p,e,q`, scope,
      )).rows[0];
      if (!pending) return await finish("recovery_required");
      this.retirePayload(source.connection + ":" + pending.message_id, pending.payload);
      const block = async () => {
        await client.query(
          `UPDATE servinexa_meta_workflow_queue SET state='blocked',code='NATIVE_WHATSAPP_RECOVERY_REQUIRED'
           WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4 AND peer_hash=$5
             AND event_key=$6 AND state='quarantined' AND code='META_WORKFLOW_EXECUTION_CHANGED'`,
          [...scope, pending.message_id],
        );
        return finish("recovery_required");
      };
      if (pending.abandoned || pending.response !== null)
        return await block();
      if (pending.lease_until > this.clock())
        throw new NativeWhatsAppLeaseBusy(pending.lease_until);
      await client.query("SELECT pg_advisory_xact_lock($1::bigint)", [
        advisoryLockId("channel:" + pending.session_id).toString(),
      ]);
      const document = (await client.query<{document: string}>(
        `SELECT document FROM connect_channel_sessions
         WHERE id=$1 AND tenant_id=$2 AND application_id=$3 FOR UPDATE`,
        [pending.session_id, source.tenant, source.application],
      )).rows[0]?.document;
      const session = document ? JSON.parse(document) as ChannelSession : undefined;
      const prepared = this.metadata(source.connection + ":" + pending.message_id, pending.payload);
      if (pending.conversation_id !== prepared.conversation || prepared.message !== pending.message_id ||
        (!session && prepared.sequence !== 0) || (session && (
        session.sandbox || session.channel !== "whatsapp" ||
        session.id !== pending.session_id || session.tenant_id !== source.tenant ||
        session.application_id !== source.application || session.binding.account_id !== source.connection ||
        session.owner !== prepared.owner))) return await block();
      const recovery = await this.abandon(client, source.connection, pending.message_id, source);
      if (recovery.state !== "abandoned") {
        if (recovery.state === "busy") throw new NativeWhatsAppLeaseBusy(recovery.dueAt);
        if (!source.restart) return await block();
        const receipt = (await client.query<{response: string | null}>(
          `SELECT response FROM connect_channel_receipts WHERE scope=$1 AND message_id=$2 AND session_id=$3 FOR SHARE`,
          ["whatsapp:" + source.connection, pending.message_id, pending.session_id],
        )).rows[0]?.response;
        const unsafe = await this.unresolvedReply(client, source, source.connection, source.peer, pending.message_id);
        if (!session || session.prepared || session.last_sequence !== prepared.sequence || !session.last ||
          session.last.sequence !== prepared.sequence || session.last.interaction.type === "pending" ||
          !receipt || canonicalJson(JSON.parse(receipt)) !== canonicalJson(session.last) || unsafe)
          return await block();
        // Retire a proven applied turn, not an unstarted claim; never synthesize a provider reply.
        await client.query(
          `UPDATE ${this.#events} SET response=$3,claim=$4,lease_until=0
           WHERE connection_id=$1 AND message_id=$2`,
          [source.connection, pending.message_id,
            this.seal(source.connection + ":" + pending.message_id + ":response",
              canonicalJson({kind: "cancelled_applied_turn", restart_event: source.message})),
            randomIdentifier()],
        );
      }
      if (source.restart) {
        const conversation = randomIdentifier();
        await client.query(
          `UPDATE ${this.#peers} SET conversation_id=$3,session_id=$4,pending_message=NULL
           WHERE connection_id=$1 AND peer_hash=$2`,
          [source.connection, source.peer, conversation,
            channelSessionId(source.identify, "whatsapp", source.binding, prepared.owner, conversation)],
        );
      }
      await client.query(
        `UPDATE servinexa_meta_workflow_queue SET state='quarantined',code='META_WORKFLOW_EXECUTION_CHANGED'
         WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4 AND peer_hash=$5
           AND state='blocked' AND code='NATIVE_WHATSAPP_RECOVERY_REQUIRED'`, scope,
      );
      return await finish(recovery.state === "abandoned" ? "abandoned" : "restarted");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  }
  private async unresolvedReply(
    client: PoolClient, scope: MetaClaimScope, connection: string, peer: string, message: string,
  ) {
    const row = (await client.query(
      `SELECT EXISTS(
         SELECT 1 FROM servinexa_meta_workflow_outbox
         WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4 AND event_key=$6
       ) OR EXISTS(
         SELECT 1 FROM servinexa_meta_workflow_outbox
         WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4 AND peer_hash=$5
           AND state IN ('queued','unknown')
       ) unsafe`,
      [scope.appSlot, scope.tenant, scope.application, connection, peer, message],
    )).rows[0];
    return row.unsafe === true;
  }
  async abandon(
    client: PoolClient,
    connection: string,
    message: string,
    scope: MetaClaimScope,
  ): Promise<
    | { state: "abandoned" }
    | { state: "busy"; dueAt: number }
    | { state: "recovery_required" }
  > {
    if (this.#events !== "servinexa_meta_workflow_events")
      throw new Error("Meta workflow recovery requires its isolated store");
    this.transient.retire(connection + ":" + message);
    const pending = (
      await client.query<{
        session_id: string;
        conversation_id: string;
        peer_hash: string;
        lease_until: string;
        payload: string;
        response: string | null;
      }>(
        `SELECT p.session_id,p.conversation_id,p.peer_hash,e.lease_until,e.payload,e.response FROM ${this.#peers} p
        JOIN ${this.#events} e USING(connection_id,peer_hash)
        WHERE p.connection_id=$1 AND p.pending_message=$2 AND e.message_id=$2
        FOR UPDATE OF p,e`,
        [connection, message],
      )
    ).rows[0];
    if (!pending) return { state: "abandoned" };
    if (Number(pending.lease_until) > this.clock())
      return { state: "busy", dueAt: Number(pending.lease_until) };
    if (pending.response !== null) return { state: "recovery_required" };
    if (await this.unresolvedReply(client, scope, connection, pending.peer_hash, message))
      return { state: "recovery_required" };
    const document = (
      await client.query<{ document: string }>(
        "SELECT document FROM connect_channel_sessions WHERE id=$1",
        [pending.session_id],
      )
    ).rows[0]?.document;
    const session = document
      ? (JSON.parse(document) as ChannelSession)
      : undefined;
    const prepared = this.metadata(connection + ":" + message, pending.payload);
    if (
      prepared.message !== message ||
      pending.conversation_id !== prepared.conversation ||
      (!session && prepared.sequence !== 0) ||
      (session && (session.id !== pending.session_id || session.owner !== prepared.owner)) ||
      session?.prepared ||
      session?.last?.interaction.type === "pending" ||
      (session && session.last_sequence >= prepared.sequence)
    )
      return { state: "recovery_required" };
    await client.query(
      `UPDATE ${this.#events} SET abandoned=true,claim=$3,lease_until=0
      WHERE connection_id=$1 AND message_id=$2 AND response IS NULL`,
      [connection, message, randomIdentifier()],
    );
    await client.query(
      `UPDATE ${this.#peers} SET pending_message=NULL
      WHERE connection_id=$1 AND pending_message=$2`,
      [connection, message],
    );
    this.retirePayload(connection + ":" + message, pending.payload);
    return { state: "abandoned" };
  }
}
