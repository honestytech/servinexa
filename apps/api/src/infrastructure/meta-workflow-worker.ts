import type { Pool, PoolClient } from "pg";
import {
  canonicalJson,
  parseJson,
  type JsonObject,
} from "@servinexa/contracts";
import { validateChannelInputText, type CanonicalChannels } from "../application/channels.js";
import { ControlRejected } from "../application/control-policy.js";
import {
  nativeWhatsAppInput,
} from "../application/native-whatsapp-presentation.js";
import { metaCartRequest, metaCommerceMessage } from "../application/meta-commerce.js";
import type { MetaWebhookIngressConfiguration } from "../config/meta-webhook.js";
import type { MetaWorkflowConnection } from "../config/meta-workflow.js";
import { ProductionGrantExpired, type ProductionService } from "../application/production.js";
import {
  MetaProtection,
  sendMetaGraphMessage,
  type MetaSendResult,
} from "./meta-graph.js";
import type { MetaWorkflowRuntime } from "./meta-workflow-runtime.js";
import { NativeWhatsAppLeaseBusy, PostgresNativeWhatsAppStore } from "./native-whatsapp-store.js";
import { advisoryLockId } from "./postgres-journal.js";
import type { AcceptedMetaWebhookEvent } from "./meta-webhook-ingress.js";
import type { ManagedMetaRegistry } from "../application/managed-meta.js";
import { isStaticMetaExecutionProofDenial } from "./static-meta-execution-proof.js";
import { MetaCatalogGraphClient, MetaCatalogGraphError } from "./meta-catalog-graph.js";
import type { MeterConversation } from "./runtime-meter.js";
import { isTransientInput, TransientInputProtection } from "./transient-input-protection.js";

type Inbox = {
  event_key: string;
  payload: string;
  content_digest: string;
  received_at: number;
  peer_hash: string;
  input_configuration_digest?: string | null;
};
type Outbox = Inbox & {
  scope_digest: string;
  state: string;
  peer_hash: string;
  attempts: number;
};
export type MetaWorkflowSender = (
  item: MetaWorkflowConnection,
  payload: Record<string, unknown>,
  token: string,
  signal: AbortSignal,
) => Promise<MetaSendResult>;
const object = (value: unknown): JsonObject => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new ControlRejected(422, "META_WORKFLOW_UNSUPPORTED_MESSAGE");
  return value as JsonObject;
};
const terminalAuthorityFailure = (error: unknown, scopedStatic: boolean): error is ControlRejected =>
  error instanceof ProductionGrantExpired ||
  (error instanceof ControlRejected && error.code === "META_WORKFLOW_APPROVAL_EXPIRED") ||
  (scopedStatic && isStaticMetaExecutionProofDenial(error));
export class MetaWorkflowWorker {
  private readonly protection: MetaProtection;
  private readonly turns: PostgresNativeWhatsAppStore;
  private readonly transient: TransientInputProtection;
  constructor(
    private readonly options: {
      pool: Pool;
      key: Uint8Array;
      clock: () => number;
      ingress: MetaWebhookIngressConfiguration;
      runtime: MetaWorkflowRuntime;
      channels: CanonicalChannels;
      production: ProductionService;
      sender?: MetaWorkflowSender;
      verifyCatalog?: (item: MetaWorkflowConnection, token: string) => Promise<void>;
      managed?: ManagedMetaRegistry<PoolClient, MetaWorkflowConnection>;
      meter?: MeterConversation;
      transientInputs?: TransientInputProtection;
    },
  ) {
    if ((options.sender || options.verifyCatalog) && process.env.NODE_ENV !== "test")
      throw new Error("Owned Meta sender fixture only");
    this.protection = new MetaProtection(options.key);
    this.transient = options.transientInputs ?? new TransientInputProtection();
    this.turns = new PostgresNativeWhatsAppStore(
      options.pool,
      options.key,
      options.clock,
      "meta",
      this.transient,
    );
  }
  private protectedInputs(item: MetaWorkflowConnection) {
    if (item.privacy_inputs) return item.privacy_inputs.some(input => input.fields.length > 0);
    return item.integrations.some((integration) =>
      integration.tenant_id === item.tenant_id && !!integration.sensitive_inputs?.length);
  }
  private inputPurpose(item: MetaWorkflowConnection, eventKey: string) {
    return "meta.workflow.input.v1:" + canonicalJson([...this.scope(item), eventKey]);
  }
  /** Run before the ingress' durable seal and first INSERT (including its WAL). */
  async protectIngress(client: PoolClient, source: AcceptedMetaWebhookEvent, payload: string) {
    if (source.event.kind === "status") return payload;
    const account = source.event.account;
    const superseded = await this.options.managed?.hasBinding?.({
      tenantId: account.tenantId, applicationId: account.applicationId, connectionId: account.connectionId,
    }, client);
    const item = await this.options.managed?.connection({
        tenantId: account.tenantId, applicationId: account.applicationId,
        connectionId: account.connectionId,
      }, client) ?? (!superseded ? this.options.runtime.connections.find((candidate) =>
      candidate.tenant_id === account.tenantId &&
      candidate.application_id === account.applicationId &&
      candidate.provider_connection_id === account.connectionId) : undefined);
    const dropped = () => ({
      payload: canonicalJson({
        protected_input_dropped: "META_WORKFLOW_INPUT_NOT_QUEUEABLE",
        submitted_prices_digest: this.protection.identify(
          "webhook-ingress.submitted-prices.v1", canonicalJson(source.event.submittedPrices ?? null)),
      }),
      quarantine: true,
    });
    if (source.event.kind === "unsupported" || !item) return dropped();
    if (item.provider_revision !== account.revision ||
      source.receivedAt < item.approved_at || source.receivedAt >= item.expires_at)
      return dropped();
    if (this.protectedInputs(item)) {
      const event = object(object(parseJson(source.event.record)).event);
      if (event.type !== "text" && !(event.type === "order" && item.commerce?.accept_order_requests))
        return dropped();
    }
    try {
      this.options.runtime.executionFence(item);
    } catch (error) {
      if (isStaticMetaExecutionProofDenial(error)) return dropped();
      throw error;
    }
    if (!this.protectedInputs(item))
      return payload;
    const purpose = "meta.workflow.input.v1:" + canonicalJson([
      this.options.ingress.appSlot, account.tenantId, account.applicationId, account.connectionId, source.eventKey,
    ]);
    const envelope = this.transient.seal(account.tenantId, purpose, payload);
    return { payload: canonicalJson({
      protected_input: envelope,
      submitted_prices_digest: this.protection.identify(
        "webhook-ingress.submitted-prices.v1", canonicalJson(source.event.submittedPrices ?? null)),
    }), retire: () => this.transient.retireGeneration(envelope.generation) };
  }
  private scope(item: MetaWorkflowConnection) {
    return [
      this.options.ingress.appSlot,
      item.tenant_id,
      item.application_id,
      item.provider_connection_id,
    ];
  }
  private fingerprint(item: MetaWorkflowConnection) {
    const fence = this.options.runtime.executionFence(item);
    if (fence) return fence.configuration_digest;
    return this.protection.identify(
      "meta.workflow.scope.v1",
      canonicalJson(
        Object.fromEntries(
          Object.entries(item).filter(
            ([key]) =>
              !["approved_at", "expires_at", "approval_ref"].includes(key),
          ),
        ),
      ),
    );
  }
  async enqueue(client: PoolClient, source: AcceptedMetaWebhookEvent) {
    const account = source.event.account;
    const fixed = this.options.runtime.connections.find(
      (item) =>
        item.tenant_id === account.tenantId &&
        item.application_id === account.applicationId &&
        item.provider_connection_id === account.connectionId &&
        item.provider_revision === account.revision,
    );
    const managed = await this.options.managed?.connection({
      tenantId: account.tenantId,
      applicationId: account.applicationId,
      connectionId: account.connectionId,
    }, client);
    const superseded = await this.options.managed?.hasBinding?.({
      tenantId: account.tenantId, applicationId: account.applicationId, connectionId: account.connectionId,
    }, client);
    const item = managed ?? (!superseded ? fixed : undefined);
    if (
      !item ||
      source.event.kind !== "message" ||
      source.receivedAt < item.approved_at
    )
      return;
    const record = object(parseJson(source.event.record));
    const event = object(record.event);
    const peer = this.protection.identify(
      "meta.workflow.peer.v1",
      canonicalJson([
        ...this.scope(item),
        event.from_user_id ?? event.from ?? source.eventKey,
      ]),
    );
    let fence: ReturnType<MetaWorkflowRuntime["executionFence"]>;
    try {
      fence = this.options.runtime.executionFence(item);
    } catch (error) {
      if (fixed && this.options.runtime.requiresInputProof(item) && isStaticMetaExecutionProofDenial(error)) return;
      throw error;
    }
    if (fence?.source === "static") await client.query(
      `INSERT INTO servinexa_meta_workflow_queue
      (app_slot,tenant_id,application_id,connection_id,event_key,peer_hash,state,due_at,input_configuration_digest)
      VALUES($1,$2,$3,$4,$5,$6,'pending',$7,$8) ON CONFLICT DO NOTHING`,
      [...this.scope(item), source.eventKey, peer, source.receivedAt, fence.configuration_digest],
    );
    else await client.query(
      `INSERT INTO servinexa_meta_workflow_queue
      (app_slot,tenant_id,application_id,connection_id,event_key,peer_hash,state,due_at)
      VALUES($1,$2,$3,$4,$5,$6,'pending',$7) ON CONFLICT DO NOTHING`,
      [...this.scope(item), source.eventKey, peer, source.receivedAt],
    );
    if (managed) await this.options.managed?.wake(client, {
      tenantId: account.tenantId, applicationId: account.applicationId, connectionId: account.connectionId,
    }, source.receivedAt);
  }
  async runOnce() {
    const result = { processed: 0, accepted: 0, unknown: 0, failed: 0 };
    const managed = await this.options.managed?.ready(20) ?? [];
    const fixed: MetaWorkflowConnection[] = [];
    for (const item of this.options.runtime.connections)
      if (!await this.options.managed?.hasBinding?.({
        tenantId: item.tenant_id, applicationId: item.application_id,
        connectionId: item.provider_connection_id,
      })) fixed.push(item);
    for (const item of [...fixed, ...managed]) {
      const lock = await this.options.pool.connect();
      const id = advisoryLockId(
        "meta.workflow.connection:" + item.provider_connection_id,
      ).toString();
      let held = false;
      try {
        held =
          (await lock.query("SELECT pg_try_advisory_lock($1) held", [id]))
            .rows[0].held === true;
        if (!held) continue;
        const scope = this.scope(item);
        const proof = this.options.runtime.requiresInputProof(item)
          ? "q.input_configuration_digest" : "NULL::text";
        const rows = (
          await lock.query<Inbox>(
            `SELECT i.event_key,i.payload,i.content_digest,i.received_at,q.peer_hash,${proof} input_configuration_digest
          FROM (SELECT DISTINCT ON(peer_hash) * FROM servinexa_meta_workflow_queue
            WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4 AND state='pending'
            ORDER BY peer_hash,ordinal) q
          JOIN servinexa_meta_webhook_inbox i USING(app_slot,tenant_id,application_id,connection_id,event_key)
          WHERE q.due_at <= $5 ORDER BY q.ordinal LIMIT 20`,
            [...scope, this.options.clock()],
          )
        ).rows;
        for (const row of rows) {
          try {
            let retainInput = false;
            try {
              await this.process(item, row);
            } catch (error) {
              retainInput = error instanceof ControlRejected && error.code === "META_WORKFLOW_RUNTIME_CAPACITY";
              throw error;
            } finally {
              if (!retainInput) {
                this.transient.retire(this.inputPurpose(item, row.event_key));
                this.transient.retire(item.provider_connection_id + ":" + row.event_key);
              }
            }
            result.processed++;
          } catch (error) {
            const code =
              error instanceof ControlRejected
                ? error.code
                : "META_WORKFLOW_PROCESSING_INTERRUPTED";
            if (
              [
                "META_WORKFLOW_REPLY_UNRESOLVED",
                "META_WORKFLOW_RESTART_REQUIRED",
                "NATIVE_WHATSAPP_RECOVERY_REQUIRED",
              ].includes(code)
            )
              await lock.query(
                `UPDATE servinexa_meta_workflow_queue SET state='blocked',code=$3
                WHERE connection_id=$1 AND peer_hash=$2 AND state='pending'
                  AND ($4::text IS NULL OR event_key=$4)`,
                [
                  item.provider_connection_id,
                  row.peer_hash,
                  code,
                  code === "META_WORKFLOW_RESTART_REQUIRED"
                    ? row.event_key
                    : null,
                ],
              );
            else {
              const permanent = code !== "META_WORKFLOW_RUNTIME_CAPACITY" && (this.protectedInputs(item) ||
                terminalAuthorityFailure(error, this.options.runtime.requiresInputProof(item)) || [
                "META_WORKFLOW_EXECUTION_CHANGED",
                "META_WORKFLOW_UNSUPPORTED_MESSAGE",
                "META_WORKFLOW_ROUTE_CHANGED",
                "META_PROTECTED_RECORD_INVALID",
                "NATIVE_WHATSAPP_REPLAY_CONFLICT",
                "META_WORKFLOW_CONVERSATION_CHANGED",
                "CHANNEL_EVENT_ORDER",
                "INVALID_CHANNEL_INPUT",
                "CHANNEL_RENDER_LIMIT",
                "META_COMMERCE_INVALID",
                "META_COMMERCE_DISABLED",
                "TRANSIENT_INPUT_UNAVAILABLE",
              ].includes(code));
              if (permanent) {
                await lock.query("BEGIN");
                try {
                  const recovery = await this.turns.abandon(
                    lock,
                    item.provider_connection_id,
                    row.event_key,
                    {appSlot: this.options.ingress.appSlot, tenant: item.tenant_id, application: item.application_id},
                  );
                  await lock.query(
                    `UPDATE servinexa_meta_workflow_queue SET state=$6,code=$7,due_at=$8
                    WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4 AND event_key=$5
                      AND (state='pending' OR (state='quarantined' AND code='META_WORKFLOW_EXECUTION_CHANGED' AND $6='blocked'))`,
                    [
                      ...scope,
                      row.event_key,
                      recovery.state === "abandoned"
                        ? "quarantined"
                        : recovery.state === "busy"
                          ? "pending"
                          : "blocked",
                      recovery.state === "abandoned"
                        ? code
                        : recovery.state === "busy"
                          ? "NATIVE_WHATSAPP_BUSY"
                          : "NATIVE_WHATSAPP_RECOVERY_REQUIRED",
                      recovery.state === "busy"
                        ? recovery.dueAt
                        : this.options.clock(),
                    ],
                  );
                  await lock.query("COMMIT");
                } catch (error) {
                  await lock.query("ROLLBACK");
                  throw error;
                }
                continue;
              }
              await lock.query(
                `UPDATE servinexa_meta_workflow_queue SET state=$6,code=$7,due_at=$8
                WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4 AND event_key=$5 AND state='pending'`,
                [
                  ...scope,
                  row.event_key,
                  "pending",
                  code,
                  error instanceof NativeWhatsAppLeaseBusy ? error.dueAt :
                    this.options.clock() + (code === "NATIVE_WHATSAPP_BUSY" ? 2 : 30),
                ],
              );
            }
          }
        }
        const queued = (
          await lock.query<Outbox>(
            `SELECT event_key,payload,scope_digest,state,peer_hash,received_at,attempts
          FROM servinexa_meta_workflow_outbox
          WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4 AND state='queued' AND due_at <= $5
          ORDER BY ordinal LIMIT 1`,
            [...scope, this.options.clock()],
          )
        ).rows;
        for (const row of queued) {
          try {
            const state = await this.dispatch(item, row);
            if (state) result[state]++;
          } catch (error) {
            if (terminalAuthorityFailure(error, this.options.runtime.requiresInputProof(item))) await lock.query(
              `UPDATE servinexa_meta_workflow_outbox SET state='failed',code=$6
               WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4
                 AND event_key=$5 AND state='queued'`,
              [...scope, row.event_key, error.code],
            );
            // Transient authority/credential failures remain queued; ambiguous sends remain unknown.
          }
        }
      } finally {
        try {
          if (held) await lock.query("SELECT pg_advisory_unlock($1)", [id]);
        } finally {
          lock.release();
        }
        if (managed.includes(item)) await this.options.managed?.settle({
          tenantId: item.tenant_id, applicationId: item.application_id, connectionId: item.provider_connection_id,
        });
      }
    }
    return result;
  }
  private async process(item: MetaWorkflowConnection, row: Inbox) {
    const { pool, runtime, channels, clock } = this.options;
    const scope = this.scope(item);
    if (clock() - Number(row.received_at) >= 86400)
      throw new ControlRejected(422, "META_WORKFLOW_UNSUPPORTED_MESSAGE");
    const fence = runtime.executionFence(item);
    if (fence?.source === "static" && row.input_configuration_digest !== fence.configuration_digest) {
      if (clock() < item.approved_at || clock() >= item.expires_at)
        await runtime.publication(item);
      throw new ControlRejected(409, "META_WORKFLOW_EXECUTION_CHANGED");
    }
    let stored = object(
      parseJson(
        this.protection.open<string>(
          "webhook-ingress.payload.v1:" +
            canonicalJson([...scope, row.event_key]),
          row.payload,
        ),
      ),
    );
    if (isTransientInput(stored.protected_input))
      stored = object(parseJson(this.transient.open(
        this.inputPurpose(item, row.event_key), stored.protected_input)));
    else if (this.protectedInputs(item))
      throw new ControlRejected(409, "TRANSIENT_INPUT_UNAVAILABLE");
    const account = this.options.ingress.accounts.find(
      (account) => account.connectionId === item.provider_connection_id,
    ) ?? await this.options.managed?.route(item.waba_id, item.phone_number_id);
    const record = object(stored.record);
    if (
      !account ||
      stored.app_id !== item.app_id ||
      canonicalJson(stored.account) !== canonicalJson(account) ||
      record.waba_id !== item.waba_id ||
      record.phone_number_id !== item.phone_number_id ||
      record.kind !== "message" ||
      row.content_digest !==
        this.protection.identify(
          "webhook-ingress.content.v1",
          canonicalJson(record),
        )
    )
      throw new ControlRejected(403, "META_WORKFLOW_ROUTE_CHANGED");
    const event = object(record.event);
    const cart = event.type === "order";
    const body = event.type === "text" ? object(event.text).body : cart ? "" : undefined;
    const phone = event.from;
    const bsuid = event.from_user_id;
    if (
      typeof event.timestamp !== "string" ||
      !/^[0-9]{1,12}$/.test(event.timestamp) ||
      typeof body !== "string" ||
      !body.isWellFormed() ||
      Array.from(body).length > 2048 ||
      (phone !== undefined &&
        (typeof phone !== "string" || !/^[1-9][0-9]{7,14}$/.test(phone))) ||
      (bsuid !== undefined &&
        (typeof bsuid !== "string" ||
          !/^[A-Z]{2}\.[A-Za-z0-9]{1,128}$/.test(bsuid))) ||
      (!phone && !bsuid)
    )
      throw new ControlRejected(422, "META_WORKFLOW_UNSUPPORTED_MESSAGE");
    const at = Number(event.timestamp);
    if (
      at > clock() + 30 ||
      clock() - at >= 86400 ||
      at < Math.floor(item.approved_at)
    )
      throw new ControlRejected(422, "META_WORKFLOW_UNSUPPORTED_MESSAGE");
    const peer = this.protection.identify(
      "meta.workflow.peer.v1",
      canonicalJson([...scope, bsuid ?? phone]),
    );
    const recovery = await pool.query(
      `SELECT 1 WHERE EXISTS(
         SELECT 1 FROM servinexa_meta_workflow_queue
         WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4 AND peer_hash=$5
           AND state='blocked' AND code='NATIVE_WHATSAPP_RECOVERY_REQUIRED'
       ) OR EXISTS(
         SELECT 1 FROM servinexa_meta_workflow_peers p JOIN servinexa_meta_workflow_queue q
           ON q.app_slot=$1 AND q.tenant_id=$2 AND q.application_id=$3
             AND q.connection_id=p.connection_id AND q.event_key=p.pending_message AND q.peer_hash=p.peer_hash
         WHERE p.connection_id=$4 AND p.peer_hash=$5 AND q.state='quarantined' AND q.code='META_WORKFLOW_EXECUTION_CHANGED'
       )`,
      [...scope, peer],
    );
    const explicitRestart = ["START", "RESTART", "RECOMMENCER"].includes(body.trim().toUpperCase());
    if (recovery.rowCount) {
      if (!this.options.production.scopedAdmission)
        throw new ControlRejected(409, "NATIVE_WHATSAPP_RECOVERY_REQUIRED");
      const publication = await runtime.publication(item);
      const outcome = await runtime.runTurn(item, row.event_key, () => runtime.port.authorize(publication, () =>
        this.turns.reconcileCancelled({
          appSlot: this.options.ingress.appSlot, tenant: item.tenant_id, application: item.application_id,
          connection: item.provider_connection_id, peer, binding: item.binding_id,
          message: row.event_key, restart: explicitRestart, identify: channels.options.identify,
        }), false));
      if (outcome === "recovery_required")
        throw new ControlRejected(409, "NATIVE_WHATSAPP_RECOVERY_REQUIRED");
    }
    const previous = (
      await pool.query<{ state: string }>(
        `SELECT state FROM servinexa_meta_workflow_outbox
      WHERE connection_id=$1 AND peer_hash=$2 ORDER BY ordinal DESC LIMIT 1`,
        [item.provider_connection_id, peer],
      )
    ).rows[0];
    const restart =
      previous?.state === "failed" &&
      explicitRestart;
    if (previous?.state === "queued")
      throw new ControlRejected(409, "META_WORKFLOW_REPLY_WAITING");
    if (previous?.state === "failed" && !restart)
      throw new ControlRejected(409, "META_WORKFLOW_RESTART_REQUIRED");
    if (previous && previous.state !== "accepted" && !restart)
      throw new ControlRejected(409, "META_WORKFLOW_REPLY_UNRESOLVED");
    const pinned = await runtime.publication(item);
    await runtime.credential(item);
    if (cart) {
      if (!item.commerce?.accept_order_requests)
        throw new ControlRejected(422, "META_COMMERCE_DISABLED");
      const order = object(event.order);
      if (Array.isArray(stored.submitted_prices) && Array.isArray(order.product_items) &&
        stored.submitted_prices.length === order.product_items.length) {
        for (const [index, product] of order.product_items.entries())
          object(product).item_price = stored.submitted_prices[index]!;
      }
      const request = metaCartRequest(order, item.commerce.catalog_id);
      for (const value of [request.text ?? "", ...request.items.map((item) => item.retailer_id)])
        validateChannelInputText(value, channels.options.isCredential);
      const admitted = await this.turns.admitted({
        connection: item.provider_connection_id, peer, tenant: item.tenant_id,
        application: item.application_id, binding: item.binding_id,
        version: item.version_id, locale: item.locale,
      });
      const reference = this.protection.identify("meta.commerce.reference.v1", canonicalJson([...scope, row.event_key])).slice(0, 32);
      const payload = {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        messaging_account_id: item.waba_id,
        ...(phone ? { to: phone } : { recipient: bsuid }),
        type: "text",
        text: { body: item.locale === "fr"
          ? `Demande ${reference} reçue. Le vendeur doit confirmer la disponibilité, le total et le paiement. Cette demande ne constitue pas une commande acceptée ou payée.`
          : `Request ${reference} received. The seller must confirm availability, total and payment. This is not an accepted or paid order.` },
      };
      await runtime.runTurn(item, row.event_key, () => runtime.authorizeRequest(pinned, async (authorized) => {
        const client = authorized ?? await pool.connect();
        try {
          if (!authorized) {
            await client.query("BEGIN");
            await client.query("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='5s'");
          }
          if (!admitted && this.options.meter)
            await this.options.meter(client, {
              tenant_id: item.tenant_id,
              application_id: item.application_id,
              binding_id: item.binding_id,
              version_id: item.version_id,
              conversation_id: reference,
              channel: "whatsapp",
              surface: "channel",
            });
          await client.query(
            `INSERT INTO servinexa_meta_commerce_requests
             (app_slot,tenant_id,application_id,connection_id,event_key,reference,payload,received_at)
             VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
            [...scope, row.event_key, reference, this.protection.seal(
              "meta.commerce.request.v1:" + canonicalJson([...scope, reference]),
              { ...request, ...(phone ? { phone } : {}), ...(bsuid ? { bsuid } : {}) },
            ), at],
          );
          await this.completeOutput(client, item, row, peer, payload, at);
          if (!authorized) await client.query("COMMIT");
        } catch (error) {
          if (!authorized) await client.query("ROLLBACK");
          throw error;
        } finally { if (!authorized) client.release(); }
      }, admitted));
      return;
    }
    const confirmation = (view: Parameters<typeof runtime.confirmation>[1]) =>
      runtime.confirmation(item, view);
    await runtime.runTurn(item, row.event_key, async () => {
    const pending = await this.turns.claim({
      connection: item.provider_connection_id,
      peer,
      message: row.event_key,
      scope: this.fingerprint(item),
      request: row.content_digest,
      binding: item.binding_id,
      version: item.version_id,
      locale: item.locale,
      restart,
      protectedInputs: this.protectedInputs(item),
      tenant: item.tenant_id,
      identify: channels.options.identify,
      prepare: (session) => {
        if (
          session &&
          (session.tenant_id !== item.tenant_id ||
            session.application_id !== item.application_id ||
            session.binding.id !== item.binding_id ||
            session.version.id !== item.version_id)
        )
          throw new ControlRejected(403, "META_WORKFLOW_CONVERSATION_CHANGED");
        const input = nativeWhatsAppInput(session?.last, body, confirmation);
        return {
          message: row.event_key,
          locale: item.locale,
          sequence: (session?.last_sequence ?? -1) + 1,
          sent_at: at,
          ...(phone ? { phone: "+" + phone } : {}),
          ...(bsuid ? { provider_user: bsuid as string } : {}),
          ...(input ? { input } : {}),
          ...(session
            ? {
                reply_to: channels.options.identify(
                  "channel.outbound",
                  session.id + ":" + session.last_sequence,
                ),
              }
            : {}),
        };
      },
    });
    if ("response" in pending)
      throw new ControlRejected(409, "NATIVE_WHATSAPP_RECOVERY_REQUIRED");
    try {
      const view = await channels.publishedNativeTurn(pinned, pending.payload);
      const payload = {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        messaging_account_id: item.waba_id,
        ...(phone ? { to: phone } : bsuid ? { recipient: bsuid } : {}),
        ...metaCommerceMessage(item.commerce, view, item.locale, confirmation),
      };
      await this.turns.complete(
        item.provider_connection_id,
        row.event_key,
        pending.claim,
        canonicalJson(payload),
        (client) => this.completeOutput(client, item, row, peer, payload, at),
      );
    } catch (error) {
      await this.turns.release(
        item.provider_connection_id,
        row.event_key,
        pending.claim,
      );
      throw error;
    }
    });
  }
  private async completeOutput(
    client: PoolClient, item: MetaWorkflowConnection, row: Inbox, peer: string,
    payload: Record<string, unknown>, at: number,
  ) {
    const scope = this.scope(item);
    const runtime = this.options.runtime;
    const fence = runtime.executionFence(item);
    if (fence && fence.source !== "static") {
      const current = await this.options.managed?.connection({
        tenantId: item.tenant_id, applicationId: item.application_id, connectionId: item.provider_connection_id,
      }, client);
      if (!current || this.fingerprint(current) !== this.fingerprint(item))
        throw new ControlRejected(409, "META_WORKFLOW_EXECUTION_CHANGED");
    }
    const pendingInput = await client.query(
      `SELECT event_key FROM servinexa_meta_workflow_queue
       WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4
         AND event_key=$5 AND state='pending' FOR UPDATE`,
      [...scope, row.event_key],
    );
    if (pendingInput.rowCount !== 1)
      throw new ControlRejected(409, "META_WORKFLOW_EXECUTION_CHANGED");
    await client.query(
      `INSERT INTO servinexa_meta_workflow_outbox
       (app_slot,tenant_id,application_id,connection_id,event_key,peer_hash,scope_digest,payload,state,received_at)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,'queued',$9)`,
      [
        ...scope,
        row.event_key,
        peer,
        this.fingerprint(item),
        this.protection.seal(
          "meta.workflow.outbox.v1:" +
            canonicalJson([...scope, row.event_key]),
          payload,
        ),
        at,
      ],
    );
    await client.query(
      `UPDATE servinexa_meta_workflow_queue SET state='done',code=NULL
       WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4 AND event_key=$5 AND state='pending'`,
      [...scope, row.event_key],
    );
  }
  private async dispatch(
    item: MetaWorkflowConnection,
    row: Outbox,
  ): Promise<"accepted" | "unknown" | "failed" | undefined> {
    const { pool, runtime, production, clock } = this.options;
    if (
      clock() - Number(row.received_at) >= 86400 ||
      row.scope_digest !== this.fingerprint(item)
    ) {
      await pool.query(
        `UPDATE servinexa_meta_workflow_outbox SET state='failed',code='META_WORKFLOW_SEND_SCOPE_OR_WINDOW_EXPIRED'
        WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4 AND event_key=$5 AND state='queued'`,
        [...this.scope(item), row.event_key],
      );
      return;
    }
    const pinned = await runtime.publication(item);
    const token = await runtime.credential(item);
    const payload = this.protection.open<Record<string, unknown>>(
      "meta.workflow.outbox.v1:" +
        canonicalJson([...this.scope(item), row.event_key]),
      row.payload,
    );
    return production.executeApprovedPublication(
      pinned,
      async () => {
        if (payload.type === "interactive" && item.commerce) {
          try {
            if (this.options.verifyCatalog) await this.options.verifyCatalog(item, token);
            else await new MetaCatalogGraphClient({
              graphVersion: item.graph_version, graphAddresses: item.graph_addresses,
              approvalReference: "meta-commerce",
            }).verifyLinkedCatalog(item.waba_id, item.commerce.catalog_id, token);
          } catch (error) {
            const terminal = error instanceof MetaCatalogGraphError &&
              ["META_CATALOG_ASSET_PROOF_REJECTED", "META_CATALOG_PERMISSION_DENIED"].includes(error.code);
            const retry = !terminal && row.attempts + 1 < 3;
            await pool.query(
              `UPDATE servinexa_meta_workflow_outbox SET state=$6,code=$7,
                 attempts=attempts+1,due_at=$8
               WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4 AND event_key=$5 AND state='queued'`,
              [...this.scope(item), row.event_key, retry ? "queued" : "failed",
                error instanceof MetaCatalogGraphError ? error.code : "META_CATALOG_PROVIDER_REJECTED",
                clock() + Math.min(300, 30 * 2 ** row.attempts)],
            );
            return retry ? undefined : "failed";
          }
        }
        const changed = await pool.query(
          `UPDATE servinexa_meta_workflow_outbox SET state='unknown',attempts=attempts+1
        WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4 AND event_key=$5
          AND state='queued' RETURNING event_key`,
          [...this.scope(item), row.event_key],
        );
        if (changed.rowCount !== 1) return undefined;
        let result: MetaSendResult = { kind: "unknown" };
        try {
          result = await (this.options.sender ?? sendMetaGraphMessage)(
            item,
            payload,
            token,
            AbortSignal.timeout(5000),
          );
        } catch {
          // The committed unknown fence forbids redispatch after an ambiguous provider write.
        }
        const state =
          result.kind === "accepted"
            ? "accepted"
            : result.kind === "rejected"
              ? result.retry_after && row.attempts + 1 < 3
                ? "queued"
                : "failed"
              : "unknown";
        await pool.query(
          `UPDATE servinexa_meta_workflow_outbox SET state=$6,provider_id=$7,due_at=$8,code=$9
        WHERE app_slot=$1 AND tenant_id=$2 AND application_id=$3 AND connection_id=$4 AND event_key=$5 AND state='unknown'`,
          [
            ...this.scope(item),
            row.event_key,
            state,
            result.kind === "accepted" ? result.provider_id : null,
            clock() +
              (result.kind === "rejected" && result.retry_after
                ? result.retry_after
                : 0),
            state === "failed" ? "META_WORKFLOW_PROVIDER_REJECTED" : null,
          ],
        );
        return state === "queued" ? undefined : state;
      },
      undefined,
      "admitted_conversation",
      undefined,
      runtime.executionFence(item),
    );
  }
}
