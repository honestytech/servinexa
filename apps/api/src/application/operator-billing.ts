import {
  canonicalJson,
  billingCurrencyExponent,
  type ControlIdentity,
  type OperatorBillingKind,
  type OperatorBillingRecord,
  type OperatorTariff,
  type OperatorCostPeriod,
  type OperatorCostUsage,
  type OperatorCostSnapshot,
  type OperatorStatement,
  type OperatorReconciliationRequest,
  type OperatorReconciliation,
  type OperatorStatementPayment,
  type OperatorStatementBalance,
} from "@servinexa/contracts";
import { ControlRejected } from "./control-policy.js";
import { assertPublicContent } from "./public-content.js";
import {
  billingFields as fields,
  billingId as id,
  billingUnsigned as unsigned,
  billingEpoch as epoch,
  billingText as text,
  billingBounded as bounded,
  invalidBillingInput as invalid,
} from "./billing.js";
import { roundedUsageMinor } from "./billing-allowance.js";

export interface OperatorBillingReader {
  get<T>(
    kind: OperatorBillingKind,
    id: string,
  ): Promise<OperatorBillingRecord<T> | undefined>;
  list(
    kind: OperatorBillingKind,
    offset: number,
    limit: number,
  ): Promise<OperatorBillingRecord[]>;
  overlaps(agreement: string, starts: number, ends: number): Promise<boolean>;
  closed(period: string): Promise<boolean>;
  usageTotals(
    period: string,
  ): Promise<{ quantity: string; trial_quantity: string }>;
  sourceExists(source: OperatorCostUsage): Promise<boolean>;
  paid(statement: string): Promise<string>;
}
export interface OperatorBillingTransaction extends OperatorBillingReader {
  append(record: OperatorBillingRecord): Promise<void>;
  revalidateActor?(actor: ControlIdentity): Promise<void>;
}
export interface OperatorBillingRepository {
  read<T>(
    operator: string,
    work: (reader: OperatorBillingReader) => Promise<T>,
  ): Promise<T>;
  transaction<T>(
    operator: string,
    work: (tx: OperatorBillingTransaction) => Promise<T>,
  ): Promise<T>;
}
function reference(value: unknown) {
  text(value, 128);
  if (value.trim() !== value) invalid();
}
export function validateOperatorTariff(tariff: OperatorTariff) {
  fields(tariff, [
    "id",
    "agreement_ref",
    "currency",
    "minor_unit_exponent",
    "effective_at",
    "expires_at",
    "fixed_fee_minor",
    "included_quantity",
    "unit_divisor",
    "tier_method",
    "bands",
    "approval_ref",
    "terms",
  ]);
  for (const key of [tariff.id, tariff.agreement_ref, tariff.approval_ref])
    id(key);
  text(tariff.terms, 4000);
  epoch(tariff.effective_at);
  epoch(tariff.expires_at);
  unsigned(tariff.fixed_fee_minor);
  unsigned(tariff.included_quantity, 12);
  unsigned(tariff.unit_divisor, 12);
  if (
    billingCurrencyExponent(tariff.currency) !== tariff.minor_unit_exponent ||
    tariff.unit_divisor === "0" ||
    tariff.expires_at <= tariff.effective_at ||
    tariff.expires_at - tariff.effective_at > 366 * 86400 ||
    !["flat", "graduated", "volume"].includes(tariff.tier_method) ||
    !Array.isArray(tariff.bands) ||
    !tariff.bands.length ||
    tariff.bands.length > 20 ||
    (tariff.tier_method === "flat" && tariff.bands.length !== 1)
  )
    invalid();
  let previous = 0n;
  for (const [index, band] of tariff.bands.entries()) {
    fields(band, ["up_to_quantity", "unit_minor"]);
    unsigned(band.unit_minor);
    if (band.up_to_quantity === null) {
      if (index !== tariff.bands.length - 1) invalid();
    } else {
      unsigned(band.up_to_quantity, 12);
      if (
        BigInt(band.up_to_quantity) <= previous ||
        index === tariff.bands.length - 1
      )
        invalid();
      previous = BigInt(band.up_to_quantity);
    }
  }
}
export function operatorCost(tariff: OperatorTariff, quantity: string) {
  validateOperatorTariff(tariff);
  unsigned(quantity, 12);
  const total = BigInt(quantity),
    included = BigInt(tariff.included_quantity);
  const billable = total > included ? total - included : 0n;
  let numerator = 0n,
    previous = 0n;
  for (const band of tariff.bands) {
    if (tariff.tier_method === "graduated") {
      const end =
        band.up_to_quantity === null
          ? billable
          : BigInt(band.up_to_quantity) < billable
            ? BigInt(band.up_to_quantity)
            : billable;
      if (end > previous)
        numerator += (end - previous) * BigInt(band.unit_minor);
      previous = end;
      if (previous === billable) break;
    } else if (
      band.up_to_quantity === null ||
      billable <= BigInt(band.up_to_quantity)
    ) {
      numerator = billable * BigInt(band.unit_minor);
      break;
    }
  }
  const usage = roundedUsageMinor("1", numerator, tariff.unit_divisor);
  return {
    billable_quantity: billable.toString(),
    usage_minor: bounded(usage),
    subtotal_minor: bounded(BigInt(tariff.fixed_fee_minor) + usage),
  };
}
const kinds: OperatorBillingKind[] = [
  "tariff",
  "period",
  "usage",
  "cost_snapshot",
  "statement",
  "reconciliation",
  "payment",
];

export class OperatorBillingService {
  constructor(
    readonly repository: OperatorBillingRepository,
    readonly clock: () => number,
    readonly validateActor: (actor: ControlIdentity) => Promise<void>,
    readonly isCredential: (value: string) => boolean,
  ) {}
  #authorize(actor: ControlIdentity, operator: string) {
    id(operator);
    if (actor.development || actor.role !== "operator")
      throw new ControlRejected(403, "FORBIDDEN");
  }
  #safe(value: unknown) {
    assertPublicContent(
      value,
      (candidate) =>
        this.isCredential(candidate) ||
        /\bBearer\s+\S+|-----BEGIN [^\r\n]*PRIVATE KEY(?: BLOCK)?-----/i.test(
          candidate,
        ),
    );
  }
  async #write<T>(
    actor: ControlIdentity,
    operator: string,
    kind: OperatorBillingKind,
    key: string,
    request: unknown,
    work: (tx: OperatorBillingTransaction) => Promise<T>,
  ) {
    this.#authorize(actor, operator);
    id(key);
    this.#safe(request);
    return this.repository.transaction(operator, async (tx) => {
      await (tx.revalidateActor
        ? tx.revalidateActor(actor)
        : this.validateActor(actor));
      const existing = await tx.get<T>(kind, key);
      if (existing) {
        if (canonicalJson(existing.request) !== canonicalJson(request))
          throw new ControlRejected(409, "BILLING_IDEMPOTENCY_CONFLICT");
        return existing;
      }
      const data = await work(tx);
      this.#safe(data);
      const record: OperatorBillingRecord<T> = {
        operator_id: operator,
        kind,
        id: key,
        actor_id: actor.actor_id,
        created_at: this.clock(),
        request,
        data,
      };
      await tx.append(record);
      return record;
    });
  }
  async #read<T>(
    actor: ControlIdentity,
    operator: string,
    work: (tx: OperatorBillingReader) => Promise<T>,
  ) {
    this.#authorize(actor, operator);
    await this.validateActor(actor);
    return this.repository.read(operator, work);
  }
  list(
    actor: ControlIdentity,
    operator: string,
    kind: OperatorBillingKind,
    offset = 0,
    limit = 50,
  ) {
    if (
      !kinds.includes(kind) ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset > 2147483647 ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 100
    )
      invalid();
    return this.#read(actor, operator, async (tx) => ({
      items: await tx.list(kind, offset, limit),
      offset,
      limit,
    }));
  }
  tariff(actor: ControlIdentity, operator: string, source: OperatorTariff) {
    this.#authorize(actor, operator);
    validateOperatorTariff(source);
    return this.#write(
      actor,
      operator,
      "tariff",
      source.id,
      source,
      async () => source,
    );
  }
  period(actor: ControlIdentity, operator: string, source: OperatorCostPeriod) {
    this.#authorize(actor, operator);
    fields(source, ["id", "tariff_id", "starts_at", "ends_at", "approval_ref"]);
    for (const key of [source.id, source.tariff_id, source.approval_ref])
      id(key);
    epoch(source.starts_at);
    epoch(source.ends_at);
    if (
      source.ends_at <= source.starts_at ||
      source.ends_at - source.starts_at > 366 * 86400
    )
      invalid();
    return this.#write(
      actor,
      operator,
      "period",
      source.id,
      source,
      async (tx) => {
        const tariff = await tx.get<OperatorTariff>("tariff", source.tariff_id);
        if (!tariff)
          throw new ControlRejected(404, "OPERATOR_TARIFF_NOT_FOUND");
        if (
          source.starts_at < tariff.data.effective_at ||
          source.ends_at > tariff.data.expires_at
        )
          invalid();
        if (
          await tx.overlaps(
            tariff.data.agreement_ref,
            source.starts_at,
            source.ends_at,
          )
        )
          throw new ControlRejected(409, "OPERATOR_COST_PERIOD_OVERLAP");
        return { ...source, agreement_ref: tariff.data.agreement_ref };
      },
    );
  }
  usage(actor: ControlIdentity, operator: string, source: OperatorCostUsage) {
    this.#authorize(actor, operator);
    fields(
      source,
      [
        "id",
        "period_id",
        "receipt_ref",
        "tenant_id",
        "application_id",
        "quantity",
        "occurred_at",
        "service_tier",
        "evidence_ref",
      ],
      ["customer_usage_id"],
    );
    for (const key of [
      source.id,
      source.period_id,
      source.tenant_id,
      source.application_id,
      source.evidence_ref,
    ])
      id(key);
    if (source.customer_usage_id !== undefined) id(source.customer_usage_id);
    reference(source.receipt_ref);
    unsigned(source.quantity, 12);
    epoch(source.occurred_at);
    if (
      source.quantity === "0" ||
      source.occurred_at > this.clock() ||
      !["live", "trial"].includes(source.service_tier)
    )
      invalid();
    return this.#write(
      actor,
      operator,
      "usage",
      source.id,
      source,
      async (tx) => {
        const period = await tx.get<OperatorCostPeriod>(
          "period",
          source.period_id,
        );
        if (!period)
          throw new ControlRejected(404, "OPERATOR_COST_PERIOD_NOT_FOUND");
        if (
          source.occurred_at < period.data.starts_at ||
          source.occurred_at >= period.data.ends_at
        )
          invalid();
        if (await tx.closed(period.id))
          throw new ControlRejected(409, "OPERATOR_COST_PERIOD_CLOSED");
        if (!(await tx.sourceExists(source)))
          throw new ControlRejected(404, "OPERATOR_COST_SOURCE_NOT_FOUND");
        const totals = await tx.usageTotals(period.id);
        unsigned(
          bounded(BigInt(totals.quantity) + BigInt(source.quantity)),
          12,
        );
        return source;
      },
    );
  }
  snapshot(
    actor: ControlIdentity,
    operator: string,
    source: { id: string; period_id: string },
  ) {
    this.#authorize(actor, operator);
    fields(source, ["id", "period_id"]);
    id(source.id);
    id(source.period_id);
    return this.#write(
      actor,
      operator,
      "cost_snapshot",
      source.id,
      source,
      async (tx) => {
        const period = await tx.get<OperatorCostPeriod>(
          "period",
          source.period_id,
        );
        if (!period)
          throw new ControlRejected(404, "OPERATOR_COST_PERIOD_NOT_FOUND");
        if (this.clock() < period.data.ends_at)
          throw new ControlRejected(409, "OPERATOR_COST_PERIOD_NOT_ENDED");
        if (await tx.closed(period.id))
          throw new ControlRejected(409, "OPERATOR_COST_PERIOD_CLOSED");
        const tariff = (await tx.get<OperatorTariff>(
          "tariff",
          period.data.tariff_id,
        ))!;
        const totals = await tx.usageTotals(period.id);
        const data: OperatorCostSnapshot = {
          id: source.id,
          period: period.data,
          tariff: tariff.data,
          ...totals,
          ...operatorCost(tariff.data, totals.quantity),
          rounding_policy: "period_half_up",
          liability: "servinexa",
        };
        return data;
      },
    );
  }
  statement(
    actor: ControlIdentity,
    operator: string,
    source: OperatorStatement,
  ) {
    this.#authorize(actor, operator);
    fields(source, [
      "id",
      "period_id",
      "reference",
      "currency",
      "minor_unit_exponent",
      "quantity",
      "subtotal_minor",
      "tax_minor",
      "total_minor",
      "issued_at",
      "evidence_ref",
    ]);
    for (const key of [source.id, source.period_id, source.evidence_ref])
      id(key);
    reference(source.reference);
    unsigned(source.quantity, 12);
    for (const value of [
      source.subtotal_minor,
      source.tax_minor,
      source.total_minor,
    ])
      unsigned(value);
    epoch(source.issued_at);
    if (
      source.issued_at > this.clock() ||
      bounded(BigInt(source.subtotal_minor) + BigInt(source.tax_minor)) !==
        source.total_minor
    )
      invalid();
    return this.#write(
      actor,
      operator,
      "statement",
      source.id,
      source,
      async (tx) => {
        const period = await tx.get<OperatorCostPeriod>(
          "period",
          source.period_id,
        );
        if (!period)
          throw new ControlRejected(404, "OPERATOR_COST_PERIOD_NOT_FOUND");
        const tariff = (await tx.get<OperatorTariff>(
          "tariff",
          period.data.tariff_id,
        ))!.data;
        if (
          source.currency !== tariff.currency ||
          source.minor_unit_exponent !== tariff.minor_unit_exponent
        )
          throw new ControlRejected(
            409,
            "OPERATOR_STATEMENT_CURRENCY_MISMATCH",
          );
        return source;
      },
    );
  }
  reconcile(
    actor: ControlIdentity,
    operator: string,
    source: OperatorReconciliationRequest,
  ) {
    this.#authorize(actor, operator);
    fields(
      source,
      ["id", "snapshot_id", "statement_id", "evidence_ref", "approval_ref"],
      ["approved_difference_minor", "accept_quantity_difference", "reason"],
    );
    for (const key of [
      source.id,
      source.snapshot_id,
      source.statement_id,
      source.evidence_ref,
      source.approval_ref,
    ])
      id(key);
    if (
      source.approved_difference_minor !== undefined &&
      !/^(0|-?[1-9][0-9]{0,17})$/.test(source.approved_difference_minor)
    )
      invalid();
    if (
      source.accept_quantity_difference !== undefined &&
      typeof source.accept_quantity_difference !== "boolean"
    )
      invalid();
    if (source.reason !== undefined) text(source.reason);
    return this.#write(
      actor,
      operator,
      "reconciliation",
      source.id,
      source,
      async (tx) => {
        const snapshot = await tx.get<OperatorCostSnapshot>(
          "cost_snapshot",
          source.snapshot_id,
        );
        const statement = await tx.get<OperatorStatement>(
          "statement",
          source.statement_id,
        );
        if (!snapshot || !statement)
          throw new ControlRejected(
            404,
            "OPERATOR_RECONCILIATION_SOURCE_NOT_FOUND",
          );
        if (snapshot.data.period.id !== statement.data.period_id)
          throw new ControlRejected(
            409,
            "OPERATOR_RECONCILIATION_SCOPE_MISMATCH",
          );
        const difference = (
          BigInt(statement.data.subtotal_minor) -
          BigInt(snapshot.data.subtotal_minor)
        ).toString();
        const quantityDiffers =
          snapshot.data.quantity !== statement.data.quantity;
        const matched = difference === "0" && !quantityDiffers;
        const approving =
          source.approved_difference_minor !== undefined ||
          source.accept_quantity_difference === true;
        if (
          approving &&
          (matched ||
            source.approved_difference_minor !== difference ||
            !source.reason ||
            (quantityDiffers && source.accept_quantity_difference !== true))
        )
          invalid();
        const data: OperatorReconciliation = {
          ...source,
          expected_quantity: snapshot.data.quantity,
          statement_quantity: statement.data.quantity,
          expected_subtotal_minor: snapshot.data.subtotal_minor,
          statement_subtotal_minor: statement.data.subtotal_minor,
          difference_minor: difference,
          operator_tax_minor: statement.data.tax_minor,
          status: matched
            ? "matched"
            : approving
              ? "variance_approved"
              : "open",
        };
        return data;
      },
    );
  }
  payment(
    actor: ControlIdentity,
    operator: string,
    source: OperatorStatementPayment,
  ) {
    this.#authorize(actor, operator);
    fields(source, [
      "id",
      "statement_id",
      "account_ref",
      "reference",
      "amount_minor",
      "paid_at",
      "evidence_ref",
    ]);
    for (const key of [
      source.id,
      source.statement_id,
      source.account_ref,
      source.evidence_ref,
    ])
      id(key);
    reference(source.reference);
    unsigned(source.amount_minor);
    epoch(source.paid_at);
    if (source.amount_minor === "0" || source.paid_at > this.clock()) invalid();
    return this.#write(
      actor,
      operator,
      "payment",
      source.id,
      source,
      async (tx) => {
        const statement = await tx.get<OperatorStatement>(
          "statement",
          source.statement_id,
        );
        if (!statement)
          throw new ControlRejected(404, "OPERATOR_STATEMENT_NOT_FOUND");
        if (
          BigInt(await tx.paid(statement.id)) + BigInt(source.amount_minor) >
          BigInt(statement.data.total_minor)
        )
          throw new ControlRejected(409, "OPERATOR_PAYMENT_EXCEEDS_STATEMENT");
        return source;
      },
    );
  }
  balance(actor: ControlIdentity, operator: string, statementId: string) {
    id(statementId);
    return this.#read(actor, operator, async (tx) => {
      const statement = await tx.get<OperatorStatement>(
        "statement",
        statementId,
      );
      if (!statement)
        throw new ControlRejected(404, "OPERATOR_STATEMENT_NOT_FOUND");
      const paid = await tx.paid(statementId);
      const data: OperatorStatementBalance = {
        statement_id: statementId,
        currency: statement.data.currency,
        minor_unit_exponent: statement.data.minor_unit_exponent,
        total_minor: statement.data.total_minor,
        paid_minor: paid,
        outstanding_minor: bounded(
          BigInt(statement.data.total_minor) - BigInt(paid),
        ),
        status:
          paid === statement.data.total_minor
            ? "paid"
            : paid === "0"
              ? "unpaid"
              : "partially_paid",
      };
      return data;
    });
  }
}
