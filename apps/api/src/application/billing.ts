import {
  canonicalJson,
  billingCurrencyExponent,
  type BillingKind,
  type BillingRecord,
  type BillingStatus,
  type BillingUsageTotals,
  type BillingPeriod,
  type BillingPeriodConsumption,
  type BillingUsage,
  type CommercialPlan,
  type ControlIdentity,
  type EntitlementChange,
  type InvoiceAdjustment,
  type InvoiceRequest,
  type InvoiceBasis,
  type InvoiceIdentity,
  type InvoiceSnapshot,
  type InvoiceSnapshotRequest,
  type WorkspaceEntitlement,
  type WorkspaceInvoice,
} from "@servinexa/contracts";
import { ControlRejected, requireRole } from "./control-policy.js";
import { assertPublicContent } from "./public-content.js";
import { billingAllowance, roundedUsageMinor } from "./billing-allowance.js";
import type { InvoicePolicy } from "./commercial-policy.js";
import {
  assertInvoiceBasisCurrency,
  calculateInvoiceSnapshot,
  validateInvoiceBasis,
} from "./billing-invoice-snapshot.js";

export interface BillingReader {
  usageTotals?(period: string): Promise<BillingUsageTotals>;
  get<T>(kind: BillingKind, id: string): Promise<BillingRecord<T> | undefined>;
  latestEntitlement(): Promise<WorkspaceEntitlement | null>;
  list(
    kind: BillingKind,
    offset: number,
    limit: number,
  ): Promise<BillingRecord[]>;
}
export interface BillingEntitlementReader {
  readonly tenant_id: string;
  latestEntitlement(): Promise<WorkspaceEntitlement | null>;
}
export interface BillingTransaction extends BillingReader {
  revalidateActor?(actor: ControlIdentity): Promise<void>;
  append(record: BillingRecord): Promise<void>;
  claim(source: string, invoice: string): Promise<void>;
  adjustmentTotal(invoice: string): Promise<string>;
  periodConsumption(period: string): Promise<BillingPeriodConsumption>;
}
export interface BillingRepository {
  read<T>(
    tenant: string,
    work: (reader: BillingReader) => Promise<T>,
  ): Promise<T>;
  transaction<T>(
    tenant: string,
    work: (tx: BillingTransaction) => Promise<T>,
  ): Promise<T>;
}
const invalid = (): never => {
  throw new ControlRejected(422, "INVALID_BILLING_INPUT");
};
const max = 999999999999999999n;
function fields(value: unknown, required: string[], optional: string[] = []) {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  const source = value as Record<string, unknown>;
  if (
    required.some((key) => source[key] === undefined) ||
    Object.keys(source).some(
      (key) => !required.includes(key) && !optional.includes(key),
    )
  )
    invalid();
}
function text(value: unknown, length = 2000): asserts value is string {
  if (typeof value !== "string" || !value.trim() || value.length > length)
    invalid();
}
function id(value: unknown): asserts value is string {
  if (
    typeof value !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value)
  )
    invalid();
}
function unsigned(value: unknown, digits = 18): asserts value is string {
  if (
    typeof value !== "string" ||
    !new RegExp(`^(0|[1-9][0-9]{0,${digits - 1}})$`).test(value)
  )
    invalid();
}
function epoch(value: unknown): asserts value is number {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > 253402300799
  )
    invalid();
}
function bounded(value: bigint) {
  if (value < 0n || value > max) invalid();
  return value.toString();
}
// Decimal inputs are strings; neither parsing nor rounding passes through IEEE-754.
export function decimalToMinor(value: string, exponent: number): string {
  if (
    !Number.isInteger(exponent) ||
    exponent < 0 ||
    exponent > 6 ||
    typeof value !== "string" ||
    value.length > 26 ||
    !/^(0|[1-9][0-9]*)(\.[0-9]+)?$/.test(value)
  )
    invalid();
  const [whole, fraction = ""] = value.split(".");
  if (fraction.length > exponent) invalid();
  return bounded(
    BigInt(whole!) * 10n ** BigInt(exponent) +
      BigInt((fraction + "0".repeat(exponent)).slice(0, exponent) || "0"),
  );
}
export function multiplyMinor(amount: string, quantity: string): string {
  unsigned(amount);
  unsigned(quantity, 12);
  return bounded(BigInt(amount) * BigInt(quantity));
}
function validatePeriod(period: BillingPeriod) {
  fields(period, ["id", "plan_id", "starts_at", "ends_at"]);
  id(period.id);
  id(period.plan_id);
  epoch(period.starts_at);
  epoch(period.ends_at);
  if (
    period.ends_at <= period.starts_at ||
    period.ends_at - period.starts_at > 366 * 86400
  )
    invalid();
}
function validatePlan(plan: CommercialPlan) {
  fields(
    plan,
    [
      "id",
      "version",
      "currency",
      "minor_unit_exponent",
      "subscription_minor",
      "included_usage_quantity",
      "usage_unit_minor",
      "usage_metric",
      "overage_spend_cap_minor",
      "subscription_owner",
      "usage_owner",
      "terms",
      "tax_terms",
    ],
    [
      "sponsor_ref",
      "overage_enabled",
      "overage_approval_ref",
      "provider_fee_policy",
      "unit_divisor",
      "rounding_policy",
    ],
  );
  id(plan.id);
  id(plan.version);
  id(plan.usage_metric);
  if (
    typeof plan.currency !== "string" ||
    !/^[A-Z]{3}$/.test(plan.currency) ||
    !Number.isInteger(plan.minor_unit_exponent) ||
    plan.minor_unit_exponent < 0 ||
    plan.minor_unit_exponent > 6 ||
    (plan.rounding_policy !== undefined &&
      plan.rounding_policy !== "period_half_up") ||
    plan.usage_metric !== "conversation" ||
    (plan.overage_enabled !== undefined &&
      typeof plan.overage_enabled !== "boolean") ||
    (plan.provider_fee_policy !== undefined &&
      !["customer_direct", "included_in_subscription"].includes(
        plan.provider_fee_policy,
      )) ||
    !["customer", "sponsor"].includes(plan.subscription_owner) ||
    !["customer", "sponsor"].includes(plan.usage_owner)
  )
    invalid();
  unsigned(plan.subscription_minor);
  unsigned(plan.usage_unit_minor);
  if (plan.unit_divisor !== undefined) {
    unsigned(plan.unit_divisor, 12);
    if (plan.unit_divisor === "0") invalid();
  }
  unsigned(plan.included_usage_quantity, 12);
  unsigned(plan.overage_spend_cap_minor);
  if (plan.overage_approval_ref !== undefined) id(plan.overage_approval_ref);
  if (plan.overage_enabled && !plan.overage_approval_ref) invalid();
  text(plan.terms, 4000);
  text(plan.tax_terms, 2000);
  if (plan.sponsor_ref !== undefined) id(plan.sponsor_ref);
  if (
    (plan.subscription_owner === "sponsor" || plan.usage_owner === "sponsor") &&
    !plan.sponsor_ref
  )
    invalid();
}
function normalizedPlan(source: CommercialPlan): CommercialPlan {
  return {
    ...source,
    overage_enabled: source.overage_enabled ?? false,
    provider_fee_policy: source.provider_fee_policy ?? "customer_direct",
    unit_divisor: source.unit_divisor ?? "1",
    rounding_policy: "period_half_up",
  };
}

export class BillingService {
  constructor(
    readonly repository: BillingRepository,
    readonly clock: () => number,
    readonly validateActor: (actor: ControlIdentity) => Promise<void>,
    readonly isCredential: (value: string) => boolean,
    readonly meteringEnabled = false,
    readonly invoicePolicy?: InvoicePolicy,
  ) {}
  #safe(value: unknown): void {
    assertPublicContent(
      value,
      (candidate) =>
        this.isCredential(candidate) ||
        /\bBearer\s+\S+|-----BEGIN [^\r\n]*PRIVATE KEY(?: BLOCK)?-----/i.test(
          candidate,
        ),
    );
  }
  #authorize(actor: ControlIdentity, tenant: string, write = false) {
    id(tenant);
    if (
      actor.development ||
      (write
        ? actor.role !== "operator"
        : actor.role !== "operator" && requireRole(actor) !== tenant)
    )
      throw new ControlRejected(403, "FORBIDDEN");
  }
  async #run<T>(
    actor: ControlIdentity,
    tenant: string,
    write: boolean,
    work: (tx: BillingTransaction) => Promise<T>,
  ) {
    this.#authorize(actor, tenant, write);
    return this.repository.transaction(tenant, async (tx) => {
      await (tx.revalidateActor ? tx.revalidateActor(actor) : this.validateActor(actor));
      return work(tx);
    });
  }
  async #existing<T>(
    tx: BillingTransaction,
    kind: BillingKind,
    key: string,
    request: unknown,
  ) {
    const existing = await tx.get<T>(kind, key);
    if (existing && canonicalJson(existing.request) !== canonicalJson(request))
      throw new ControlRejected(409, "BILLING_IDEMPOTENCY_CONFLICT");
    return existing;
  }
  async #read<T>(
    actor: ControlIdentity,
    tenant: string,
    work: (reader: BillingReader) => Promise<T>,
  ) {
    this.#authorize(actor, tenant, false);
    await this.validateActor(actor);
    return this.repository.read(tenant, work);
  }
  #record<T>(
    actor: ControlIdentity,
    tenant: string,
    kind: BillingKind,
    key: string,
    request: unknown,
    data: T,
  ): BillingRecord<T> {
    this.#safe(request);
    this.#safe(data);
    return {
      kind,
      id: key,
      tenant_id: tenant,
      actor_id: actor.actor_id,
      created_at: this.clock(),
      request,
      data,
    };
  }
  #status(entitlement: WorkspaceEntitlement | null): BillingStatus {
    const now = this.clock();
    const blocker = !entitlement
      ? "BILLING_ENTITLEMENT_REQUIRED"
      : entitlement.state === "suspended"
        ? "BILLING_SUSPENDED"
        : now < entitlement.period.starts_at ||
            now >= entitlement.period.ends_at
          ? "BILLING_PERIOD_INACTIVE"
          : null;
    return { entitlement, production_allowed: blocker === null, blocker };
  }
  status(actor: ControlIdentity, tenant: string) {
    return this.#read(actor, tenant, async (tx) => {
      const status = this.#status(await tx.latestEntitlement());
      if (!this.meteringEnabled || !status.entitlement) return status;
      const plan = (await tx.get<CommercialPlan>("plan", status.entitlement.period.plan_id))?.data;
      if (!plan || !tx.usageTotals)
        throw new ControlRejected(503, "BILLING_CONFIGURATION_INVALID");
      const allowance = billingAllowance(plan, await tx.usageTotals(status.entitlement.period.id));
      const blocker = status.blocker ?? allowance.blocker;
      return { ...status, metering_enabled: true, allowance, blocker, production_allowed: blocker === null };
    });
  }
  // Local persistent admission only. There are deliberately no payment/provider effects.
  async assertEntitled(tenant: string, scoped?: BillingEntitlementReader) {
    id(tenant);
    if (scoped && scoped.tenant_id !== tenant)
      throw new ControlRejected(403, "FORBIDDEN");
    const check = async (tx: Pick<BillingReader, "latestEntitlement">) => {
      const status = this.#status(await tx.latestEntitlement());
      if (status.blocker) throw new ControlRejected(403, status.blocker);
    };
    return scoped ? check(scoped) : this.repository.read(tenant, check);
  }
  list(
    actor: ControlIdentity,
    tenant: string,
    kind: BillingKind,
    offset = 0,
    limit = 50,
  ) {
    if (
      ![
        "plan",
        "period",
        "entitlement",
        "usage",
        "invoice",
        "adjustment",
        "invoice_identity",
        "invoice_basis",
        "invoice_snapshot",
      ].includes(kind) ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset > 2147483647 ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 100
    )
      invalid();
    return this.#read(actor, tenant, async (tx) => ({
      items: await tx.list(kind, offset, limit),
      offset,
      limit,
    }));
  }
  get(actor: ControlIdentity, tenant: string, kind: BillingKind, key: string) {
    id(key);
    if (
      ![
        "plan",
        "period",
        "entitlement",
        "usage",
        "invoice",
        "adjustment",
        "invoice_identity",
        "invoice_basis",
        "invoice_snapshot",
      ].includes(kind)
    )
      invalid();
    return this.#read(actor, tenant, async (tx) => {
      const record = await tx.get(kind, key);
      if (!record) throw new ControlRejected(404, "BILLING_RECORD_NOT_FOUND");
      return record;
    });
  }
  plan(actor: ControlIdentity, tenant: string, source: CommercialPlan) {
    this.#authorize(actor, tenant, true);
    validatePlan(source);
    this.#safe(source);
    const normalized = normalizedPlan(source);
    return this.#run(actor, tenant, true, async (tx) => {
      const existing = await tx.get<CommercialPlan>("plan", source.id);
      if (existing) {
        validatePlan(existing.request as CommercialPlan);
        if (
          canonicalJson(normalizedPlan(existing.request as CommercialPlan)) !==
          canonicalJson(normalized)
        )
          throw new ControlRejected(409, "BILLING_IDEMPOTENCY_CONFLICT");
        return existing;
      }
      if (
        billingCurrencyExponent(source.currency) !== source.minor_unit_exponent
      )
        invalid();
      const record = this.#record(
        actor,
        tenant,
        "plan",
        source.id,
        normalized,
        normalized,
      );
      await tx.append(record);
      return record;
    });
  }
  entitlement(
    actor: ControlIdentity,
    tenant: string,
    source: EntitlementChange,
  ) {
    this.#authorize(actor, tenant, true);
    fields(source, ["id", "revision", "period", "state", "reason"]);
    id(source.id);
    validatePeriod(source.period);
    text(source.reason);
    if (
      !Number.isSafeInteger(source.revision) ||
      source.revision < 0 ||
      source.revision >= 2147483647 ||
      !["active", "suspended"].includes(source.state)
    )
      invalid();
    this.#safe(source);
    return this.#run(actor, tenant, true, async (tx) => {
      const existing = await this.#existing<WorkspaceEntitlement>(
        tx,
        "entitlement",
        source.id,
        source,
      );
      if (existing) return existing;
      const current = await tx.latestEntitlement();
      if ((current?.revision ?? 0) !== source.revision)
        throw new ControlRejected(409, "BILLING_ENTITLEMENT_CONFLICT");
      if (!(await tx.get("plan", source.period.plan_id)))
        throw new ControlRejected(404, "BILLING_PLAN_NOT_FOUND");
      const period = await tx.get<BillingPeriod>("period", source.period.id);
      if (period && canonicalJson(period.data) !== canonicalJson(source.period))
        throw new ControlRejected(409, "BILLING_PERIOD_IMMUTABLE");
      if (
        current &&
        current.period.id !== source.period.id &&
        (source.period.starts_at < current.period.ends_at ||
          this.clock() < current.period.ends_at)
      )
        throw new ControlRejected(409, "BILLING_PERIOD_OVERLAP");
      if (!period)
        await tx.append(
          this.#record(
            actor,
            tenant,
            "period",
            source.period.id,
            source.period,
            source.period,
          ),
        );
      const record = this.#record(
        actor,
        tenant,
        "entitlement",
        source.id,
        source,
        { ...source, revision: source.revision + 1 },
      );
      await tx.append(record);
      return record;
    });
  }
  usage(actor: ControlIdentity, tenant: string, source: BillingUsage) {
    this.#authorize(actor, tenant, true);
    fields(source, ["id", "period_id", "metric", "quantity", "occurred_at"]);
    id(source.id);
    id(source.period_id);
    id(source.metric);
    if (source.id.startsWith("runtime.")) invalid();
    unsigned(source.quantity, 12);
    epoch(source.occurred_at);
    if (source.quantity === "0") invalid();
    this.#safe(source);
    return this.#run(actor, tenant, true, async (tx) => {
      const existing = await this.#existing<BillingUsage>(
        tx,
        "usage",
        source.id,
        source,
      );
      if (existing) return existing;
      const period = (await tx.get<BillingPeriod>("period", source.period_id))
        ?.data;
      if (!period) throw new ControlRejected(404, "BILLING_PERIOD_NOT_FOUND");
      const plan = (await tx.get<CommercialPlan>("plan", period.plan_id))!.data;
      if (
        source.metric !== plan.usage_metric ||
        source.occurred_at < period.starts_at ||
        source.occurred_at >= period.ends_at ||
        source.occurred_at > this.clock()
      )
        invalid();
      const record = this.#record(
        actor,
        tenant,
        "usage",
        source.id,
        source,
        source,
      );
      await tx.append(record);
      return record;
    });
  }
  invoice(actor: ControlIdentity, tenant: string, source: InvoiceRequest) {
    this.#authorize(actor, tenant, true);
    fields(source, [
      "id",
      "period_id",
      "payer",
      "include_subscription",
      "usage_ids",
      "reason",
    ]);
    id(source.id);
    id(source.period_id);
    text(source.reason);
    if (
      !["customer", "sponsor"].includes(source.payer) ||
      typeof source.include_subscription !== "boolean" ||
      !Array.isArray(source.usage_ids) ||
      source.usage_ids.length > 100 ||
      (!source.include_subscription && !source.usage_ids.length) ||
      new Set(source.usage_ids).size !== source.usage_ids.length
    )
      invalid();
    source.usage_ids.forEach((value) => id(value));
    this.#safe(source);
    const request = { ...source, usage_ids: [...source.usage_ids].sort() };
    return this.#run(actor, tenant, true, async (tx) => {
      const existing = await this.#existing<WorkspaceInvoice>(
        tx,
        "invoice",
        source.id,
        request,
      );
      if (existing) return existing;
      const period = (await tx.get<BillingPeriod>("period", source.period_id))
        ?.data;
      if (!period) throw new ControlRejected(404, "BILLING_PERIOD_NOT_FOUND");
      const storedPlan = (await tx.get<CommercialPlan>("plan", period.plan_id))!
        .data;
      if (BigInt((await tx.usageTotals?.(period.id))?.reserved_quantity ?? "0") > 0n)
        throw new ControlRejected(409, "BILLING_OFFLINE_RESERVATIONS_PENDING");
      validatePlan(storedPlan);
      const plan = normalizedPlan(storedPlan);
      const consumed = await tx.periodConsumption(period.id);
      let includedRemaining =
        BigInt(plan.included_usage_quantity) -
        BigInt(consumed.included_quantity);
      if (includedRemaining < 0n)
        throw new ControlRejected(409, "BILLING_ALLOWANCE_CONFLICT");
      const usageSummary: WorkspaceInvoice["usage"] = {
        quantity: "0",
        included_quantity: "0",
        overage_quantity: "0",
        overage_minor: "0",
      };
      let overageQuantity = BigInt(consumed.overage_quantity);
      const lines: WorkspaceInvoice["lines"] = [];
      if (source.include_subscription) {
        if (source.payer !== plan.subscription_owner) invalid();
        await tx.claim(`subscription:${period.id}`, source.id);
        lines.push({
          source: `subscription:${period.id}`,
          quantity: "1",
          included_quantity: "0",
          billable_quantity: "1",
          unit_minor: plan.subscription_minor,
          unit_divisor: "1",
          amount_minor: plan.subscription_minor,
        });
      }
      for (const key of request.usage_ids) {
        const usage = (await tx.get<BillingUsage>("usage", key))?.data;
        if (!usage || usage.period_id !== period.id)
          throw new ControlRejected(404, "BILLING_USAGE_NOT_FOUND");
        if (source.payer !== plan.usage_owner) invalid();
        await tx.claim(`usage:${key}`, source.id);
        const quantity = BigInt(usage.quantity);
        const included =
          quantity < includedRemaining ? quantity : includedRemaining;
        const overage = quantity - included;
        if (overage > 0n && !plan.overage_enabled)
          throw new ControlRejected(409, "BILLING_OVERAGE_NOT_APPROVED");
        // Charge only the rounded cumulative delta, carrying fractional minor units across invoices.
        const amount = bounded(
          roundedUsageMinor(
            plan.usage_unit_minor,
            overageQuantity + overage,
            plan.unit_divisor!,
          ) -
            roundedUsageMinor(
              plan.usage_unit_minor,
              overageQuantity,
              plan.unit_divisor!,
            ),
        );
        overageQuantity += overage;
        includedRemaining -= included;
        usageSummary.quantity = bounded(
          BigInt(usageSummary.quantity) + quantity,
        );
        usageSummary.included_quantity = bounded(
          BigInt(usageSummary.included_quantity) + included,
        );
        usageSummary.overage_quantity = bounded(
          BigInt(usageSummary.overage_quantity) + overage,
        );
        usageSummary.overage_minor = bounded(
          BigInt(usageSummary.overage_minor) + BigInt(amount),
        );
        lines.push({
          source: `usage:${key}`,
          quantity: usage.quantity,
          included_quantity: included.toString(),
          billable_quantity: overage.toString(),
          unit_minor: plan.usage_unit_minor,
          unit_divisor: plan.unit_divisor!,
          amount_minor: amount,
        });
      }
      if (
        BigInt(consumed.overage_minor) + BigInt(usageSummary.overage_minor) >
        BigInt(plan.overage_spend_cap_minor)
      )
        throw new ControlRejected(409, "BILLING_SPEND_CAP_EXCEEDED");
      const total = bounded(
        lines.reduce((sum, line) => sum + BigInt(line.amount_minor), 0n),
      );
      const data: WorkspaceInvoice = {
        id: source.id,
        period,
        plan,
        payer: source.payer,
        lines,
        total_minor: total,
        usage: usageSummary,
        status: "draft",
        legal_number: null,
        tax_calculation: "not_performed",
        rounding_policy: "period_half_up",
        collection: "not_enabled",
      };
      const record = this.#record(
        actor,
        tenant,
        "invoice",
        source.id,
        request,
        data,
      );
      await tx.append(record);
      return record;
    });
  }
  invoiceBasis(actor: ControlIdentity, tenant: string, source: InvoiceBasis) {
    this.#authorize(actor, tenant, true);
    this.#safe(source);
    validateInvoiceBasis(source, this.clock());
    return this.#run(actor, tenant, true, async (tx) => {
      const existing = await this.#existing<InvoiceBasis>(tx, "invoice_basis", source.id, source);
      if (existing) return existing;
      if (billingCurrencyExponent(source.currency) !== source.minor_unit_exponent)
        invalid();
      const period = (await tx.get<BillingPeriod>("period", source.period_id))?.data;
      if (!period) throw new ControlRejected(404, "BILLING_PERIOD_NOT_FOUND");
      const plan = (await tx.get<CommercialPlan>("plan", period.plan_id))!.data;
      assertInvoiceBasisCurrency(source, plan);
      if (!this.invoicePolicy)
        throw new ControlRejected(503, "BILLING_POLICY_UNCONFIGURED");
      this.invoicePolicy.assertApproved(tenant, source, plan, this.clock());
      for (const identity of [source.seller, source.buyer]) {
        const stored = await tx.get<InvoiceIdentity>("invoice_identity", identity.version_ref);
        if (stored) {
          if (canonicalJson(stored.data) !== canonicalJson(identity))
            throw new ControlRejected(409, "BILLING_IDENTITY_VERSION_CONFLICT");
        } else {
          await tx.append(this.#record(actor, tenant, "invoice_identity", identity.version_ref,
            { identity, approval_ref: source.approval_ref }, identity));
        }
      }
      const record = this.#record(actor, tenant, "invoice_basis", source.id, source, source);
      await tx.append(record);
      return record;
    });
  }
  invoiceSnapshot(actor: ControlIdentity, tenant: string, source: InvoiceSnapshotRequest) {
    this.#authorize(actor, tenant, true);
    fields(source, ["id", "invoice_id", "basis_id"]);
    id(source.id);
    id(source.invoice_id);
    id(source.basis_id);
    this.#safe(source);
    return this.#run(actor, tenant, true, async (tx) => {
      const existing = await this.#existing<InvoiceSnapshot>(tx, "invoice_snapshot", source.id, source);
      if (existing) return existing;
      const invoice = await tx.get<WorkspaceInvoice>("invoice", source.invoice_id);
      if (!invoice) throw new ControlRejected(404, "BILLING_INVOICE_NOT_FOUND");
      const basis = await tx.get<InvoiceBasis>("invoice_basis", source.basis_id);
      if (!basis) throw new ControlRejected(409, "BILLING_INVOICE_BASIS_REQUIRED");
      if (basis.data.period_id !== invoice.data.period.id || basis.data.payer !== invoice.data.payer)
        throw new ControlRejected(409, "BILLING_INVOICE_BASIS_SCOPE_MISMATCH");
      if (basis.data.tax?.status !== "assessed")
        throw new ControlRejected(409, "BILLING_TAX_ASSESSMENT_REQUIRED");
      assertInvoiceBasisCurrency(basis.data, invoice.data.plan);
      validateInvoiceBasis(basis.data, this.clock());
      if (!this.invoicePolicy)
        throw new ControlRejected(503, "BILLING_POLICY_UNCONFIGURED");
      const approval = this.invoicePolicy.assertApproved(tenant, basis.data, invoice.data.plan, this.clock());
      const data = calculateInvoiceSnapshot(source.id, invoice, basis, await tx.adjustmentTotal(invoice.id));
      data.policy_approval = approval;
      const record = this.#record(actor, tenant, "invoice_snapshot", source.id, source, data);
      await tx.append(record);
      return record;
    });
  }
  adjustment(
    actor: ControlIdentity,
    tenant: string,
    source: InvoiceAdjustment,
  ) {
    this.#authorize(actor, tenant, true);
    fields(source, ["id", "invoice_id", "amount_minor", "reason"]);
    id(source.id);
    id(source.invoice_id);
    text(source.reason);
    if (
      typeof source.amount_minor !== "string" ||
      !/^-?[1-9][0-9]{0,17}$/.test(source.amount_minor)
    )
      invalid();
    this.#safe(source);
    return this.#run(actor, tenant, true, async (tx) => {
      const existing = await this.#existing<InvoiceAdjustment>(
        tx,
        "adjustment",
        source.id,
        source,
      );
      if (existing) return existing;
      const invoice = (
        await tx.get<WorkspaceInvoice>("invoice", source.invoice_id)
      )?.data;
      if (!invoice) throw new ControlRejected(404, "BILLING_INVOICE_NOT_FOUND");
      if (BigInt(source.amount_minor) > 0n) {
        validatePlan(invoice.plan);
        if (!invoice.plan.overage_enabled)
          throw new ControlRejected(409, "BILLING_OVERAGE_NOT_APPROVED");
        const consumption = await tx.periodConsumption(invoice.period.id);
        const totals = await tx.usageTotals?.(invoice.period.id);
        const recorded = totals
          ? BigInt(billingAllowance(invoice.plan, totals).estimated_overage_minor) +
            BigInt(totals.positive_adjustments_minor)
          : 0n;
        const spent = BigInt(consumption.overage_minor) > recorded
          ? BigInt(consumption.overage_minor) : recorded;
        if (
          spent + BigInt(source.amount_minor) >
          BigInt(invoice.plan.overage_spend_cap_minor)
        )
          throw new ControlRejected(409, "BILLING_SPEND_CAP_EXCEEDED");
      }
      bounded(
        BigInt(invoice.total_minor) +
          BigInt(await tx.adjustmentTotal(source.invoice_id)) +
          BigInt(source.amount_minor),
      );
      const record = this.#record(
        actor,
        tenant,
        "adjustment",
        source.id,
        source,
        source,
      );
      await tx.append(record);
      return record;
    });
  }
}
