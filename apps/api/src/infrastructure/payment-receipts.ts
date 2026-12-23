import { randomBytes } from "node:crypto";
import {
  canonicalJson,
  isPaymentReceiptReference,
  parseJson,
  type PaymentReceipt,
} from "@servinexa/contracts";
import type { Pool, PoolClient } from "pg";
import type {
  PaymentContext,
  PaymentRecord,
  RegisteredPaymentRoute,
} from "../application/payment-service.js";
import type { PaymentReceiptDestination } from "../config/makuta.js";
import { protectedPaymentFile } from "../config/makuta.js";
import { EgressPolicy, PinnedTransport } from "./http-egress.js";
import { PaymentProtection } from "./payment-protection.js";
import { activePaymentApplication } from "./payment-application-authority.js";
import { paymentText } from "../application/payments.js";

export interface PaymentReceiptRoute {
  route: RegisteredPaymentRoute;
  destination: PaymentReceiptDestination;
}
const identifier = () => randomBytes(16).toString("hex");
function receiptCredential(
  destination: PaymentReceiptDestination,
  resolveSecret: typeof protectedPaymentFile,
) {
  const secret = resolveSecret(destination.bearer_secret_file).trim();
  if (!/^[A-Za-z0-9._~+/-]{1,4096}=*$(?![\s\S])/.test(secret))
    throw new Error("Scoped receipt credential required");
  return secret;
}
export function paymentReceiptBinding(
  key: Uint8Array,
  destination: PaymentReceiptDestination,
  resolveSecret = protectedPaymentFile,
) {
  return destinationBinding(
    new PaymentProtection(key),
    destination,
    receiptCredential(destination, resolveSecret),
  );
}
function destinationBinding(
  protection: PaymentProtection,
  destination: PaymentReceiptDestination,
  secret: string,
) {
  return protection.hash([
    "payments.receipt.destination.v1",
    canonicalJson(destination),
    secret,
  ]);
}
interface ReceiptDelivery {
  receipt: PaymentReceipt;
  result_source: "unsigned_callback" | "provider_verification";
}

function receiptTimestamp(value: unknown) {
  if (
    typeof value !== "string" ||
    value.length > 64 ||
    !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$(?![\s\S])/.test(
      value,
    ) ||
    !Number.isFinite(Date.parse(value))
  )
    return false;
  return (
    new Date(value.slice(0, 10)).toISOString().slice(0, 10) ===
    value.slice(0, 10)
  );
}

function acknowledges(
  receipt: PaymentReceipt,
  response: Record<string, unknown>,
) {
  return (
    Object.entries(receipt).every(([key, value]) => response[key] === value) &&
    isPaymentReceiptReference(response.id) &&
    (response.status === "applied" || response.status === "needs_review") &&
    typeof response.applied_amount_minor === "string" &&
    /^(0|[1-9][0-9]{0,17})$(?![\s\S])/.test(response.applied_amount_minor) &&
    (response.review_reason === null ||
      (typeof response.review_reason === "string" &&
        response.review_reason.length <= 128)) &&
    receiptTimestamp(response.recorded_at) &&
    paymentText(response.recorded_by) &&
    response.recorded_by.trim().length > 0
  );
}

export class PostgresPaymentReceipts {
  private readonly protection: PaymentProtection;
  private cursor = 0;
  constructor(
    private readonly pool: Pool,
    key: Uint8Array,
    private readonly clock: () => number,
    private readonly routes: readonly PaymentReceiptRoute[],
    private readonly transport: Pick<
      PinnedTransport,
      "request"
    > = new PinnedTransport(),
    private readonly resolveSecret = protectedPaymentFile,
  ) {
    this.protection = new PaymentProtection(key);
  }

  private aad(
    event: string,
    tenant: string,
    application: string,
    connection: string,
    payment: string,
    authority: string,
    destination: string,
  ) {
    return [
      "payments.receipt.v1",
      event,
      tenant,
      application,
      connection,
      payment,
      authority,
      destination,
    ];
  }

  async enqueue(
    client: PoolClient,
    scope: PaymentContext,
    record: PaymentRecord,
  ) {
    const destination = record.owner_receipt;
    const state = record.view.state;
    if (!destination || state !== "paid") return;
    if (!record.view.provider_transaction_id)
      throw new Error("Confirmed scoped payment required for owner receipt");
    const event = identifier();
    const payload: ReceiptDelivery = {
      result_source: record.completion_source ?? "provider_verification",
      receipt: {
        charge_id: record.view.business_reference.toLowerCase(),
        provider: destination.provider,
        account_reference: destination.account_reference,
        provider_payment_id: record.view.provider_transaction_id,
        amount_minor: record.view.amount_minor,
        currency: record.view.currency,
      },
    };
    await client.query(
      `INSERT INTO servinexa_payment_receipts
      (event_id,tenant_id,application_id,connection_id,payment_id,payment_state,authority,destination,payload,next_attempt_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
      ON CONFLICT(tenant_id,application_id,payment_id,payment_state) DO NOTHING`,
      [
        event,
        scope.route.tenant_id,
        scope.application_id,
        record.view.connection_id,
        record.view.id,
        state,
        scope.route.binding,
        destination.destination,
        this.protection.seal(
          this.aad(
            event,
            scope.route.tenant_id,
            scope.application_id,
            record.view.connection_id,
            record.view.id,
            scope.route.binding,
            destination.destination,
          ),
          payload,
        ),
        this.clock(),
      ],
    );
  }

  async runOnce() {
    const client = await this.pool.connect();
    let claimed;
    try {
      await client.query("BEGIN");
      await client.query(
        "SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='5s'",
      );
      for (let visited = 0; visited < this.routes.length; visited++) {
        const target = this.routes[this.cursor++ % this.routes.length]!;
        this.cursor %= this.routes.length;
        const { route } = target;
        const now = this.clock();
        if (
          !Number.isFinite(now) ||
          now < route.approved_at ||
          now >= route.view.expires_at
        )
          continue;
        let secret: string;
        try {
          secret = receiptCredential(target.destination, this.resolveSecret);
        } catch {
          continue;
        }
        const destinationFingerprint = destinationBinding(
          this.protection,
          target.destination,
          secret,
        );
        const { rows } = await client.query(
          `SELECT * FROM servinexa_payment_receipts
          WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3 AND authority=$4 AND destination=$5
          AND state<>'delivered' AND next_attempt_at<=$6 AND (lease IS NULL OR lease_until<=$6)
          ORDER BY next_attempt_at,event_id LIMIT 1 FOR UPDATE SKIP LOCKED`,
          [
            route.tenant_id,
            route.application_id,
            route.view.id,
            route.binding,
            destinationFingerprint,
            this.clock(),
          ],
        );
        if (!rows.length) continue;
        if (
          !(await activePaymentApplication(
            client,
            route.tenant_id,
            route.application_id,
          ))
        )
          continue;
        const row = rows[0],
          lease = identifier();
        const leaseUntil = this.clock() + 30;
        await client.query(
          `UPDATE servinexa_payment_receipts SET state='sending',lease=$2,
          lease_until=$3,attempts=least(attempts+1,100000) WHERE event_id=$1`,
          [row.event_id, lease, leaseUntil],
        );
        claimed = { row, target, lease, secret, leaseUntil };
        break;
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    if (!claimed) return false;
    const { row, target, lease, secret, leaseUntil } = claimed;
    const event = this.protection.open<ReceiptDelivery>(
      this.aad(
        row.event_id,
        row.tenant_id,
        row.application_id,
        row.connection_id,
        row.payment_id,
        row.authority,
        row.destination,
      ),
      row.payload,
    );
    let state: "pending" | "uncertain" | "delivered" =
      row.state === "pending" ? "pending" : "uncertain";
    let attempted = false;
    try {
      const endpoint = new URL(target.destination.endpoint);
      const post = row.state === "pending";
      if (!post) {
        endpoint.pathname += "/lookup";
        for (const key of [
          "provider",
          "account_reference",
          "provider_payment_id",
        ] as const)
          endpoint.searchParams.set(key, event.receipt[key]);
      }
      const reply = await this.transport.request(
        new EgressPolicy({
          origin: endpoint.origin,
          addresses: target.destination.addresses,
        }),
        {
          url: endpoint.href,
          method: post ? "POST" : "GET",
          headers: {
            authorization: "Bearer " + secret,
            accept: "application/json",
            "x-servinexa-environment": "uat",
            "x-servinexa-result-source": event.result_source,
            ...(post
              ? {
                  "content-type": "application/json",
                  "idempotency-key": row.event_id,
                }
              : {}),
          },
          body: post
            ? Buffer.from(canonicalJson(event.receipt))
            : Buffer.alloc(0),
        },
        8192,
        AbortSignal.timeout(5000),
        undefined,
        [200],
        undefined,
        () => {
          attempted = true;
        },
        async () => {
          const gate = await this.pool.connect();
          try {
            await gate.query("BEGIN");
            await gate.query(
              "SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='5s'",
            );
            const current = await gate.query(
              `SELECT event_id FROM servinexa_payment_receipts
              WHERE event_id=$1 AND lease=$2 AND state='sending' AND lease_until>$3 FOR SHARE`,
              [row.event_id, lease, this.clock()],
            );
            if (
              !current.rowCount ||
              !(await activePaymentApplication(
                gate,
                row.tenant_id,
                row.application_id,
              ))
            )
              throw new Error("Receipt dispatch authority unavailable");
            await gate.query("COMMIT");
          } catch (error) {
            await gate.query("ROLLBACK");
            throw error;
          } finally {
            gate.release();
          }
          const now = this.clock();
          if (
            !Number.isFinite(now) ||
            now >= leaseUntil ||
            now < target.route.approved_at ||
            now >= target.route.view.expires_at ||
            receiptCredential(target.destination, this.resolveSecret) !== secret
          )
            throw new Error("Receipt dispatch authority unavailable");
        },
      );
      if (
        reply.status === 200 &&
        reply.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() ===
          "application/json"
      ) {
        const ack = parseJson(
          new TextDecoder("utf-8", { fatal: true }).decode(reply.payload),
        );
        if (
          ack &&
          typeof ack === "object" &&
          !Array.isArray(ack) &&
          acknowledges(event.receipt, ack as Record<string, unknown>)
        )
          state = "delivered";
      }
      if (state !== "delivered") state = "uncertain";
    } catch {
      // An uncertain POST is reconciled with GET, never automatically repeated.
      if (attempted) state = "uncertain";
    }
    const completion = await this.pool.connect();
    try {
      await completion.query("BEGIN");
      await completion.query(
        "SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='5s'",
      );
      const updated = await completion.query(
        `UPDATE servinexa_payment_receipts SET state=$3,lease=NULL,lease_until=NULL,
        next_attempt_at=$4,delivered_at=$5 WHERE event_id=$1 AND lease=$2`,
        [
          row.event_id,
          lease,
          state,
          this.clock() +
            Math.min(3600, 15 * 2 ** Math.min(Number(row.attempts), 8)),
          state === "delivered" ? this.clock() : null,
        ],
      );
      if (updated.rowCount && state !== "pending") {
        const entry = {
          id: this.protection
            .hash(["payments.receipt.audit.v1", row.event_id, state])
            .slice(0, 32),
          action: "payment.receipt." + state,
          actor_id: "system:payments",
          resource_id: row.payment_id,
          created_at: this.clock(),
          payment_receipt: { event_id: row.event_id, state },
        };
        await completion.query(
          "INSERT INTO studio_audit VALUES($1,$2,$3) ON CONFLICT(id) DO NOTHING",
          [entry.id, row.application_id, JSON.stringify(entry)],
        );
      }
      await completion.query("COMMIT");
    } catch (error) {
      await completion.query("ROLLBACK");
      throw error;
    } finally {
      completion.release();
    }
    return true;
  }
}
