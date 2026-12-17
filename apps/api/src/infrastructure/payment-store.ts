import { randomBytes } from "node:crypto";
import type { Pool, PoolClient, QueryResultRow } from "pg";
import {
  applicationEnvironment,
  canonicalJson,
  type ControlIdentity,
  type CreatePayment,
  type PaymentView,
  type StudioApplication,
} from "@servinexa/contracts";
import { ControlRejected, requireRole } from "../application/control-policy.js";
import { availabilityOf } from "../application/application-lifecycle.js";
import type {
  PaymentRecord,
  PaymentScope,
  PaymentStore,
} from "../application/payment-service.js";
import { paymentId, type ProviderPayment } from "../application/payments.js";
import { PaymentProtection } from "./payment-protection.js";

interface PaymentRow extends QueryResultRow {
  id: string;
  connection_id: string;
  request_id: string;
  request_digest: string;
  business_hash: string;
  binding: string;
  provider_id_hash: string | null;
  state: PaymentView["state"];
  payload: Buffer;
  callback_received: boolean;
  check_count: number;
  check_claim: string | null;
  check_until: number | null;
}
const identifier = () => randomBytes(16).toString("hex");
export class PostgresPayments implements PaymentStore {
  private readonly protection: PaymentProtection;
  constructor(
    private readonly pool: Pool,
    key: Uint8Array,
    private readonly clock: () => number,
    private readonly revalidate: (
      actor: ControlIdentity,
      client: PoolClient,
    ) => Promise<void>,
  ) {
    this.protection = new PaymentProtection(key);
  }
  private async transaction<T>(
    work: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='5s'",
      );
      const result = await work(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      if ((error as { code?: string }).code === "23505")
        throw new ControlRejected(409, "PAYMENT_TRANSACTION_CONFLICT");
      throw error;
    } finally {
      client.release();
    }
  }
  private async authorized<T>(
    actor: ControlIdentity,
    app: string,
    write: boolean,
    work: (client: PoolClient, tenant: string) => Promise<T>,
  ) {
    const tenant = requireRole(actor, write, write);
    if (!paymentId(app))
      throw new ControlRejected(422, "PAYMENT_INPUT_INVALID");
    if (
      actor.development ||
      !Number.isFinite(actor.session_expires_at) ||
      (actor.session_expires_at ?? 0) <= this.clock()
    )
      throw new ControlRejected(403, "AUTH_REQUIRED");
    return this.transaction(async (client) => {
      await this.revalidate(actor, client);
      const result = await client.query(
        "SELECT document FROM studio_applications WHERE tenant_id=$1 AND id=$2 FOR SHARE",
        [tenant, app],
      );
      if (!result.rows[0]) throw new ControlRejected(404, "NOT_FOUND");
      const application = JSON.parse(
        result.rows[0].document,
      ) as StudioApplication;
      if (applicationEnvironment(application) !== "sandbox")
        throw new ControlRejected(403, "SANDBOX_ONLY");
      if (
        write &&
        (application.status === "archived" ||
          availabilityOf(application).state !== "active")
      )
        throw new ControlRejected(409, "PAYMENT_APPLICATION_UNAVAILABLE");
      if (write)
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1,770621))",
          [JSON.stringify([tenant, app])],
        );
      return work(client, tenant);
    });
  }
  authorize(actor: ControlIdentity, app: string) {
    return this.authorized(actor, app, false, async () => {});
  }
  private keys(scope: PaymentScope): [string, string] {
    return [scope.route.tenant_id, scope.application_id];
  }
  private aad(scope: PaymentScope, id: string) {
    return ["payments.v1", ...this.keys(scope), scope.route.view.id, id];
  }
  private record(scope: PaymentScope, row: PaymentRow): PaymentRecord {
    const record = this.protection.open<PaymentRecord>(
      this.aad(scope, row.id),
      row.payload,
    );
    if (
      record.view.id !== row.id ||
      record.view.connection_id !== row.connection_id ||
      record.view.state !== row.state
    )
      throw new ControlRejected(503, "PAYMENT_RECORD_INVALID");
    record.view.callback_received = row.callback_received;
    record.view.retry_eligible =
      row.state === "not_sent" &&
      row.binding === scope.route.binding &&
      row.provider_id_hash === null &&
      row.check_claim === null &&
      row.business_hash ===
        this.protection.hash([
          "business",
          ...this.keys(scope),
          record.input.business_reference,
        ]);
    return record;
  }
  private async row(client: PoolClient, scope: PaymentScope, id: string) {
    const row = (
      await client.query<PaymentRow>(
        "SELECT * FROM servinexa_payments WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3 AND id=$4 FOR UPDATE",
        [...this.keys(scope), scope.route.view.id, id],
      )
    ).rows[0];
    if (!row) throw new ControlRejected(404, "NOT_FOUND");
    if (row.binding !== scope.route.binding)
      throw new ControlRejected(409, "PAYMENT_AUTHORITY_CHANGED");
    return row;
  }
  private async budget(
    client: PoolClient,
    scope: PaymentScope,
    creating: boolean,
  ) {
    const now = this.clock(),
      minute = Math.floor(now / 60),
      day = Math.floor(now / 86400);
    await client.query(
      `INSERT INTO servinexa_payment_budgets VALUES($1,$2,$3,0,$4,0,0)
      ON CONFLICT DO NOTHING`,
      [...this.keys(scope), minute, day],
    );
    const rows = await client.query(
      `UPDATE servinexa_payment_budgets SET minute=$3,
      minute_count=CASE WHEN minute=$3 THEN minute_count+1 ELSE 1 END,day=$4,
      day_count=CASE WHEN day=$4 THEN day_count+1 ELSE 1 END,payment_count=payment_count+$5
      WHERE tenant_id=$1 AND application_id=$2 AND (minute<>$3 OR minute_count<10)
      AND (day<>$4 OR day_count<100) AND payment_count+$5<=1000 RETURNING tenant_id`,
      [...this.keys(scope), minute, day, creating ? 1 : 0],
    );
    if (!rows.rowCount) throw new ControlRejected(429, "PAYMENT_TEST_LIMIT");
  }
  private async audit(
    client: PoolClient,
    scope: PaymentScope,
    id: string,
    action: string,
  ) {
    const entry = {
      id: identifier(),
      action,
      actor_id: scope.actor.actor_id,
      resource_id: id,
      created_at: this.clock(),
    };
    await client.query("INSERT INTO studio_audit VALUES($1,$2,$3)", [
      entry.id,
      scope.application_id,
      JSON.stringify(entry),
    ]);
  }
  async page(scope: PaymentScope, cursor?: string) {
    return this.authorized(
      scope.actor,
      scope.application_id,
      false,
      async (client) => {
        const marker =
          cursor === undefined
            ? null
            : this.protection.readCursor(this.aad(scope, "page"), cursor);
        const rows = (
          await client.query<PaymentRow>(
            `SELECT * FROM servinexa_payments
        WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3
        AND ($4::double precision IS NULL OR (created_at,id)<($4,$5))
        ORDER BY created_at DESC,id DESC LIMIT 26`,
            [
              ...this.keys(scope),
              scope.route.view.id,
              marker?.[0] ?? null,
              marker?.[1] ?? null,
            ],
          )
        ).rows;
        const items = rows
            .slice(0, 25)
            .map((row) => this.record(scope, row).view),
          last = items.at(-1);
        const count = (
          await client.query(
            `SELECT count(*)::integer total FROM servinexa_payments
        WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3`,
            [...this.keys(scope), scope.route.view.id],
          )
        ).rows[0].total as number;
        return {
          items,
          total: count,
          next_cursor:
            rows.length > 25 && last
              ? this.protection.cursor(
                  this.aad(scope, "page"),
                  last.created_at,
                  last.id,
                )
              : null,
        };
      },
    );
  }
  async claim(
    scope: PaymentScope,
    input: CreatePayment,
    validate: (reference: string) => void,
  ) {
    return this.authorized(
      scope.actor,
      scope.application_id,
      true,
      async (client) => {
        const requestDigest = this.protection.hash([
          "create",
          scope.route.view.id,
          canonicalJson(input),
        ]);
        const previous = (
          await client.query<PaymentRow>(
            `SELECT * FROM servinexa_payments
        WHERE tenant_id=$1 AND application_id=$2 AND request_id=$3 FOR UPDATE`,
            [...this.keys(scope), input.request_id],
          )
        ).rows[0];
        if (previous) {
          if (
            previous.request_digest !== requestDigest ||
            previous.connection_id !== scope.route.view.id ||
            previous.binding !== scope.route.binding
          )
            throw new ControlRejected(409, "PAYMENT_REQUEST_CONFLICT");
          return { replay: true, record: this.record(scope, previous) };
        }
        const businessHash = this.protection.hash([
          "business",
          ...this.keys(scope),
          input.business_reference,
        ]);
        const existing = (
          await client.query<PaymentRow>(
            `SELECT * FROM servinexa_payments
        WHERE tenant_id=$1 AND application_id=$2 AND business_hash=$3 FOR UPDATE`,
            [...this.keys(scope), businessHash],
          )
        ).rows[0];
        if (input.retry_of !== undefined) {
          if (
            !existing ||
            existing.id !== input.retry_of ||
            existing.connection_id !== scope.route.view.id ||
            existing.binding !== scope.route.binding ||
            existing.state !== "not_sent" ||
            existing.provider_id_hash !== null ||
            existing.check_claim !== null
          )
            throw new ControlRejected(409, "PAYMENT_RETRY_UNAVAILABLE");
          const prior = this.record(scope, existing);
          if (
            prior.input.business_reference !== input.business_reference ||
            prior.view.business_reference !== input.business_reference ||
            prior.view.provider_transaction_id !== null
          )
            throw new ControlRejected(409, "PAYMENT_RETRY_UNAVAILABLE");
        } else if (existing)
          throw new ControlRejected(409, "PAYMENT_REFERENCE_EXISTS");
        const id = identifier();
        validate(id);
        await this.budget(client, scope, true);
        if (existing) {
          // Retain the old request fence; only its proven-not-sent business slot moves.
          await client.query(
            `UPDATE servinexa_payments SET business_hash=$4
        WHERE tenant_id=$1 AND application_id=$2 AND id=$3`,
            [
              ...this.keys(scope),
              existing.id,
              this.protection.hash([
                "not-sent-attempt",
                ...this.keys(scope),
                existing.id,
              ]),
            ],
          );
          await this.audit(
            client,
            scope,
            existing.id,
            "payment.create.retry_requested",
          );
        }
        const record: PaymentRecord = {
          input,
          view: {
            id,
            mode: scope.route.view.mode,
            connection_id: scope.route.view.id,
            business_reference: input.business_reference,
            provider_reference: id,
            provider_transaction_id: null,
            operator: input.operator,
            state: "unknown",
            retry_eligible: false,
            checkout_url: null,
            amount_minor: input.amount_minor,
            currency: input.currency,
            minor_unit_exponent: input.minor_unit_exponent,
            created_at: this.clock(),
            checked_at: null,
            callback_received: false,
          },
        };
        await client.query(
          `INSERT INTO servinexa_payments
        (tenant_id,application_id,id,connection_id,request_id,request_digest,business_hash,binding,
         provider_namespace,state,payload,created_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'unknown',$10,$11)`,
          [
            ...this.keys(scope),
            id,
            scope.route.view.id,
            input.request_id,
            requestDigest,
            businessHash,
            scope.route.binding,
            scope.route.provider.realm,
            this.protection.seal(this.aad(scope, id), record),
            record.view.created_at,
          ],
        );
        await this.audit(client, scope, id, "payment.create.fenced");
        return { replay: false, record };
      },
    );
  }
  assertDispatch(scope: PaymentScope, id: string, check?: string) {
    return this.authorized(
      scope.actor,
      scope.application_id,
      true,
      async (client) => {
        const row = await this.row(client, scope, id);
        if (
          check
            ? row.check_claim !== check ||
              (row.check_until ?? 0) <= this.clock()
            : row.state !== "unknown"
        )
          throw new ControlRejected(409, "PAYMENT_OPERATION_SUPERSEDED");
      },
    );
  }
  private async save(
    client: PoolClient,
    scope: PaymentScope,
    record: PaymentRecord,
  ) {
    await client.query(
      `UPDATE servinexa_payments SET payload=$4,state=$5,provider_id_hash=$6
      WHERE tenant_id=$1 AND application_id=$2 AND id=$3`,
      [
        ...this.keys(scope),
        record.view.id,
        this.protection.seal(this.aad(scope, record.view.id), record),
        record.view.state,
        record.view.provider_transaction_id
          ? this.protection.hash([
              "provider",
              scope.route.provider.realm,
              record.view.provider_transaction_id,
            ])
          : null,
      ],
    );
  }
  async finishCreate(
    scope: PaymentScope,
    id: string,
    result: ProviderPayment | "unknown" | "not_sent",
  ) {
    return this.transaction(async (client) => {
      const row = await this.row(client, scope, id),
        record = this.record(scope, row);
      if (row.state !== "unknown") return record.view;
      if (typeof result === "string") record.view.state = result;
      else {
        record.view.state = "pending";
        record.view.provider_transaction_id = result.id;
        record.view.checkout_url = result.checkout_url;
      }
      record.view.retry_eligible = record.view.state === "not_sent";
      await this.save(client, scope, record);
      await this.audit(
        client,
        scope,
        id,
        "payment.create." + record.view.state,
      );
      return record.view;
    });
  }
  async claimCheck(
    scope: PaymentScope,
    id: string,
    request: string,
    candidate?: string,
  ) {
    return this.authorized(
      scope.actor,
      scope.application_id,
      true,
      async (client) => {
        const row = await this.row(client, scope, id),
          record = this.record(scope, row);
        if (row.state === "not_sent")
          throw new ControlRejected(409, "PAYMENT_NOT_DISPATCHED");
        const providerId = candidate ?? record.view.provider_transaction_id;
        if (!providerId)
          throw new ControlRejected(409, "PAYMENT_TRANSACTION_ID_REQUIRED");
        if (
          record.view.provider_transaction_id &&
          providerId !== record.view.provider_transaction_id
        )
          throw new ControlRejected(409, "PAYMENT_TRANSACTION_CONFLICT");
        const fingerprint = this.protection.hash(["check", id, providerId]);
        const previous = (
          await client.query(
            `SELECT payment_id,request_digest,state FROM servinexa_payment_checks
        WHERE tenant_id=$1 AND application_id=$2 AND request_id=$3`,
            [...this.keys(scope), request],
          )
        ).rows[0];
        if (previous) {
          if (
            previous.payment_id !== id ||
            previous.request_digest !== fingerprint
          )
            throw new ControlRejected(409, "PAYMENT_REQUEST_CONFLICT");
          if (previous.state === "started") {
            if (
              row.check_claim === request &&
              (row.check_until ?? 0) > this.clock()
            )
              throw new ControlRejected(
                409,
                "PAYMENT_VERIFICATION_IN_PROGRESS",
              );
            throw new ControlRejected(503, "PAYMENT_VERIFICATION_UNAVAILABLE");
          }
          return {
            replay: true,
            record,
            provider_id: providerId,
            failed: previous.state === "failed",
          };
        }
        if (record.view.state === "paid")
          return { replay: true, record, provider_id: providerId };
        if (row.check_claim && (row.check_until ?? 0) > this.clock())
          throw new ControlRejected(409, "PAYMENT_VERIFICATION_IN_PROGRESS");
        if (row.check_count >= 100)
          throw new ControlRejected(429, "PAYMENT_TEST_LIMIT");
        await this.budget(client, scope, false);
        if (row.check_claim)
          await client.query(
            `UPDATE servinexa_payment_checks SET state='failed'
        WHERE tenant_id=$1 AND application_id=$2 AND request_id=$3 AND state='started'`,
            [...this.keys(scope), row.check_claim],
          );
        await client.query(
          `INSERT INTO servinexa_payment_checks VALUES($1,$2,$3,$4,$5,'started')`,
          [...this.keys(scope), request, id, fingerprint],
        );
        await client.query(
          `UPDATE servinexa_payments SET check_count=check_count+1,check_claim=$4,check_until=$5
        WHERE tenant_id=$1 AND application_id=$2 AND id=$3`,
          [...this.keys(scope), id, request, this.clock() + 30],
        );
        await this.audit(client, scope, id, "payment.verify.requested");
        return { replay: false, record, provider_id: providerId };
      },
    );
  }
  async finishCheck(
    scope: PaymentScope,
    id: string,
    request: string,
    result: ProviderPayment | null,
  ) {
    return this.transaction(async (client) => {
      const row = await this.row(client, scope, id),
        record = this.record(scope, row);
      if (row.check_claim !== request)
        throw new ControlRejected(503, "PAYMENT_VERIFICATION_UNAVAILABLE");
      if (result) {
        if (
          record.view.provider_transaction_id &&
          record.view.provider_transaction_id !== result.id
        )
          throw new ControlRejected(409, "PAYMENT_TRANSACTION_CONFLICT");
        record.view.provider_transaction_id = result.id;
        record.view.checked_at = this.clock();
        if (record.view.state !== "paid") {
          if (record.view.state !== "failed" || result.state !== "pending")
            record.view.state = result.state;
          record.view.checkout_url =
            record.view.state === "pending" ? result.checkout_url : null;
        }
        await this.save(client, scope, record);
      }
      await client.query(
        `UPDATE servinexa_payments SET check_claim=NULL,check_until=NULL
        WHERE tenant_id=$1 AND application_id=$2 AND id=$3`,
        [...this.keys(scope), id],
      );
      await client.query(
        `UPDATE servinexa_payment_checks SET state=$4
        WHERE tenant_id=$1 AND application_id=$2 AND request_id=$3`,
        [...this.keys(scope), request, result ? "complete" : "failed"],
      );
      await this.audit(
        client,
        scope,
        id,
        result
          ? "payment.verify." + record.view.state
          : "payment.verify.unavailable",
      );
      return record.view;
    });
  }
  async callback(providerId: string) {
    const hash = this.protection.hash(["provider", "makuta.uat", providerId]);
    await this.pool.query(
      `UPDATE servinexa_payments SET callback_received=true
      WHERE provider_namespace='makuta.uat' AND provider_id_hash=$1 AND callback_received=false`,
      [hash],
    );
  }
}
