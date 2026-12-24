import { randomBytes } from "node:crypto";
import { paymentCallbackSource } from "./payment-callback-source.js";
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
  PaymentContext,
  PaymentScope,
  PaymentStore,
  RegisteredPaymentRoute,
} from "../application/payment-service.js";
import type { AutomaticPaymentClaim } from "../application/payment-automation.js";
import {
  paymentId,
  paymentProviderDiagnostics,
  paymentResponse,
  type MakutaCallback,
  type PaymentResponse,
  type PaymentProviderDiagnostic,
  type ProviderPayment,
} from "../application/payments.js";
import { PaymentProtection } from "./payment-protection.js";
import { activePaymentApplication } from "./payment-application-authority.js";
import { paymentBusinessIdentity } from "./payment-business-identity.js";
import { paymentCreationEvidence } from "../application/payment-creation-evidence.js";

interface PaymentRow extends QueryResultRow {
  tenant_id: string;
  application_id: string;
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
  auto_check_at: number | null;
  callback_generation: string;
  auto_observed_generation: string;
  auto_poll_count: number;
  auto_failures: number;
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
    private readonly completed?: (
      client: PoolClient,
      scope: PaymentContext,
      record: PaymentRecord,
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
  private keys(scope: PaymentContext): [string, string] {
    return [scope.route.tenant_id, scope.application_id];
  }
  private aad(scope: PaymentContext, id: string) {
    return ["payments.v1", ...this.keys(scope), scope.route.view.id, id];
  }
  private record(scope: PaymentContext, row: PaymentRow): PaymentRecord {
    const record = this.protection.open<PaymentRecord>(
      this.aad(scope, row.id),
      row.payload,
    );
    if (
      record.view.id !== row.id ||
      record.view.connection_id !== row.connection_id ||
      record.view.state !== row.state ||
      record.input.request_id !== row.request_id
    )
      throw new ControlRejected(503, "PAYMENT_RECORD_INVALID");
    record.view.callback_received = row.callback_received;
    record.view.request_id = row.request_id;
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
  private async row(client: PoolClient, scope: PaymentContext, id: string) {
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
    scope: PaymentContext,
    creating: boolean,
    automatic = false,
    polling = false,
  ) {
    const now = this.clock(),
      minute = Math.floor(now / 60),
      day = Math.floor(now / 86400);
    const table = automatic
      ? "servinexa_payment_auto_budgets"
      : "servinexa_payment_budgets";
    await client.query(
      `INSERT INTO ${table} VALUES($1,$2,$3,0,$4,0,0)
      ON CONFLICT DO NOTHING`,
      [...this.keys(scope), minute, day],
    );
    const rows = await client.query(
      `UPDATE ${table} SET minute=$3,
      minute_count=CASE WHEN minute=$3 THEN minute_count+1 ELSE 1 END,day=$4,
      day_count=CASE WHEN day=$4 THEN day_count+1 ELSE 1 END,payment_count=payment_count+$5
      WHERE tenant_id=$1 AND application_id=$2 AND (minute<>$3 OR minute_count<$6)
      AND (day<>$4 OR day_count<$7) AND payment_count+$5<=1000 RETURNING tenant_id`,
      [
        ...this.keys(scope),
        minute,
        day,
        creating ? 1 : 0,
        polling ? 8 : 10,
        polling ? 80 : 100,
      ],
    );
    if (!rows.rowCount) throw new ControlRejected(429, "PAYMENT_TEST_LIMIT");
  }
  private async audit(
    client: PoolClient,
    scope: PaymentContext & { actor?: ControlIdentity },
    id: string,
    action: string,
  ) {
    const entry = {
      id: identifier(),
      action,
      actor_id: scope.actor?.actor_id ?? "system:payments",
      resource_id: id,
      created_at: this.clock(),
    };
    await client.query("INSERT INTO studio_audit VALUES($1,$2,$3)", [
      entry.id,
      scope.application_id,
      JSON.stringify(entry),
    ]);
  }
  async page(scope: PaymentScope, cursor?: string, request?: string) {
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
        AND ($6::varchar IS NULL OR request_id=$6)
        ORDER BY created_at DESC,id DESC LIMIT 26`,
            [
              ...this.keys(scope),
              scope.route.view.id,
              marker?.[0] ?? null,
              marker?.[1] ?? null,
              request ?? null,
            ],
          )
        ).rows;
        const items = rows.slice(0, 25).map((row) => {
            const record = this.record(scope, row);
            const evidence = paymentCreationEvidence(record);
            return {
              ...record.view,
              ...(evidence ? { creation_evidence: evidence } : {}),
            };
          }),
          last = items.at(-1);
        const count = (
          await client.query(
            `SELECT count(*)::integer total FROM servinexa_payments
        WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3
        AND ($4::varchar IS NULL OR request_id=$4)`,
            [...this.keys(scope), scope.route.view.id, request ?? null],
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
        const identity = paymentBusinessIdentity(
          this.protection,
          scope.route.tenant_id,
          scope.application_id,
          input.business_reference,
        );
        const identityEnabled =
          identity !== null &&
          Boolean(
            (
              await client.query(
                "SELECT to_regclass('servinexa_payment_business_identities') marker",
              )
            ).rows[0].marker,
          );
        if (identity !== null && scope.route.receipt && !identityEnabled)
          throw new ControlRejected(503, "PAYMENT_SCHEMA_NOT_APPROVED");
        const businessHash = this.protection.hash([
          "business",
          ...this.keys(scope),
          input.business_reference,
        ]);
        let existing = (
          await client.query<PaymentRow>(
            `SELECT * FROM servinexa_payments
        WHERE tenant_id=$1 AND application_id=$2 AND business_hash=$3 FOR UPDATE`,
            [...this.keys(scope), businessHash],
          )
        ).rows[0];
        if (identityEnabled) {
          const owner = (
            await client.query<{ payment_id: string }>(
              `SELECT payment_id FROM servinexa_payment_business_identities
            WHERE tenant_id=$1 AND application_id=$2 AND identity_hash=$3`,
              [...this.keys(scope), identity],
            )
          ).rows[0];
          if (owner && existing && owner.payment_id !== existing.id)
            throw new ControlRejected(409, "PAYMENT_REFERENCE_EXISTS");
          if (owner && !existing) {
            existing = (
              await client.query<PaymentRow>(
                `SELECT * FROM servinexa_payments
              WHERE tenant_id=$1 AND application_id=$2 AND id=$3 FOR UPDATE`,
                [...this.keys(scope), owner.payment_id],
              )
            ).rows[0];
            if (!existing)
              throw new ControlRejected(503, "PAYMENT_RECORD_INVALID");
          }
        }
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
          const sameIdentity = (reference: string) =>
            identityEnabled
              ? paymentBusinessIdentity(
                  this.protection,
                  scope.route.tenant_id,
                  scope.application_id,
                  reference,
                ) === identity
              : reference === input.business_reference;
          if (
            !sameIdentity(prior.input.business_reference) ||
            !sameIdentity(prior.view.business_reference) ||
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
        const ownerReceipt = scope.route.receipt
          ? structuredClone(scope.route.receipt)
          : undefined;
        if (ownerReceipt && scope.route.receiptBinding) {
          try {
            ownerReceipt.destination = scope.route.receiptBinding();
          } catch {
            throw new ControlRejected(503, "PAYMENT_NOT_DISPATCHED");
          }
        }
        const record: PaymentRecord = {
          input,
          ...(ownerReceipt ? { owner_receipt: ownerReceipt } : {}),
          view: {
            id,
            request_id: input.request_id,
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
            fee_mode: input.fee_mode ?? "DEDUCT",
            created_at: this.clock(),
            checked_at: null,
            callback_received: false,
          },
        };
        await client.query(
          `INSERT INTO servinexa_payments
        (tenant_id,application_id,id,connection_id,request_id,request_digest,business_hash,binding,
         provider_namespace,state,payload,created_at,auto_check_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'unknown',$10,$11,$12)`,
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
            scope.route.view.mode === "merchant_api" &&
            scope.route.provider.findByReference
              ? record.view.created_at + 30
              : null,
          ],
        );
        if (identityEnabled) {
          const reserved = await client.query(
            `INSERT INTO servinexa_payment_business_identities VALUES($1,$2,$3,$4)
            ON CONFLICT(tenant_id,application_id,identity_hash) DO UPDATE SET payment_id=excluded.payment_id
            WHERE servinexa_payment_business_identities.payment_id=$5 RETURNING payment_id`,
            [...this.keys(scope), identity, id, existing?.id ?? null],
          );
          if (!reserved.rowCount)
            throw new ControlRejected(409, "PAYMENT_REFERENCE_EXISTS");
        }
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
    scope: PaymentContext,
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
    diagnostics?: readonly PaymentProviderDiagnostic[],
    response?: PaymentResponse,
  ) {
    return this.transaction(async (client) => {
      const row = await this.row(client, scope, id),
        record = this.record(scope, row);
      if (response) record.creation_response = paymentResponse(response);
      const observed = paymentProviderDiagnostics(diagnostics);
      if (observed.length) {
        record.provider_diagnostics = {
          ...record.provider_diagnostics,
          creation: observed,
        };
      }
      if (row.state !== "unknown") {
        if (
          row.state === "pending" &&
          typeof result !== "string" &&
          record.view.provider_transaction_id === result.id &&
          !record.view.checkout_url &&
          result.checkout_url
        ) {
          record.view.checkout_url = result.checkout_url;
          await this.save(client, scope, record);
          await this.audit(client, scope, id, "payment.create.pending");
        } else if (observed.length || response) {
          await this.save(client, scope, record);
        }
        return record.view;
      }
      if (typeof result === "string") record.view.state = result;
      else {
        record.view.state = "pending";
        record.view.provider_transaction_id = result.id;
        record.view.checkout_url = result.checkout_url;
      }
      record.view.retry_eligible = record.view.state === "not_sent";
      record.automation = {
        ...record.automation,
        poll_at:
          record.view.state === "pending" ||
          (record.view.state === "unknown" &&
            scope.route.view.mode === "merchant_api" &&
            scope.route.provider.findByReference)
            ? this.clock() + (scope.route.callback_driven ? 300 : 5)
            : (record.automation?.poll_at ?? null),
      };
      await this.save(client, scope, record);
      await client.query(
        `UPDATE servinexa_payments SET auto_check_at=$4
        WHERE tenant_id=$1 AND application_id=$2 AND id=$3`,
        [
          ...this.keys(scope),
          id,
          record.view.state === "pending"
            ? Math.min(
                row.auto_check_at ?? Infinity,
                this.clock() + (scope.route.callback_driven ? 300 : 5),
              )
            : record.view.state === "unknown"
              ? scope.route.view.mode === "merchant_api" &&
                scope.route.provider.findByReference
                ? Math.min(row.auto_check_at ?? Infinity, this.clock() + 5)
                : row.auto_check_at
              : null,
        ],
      );
      await this.audit(
        client,
        scope,
        id,
        "payment.create." + record.view.state,
      );
      if (typeof result !== "string" && scope.route.callback_driven) {
        await this.applyCachedCallback(client, scope, result.id);
        return this.record(scope, await this.row(client, scope, id)).view;
      }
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
        if (
          record.view.state === "paid" &&
          record.completion_source !== "unsigned_callback"
        )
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
    diagnostics?: readonly PaymentProviderDiagnostic[],
  ) {
    return this.completeCheck(
      scope,
      id,
      request,
      result,
      undefined,
      diagnostics,
    );
  }
  private async completeCheck(
    scope: PaymentContext & { actor?: ControlIdentity },
    id: string,
    request: string,
    result: ProviderPayment | null,
    generation?: string,
    diagnostics?: readonly PaymentProviderDiagnostic[],
  ) {
    return this.transaction(async (client) => {
      const row = await this.row(client, scope, id),
        record = this.record(scope, row);
      if (row.check_claim !== request)
        throw new ControlRejected(503, "PAYMENT_VERIFICATION_UNAVAILABLE");
      if (scope.route.callback_driven)
        await client.query(
          "SELECT pg_advisory_xact_lock(hashtextextended($1,770622))",
          [scope.route.provider.binding],
        );
      const observedDiagnostics = paymentProviderDiagnostics(diagnostics);
      if (diagnostics !== undefined) {
        record.provider_diagnostics = {
          ...record.provider_diagnostics,
          verification: observedDiagnostics,
        };
      }
      const retained =
        scope.route.callback_driven && record.view.provider_transaction_id
          ? await this.retainedCallback(
              client,
              scope.route,
              record.view.provider_transaction_id,
            )
          : undefined;
      const awaitingTerminal =
        ["pending", "unknown"].includes(record.view.state) &&
        retained?.callback &&
        retained.callback.status !== "TP";
      if (
        (generation !== undefined &&
          (record.automation?.callback_driven || retained)) ||
        awaitingTerminal
      ) {
        record.automation = {
          ...record.automation,
          callback_driven: true,
          poll_at: null,
        };
        await this.save(client, scope, record);
        await client.query(
          `UPDATE servinexa_payments SET check_claim=NULL,check_until=NULL,auto_check_at=$4
          WHERE tenant_id=$1 AND application_id=$2 AND id=$3`,
          [
            ...this.keys(scope),
            id,
            (awaitingTerminal ||
              this.replayableCallback(scope.route, record)) &&
            ["pending", "unknown"].includes(record.view.state)
              ? this.clock()
              : null,
          ],
        );
        if (generation === undefined)
          await client.query(
            "UPDATE servinexa_payment_checks SET state='complete' WHERE tenant_id=$1 AND application_id=$2 AND request_id=$3",
            [...this.keys(scope), request],
          );
        if (record.view.provider_transaction_id)
          await this.applyCachedCallback(
            client,
            scope,
            record.view.provider_transaction_id,
          );
        return this.record(scope, await this.row(client, scope, id)).view;
      }
      const previousState = record.view.state;
      if (result) {
        if (
          record.view.provider_transaction_id &&
          record.view.provider_transaction_id !== result.id
        )
          throw new ControlRejected(409, "PAYMENT_TRANSACTION_CONFLICT");
        record.view.provider_transaction_id = result.id;
        if (
          !["paid", "failed"].includes(record.view.state) ||
          result.state === record.view.state ||
          (record.view.state === "failed" && result.state === "paid")
        )
          record.view.checked_at = this.clock();
        if (
          record.callback_result &&
          record.callback_result.txnId !== result.id
        )
          delete record.callback_result;
        if (record.view.state !== "paid") {
          if (record.view.state !== "failed" || result.state !== "pending")
            record.view.state = result.state;
          record.view.checkout_url =
            record.view.state === "pending"
              ? (result.checkout_url ?? record.view.checkout_url)
              : null;
        }
        if (
          scope.route.callback_driven &&
          record.view.state === "pending" &&
          result.state === "pending" &&
          record.callback_result?.txnId === result.id &&
          (await this.automaticAuthority(client, scope))
        ) {
          record.view.state =
            record.callback_result.status === "TS"
              ? "paid"
              : record.callback_result.status === "TF"
                ? "failed"
                : record.view.state;
          if (record.view.state !== "pending") record.view.checkout_url = null;
        }
      }
      const failures = result ? 0 : Math.min(row.auto_failures + 1, 10);
      const observed =
        (result || failures >= 10) && generation !== undefined
          ? BigInt(generation) > BigInt(row.auto_observed_generation)
            ? generation
            : row.auto_observed_generation
          : row.auto_observed_generation;
      const outstandingCallback =
        BigInt(row.callback_generation) > BigInt(observed);
      const replayCallback = this.replayableCallback(scope.route, record);
      const recoveringMerchant =
        scope.route.view.mode === "merchant_api" &&
        (failures >= 10 || row.auto_poll_count >= 24);
      const delay = recoveringMerchant
        ? 86400
        : Math.min(
            900,
            (result ? 5 : 15) *
              2 ** Math.min(result ? row.auto_poll_count : failures, 7),
          );
      record.automation = {
        ...record.automation,
        poll_at:
          !record.automation?.callback_driven &&
          ["pending", "unknown"].includes(record.view.state) &&
          (recoveringMerchant || (failures < 10 && row.auto_poll_count < 24))
            ? this.clock() + delay
            : null,
      };
      const completed =
        result !== null &&
        previousState !== record.view.state &&
        ["paid", "failed"].includes(record.view.state);
      if (completed) {
        record.completion_source =
          result.state === "pending"
            ? "unsigned_callback"
            : "provider_verification";
        record.view.result_source = record.completion_source;
      }
      if (result && result.state === record.view.state) {
        record.completion_source = "provider_verification";
        record.view.result_source = "provider_verification";
      }
      await this.save(client, scope, record);
      if (completed) await this.completed?.(client, scope, record);
      await client.query(
        `UPDATE servinexa_payments SET check_claim=NULL,check_until=NULL,auto_check_at=$4,
        auto_observed_generation=$5,auto_failures=$6
        WHERE tenant_id=$1 AND application_id=$2 AND id=$3`,
        [
          ...this.keys(scope),
          id,
          ["pending", "unknown"].includes(record.view.state) &&
          (replayCallback ||
            (!record.automation?.callback_driven &&
              (recoveringMerchant ||
                (failures < 10 &&
                  (outstandingCallback || row.auto_poll_count < 24)))))
            ? this.clock() +
              (replayCallback ||
              (!recoveringMerchant &&
                generation !== undefined &&
                generation !== row.callback_generation)
                ? 0
                : delay)
            : null,
          observed,
          failures,
        ],
      );
      await client.query(
        `UPDATE servinexa_payment_checks SET state=$4
        WHERE tenant_id=$1 AND application_id=$2 AND request_id=$3`,
        [...this.keys(scope), request, result ? "complete" : "failed"],
      );
      if (
        generation === undefined ||
        (result && previousState !== record.view.state)
      )
        await this.audit(
          client,
          scope,
          id,
          result
            ? ["paid", "failed"].includes(previousState) &&
              record.view.state === previousState &&
              result.state !== previousState
              ? "payment.verify.conflict"
              : (completed && record.completion_source === "unsigned_callback"
                  ? "payment.callback."
                  : "payment.verify.") + record.view.state
            : "payment.verify.unavailable",
        );
      if (!result && failures >= 10 && row.auto_failures < 10)
        await this.audit(client, scope, id, "payment.verify.automatic_paused");
      if (result && scope.route.callback_driven) {
        await this.applyCachedCallback(client, scope, result.id);
        return this.record(scope, await this.row(client, scope, id)).view;
      }
      return record.view;
    });
  }
  private async applyCachedCallback(
    client: PoolClient,
    scope: PaymentContext,
    providerId: string,
  ) {
    await client.query("SAVEPOINT cached_callback_apply");
    try {
      await this.applyCachedCallbackResult(client, scope, providerId);
      await client.query("RELEASE SAVEPOINT cached_callback_apply");
    } catch {
      await client.query("ROLLBACK TO SAVEPOINT cached_callback_apply");
      await client.query("RELEASE SAVEPOINT cached_callback_apply");
    }
  }
  private async applyCachedCallbackResult(
    client: PoolClient,
    scope: PaymentContext,
    providerId: string,
  ) {
    const binding = scope.route.provider.binding;
    const locked = await client.query(
      "SELECT pg_try_advisory_xact_lock(hashtextextended($1,770622)) AS locked",
      [binding],
    );
    if (!locked.rows[0].locked) return;
    const hash = this.protection.hash(["callback.lookup", binding, providerId]);
    const job = (
      await client.query(
        `SELECT payload FROM servinexa_payment_callback_jobs
      WHERE binding=$1 AND id_hash=$2 AND received_at>=$3 FOR UPDATE SKIP LOCKED`,
        [binding, hash, this.clock() - 604800],
      )
    ).rows[0];
    if (!job) return;
    const cached = this.protection.open<{
      provider_id: string;
      callback?: MakutaCallback;
    }>(this.callbackAad(binding, hash), job.payload);
    if (cached.provider_id === providerId)
      await this.recordCallback(
        client,
        providerId,
        [scope.route],
        undefined,
        undefined,
        cached.callback,
      );
  }
  private async hasRetainedCallback(
    client: PoolClient,
    route: RegisteredPaymentRoute,
    providerId: string,
  ) {
    return Boolean(await this.retainedCallback(client, route, providerId));
  }
  private async retainedCallback(
    client: PoolClient,
    route: RegisteredPaymentRoute,
    providerId: string,
  ) {
    if (!route.callback_driven) return undefined;
    const binding = route.provider.binding;
    const hash = this.protection.hash(["callback.lookup", binding, providerId]);
    const job = (
      await client.query(
        "SELECT payload FROM servinexa_payment_callback_jobs WHERE binding=$1 AND id_hash=$2 AND received_at>=$3",
        [binding, hash, this.clock() - 604800],
      )
    ).rows[0];
    return job
      ? this.protection.open<{ callback?: MakutaCallback }>(
          this.callbackAad(binding, hash),
          job.payload,
        )
      : undefined;
  }
  private replayableCallback(
    route: RegisteredPaymentRoute,
    record: PaymentRecord,
  ) {
    const result = record.callback_result;
    return route.callback_driven &&
      result &&
      result.txnId === record.view.provider_transaction_id &&
      result.status !== "TP"
      ? result
      : undefined;
  }
  private async automaticAuthority(client: PoolClient, scope: PaymentContext) {
    const now = this.clock();
    if (
      !Number.isFinite(now) ||
      now < scope.route.approved_at ||
      now >= scope.route.view.expires_at
    )
      return false;
    return activePaymentApplication(client, ...this.keys(scope));
  }
  private async reserveReadBudget(
    client: PoolClient,
    binding: string,
    maximumMinute: number,
    maximumDay: number,
  ) {
    const now = this.clock(),
      minute = Math.floor(now / 60),
      day = Math.floor(now / 86400);
    await client.query(
      "INSERT INTO servinexa_payment_callback_budgets VALUES($1,$2,0,$3,0) ON CONFLICT DO NOTHING",
      [binding, minute, day],
    );
    const reserved = await client.query(
      `UPDATE servinexa_payment_callback_budgets SET minute=$2,
      minute_count=CASE WHEN minute=$2 THEN minute_count+1 ELSE 1 END,
      day=$3,day_count=CASE WHEN day=$3 THEN day_count+1 ELSE 1 END
      WHERE binding=$1 AND (minute<>$2 OR minute_count<$4) AND (day<>$3 OR day_count<$5)
      RETURNING binding`,
      [binding, minute, day, maximumMinute, maximumDay],
    );
    if (reserved.rowCount) return null;
    const used = (
      await client.query(
        "SELECT day,day_count FROM servinexa_payment_callback_budgets WHERE binding=$1",
        [binding],
      )
    ).rows[0];
    return Number(used.day) === day && Number(used.day_count) >= maximumDay
      ? (day + 1) * 86400
      : (minute + 1) * 60;
  }
  async claimAutomatic(
    route: RegisteredPaymentRoute,
  ): Promise<AutomaticPaymentClaim | null> {
    const scope = { route, application_id: route.application_id };
    const due = await this.pool.query(
      `SELECT 1 FROM servinexa_payments
      WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3 AND binding=$4
      AND state IN ('unknown','pending') AND auto_check_at<=$5
      AND (check_claim IS NULL OR check_until<=$5) LIMIT 1`,
      [...this.keys(scope), route.view.id, route.binding, this.clock()],
    );
    if (!due.rows.length) return null;
    return this.transaction(async (client) => {
      if (!(await this.automaticAuthority(client, scope))) return null;
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1,770621))",
        [JSON.stringify(this.keys(scope))],
      );
      const row = (
        await client.query<PaymentRow>(
          `SELECT * FROM servinexa_payments
        WHERE tenant_id=$1 AND application_id=$2 AND connection_id=$3 AND binding=$4
        AND state IN ('unknown','pending') AND auto_check_at<=$5
        AND (check_claim IS NULL OR check_until<=$5)
        ORDER BY (callback_generation>auto_observed_generation) DESC,
        ($6 AND (auto_poll_count>=24 OR auto_failures>=10)),auto_check_at,id LIMIT 1 FOR UPDATE SKIP LOCKED`,
          [
            ...this.keys(scope),
            route.view.id,
            route.binding,
            this.clock(),
            route.view.mode === "merchant_api",
          ],
        )
      ).rows[0];
      if (!row) return null;
      const record = this.record(scope, row);
      const providerId =
        record.view.provider_transaction_id ??
        (route.callback_driven ? undefined : record.automation?.candidate_id);
      const callback = this.replayableCallback(route, record);
      if (callback) {
        await client.query("SAVEPOINT terminal_callback_replay");
        try {
          await this.recordCallback(
            client,
            callback.txnId,
            [route],
            row.id,
            undefined,
            callback,
          );
          await client.query("RELEASE SAVEPOINT terminal_callback_replay");
        } catch {
          await client.query("ROLLBACK TO SAVEPOINT terminal_callback_replay");
          await client.query("RELEASE SAVEPOINT terminal_callback_replay");
          await client.query(
            "UPDATE servinexa_payments SET auto_check_at=$4 WHERE tenant_id=$1 AND application_id=$2 AND id=$3",
            [...this.keys(scope), row.id, this.clock() + 60],
          );
        }
        return null;
      }
      if (
        providerId &&
        (await this.hasRetainedCallback(client, route, providerId))
      ) {
        record.automation = {
          ...record.automation,
          callback_driven: true,
          poll_at: null,
        };
        await this.save(client, scope, record);
        await client.query(
          "UPDATE servinexa_payments SET auto_check_at=NULL WHERE tenant_id=$1 AND application_id=$2 AND id=$3",
          [...this.keys(scope), row.id],
        );
        await this.applyCachedCallback(client, scope, providerId);
        return null;
      }
      if (record.automation?.callback_driven) {
        await client.query(
          "UPDATE servinexa_payments SET auto_check_at=NULL WHERE tenant_id=$1 AND application_id=$2 AND id=$3",
          [...this.keys(scope), row.id],
        );
        return null;
      }
      const outstandingCallback =
        BigInt(row.callback_generation) > BigInt(row.auto_observed_generation);
      const recoveryProbe =
        route.view.mode === "merchant_api" &&
        (row.auto_failures >= 10 || row.auto_poll_count >= 24);
      if (
        (!providerId &&
          !(
            route.view.mode === "merchant_api" && route.provider.findByReference
          )) ||
        (!outstandingCallback && row.auto_poll_count >= 24 && !recoveryProbe)
      ) {
        await client.query(
          "UPDATE servinexa_payments SET auto_check_at=NULL WHERE tenant_id=$1 AND application_id=$2 AND id=$3",
          [...this.keys(scope), row.id],
        );
        return null;
      }
      let limitedUntil: number | null = null;
      let callbackCheck = outstandingCallback;
      const pollAt =
        record.automation?.poll_at === undefined
          ? row.auto_check_at
          : record.automation.poll_at;
      await client.query("SAVEPOINT payment_read_budget");
      try {
        if (callbackCheck) {
          limitedUntil = await this.reserveReadBudget(
            client,
            this.protection.hash([
              "callback.identified",
              ...this.keys(scope),
              row.id,
            ]),
            2,
            20,
          );
          if (limitedUntil && pollAt !== null) {
            if (
              pollAt <= this.clock() &&
              (recoveryProbe ||
                (row.auto_poll_count < 24 && row.auto_failures < 10))
            ) {
              callbackCheck = false;
              limitedUntil = null;
            } else if (pollAt > this.clock())
              limitedUntil = Math.min(limitedUntil, pollAt);
          }
        }
        if (recoveryProbe && !limitedUntil)
          // Keep the published schema while separating maintenance from account-discovery counters.
          limitedUntil = await this.reserveReadBudget(
            client,
            this.protection.hash([
              "merchant.recovery.budget",
              ...this.keys(scope),
            ]),
            2,
            20,
          );
        if (!limitedUntil)
          await this.budget(
            client,
            scope,
            false,
            true,
            !callbackCheck && !recoveryProbe,
          );
      } catch (error) {
        if (
          !(error instanceof ControlRejected) ||
          error.code !== "PAYMENT_TEST_LIMIT"
        )
          throw error;
        await client.query("ROLLBACK TO SAVEPOINT payment_read_budget");
        const now = this.clock(),
          day = Math.floor(now / 86400);
        const budget = (
          await client.query(
            "SELECT day,day_count FROM servinexa_payment_auto_budgets WHERE tenant_id=$1 AND application_id=$2",
            this.keys(scope),
          )
        ).rows[0];
        limitedUntil =
          Number(budget?.day) === day &&
          Number(budget?.day_count) >=
            (callbackCheck || recoveryProbe ? 100 : 80)
            ? (day + 1) * 86400
            : (Math.floor(now / 60) + 1) * 60;
      }
      if (limitedUntil) {
        await client.query("ROLLBACK TO SAVEPOINT payment_read_budget");
        await client.query("RELEASE SAVEPOINT payment_read_budget");
        await client.query(
          "UPDATE servinexa_payments SET auto_check_at=$4 WHERE tenant_id=$1 AND application_id=$2 AND id=$3",
          [...this.keys(scope), row.id, limitedUntil],
        );
        return null;
      }
      await client.query("RELEASE SAVEPOINT payment_read_budget");
      if (row.check_claim)
        await client.query(
          "UPDATE servinexa_payment_checks SET state='failed' WHERE tenant_id=$1 AND application_id=$2 AND request_id=$3 AND state='started'",
          [...this.keys(scope), row.check_claim],
        );
      const request = identifier();
      await client.query(
        `UPDATE servinexa_payments SET check_claim=$4,check_until=$5,auto_check_at=$5,
        auto_poll_count=CASE WHEN $6 THEN least(auto_poll_count+1,24) ELSE auto_poll_count END
        WHERE tenant_id=$1 AND application_id=$2 AND id=$3`,
        [
          ...this.keys(scope),
          row.id,
          request,
          this.clock() + 30,
          !callbackCheck,
        ],
      );
      return {
        scope,
        record,
        request_id: request,
        provider_id: providerId ?? null,
        callback_generation: row.callback_generation,
      };
    });
  }
  async assertAutomaticDispatch(claim: AutomaticPaymentClaim) {
    await this.transaction(async (client) => {
      if (!(await this.automaticAuthority(client, claim.scope)))
        throw new ControlRejected(403, "PAYMENT_ROUTE_EXPIRED");
      const row = await this.row(client, claim.scope, claim.record.view.id);
      if (
        row.check_claim !== claim.request_id ||
        (row.check_until ?? 0) <= this.clock() ||
        this.record(claim.scope, row).automation?.callback_driven ||
        (claim.provider_id !== null &&
          (await this.hasRetainedCallback(
            client,
            claim.scope.route,
            claim.provider_id,
          )))
      )
        throw new ControlRejected(409, "PAYMENT_OPERATION_SUPERSEDED");
    });
  }
  finishAutomatic(
    claim: AutomaticPaymentClaim,
    result: ProviderPayment | null,
    diagnostics?: readonly PaymentProviderDiagnostic[],
  ) {
    return this.completeCheck(
      claim.scope,
      claim.record.view.id,
      claim.request_id,
      result,
      claim.callback_generation,
      diagnostics,
    );
  }
  async callback(
    providerId: string,
    routes: readonly RegisteredPaymentRoute[] = [],
    reference?: string,
    source?: string,
    result?: MakutaCallback,
  ) {
    if (result) {
      if (result.txnId !== providerId)
        throw new ControlRejected(422, "PAYMENT_CALLBACK_INVALID");
      const needsProcessing = await this.transaction(async (client) => {
        const hash = this.protection.hash([
          "provider",
          "makuta.uat",
          providerId,
        ]);
        const rows = (
          await client.query<PaymentRow>(
            `SELECT tenant_id,application_id,connection_id,binding FROM servinexa_payments
          WHERE provider_namespace='makuta.uat' AND provider_id_hash=$1 LIMIT 2`,
            [hash],
          )
        ).rows;
        const row = rows.length === 1 ? rows[0] : undefined;
        const known =
          row &&
          routes.find(
            (entry) =>
              entry.tenant_id === row.tenant_id &&
              entry.application_id === row.application_id &&
              entry.view.id === row.connection_id &&
              entry.binding === row.binding &&
              entry.view.mode === "servinexa_makuta",
          );
        const admission =
          known ??
          routes.find((entry) => entry.view.mode === "servinexa_makuta");
        if (!admission) throw new ControlRejected(503, "PAYMENT_CALLBACK_BUSY");
        const retained = await this.retainCallback(
          client,
          admission,
          providerId,
          source,
          result,
          false,
          Boolean(known),
        );
        return retained.added || !retained.completed;
      });
      if (!needsProcessing) return;
      try {
        await this.transaction((client) =>
          this.recordCallback(
            client,
            providerId,
            routes,
            undefined,
            undefined,
            result,
          ),
        );
      } catch {
        // The committed inbox retries local processing; acceptance never repeats a provider call.
      }
      return;
    }
    await this.transaction(async (client) => {
      await this.recordCallback(
        client,
        providerId,
        routes,
        reference,
        source,
        result,
      );
    });
  }
  private async recordCallback(
    client: PoolClient,
    providerId: string,
    routes: readonly RegisteredPaymentRoute[],
    reference?: string,
    source?: string,
    result?: MakutaCallback,
  ) {
    const hash = this.protection.hash(["provider", "makuta.uat", providerId]);
    const rows = (
      await client.query<PaymentRow>(
        `SELECT * FROM servinexa_payments WHERE provider_namespace='makuta.uat'
        AND (provider_id_hash=$1 OR (id=$2 AND provider_id_hash IS NULL AND state='unknown'))
        LIMIT 2 FOR UPDATE`,
        [
          hash,
          result || routes.some((entry) => entry.callback_driven)
            ? null
            : (reference ?? null),
        ],
      )
    ).rows;
    if (rows.length !== 1) {
      const admission = routes.find(
        (entry) => entry.view.mode === "servinexa_makuta",
      );
      if (!admission) throw new ControlRejected(503, "PAYMENT_CALLBACK_BUSY");
      await this.retainCallback(client, admission, providerId, source, result);
      return;
    }
    const row = rows[0]!;
    const route = routes.find(
      (entry) =>
        entry.tenant_id === row.tenant_id &&
        entry.application_id === row.application_id &&
        entry.view.id === row.connection_id &&
        entry.view.mode === "servinexa_makuta" &&
        entry.binding === row.binding,
    );
    if (!route) {
      const admission = routes.find(
        (entry) => entry.view.mode === "servinexa_makuta",
      );
      if (!admission) throw new ControlRejected(503, "PAYMENT_CALLBACK_BUSY");
      await this.retainCallback(client, admission, providerId, source, result);
      return;
    }
    if (
      !result &&
      !route.callback_driven &&
      reference !== undefined &&
      reference !== row.id
    )
      return;
    const scope = { route, application_id: route.application_id };
    const active = await this.automaticAuthority(client, scope);
    const record = this.record(scope, row);
    if (
      record.view.provider_transaction_id &&
      record.view.provider_transaction_id !== providerId
    )
      return;
    if (route.callback_driven) {
      if (result && result.txnId !== providerId)
        throw new ControlRejected(422, "PAYMENT_CALLBACK_INVALID");
      const retained = await this.retainCallback(
        client,
        route,
        providerId,
        source,
        result,
        true,
      );
      if (
        retained.callback &&
        (!record.callback_result || record.callback_result.status === "TP")
      )
        record.callback_result = retained.callback;
      const accepted = record.callback_result;
      const terminal = ["paid", "failed"].includes(record.view.state);
      const conflict =
        !record.callback_conflict &&
        (retained.conflicting ||
          (terminal &&
            result &&
            result.status !== "TP" &&
            (result.status === "TS" ? "paid" : "failed") !==
              record.view.state));
      if (conflict) record.callback_conflict = true;
      const completes =
        !terminal &&
        active &&
        accepted &&
        accepted.txnId === record.view.provider_transaction_id &&
        accepted.status !== "TP";
      if (completes) {
        record.view.state = accepted.status === "TS" ? "paid" : "failed";
        record.view.checked_at = this.clock();
        record.view.checkout_url = null;
        record.completion_source = "unsigned_callback";
        record.view.result_source = "unsigned_callback";
      }
      record.automation = {
        ...record.automation,
        callback_driven: true,
        poll_at: null,
      };
      record.view.callback_received = true;
      await this.save(client, scope, record);
      await client.query(
        `UPDATE servinexa_payments SET callback_received=true,auto_check_at=$4,
        check_claim=CASE WHEN $5 THEN NULL ELSE check_claim END,
        check_until=CASE WHEN $5 THEN NULL ELSE check_until END
        WHERE tenant_id=$1 AND application_id=$2 AND id=$3`,
        [
          ...this.keys(scope),
          row.id,
          this.replayableCallback(route, record) &&
          ["pending", "unknown"].includes(record.view.state)
            ? this.clock()
            : null,
          Boolean(completes),
        ],
      );
      if (completes) {
        if (row.check_claim)
          await client.query(
            "UPDATE servinexa_payment_checks SET state='complete' WHERE tenant_id=$1 AND application_id=$2 AND request_id=$3",
            [...this.keys(scope), row.check_claim],
          );
        await this.completed?.(client, scope, record);
        await this.audit(
          client,
          scope,
          row.id,
          "payment.callback." + record.view.state,
        );
      } else if (!row.callback_received) {
        await this.audit(client, scope, row.id, "payment.callback.received");
      }
      if (conflict)
        await this.audit(client, scope, row.id, "payment.callback.conflict");
      return;
    }
    const pending = ["pending", "unknown"].includes(record.view.state);
    const resumesRecovery =
      pending &&
      (providerId !==
        (record.view.provider_transaction_id ??
          record.automation?.candidate_id) ||
        (row.auto_check_at === null && row.check_claim === null));
    const now = this.clock(),
      minute = Math.floor(now / 60),
      day = Math.floor(now / 86400);
    const used = pending
      ? (
          await client.query(
            "SELECT minute,minute_count,day,day_count FROM servinexa_payment_callback_budgets WHERE binding=$1",
            [
              this.protection.hash([
                "callback.identified",
                ...this.keys(scope),
                row.id,
              ]),
            ],
          )
        ).rows[0]
      : undefined;
    const callbackAt = this.replayableCallback(route, record)
      ? now
      : Number(used?.day) === day && Number(used?.day_count) >= 20
        ? (day + 1) * 86400
        : Number(used?.minute) === minute && Number(used?.minute_count) >= 2
          ? (minute + 1) * 60
          : now;
    if (pending)
      record.automation = {
        ...record.automation,
        candidate_id: providerId,
        poll_at:
          record.automation?.poll_at === undefined
            ? row.auto_check_at
            : record.automation.poll_at,
      };
    record.view.callback_received = true;
    await this.save(client, scope, record);
    await client.query(
      `UPDATE servinexa_payments SET callback_received=true,callback_generation=callback_generation+1,
        auto_failures=CASE WHEN $6 THEN 0 ELSE auto_failures END,
        auto_check_at=CASE WHEN $4 AND
          (callback_generation<=auto_observed_generation OR auto_check_at IS NULL)
          THEN least(coalesce(auto_check_at,$5),$5) ELSE auto_check_at END
        WHERE tenant_id=$1 AND application_id=$2 AND id=$3`,
      [...this.keys(scope), row.id, pending, callbackAt, resumesRecovery],
    );
    if (!row.callback_received)
      await this.audit(client, scope, row.id, "payment.callback.received");
  }
  private callbackAad(binding: string, hash: string) {
    return ["payments.callback.v2", binding, hash];
  }
  private async retainCallback(
    client: PoolClient,
    route: RegisteredPaymentRoute,
    providerId: string,
    source?: string,
    result?: MakutaCallback,
    matched = false,
    known = matched,
  ) {
    const binding = route.provider.binding,
      now = this.clock();
    const hash = this.protection.hash(["callback.lookup", binding, providerId]);
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1,770622))",
      [binding],
    );
    await client.query(
      `UPDATE servinexa_payment_callback_jobs SET completed_at=$2,failed=true
      WHERE binding=$1 AND id_hash IN
      (SELECT id_hash FROM servinexa_payment_callback_jobs WHERE binding=$1 AND completed_at IS NULL
      AND received_at<$3 AND (lease IS NULL OR lease_until<=$2) LIMIT 1000 FOR UPDATE SKIP LOCKED)
      AND completed_at IS NULL AND received_at<$3 AND (lease IS NULL OR lease_until<=$2)`,
      [binding, now, now - 604800],
    );
    await client.query(
      `DELETE FROM servinexa_payment_callback_jobs WHERE (binding,id_hash) IN
      (SELECT binding,id_hash FROM servinexa_payment_callback_jobs WHERE binding=$1 AND completed_at<$2 LIMIT 100)`,
      [binding, now - 604800],
    );
    const previous = (
      await client.query(
        "SELECT * FROM servinexa_payment_callback_jobs WHERE binding=$1 AND id_hash=$2 FOR UPDATE",
        [binding, hash],
      )
    ).rows[0];
    const cached = previous
      ? this.protection.open<{
          provider_id: string;
          callback?: MakutaCallback;
          events?: MakutaCallback[];
        }>(this.callbackAad(binding, hash), previous.payload)
      : { provider_id: providerId };
    const events = cached.events ?? (cached.callback ? [cached.callback] : []);
    const added =
      result !== undefined &&
      !events.some((event) => canonicalJson(event) === canonicalJson(result));
    if (
      added &&
      (events.length >= 12 ||
        (result.status === "TP" &&
          events.filter((event) => event.status === "TP").length >= 10))
    )
      throw new ControlRejected(429, "PAYMENT_CALLBACK_LIMIT");
    if (source !== undefined && (!previous || added)) {
      // Bound anonymous admissions separately from verified payment recovery and provider reads.
      const admission = this.protection.hash(
        known
          ? [
              "callback.known.admission",
              this.protection.hash(["provider", "makuta.uat", providerId]),
            ]
          : ["callback.admission", binding],
      );
      const peer = this.protection.hash([
        "callback.source",
        binding,
        paymentCallbackSource(source),
      ]);
      if (
        (await this.reserveReadBudget(client, admission, 8, 80)) ||
        (!known && (await this.reserveReadBudget(client, peer, 2, 10)))
      )
        throw new ControlRejected(429, "PAYMENT_CALLBACK_LIMIT");
      await client.query(
        `DELETE FROM servinexa_payment_callback_budgets WHERE day<$1 AND binding IN
        (SELECT binding FROM servinexa_payment_callback_budgets WHERE day<$1 LIMIT 100)`,
        [Math.floor(now / 86400) - 1],
      );
    }
    if (
      (!previous || (added && previous.completed_at != null)) &&
      !known &&
      Number(
        (
          await client.query(
            "SELECT count(*) n FROM servinexa_payment_callback_jobs WHERE binding=$1 AND completed_at IS NULL",
            [binding],
          )
        ).rows[0].n,
      ) >= (source === undefined ? 1000 : 100)
    )
      throw new ControlRejected(503, "PAYMENT_CALLBACK_BUSY");
    if (added) events.push(result);
    if (
      result &&
      added &&
      (!cached.callback ||
        cached.callback.status === "TP" ||
        Number(previous?.received_at) < now - 604800)
    )
      cached.callback = result;
    const payload = { ...cached, events };
    if (Buffer.byteLength(JSON.stringify(payload)) > 32768)
      throw new ControlRejected(429, "PAYMENT_CALLBACK_LIMIT");
    const applicable =
      !previous || added || Number(previous.received_at) >= now - 604800;
    const completed = matched && applicable;
    await client.query(
      `INSERT INTO servinexa_payment_callback_jobs
      (binding,id_hash,payload,received_at,next_attempt_at,completed_at)
      VALUES($1,$2,$3,$4,$4,$5) ON CONFLICT(binding,id_hash) DO UPDATE SET
      payload=EXCLUDED.payload,completed_at=EXCLUDED.completed_at,
      failed=CASE WHEN $6 OR $7 THEN false ELSE servinexa_payment_callback_jobs.failed END,
      received_at=CASE WHEN $6 AND servinexa_payment_callback_jobs.received_at<$4-604800
        THEN $4 ELSE servinexa_payment_callback_jobs.received_at END,
      next_attempt_at=CASE WHEN $6 THEN EXCLUDED.next_attempt_at
        ELSE servinexa_payment_callback_jobs.next_attempt_at END,
      generation=servinexa_payment_callback_jobs.generation+CASE WHEN $6 THEN 1 ELSE 0 END`,
      [
        binding,
        hash,
        this.protection.seal(this.callbackAad(binding, hash), payload),
        now,
        completed ? now : added ? null : (previous?.completed_at ?? null),
        added,
        completed,
      ],
    );
    return {
      callback: applicable ? cached.callback : undefined,
      added,
      completed: completed || previous?.completed_at != null,
      conflicting:
        applicable &&
        cached.callback &&
        cached.callback.status !== "TP" &&
        events.some(
          (event) =>
            event.status !== "TP" && event.status !== cached.callback!.status,
        ),
    };
  }
  async reconcileCallbacks(
    route: RegisteredPaymentRoute,
    routes: readonly RegisteredPaymentRoute[],
  ): Promise<void> {
    if (route.view.mode !== "servinexa_makuta") return;
    const binding = route.provider.binding;
    const job = (
      await this.pool.query(
        `SELECT id_hash,payload,generation,received_at FROM servinexa_payment_callback_jobs
      WHERE binding=$1 AND completed_at IS NULL AND next_attempt_at<=$2
      AND (lease IS NULL OR lease_until<=$2)
      ORDER BY next_attempt_at,id_hash LIMIT 1`,
        [binding, this.clock()],
      )
    ).rows[0];
    if (!job) return;
    await this.transaction(async (client) => {
      if (Number(job.received_at) < this.clock() - 604800) {
        await client.query(
          `UPDATE servinexa_payment_callback_jobs SET completed_at=$3,failed=true
          WHERE binding=$1 AND id_hash=$2 AND completed_at IS NULL
          AND generation=$4 AND (lease IS NULL OR lease_until<=$3)`,
          [binding, job.id_hash, this.clock(), job.generation],
        );
        return;
      }
      await client.query("SAVEPOINT callback_reconcile");
      try {
        const cached = this.protection.open<{
          provider_id: string;
          callback?: MakutaCallback;
        }>(this.callbackAad(binding, job.id_hash), job.payload);
        await this.recordCallback(
          client,
          cached.provider_id,
          routes,
          undefined,
          undefined,
          cached.callback,
        );
        await client.query("RELEASE SAVEPOINT callback_reconcile");
      } catch {
        await client.query("ROLLBACK TO SAVEPOINT callback_reconcile");
        await client.query("RELEASE SAVEPOINT callback_reconcile");
      }
      await client.query(
        `UPDATE servinexa_payment_callback_jobs SET next_attempt_at=$3
        WHERE binding=$1 AND id_hash=$2 AND completed_at IS NULL AND generation=$4`,
        [binding, job.id_hash, this.clock() + 60, job.generation],
      );
    });
  }
}
