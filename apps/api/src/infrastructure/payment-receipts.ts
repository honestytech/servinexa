import { randomBytes } from "node:crypto";
import {
  canonicalJson,
  digest,
  type PaymentCompletionEvent,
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
import { parsePaymentResponse } from "./payment-wire.js";

export interface PaymentReceiptRoute {
  route: RegisteredPaymentRoute;
  destination: PaymentReceiptDestination;
}
const identifier = () => randomBytes(16).toString("hex");

export class PostgresPaymentReceipts {
  private readonly protection: PaymentProtection;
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

  private scope(tenant: string, app: string, connection: string) {
    return this.routes.find(
      ({ route }) =>
        route.tenant_id === tenant &&
        route.application_id === app &&
        route.view.id === connection,
    );
  }
  private aad(event: string) {
    return ["payments.receipt.v1", event];
  }

  async enqueue(
    client: PoolClient,
    scope: PaymentContext,
    record: PaymentRecord,
  ) {
    const target = this.scope(
      scope.route.tenant_id,
      scope.application_id,
      record.view.connection_id,
    );
    const state = record.view.state;
    if (!target || (state !== "paid" && state !== "failed")) return;
    if (
      !record.view.provider_transaction_id ||
      target.route.binding !== scope.route.binding
    )
      throw new Error("Confirmed scoped payment required for owner receipt");
    const event: PaymentCompletionEvent = {
      schema_version: 1,
      event_id: identifier(),
      type: "payment.completed",
      environment: "uat",
      tenant_id: scope.route.tenant_id,
      application_id: scope.application_id,
      occurred_at: this.clock(),
      result_source: record.completion_source ?? "provider_verification",
      payment: {
        id: record.view.id,
        connection_id: record.view.connection_id,
        business_reference: record.view.business_reference,
        provider_reference: record.view.provider_reference,
        provider_transaction_id: record.view.provider_transaction_id,
        state,
        amount_minor: record.view.amount_minor,
        currency: record.view.currency,
        minor_unit_exponent: record.view.minor_unit_exponent,
      },
    };
    await client.query(
      `INSERT INTO servinexa_payment_receipts
      (event_id,tenant_id,application_id,connection_id,payment_id,payment_state,authority,destination,payload,next_attempt_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
      ON CONFLICT(tenant_id,application_id,payment_id,payment_state) DO NOTHING`,
      [
        event.event_id,
        event.tenant_id,
        event.application_id,
        event.payment.connection_id,
        event.payment.id,
        state,
        scope.route.binding,
        digest(target.destination),
        this.protection.seal(this.aad(event.event_id), event),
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
      for (const target of this.routes) {
        const { route } = target;
        const now = this.clock();
        if (
          !Number.isFinite(now) ||
          now < route.approved_at ||
          now >= route.view.expires_at
        )
          continue;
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
            digest(target.destination),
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
        await client.query(
          `UPDATE servinexa_payment_receipts SET state='sending',lease=$2,
          lease_until=$3,attempts=least(attempts+1,100000) WHERE event_id=$1`,
          [row.event_id, lease, this.clock() + 30],
        );
        claimed = { row, target, lease };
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
    const { row, target, lease } = claimed;
    const event = this.protection.open<PaymentCompletionEvent>(
      this.aad(row.event_id),
      row.payload,
    );
    let state: "pending" | "uncertain" | "delivered" =
      row.state === "pending" ? "pending" : "uncertain";
    let attempted = false;
    try {
      const secret = this.resolveSecret(
        target.destination.bearer_secret_file,
      ).trim();
      if (!/^[A-Za-z0-9._~+/-]{1,4096}=*$(?![\s\S])/.test(secret))
        throw new Error("Scoped receipt credential required");
      const endpoint = new URL(target.destination.endpoint);
      const post = row.state === "pending";
      attempted = true;
      const reply = await this.transport.request(
        new EgressPolicy({
          origin: endpoint.origin,
          addresses: target.destination.addresses,
        }),
        {
          url: post
            ? endpoint.href
            : endpoint.href + "/" + encodeURIComponent(event.event_id),
          method: post ? "POST" : "GET",
          headers: {
            authorization: "Bearer " + secret,
            accept: "application/json",
            ...(post
              ? {
                  "content-type": "application/json",
                  "idempotency-key": event.event_id,
                  "x-servinexa-payload-digest": digest(event),
                }
              : {}),
          },
          body: post ? Buffer.from(canonicalJson(event)) : Buffer.alloc(0),
        },
        8192,
        AbortSignal.timeout(5000),
        undefined,
        [200, 201],
      );
      if (
        [200, 201].includes(reply.status) &&
        reply.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() ===
          "application/json"
      ) {
        const ack = parsePaymentResponse(
          new TextDecoder("utf-8", { fatal: true }).decode(reply.payload),
        );
        if (
          ack.event_id === event.event_id &&
          ack.payload_digest === digest(event)
        )
          state = "delivered";
      }
      if (state !== "delivered") state = "uncertain";
    } catch {
      // An uncertain POST is reconciled with GET, never automatically repeated.
      if (attempted) state = "uncertain";
    }
    await this.pool.query(
      `UPDATE servinexa_payment_receipts SET state=$3,lease=NULL,lease_until=NULL,
      next_attempt_at=$4,delivered_at=$5 WHERE event_id=$1 AND lease=$2`,
      [
        event.event_id,
        lease,
        state,
        this.clock() +
          Math.min(3600, 15 * 2 ** Math.min(Number(row.attempts), 8)),
        state === "delivered" ? this.clock() : null,
      ],
    );
    return true;
  }
}
