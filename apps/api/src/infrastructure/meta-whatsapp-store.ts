import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool, PoolClient } from "pg";
import {
  digest,
  parseJson,
  type ChannelBinding,
  type ChannelConversation,
  type StudioVersion,
  type WhatsAppDelivery,
} from "@servinexa/contracts";
import type {
  ChannelPublication,
  ChannelSession,
} from "../application/channels.js";
import {
  activeMetaConnection,
  metaConnection,
  metaFail,
  type MetaConnection,
  type MetaEvent,
  type MetaItem,
} from "../application/meta-whatsapp.js";
import { EgressPolicy } from "./http-egress.js";
import { advisoryLockId } from "./postgres-journal.js";
import { MetaProtection } from "./meta-graph.js";

const source = () =>
  readFileSync(
    new URL(
      "../../migrations/meta-pilot/0001_native_whatsapp.sql",
      import.meta.url,
    ),
    "utf8",
  );
const schemaDigest = () => createHash("sha256").update(source()).digest("hex");
export async function verifyMetaSchema(pool: Pool) {
  const rows = (
    await pool.query(
      "SELECT digest FROM meta_pilot_schema WHERE singleton=true",
    )
  ).rows;
  if (rows.length !== 1 || rows[0].digest !== schemaDigest())
    metaFail(503, "META_SCHEMA_NOT_APPROVED");
}
export async function provisionMetaSchema(pool: Pool, approval: string) {
  if (approval !== "meta-pilot-additive-v1")
    throw new Error("Explicit additive pilot schema approval required");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1)", [
      advisoryLockId("meta.schema").toString(),
    ]);
    const marker = (
      await client.query("SELECT to_regclass('meta_pilot_schema') marker")
    ).rows[0].marker;
    if (marker) {
      const current = (
        await client.query(
          "SELECT digest FROM meta_pilot_schema WHERE singleton=true",
        )
      ).rows;
      if (current.length !== 1 || current[0].digest !== schemaDigest())
        metaFail(409, "META_SCHEMA_CONFLICT");
    } else {
      await client.query(source());
      await client.query("INSERT INTO meta_pilot_schema VALUES(true,$1)", [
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
export interface MetaInboxRecord {
  connection_id: string;
  id: string;
  recipient_id: string;
  payload: string;
  attempts: number;
  state: string;
}
export interface MetaOutboxRecord {
  id: string;
  connection_id: string;
  session_id: string;
  recipient_id: string;
  sequence: number;
  payload: string;
  status: WhatsAppDelivery | "blocked";
  provider_id: string | null;
  attempts: number;
  last_inbound_at: number;
}
export class PostgresMetaStore {
  readonly protection: MetaProtection;
  constructor(
    readonly pool: Pool,
    key: Uint8Array,
    readonly clock: () => number,
  ) {
    this.protection = new MetaProtection(key);
  }
  async install(raw: unknown, approval: string) {
    const config = metaConnection(raw);
    if (
      approval !== config.id ||
      config.expires_at <= this.clock() ||
      config.expires_at > this.clock() + 604800
    )
      metaFail(403, "META_CONFIGURATION_APPROVAL_REQUIRED");
    new EgressPolicy({
      origin: "https://graph.facebook.com",
      addresses: config.graph_addresses,
    });
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock($1)", [
        advisoryLockId("meta.install:" + config.id).toString(),
      ]);
      const publication = await this.publication(config, client, false);
      if (publication.version.fingerprint !== config.fingerprint)
        metaFail(409, "META_PUBLICATION_MISMATCH");
      const existing = (
        await client.query("SELECT * FROM meta_connections WHERE id=$1", [
          config.id,
        ])
      ).rows[0];
      if (existing) {
        const previous = this.protection.open<MetaConnection>(
          "connection:" + config.id + ":" + config.tenant_id,
          existing.configuration as string,
        );
        if (
          digest({ ...previous, enabled: false }) !==
          digest({ ...config, enabled: false })
        )
          metaFail(409, "META_CONNECTION_IMMUTABLE");
      } else {
        const binding: ChannelBinding = {
          id: config.binding_id,
          name: "Restricted Meta WhatsApp pilot",
          channel: "whatsapp",
          enabled: false,
          version_id: config.version_id,
          account_id: config.id,
          account_mode: config.ownership,
          responses: {},
        };
        await client.query(
          "INSERT INTO connect_bindings(id,application_id,tenant_id,version_id,document) VALUES($1,$2,$3,$4,$5)",
          [
            binding.id,
            config.application_id,
            config.tenant_id,
            config.version_id,
            JSON.stringify(binding),
          ],
        );
        await client.query(
          `INSERT INTO meta_connections(id,tenant_id,application_id,version_id,binding_id,app_slot,enabled,configuration,waba_id,phone_number_id)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [
            config.id,
            config.tenant_id,
            config.application_id,
            config.version_id,
            config.binding_id,
            config.app_slot,
            false,
            this.protection.seal(
              "connection:" + config.id + ":" + config.tenant_id,
              config,
            ),
            config.waba_id,
            config.phone_number_id,
          ],
        );
      }
      await client.query("COMMIT");
      return config;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  async connection(
    id: string,
    database: Pool | PoolClient = this.pool,
  ): Promise<MetaConnection> {
    const row = (
      await database.query("SELECT * FROM meta_connections WHERE id=$1", [id])
    ).rows[0];
    if (!row || !row.enabled) return metaFail(403, "META_PILOT_DISABLED");
    const stored = metaConnection(
      this.protection.open(
        "connection:" + id + ":" + String(row.tenant_id),
        row.configuration as string,
      ),
    );
    const config = { ...stored, enabled: row.enabled as boolean };
    if (
      config.id !== id ||
      config.tenant_id !== row.tenant_id ||
      config.application_id !== row.application_id ||
      config.version_id !== row.version_id ||
      config.binding_id !== row.binding_id ||
      config.app_slot !== row.app_slot ||
      config.waba_id !== row.waba_id ||
      config.phone_number_id !== row.phone_number_id
    )
      metaFail(503, "META_CONNECTION_CONFLICT");
    activeMetaConnection(config, this.clock());
    return config;
  }
  async enable(id: string, enabled: boolean, approval: string) {
    if (
      !/^[a-f0-9]{32}$/.test(id) ||
      approval !== (enabled ? "activate:" : "disable:") + id
    )
      metaFail(403, "META_ACTIVATION_APPROVAL_REQUIRED");
    const result = await this.pool.query(
      "UPDATE meta_connections SET enabled=$2 WHERE id=$1",
      [id, enabled],
    );
    if (result.rowCount !== 1) metaFail(404, "META_CONNECTION_NOT_FOUND");
    if (enabled) {
      try {
        await this.connection(id);
      } catch (error) {
        await this.pool.query(
          "UPDATE meta_connections SET enabled=false WHERE id=$1",
          [id],
        );
        throw error;
      }
    }
  }
  async connections(slot: string) {
    const rows = (
      await this.pool.query(
        "SELECT id FROM meta_connections WHERE app_slot=$1 AND enabled=true ORDER BY id LIMIT 11",
        [slot],
      )
    ).rows;
    if (!rows.length || rows.length > 10)
      return metaFail(403, "META_APP_DENIED");
    const configs = await Promise.all(
      rows.map((row) => this.connection(row.id as string)),
    );
    if (
      new Set(
        configs.map((cfg) =>
          JSON.stringify([
            cfg.app_id,
            cfg.secrets.app_secret,
            cfg.secrets.verify_token,
          ]),
        ),
      ).size !== 1
    )
      metaFail(503, "META_APP_CONFIGURATION_CONFLICT");
    return configs;
  }
  async publication(
    config: MetaConnection,
    database: Pool | PoolClient = this.pool,
    requireBinding = true,
  ): Promise<ChannelPublication> {
    const row = (
      await database.query(
        `SELECT v.document version,a.document app FROM studio_versions v JOIN studio_applications a ON a.id=v.application_id
       WHERE v.application_id=$1 AND v.id=$2 AND a.tenant_id=$3`,
        [config.application_id, config.version_id, config.tenant_id],
      )
    ).rows[0];
    if (!row) return metaFail(403, "META_PUBLICATION_DENIED");
    const version = JSON.parse(row.version as string) as StudioVersion;
    const app = JSON.parse(row.app as string) as {
      id: string;
      tenant_id: string;
      status: string;
    };
    if (
      app.id !== config.application_id ||
      app.tenant_id !== config.tenant_id ||
      app.status !== "active" ||
      version.id !== config.version_id ||
      version.fingerprint !== config.fingerprint ||
      digest(parseJson(version.definition)) !== config.fingerprint
    )
      metaFail(409, "META_PUBLICATION_MISMATCH");
    // This first transport pilot cannot grant or execute external business operations.
    const capabilities = parseJson(version.capabilities);
    if (!Array.isArray(capabilities) || capabilities.length)
      metaFail(403, "META_PILOT_CAPABILITIES_NOT_APPROVED");
    let binding: ChannelBinding = {
      id: config.binding_id,
      name: "Restricted Meta WhatsApp pilot",
      channel: "whatsapp",
      enabled: false,
      version_id: version.id,
      account_id: config.id,
      account_mode: config.ownership,
      responses: {},
    };
    if (requireBinding) {
      const record = (
        await database.query(
          "SELECT document FROM connect_bindings WHERE id=$1 AND application_id=$2 AND tenant_id=$3 AND version_id=$4",
          [
            config.binding_id,
            config.application_id,
            config.tenant_id,
            config.version_id,
          ],
        )
      ).rows[0];
      if (!record) return metaFail(403, "META_BINDING_DENIED");
      binding = JSON.parse(record.document as string) as ChannelBinding;
      if (
        binding.id !== config.binding_id ||
        binding.version_id !== config.version_id ||
        binding.account_id !== config.id ||
        binding.enabled !== false ||
        binding.local_active ||
        binding.channel !== "whatsapp" ||
        Object.keys(binding.responses ?? {}).length
      )
        metaFail(403, "META_BINDING_DENIED");
    }
    return {
      tenant_id: config.tenant_id,
      application_id: config.application_id,
      binding,
      version,
    };
  }
  eventId(item: MetaItem) {
    return this.protection.identify(
      "event",
      JSON.stringify([
        item.connection.id,
        item.event.kind,
        item.event.id,
        ...(item.event.kind === "status"
          ? [item.event.status, item.event.at]
          : []),
      ]),
    );
  }
  async optedOut(
    connection: string,
    recipient: string,
    database: Pool | PoolClient = this.pool,
  ) {
    return (
      (
        await database.query(
          `SELECT 1 FROM meta_inbox WHERE connection_id=$1 AND recipient_id=$2
       AND code='META_RECIPIENT_OPTED_OUT' LIMIT 1`,
          [connection, recipient],
        )
      ).rows.length > 0
    );
  }
  private async optOut(slot: string, items: MetaItem[]) {
    const recipients = [
      ...new Map(
        items.map((item) => [
          item.connection.id + ":" + item.recipient.id,
          item,
        ]),
      ).entries(),
    ].sort(([a], [b]) => a.localeCompare(b));
    if (!recipients.length) return;
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL statement_timeout='5s'");
      await client.query("SET LOCAL lock_timeout='2s'");
      for (const [scope] of recipients)
        await client.query("SELECT pg_advisory_xact_lock($1::bigint)", [
          advisoryLockId("meta.recipient:" + scope).toString(),
        ]);
      const receipt = this.protection.identify("consent", slot);
      await client.query(
        "INSERT INTO meta_webhooks VALUES($1,$2,$3,$4) ON CONFLICT(id) DO NOTHING",
        [
          receipt,
          slot,
          this.clock(),
          this.protection.seal(
            "webhook:" + slot + ":" + receipt,
            '{"purpose":"recipient_opt_out"}',
          ),
        ],
      );
      for (const [scope, item] of recipients) {
        const current = await this.connection(item.connection.id, client);
        if (
          current.app_slot !== slot ||
          digest(current) !== digest(item.connection)
        )
          metaFail(409, "META_CONNECTION_CONFLICT");
        const id = this.protection.identify("optout", scope);
        await client.query(
          `INSERT INTO meta_inbox(connection_id,id,webhook_id,recipient_id,digest,payload,state,due_at,code)
           VALUES($1,$2,$3,$4,$5,$6,'blocked',$7,'META_RECIPIENT_OPTED_OUT')
           ON CONFLICT(connection_id,id) DO NOTHING`,
          [
            current.id,
            id,
            receipt,
            item.recipient.id,
            digest({ purpose: "recipient_opt_out", scope }),
            this.protection.seal("inbox:" + current.id + ":" + id, {
              purpose: "recipient_opt_out",
            }),
            this.clock(),
          ],
        );
        await client.query(
          `UPDATE meta_outbox SET status='blocked',code='META_RECIPIENT_OPTED_OUT'
           WHERE connection_id=$1 AND recipient_id=$2 AND status='queued'`,
          [current.id, item.recipient.id],
        );
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    for (const [, item] of recipients) {
      const blocked = await this.pool.query<{ id: string }>(
        `SELECT id FROM meta_outbox WHERE connection_id=$1 AND recipient_id=$2
         AND status='blocked' AND code='META_RECIPIENT_OPTED_OUT'`,
        [item.connection.id, item.recipient.id],
      );
      for (const row of blocked.rows)
        await this.mirror(row.id, "failed", null);
    }
  }
  async accept(slot: string, bytes: Buffer, items: MetaItem[]) {
    await this.optOut(
      slot,
      items.filter(
        ({ event }) =>
          event.kind === "message" &&
          event.input?.type === "text" &&
          ["STOP", "ARRET", "UNSUBSCRIBE"].includes(
            event.input.value
              .normalize("NFD")
              .replace(/\p{M}/gu, "")
              .trim()
              .toUpperCase(),
          ),
      ),
    );
    const accepted: MetaItem[] = [];
    for (const item of items)
      if (
        item.event.kind !== "message" ||
        !(await this.optedOut(item.connection.id, item.recipient.id))
      )
        accepted.push(item);
    if (!accepted.length) return;
    const rawDigest = createHash("sha256").update(bytes).digest("hex");
    const id = this.protection.identify("webhook", slot + ":" + rawDigest);
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL statement_timeout='5s'");
      await client.query("SELECT pg_advisory_xact_lock($1)", [
        advisoryLockId("meta.ingress:" + slot).toString(),
      ]);
      const duplicate = (
        await client.query("SELECT 1 FROM meta_webhooks WHERE id=$1", [id])
      ).rows.length;
      if (!duplicate) {
        if (
          Number(
            (
              await client.query(
                "SELECT count(*) n FROM meta_webhooks WHERE app_slot=$1 AND id<>$2",
                [slot, this.protection.identify("consent", slot)],
              )
            ).rows[0].n,
          ) >= 256
        )
          metaFail(503, "META_PILOT_RECEIPT_LIMIT");
        await client.query("INSERT INTO meta_webhooks VALUES($1,$2,$3,$4)", [
          id,
          slot,
          this.clock(),
          this.protection.seal(
            "webhook:" + slot + ":" + id,
            bytes.toString("utf8"),
          ),
        ]);
        for (const item of accepted) {
          const current = await this.connection(item.connection.id, client);
          if (digest(current) !== digest(item.connection))
            metaFail(409, "META_CONNECTION_CONFLICT");
          const key = this.eventId(item);
          const eventDigest = digest(item.event);
          const previous = (
            await client.query(
              "SELECT digest FROM meta_inbox WHERE connection_id=$1 AND id=$2",
              [current.id, key],
            )
          ).rows[0];
          if (previous) {
            if (previous.digest !== eventDigest)
              metaFail(409, "META_REPLAY_CONFLICT");
            continue;
          }
          if (
            Number(
              (
                await client.query(
                  "SELECT count(*) n FROM meta_inbox WHERE connection_id=$1",
                  [current.id],
                )
              ).rows[0].n,
            ) >= 512
          )
            metaFail(503, "META_PILOT_RECEIPT_LIMIT");
          await client.query(
            `INSERT INTO meta_inbox(connection_id,id,webhook_id,recipient_id,digest,payload,due_at)
             VALUES($1,$2,$3,$4,$5,$6,$7)`,
            [
              current.id,
              key,
              id,
              item.recipient.id,
              eventDigest,
              this.protection.seal(
                "inbox:" + current.id + ":" + key,
                item.event,
              ),
              this.clock(),
            ],
          );
        }
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  async locked<T>(
    connection: string,
    recipient: string,
    work: (client: PoolClient) => Promise<T>,
  ) {
    const client = await this.pool.connect();
    const lock = advisoryLockId(
      "meta.recipient:" + connection + ":" + recipient,
    ).toString();
    let locked = false;
    try {
      await client.query("SET lock_timeout='2s'");
      await client.query("SELECT pg_advisory_lock($1::bigint)", [lock]);
      locked = true;
      return await work(client);
    } finally {
      try {
        if (locked)
          await client.query("SELECT pg_advisory_unlock($1::bigint)", [lock]);
        await client.query("RESET lock_timeout");
        client.release();
      } catch {
        client.release(true);
      }
    }
  }
  async session(id: string, client: PoolClient) {
    const row = (
      await client.query(
        "SELECT document FROM connect_channel_sessions WHERE id=$1",
        [id],
      )
    ).rows[0];
    return row
      ? (JSON.parse(row.document as string) as ChannelSession)
      : undefined;
  }
  async receipt(connection: string, message: string, client: PoolClient) {
    const row = (
      await client.query(
        "SELECT response FROM connect_channel_receipts WHERE scope=$1 AND message_id=$2",
        ["whatsapp:" + connection, message],
      )
    ).rows[0];
    return row?.response
      ? (JSON.parse(row.response as string) as ChannelConversation)
      : undefined;
  }
  async mirror(
    id: string,
    status: WhatsAppDelivery,
    providerId: string | null,
  ) {
    const row = (
      await this.pool.query("SELECT session_id FROM meta_outbox WHERE id=$1", [
        id,
      ])
    ).rows[0];
    if (!row) return;
    const client = await this.pool.connect();
    const lock = advisoryLockId("channel:" + String(row.session_id)).toString();
    try {
      await client.query("SELECT pg_advisory_lock($1::bigint)", [lock]);
      await client.query("BEGIN");
      const session = await this.session(row.session_id as string, client);
      if (session?.outbound[id]) {
        session.outbound[id]!.status = status;
        if (providerId) session.outbound[id]!.provider_id = providerId;
        await client.query(
          "UPDATE connect_channel_sessions SET document=$1 WHERE id=$2",
          [JSON.stringify(session), session.id],
        );
        await client.query(
          "UPDATE connect_channel_outbound SET document=$1 WHERE id=$2 AND session_id=$3",
          [JSON.stringify(session.outbound[id]), id, session.id],
        );
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      try {
        await client.query("SELECT pg_advisory_unlock($1::bigint)", [lock]);
        client.release();
      } catch {
        client.release(true);
      }
    }
  }
  event(row: MetaInboxRecord) {
    return this.protection.open<MetaEvent>(
      "inbox:" + row.connection_id + ":" + row.id,
      row.payload,
    );
  }
}
