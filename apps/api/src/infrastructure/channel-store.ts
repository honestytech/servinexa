import type { Pool } from "pg";
import type {
  ChannelPublication,
  ChannelReceipt,
  ChannelSession,
  ChannelStore,
} from "../application/channels.js";
import { ControlRejected } from "../application/control-plane.js";
import { advisoryLockId } from "./postgres-journal.js";
import type { MeterConversation } from "./runtime-meter.js";

export class PostgresChannelStore implements ChannelStore {
  constructor(
    private readonly pool: Pool,
    private readonly mode: "mock" | "production" = "mock",
    private readonly meter?: MeterConversation,
  ) {
    if (meter && mode !== "production")
      throw new Error("Managed metering requires production channel storage");
  }
  async #publication(
    predicate: string,
    value: string,
    sandboxHttp = false,
  ): Promise<ChannelPublication | undefined> {
    const row = (
      await this.pool.query(
        `SELECT b.document binding,v.document version,a.id application_id,a.tenant_id
       FROM connect_bindings b JOIN studio_applications a ON a.id=b.application_id
       JOIN studio_versions v ON v.application_id=a.id AND v.id=b.version_id
       WHERE ${predicate} AND a.document::jsonb->>'status'='active'
       ${sandboxHttp ? "AND a.document::jsonb->>'environment'='sandbox'" : this.mode === "production" ? "AND coalesce(a.document::jsonb->>'environment','production')='production'" : ""}`,
        [value],
      )
    ).rows[0] as
      | {
          binding: string;
          version: string;
          application_id: string;
          tenant_id: string;
        }
      | undefined;
    if (!row) return undefined;
    const binding = JSON.parse(row.binding) as ChannelPublication["binding"];
    if (
      sandboxHttp
        ? !binding.sandbox_http ||
          binding.channel !== "web_chat" ||
          binding.enabled !== false ||
          !!binding.local_active ||
          binding.execution_mode === "production"
        : this.mode === "production"
          ? binding.execution_mode !== "production" ||
            !binding.enabled ||
            !!binding.local_active
          : !binding.local_active ||
            binding.enabled !== false ||
            binding.execution_mode === "production"
    )
      return undefined;
    return {
      tenant_id: row.tenant_id,
      application_id: row.application_id,
      binding,
      version: JSON.parse(row.version) as ChannelPublication["version"],
    };
  }
  publication(id: string) {
    return this.#publication("b.id=$1", id);
  }
  sandboxPublication(id: string) {
    return this.#publication("b.id=$1", id, true);
  }
  accountBinding(account: string) {
    return this.#publication("b.document::jsonb->>'account_id'=$1", account);
  }
  async outboundSession(account: string, outbound: string) {
    return (
      await this.pool.query(
        "SELECT session_id FROM connect_channel_outbound WHERE id=$1 AND account_id=$2",
        [outbound, account],
      )
    ).rows[0]?.session_id as string | undefined;
  }
  async session<T>(
    id: string,
    work: Parameters<ChannelStore["session"]>[1],
  ): Promise<T> {
    const client = await this.pool.connect();
    const lock = advisoryLockId("channel:" + id).toString();
    let locked = false;
    let transaction = false;
    const begin = async () => {
      if (!transaction) {
        await client.query("BEGIN");
        transaction = true;
      }
    };
    try {
      await client.query("SET lock_timeout='2s'");
      await client.query("SELECT pg_advisory_lock($1::bigint)", [lock]);
      locked = true;
      const row = (
        await client.query(
          "SELECT document FROM connect_channel_sessions WHERE id=$1",
          [id],
        )
      ).rows[0];
      let admitted = !!row;
      return (await work(
        row
          ? (JSON.parse(row.document as string) as ChannelSession)
          : undefined,
        async (session, receipt) => {
          await begin();
          try {
            if (!admitted && this.meter && !session.sandbox)
              await this.meter(client, {
                tenant_id: session.tenant_id,
                application_id: session.application_id,
                binding_id: session.binding.id,
                version_id: session.version.id,
                conversation_id: id,
                channel: session.channel,
                surface: "channel",
              });
            await client.query(
              `INSERT INTO connect_channel_sessions(id,binding_id,application_id,tenant_id,document)
              VALUES($1,$2,$3,$4,$5) ON CONFLICT(id) DO UPDATE SET document=EXCLUDED.document`,
              [
                id,
                session.binding.id,
                session.application_id,
                session.tenant_id,
                JSON.stringify(session),
              ],
            );
            for (const outbound of Object.values(session.outbound))
              await client.query(
                `INSERT INTO connect_channel_outbound(id,session_id,account_id,document) VALUES($1,$2,$3,$4)
                ON CONFLICT(id) DO UPDATE SET document=EXCLUDED.document`,
                [
                  outbound.id,
                  id,
                  session.binding.account_id,
                  JSON.stringify(outbound),
                ],
              );
            for (const item of receipt
              ? Array.isArray(receipt)
                ? receipt
                : [receipt]
              : [])
              await client.query(
                `UPDATE connect_channel_receipts SET response=$1
                WHERE scope=$2 AND message_id=$3 AND session_id=$4 AND digest=$5 AND response IS NULL`,
                [
                  JSON.stringify(item.response),
                  item.scope,
                  item.message_id,
                  id,
                  item.digest,
                ],
              );
            await client.query("COMMIT");
            transaction = false;
            admitted = true;
          } catch (error) {
            await client.query("ROLLBACK");
            transaction = false;
            throw error;
          }
        },
        async (receipt: ChannelReceipt) => {
          if (!admitted) await begin();
          const bounded = (
            await client.query(
              `SELECT count(*) < 4096 OR EXISTS(
            SELECT 1 FROM connect_channel_receipts WHERE scope=$2 AND message_id=$3) allowed
            FROM connect_channel_receipts WHERE session_id=$1`,
              [id, receipt.scope, receipt.message_id],
            )
          ).rows[0];
          if (!bounded.allowed)
            throw new ControlRejected(409, "CHANNEL_RECEIPT_LIMIT");
          await client.query(
            `INSERT INTO connect_channel_receipts(scope,message_id,session_id,digest)
            VALUES($1,$2,$3,$4) ON CONFLICT(scope,message_id) DO NOTHING`,
            [receipt.scope, receipt.message_id, id, receipt.digest],
          );
          const existing = (
            await client.query(
              "SELECT session_id,digest,response FROM connect_channel_receipts WHERE scope=$1 AND message_id=$2",
              [receipt.scope, receipt.message_id],
            )
          ).rows[0] as {
            session_id: string;
            digest: string;
            response: string | null;
          };
          if (existing.session_id !== id || existing.digest !== receipt.digest)
            throw new ControlRejected(409, "CHANNEL_REPLAY_CONFLICT");
          return {
            ...receipt,
            ...(existing.response
              ? {
                  response: JSON.parse(existing.response) as NonNullable<
                    ChannelReceipt["response"]
                  >,
                }
              : {}),
          };
        },
      )) as T;
    } catch (error) {
      if ((error as { code?: string }).code === "55P03")
        throw new ControlRejected(409, "CHANNEL_BUSY");
      throw error;
    } finally {
      let reusable = false;
      try {
        if (transaction) await client.query("ROLLBACK");
        if (locked)
          await client.query("SELECT pg_advisory_unlock($1::bigint)", [lock]);
        await client.query("RESET lock_timeout");
        reusable = true;
      } finally {
        client.release(!reusable);
      }
    }
  }
}
