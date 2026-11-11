import { timingSafeEqual } from "node:crypto";
import type { PoolClient } from "pg";
import type {
  ChannelConversation,
  WhatsAppDelivery,
} from "@servinexa/contracts";
import {
  CanonicalChannels,
  channelSessionId,
} from "../application/channels.js";
import { ControlRejected } from "../application/control-plane.js";
import {
  metaFail,
  metaInput,
  renderMeta,
  type MetaConnection,
  type MetaEvent,
} from "../application/meta-whatsapp.js";
import type { MetaSender } from "./meta-graph.js";
import {
  PostgresMetaStore,
  type MetaInboxRecord,
  type MetaOutboxRecord,
} from "./meta-whatsapp-store.js";

export class MetaWorker {
  constructor(
    readonly store: PostgresMetaStore,
    readonly channels: CanonicalChannels,
    readonly sender: MetaSender,
  ) {}
  callback(connection: string, outbound: string) {
    return (
      outbound +
      "." +
      this.store.protection.identify("callback", connection + ":" + outbound)
    );
  }
  async runOnce() {
    const inbox = (
      await this.store.pool.query<MetaInboxRecord>(
        "SELECT * FROM meta_inbox WHERE state='pending' AND due_at<=$1 ORDER BY ordinal LIMIT 20",
        [this.store.clock()],
      )
    ).rows;
    for (const candidate of inbox) {
      try {
        await this.store.locked(
          candidate.connection_id,
          candidate.recipient_id,
          async (client) => {
            const row = (
              await client.query<MetaInboxRecord>(
                "SELECT * FROM meta_inbox WHERE connection_id=$1 AND id=$2 AND state='pending'",
                [candidate.connection_id, candidate.id],
              )
            ).rows[0];
            if (!row) return;
            try {
              const config = await this.store.connection(
                row.connection_id,
                client,
              );
              const event = this.store.event(row);
              if (event.kind === "message")
                await this.message(client, config, row, event);
              else await this.status(client, config, row, event);
            } catch (error) {
              await client.query("ROLLBACK");
              const permanent =
                error instanceof ControlRejected &&
                error.status < 500 &&
                ![
                  "META_OUTBOUND_PENDING",
                  "META_STATUS_NOT_CORRELATED",
                  "CHANNEL_BUSY",
                ].includes(error.code);
              const attempts = row.attempts + 1;
              await client.query(
                `UPDATE meta_inbox SET attempts=$3,state=$4,due_at=$5,code=$6
               WHERE connection_id=$1 AND id=$2 AND state='pending'`,
                [
                  row.connection_id,
                  row.id,
                  attempts,
                  permanent || attempts >= 5 ? "blocked" : "pending",
                  this.store.clock() + 2 ** attempts,
                  error instanceof ControlRejected
                    ? error.code
                    : "META_PROCESSING_INTERRUPTED",
                ],
              );
            }
          },
        );
      } catch {
        // A busy recipient or unavailable database leaves its durable item pending.
      }
    }
    const outbox = (
      await this.store.pool.query<MetaOutboxRecord>(
        "SELECT * FROM meta_outbox WHERE status='queued' AND due_at<=$1 ORDER BY due_at,id LIMIT 20",
        [this.store.clock()],
      )
    ).rows;
    for (const item of outbox) {
      try {
        await this.store.locked(
          item.connection_id,
          item.recipient_id,
          (client) => this.dispatch(client, item.id),
        );
      } catch {
        // A committed unknown send is never selected again.
      }
    }
  }
  private async done(client: PoolClient, row: MetaInboxRecord) {
    await client.query(
      "UPDATE meta_inbox SET state='done',code=NULL WHERE connection_id=$1 AND id=$2",
      [row.connection_id, row.id],
    );
  }
  private async message(
    client: PoolClient,
    config: MetaConnection,
    row: MetaInboxRecord,
    event: Extract<MetaEvent, { kind: "message" }>,
  ) {
    if (await this.store.optedOut(config.id, row.recipient_id, client))
      return metaFail(403, "META_RECIPIENT_OPTED_OUT");
    if (!event.input) return metaFail(422, "META_UNSUPPORTED_MESSAGE");
    const now = this.store.clock();
    if (event.at > now + 30 || event.at < now - 604800)
      metaFail(409, "META_EVENT_TIME_INVALID");
    const recipient = config.recipients.find(
      (value) => value.id === row.recipient_id,
    );
    if (!recipient) return metaFail(403, "META_RECIPIENT_DENIED");
    const publication = await this.store.publication(config, client);
    const identify = this.channels.options.identify;
    const owner = identify(
      "meta.owner",
      config.tenant_id + ":" + config.id + ":" + recipient.id,
    );
    const external = identify(
      "meta.conversation",
      config.id + ":" + recipient.id,
    );
    const message = identify("meta.message", config.id + ":" + event.id);
    const sessionId = channelSessionId(
      identify,
      "whatsapp",
      config.binding_id,
      owner,
      external,
    );
    const previous = await this.store.receipt(config.id, message, client);
    const session = await this.store.session(sessionId, client);
    await this.channels.options.control.lifecycle.assertServing(
      config.tenant_id,
      config.application_id,
      session?.version.id ?? config.version_id,
      !!session,
      "production",
    );
    let view: ChannelConversation;
    if (previous) view = previous;
    else {
      const current = await this.store.session(sessionId, client);
      if (
        current &&
        (current.tenant_id !== config.tenant_id ||
          current.binding.id !== config.binding_id ||
          current.version.id !== config.version_id)
      )
        metaFail(403, "META_CONVERSATION_DENIED");
      const sequence =
        current?.prepared?.message_id === message
          ? current.prepared.sequence
          : (current?.last_sequence ?? -1) + 1;
      if (sequence >= config.max_turns) metaFail(403, "META_PILOT_TURN_LIMIT");
      const last = (
        await client.query<MetaOutboxRecord>(
          `SELECT * FROM meta_outbox WHERE connection_id=$1 AND recipient_id=$2
         ORDER BY sequence DESC LIMIT 1`,
          [config.id, recipient.id],
        )
      ).rows[0];
      if (
        current?.last &&
        (!last ||
          !["accepted", "sent", "delivered", "read"].includes(last.status))
      )
        metaFail(409, "META_OUTBOUND_PENDING");
      const mapped = current?.last ? metaInput(event, current.last, last) : {};
      view = await this.channels.publishedMockTurn(publication, {
        conversation: external,
        owner,
        message,
        locale: config.locale,
        sequence,
        sent_at: event.at,
        ...mapped,
      });
    }
    const id = identify("channel.outbound", view.id + ":" + view.sequence);
    const payload = {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      messaging_account_id: config.waba_id,
      ...(recipient.bsuid
        ? { recipient: recipient.bsuid }
        : { to: recipient.phone }),
      biz_opaque_callback_data: this.callback(config.id, id),
      ...renderMeta(view, id),
    };
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO meta_outbox(id,connection_id,session_id,recipient_id,sequence,payload,due_at,last_inbound_at)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(id) DO NOTHING`,
      [
        id,
        config.id,
        view.id,
        recipient.id,
        view.sequence,
        this.store.protection.seal("outbox:" + config.id + ":" + id, payload),
        now,
        event.at,
      ],
    );
    await this.done(client, row);
    await client.query("COMMIT");
  }
  private async status(
    client: PoolClient,
    config: MetaConnection,
    row: MetaInboxRecord,
    event: Extract<MetaEvent, { kind: "status" }>,
  ) {
    let outbound = (
      await client.query<MetaOutboxRecord>(
        "SELECT * FROM meta_outbox WHERE connection_id=$1 AND recipient_id=$2 AND provider_id=$3",
        [config.id, row.recipient_id, event.id],
      )
    ).rows[0];
    if (!outbound && event.callback) {
      const [id] = event.callback.split(".");
      if (/^[a-f0-9]{32}$/.test(id ?? "")) {
        const expected = this.callback(config.id, id!);
        if (
          Buffer.byteLength(expected) === Buffer.byteLength(event.callback) &&
          timingSafeEqual(Buffer.from(expected), Buffer.from(event.callback))
        )
          outbound = (
            await client.query<MetaOutboxRecord>(
              `SELECT * FROM meta_outbox WHERE id=$1 AND connection_id=$2 AND recipient_id=$3
             AND attempts>0 AND status IN ('unknown','accepted','sent','delivered','read','failed')`,
              [id, config.id, row.recipient_id],
            )
          ).rows[0];
      }
    }
    if (!outbound) return metaFail(409, "META_STATUS_NOT_CORRELATED");
    if (outbound.provider_id && outbound.provider_id !== event.id)
      metaFail(409, "META_STATUS_CONFLICT");
    const ranks: Record<string, number> = {
      queued: 0,
      unknown: 0,
      accepted: 1,
      sent: 2,
      failed: 2,
      delivered: 3,
      read: 4,
      blocked: 0,
    };
    const status =
      ranks[event.status]! > ranks[outbound.status]! ||
      (event.status === "failed" &&
        ["accepted", "sent"].includes(outbound.status))
        ? event.status
        : outbound.status;
    if (status === "blocked") return metaFail(409, "META_STATUS_CONFLICT");
    await client.query("BEGIN");
    await client.query(
      "UPDATE meta_outbox SET status=$2,provider_id=$3,code=NULL WHERE id=$1",
      [outbound.id, status, event.id],
    );
    await this.done(client, row);
    await client.query("COMMIT");
    await this.store.mirror(outbound.id, status, event.id);
  }
  private async dispatch(client: PoolClient, id: string) {
    const row = (
      await client.query<MetaOutboxRecord>(
        "SELECT * FROM meta_outbox WHERE id=$1 AND status='queued' AND due_at<=$2",
        [id, this.store.clock()],
      )
    ).rows[0];
    if (!row) return;
    if (
      await this.store.optedOut(row.connection_id, row.recipient_id, client)
    ) {
      await client.query(
        "UPDATE meta_outbox SET status='blocked',code='META_RECIPIENT_OPTED_OUT' WHERE id=$1",
        [id],
      );
      await this.store.mirror(id, "failed", null);
      return;
    }
    let config: MetaConnection;
    try {
      config = await this.store.connection(row.connection_id, client);
    } catch {
      await client.query(
        "UPDATE meta_outbox SET status='blocked',code='META_PILOT_DISABLED' WHERE id=$1",
        [id],
      );
      return;
    }
    if (
      this.store.clock() - row.last_inbound_at >= 86400 ||
      row.attempts >= 3
    ) {
      await client.query(
        "UPDATE meta_outbox SET status='blocked',code='META_SEND_POLICY_BLOCKED' WHERE id=$1",
        [id],
      );
      return;
    }
    if (
      (
        await client.query(
          `SELECT 1 FROM meta_outbox WHERE connection_id=$1 AND recipient_id=$2 AND sequence<$3
       AND status IN ('queued','unknown') LIMIT 1`,
          [config.id, row.recipient_id, row.sequence],
        )
      ).rows.length
    )
      return;
    await this.store.publication(config, client);
    await this.channels.options.control.lifecycle.assertServing(
      config.tenant_id,
      config.application_id,
      config.version_id,
      true,
      "production",
    );
    const payload = this.store.protection.open<Record<string, unknown>>(
      "outbox:" + config.id + ":" + id,
      row.payload,
    );
    await client.query(
      "UPDATE meta_outbox SET status='unknown',attempts=attempts+1 WHERE id=$1",
      [id],
    );
    await this.store.mirror(id, "unknown", null);
    const signal = AbortSignal.timeout(5000);
    let status: WhatsAppDelivery = "unknown";
    let provider: string | null = null;
    try {
      const result = await this.sender.send(config, payload, signal);
      if (result.kind === "accepted") {
        status = "accepted";
        provider = result.provider_id;
      } else if (result.kind === "rejected") {
        status =
          result.retry_after && row.attempts + 1 < 3 ? "queued" : "failed";
        await client.query("UPDATE meta_outbox SET due_at=$2 WHERE id=$1", [
          id,
          this.store.clock() + (result.retry_after ?? 0),
        ]);
      }
    } catch {
      /* No response is not proof of non-acceptance. */
    }
    await client.query(
      "UPDATE meta_outbox SET status=$2,provider_id=$3 WHERE id=$1 AND status='unknown'",
      [id, status, provider],
    );
    const latest = (
      await client.query<MetaOutboxRecord>(
        "SELECT * FROM meta_outbox WHERE id=$1",
        [id],
      )
    ).rows[0]!;
    if (latest.status !== "blocked")
      await this.store.mirror(id, latest.status, latest.provider_id);
  }
}
