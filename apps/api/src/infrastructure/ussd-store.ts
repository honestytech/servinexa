import type { Pool } from "pg";
import type {
  UssdPublication,
  UssdSession,
  UssdSessionStore,
} from "../application/ussd.js";
import { UssdFault } from "../application/ussd.js";
import { advisoryLockId } from "./postgres-journal.js";
import { codePointLength } from "@servinexa/contracts";
import type { MeterConversation } from "./runtime-meter.js";

export class PostgresUssdStore implements UssdSessionStore {
  constructor(
    private readonly pool: Pool,
    private readonly clock: () => number,
    private readonly meter?: MeterConversation,
  ) {}
  async resolve(
    tenant: string,
    code: string,
  ): Promise<UssdPublication | undefined> {
    const row = (
      await this.pool.query(
        `SELECT b.document binding, v.document version, a.id application_id FROM connect_bindings b
       JOIN studio_applications a ON a.id=b.application_id
       JOIN studio_versions v ON v.id=b.version_id AND v.application_id=a.id
       WHERE b.tenant_id=$1 AND a.tenant_id=$1 AND b.service_key=$2 AND a.document::jsonb->>'status'='active'
         AND b.document::jsonb->>'local_active'='true' AND b.document::jsonb->>'enabled'='false'`,
        [tenant, code],
      )
    ).rows[0] as
      { binding: string; version: string; application_id: string } | undefined;
    if (!row) return undefined;
    const binding = JSON.parse(row.binding) as UssdPublication["binding"];
    if (!binding.local_active || binding.enabled !== false) return undefined;
    return {
      tenant_id: tenant,
      application_id: row.application_id,
      binding,
      version: JSON.parse(row.version) as UssdPublication["version"],
    };
  }
  async session<T>(
    id: string,
    work: Parameters<UssdSessionStore["session"]>[1],
  ): Promise<T> {
    const client = await this.pool.connect(),
      key = advisoryLockId("ussd:" + id).toString();
    let locked = false;
    try {
      await client.query("SET lock_timeout='2s'");
      await client.query("SELECT pg_advisory_lock($1::bigint)", [key]);
      locked = true;
      const row = (
        await client.query(
          "SELECT document FROM connect_ussd_sessions WHERE id=$1",
          [id],
        )
      ).rows[0] as { document: string } | undefined;
      let admitted = !!row;
      return (await work(
        row ? (JSON.parse(row.document) as UssdSession) : undefined,
        async (session, sequence) => {
          await client.query("BEGIN");
          try {
            if (!admitted && this.meter)
              await this.meter(client, {
                tenant_id: session.tenant_id,
                application_id: session.application_id,
                binding_id: session.binding_id,
                version_id: session.version_id,
                conversation_id: id,
                channel: "ussd",
                surface: "channel",
              });
            await client.query(
              `INSERT INTO connect_ussd_sessions(id,binding_id,application_id,tenant_id,document) VALUES($1,$2,$3,$4,$5)
            ON CONFLICT(id) DO UPDATE SET document=EXCLUDED.document`,
              [
                id,
                session.binding_id,
                session.application_id,
                session.tenant_id,
                JSON.stringify(session),
              ],
            );
            if (sequence !== undefined)
              await client.query(
                `INSERT INTO channel_usage_receipts(session_id,sequence,tenant_id,application_id,created_at,response_characters)
            VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(session_id,sequence) DO NOTHING`,
                [
                  id,
                  sequence,
                  session.tenant_id,
                  session.application_id,
                  this.clock(),
                  codePointLength(
                    session.receipts[String(sequence)]!.response.USSD_BODY,
                  ),
                ],
              );
            await client.query("COMMIT");
            admitted = true;
          } catch (error) {
            await client.query("ROLLBACK");
            throw error;
          }
        },
      )) as T;
    } catch (error) {
      if ((error as { code?: string }).code === "55P03")
        throw new UssdFault(
          409,
          "This request is still processing; retry the same sequence",
        );
      throw error;
    } finally {
      let reusable = false;
      try {
        if (locked)
          await client.query("SELECT pg_advisory_unlock($1::bigint)", [key]);
        await client.query("RESET lock_timeout");
        reusable = true;
      } finally {
        client.release(!reusable);
      }
    }
  }
  async usage(tenant: string, appId: string) {
    const row = (
      await this.pool.query(
        `SELECT count(*)::text requests,count(DISTINCT session_id)::text sessions,
      coalesce(sum(response_characters),0)::text response_characters FROM channel_usage_receipts WHERE tenant_id=$1 AND application_id=$2`,
        [tenant, appId],
      )
    ).rows[0] as Record<string, string>;
    return {
      requests: row.requests!,
      sessions: row.sessions!,
      response_characters: row.response_characters!,
      billing_enabled: !!this.meter,
    };
  }
}
