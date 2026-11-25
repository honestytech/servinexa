import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  BillingRecord,
  CommercialPlan,
  ControlIdentity,
  EntitlementChange,
  WorkspaceEntitlement,
  WorkspaceInvoice,
} from "@servinexa/contracts";
import {
  BillingService,
  decimalToMinor,
  multiplyMinor,
  type BillingRepository,
} from "../../apps/api/src/application/billing.js";
import { ControlRejected } from "../../apps/api/src/application/control-plane.js";
import {
  ProductionService,
  type ProductionRecord,
  type ProductionRepository,
} from "../../apps/api/src/application/production.js";
import type { ChannelPublication } from "../../apps/api/src/application/channels.js";
import { createApp } from "../../apps/api/src/app.js";
import { registerBilling } from "../../apps/api/src/http/billing.js";
import {
  invoiceBasisFixture,
  syntheticInvoicePolicy,
} from "./billing-invoice-fixture.js";
import { ConfiguredInvoicePolicy } from "../../apps/api/src/application/commercial-policy.js";
import { commercialPolicyConfiguration } from "../../apps/api/src/config/commercial-policy.js";
import { marketCatalogFixture } from "./commercial-market-fixture.js";
import {
  operatorCost,
  validateOperatorTariff,
} from "../../apps/api/src/application/operator-billing.js";
import type { OperatorTariff } from "@servinexa/contracts";

describe("independent operator tariff arithmetic", () => {
  const tariff: OperatorTariff = {
    id: "synthetic-tariff",
    agreement_ref: "synthetic-agreement",
    currency: "USD",
    minor_unit_exponent: 2,
    effective_at: 100,
    expires_at: 200,
    fixed_fee_minor: "0",
    included_quantity: "0",
    unit_divisor: "100",
    tier_method: "graduated",
    bands: [
      { up_to_quantity: "100", unit_minor: "7" },
      { up_to_quantity: null, unit_minor: "5" },
    ],
    approval_ref: "synthetic-approval",
    terms: "Synthetic arithmetic only",
  };
  it("distinguishes graduated from all-volume tiers and rounds once after the period numerator is accumulated", () => {
    expect(operatorCost(tariff, "200").subtotal_minor).toBe("12");
    expect(
      operatorCost({ ...tariff, tier_method: "volume" }, "200").subtotal_minor,
    ).toBe("10");
    expect(
      operatorCost(
        {
          ...tariff,
          bands: [
            { up_to_quantity: "1", unit_minor: "49" },
            { up_to_quantity: null, unit_minor: "49" },
          ],
        },
        "2",
      ).usage_minor,
    ).toBe("1");
    expect(
      operatorCost(
        { ...tariff, included_quantity: "200", fixed_fee_minor: "11" },
        "200",
      ),
    ).toMatchObject({ billable_quantity: "0", subtotal_minor: "11" });
  });
  it("preserves amounts above IEEE-754 precision and rejects ambiguous, invalid and overflowing tariffs", () => {
    const flat = {
      ...tariff,
      tier_method: "flat" as const,
      unit_divisor: "1",
      bands: [{ up_to_quantity: null, unit_minor: "9007199254740993" }],
    };
    expect(operatorCost(flat, "1").usage_minor).toBe("9007199254740993");
    expect(() => operatorCost(flat, "999999999999")).toThrow();
    expect(() =>
      validateOperatorTariff({ ...tariff, bands: [...tariff.bands].reverse() }),
    ).toThrow();
    expect(() =>
      validateOperatorTariff({ ...tariff, unit_divisor: "0" }),
    ).toThrow();
    expect(() =>
      validateOperatorTariff({ ...tariff, currency: "JPY" }),
    ).toThrow();
  });
});

const operator: ControlIdentity = {
  actor_id: "operator",
  tenant_id: null,
  role: "operator",
  development: false,
  production_allowed: false,
};
const viewer: ControlIdentity = {
  ...operator,
  actor_id: "viewer",
  role: "viewer",
  tenant_id: "workspace",
};
const plan: CommercialPlan = {
  id: "negotiated-v1",
  version: "1",
  currency: "USD",
  minor_unit_exponent: 2,
  subscription_minor: "9007199254740993",
  usage_unit_minor: "7",
  usage_metric: "conversation",
  included_usage_quantity: "0",
  overage_enabled: true,
  overage_spend_cap_minor: "999999999999999999",
  overage_approval_ref: "synthetic-commercial-approval",
  subscription_owner: "customer",
  usage_owner: "sponsor",
  sponsor_ref: "synthetic-sponsor",
  terms: "Synthetic explicitly negotiated fixture terms; not a product price.",
  tax_terms: "Synthetic operator-supplied tax treatment.",
};
const grant: EntitlementChange = {
  id: "grant-1",
  revision: 0,
  period: { id: "period-1", plan_id: plan.id, starts_at: 100, ends_at: 200 },
  state: "active",
  reason: "Synthetic operator approval",
};
function memoryRepository(): BillingRepository {
  const tenants = new Map<
    string,
    { records: BillingRecord[]; claims: Map<string, string> }
  >();
  const repository: BillingRepository = {
    read: (tenant, work) => repository.transaction(tenant, work),
    async transaction(tenant, work) {
      const state = tenants.get(tenant) ?? {
        records: [],
        claims: new Map<string, string>(),
      };
      const records = structuredClone(state.records),
        claims = new Map(state.claims);
      const result = await work({
        get: async <T>(kind: string, key: string) =>
          records.find((r) => r.kind === kind && r.id === key) as
            BillingRecord<T> | undefined,
        latestEntitlement: async () =>
          (records.filter((r) => r.kind === "entitlement").at(-1)
            ?.data as WorkspaceEntitlement) ?? null,
        list: async (kind, offset, limit) =>
          records
            .filter((r) => r.kind === kind)
            .reverse()
            .slice(offset, offset + limit),
        append: async (record) => {
          records.push(structuredClone(record));
        },
        claim: async (source, invoice) => {
          if (claims.has(source))
            throw new ControlRejected(409, "BILLING_ALREADY_INVOICED");
          claims.set(source, invoice);
        },
        adjustmentTotal: async (invoice) =>
          records
            .filter(
              (r) =>
                r.kind === "adjustment" &&
                (r.data as { invoice_id: string }).invoice_id === invoice,
            )
            .reduce(
              (sum, r) =>
                sum + BigInt((r.data as { amount_minor: string }).amount_minor),
              0n,
            )
            .toString(),
        periodConsumption: async (period) => {
          const invoices = records.filter(
            (r) =>
              r.kind === "invoice" &&
              (r.data as WorkspaceInvoice).period.id === period,
          );
          const adjustments = records.filter(
            (r) =>
              r.kind === "adjustment" &&
              invoices.some(
                (invoice) =>
                  invoice.id === (r.data as { invoice_id: string }).invoice_id,
              ),
          );
          return {
            included_quantity: invoices
              .reduce(
                (sum, r) =>
                  sum +
                  BigInt((r.data as WorkspaceInvoice).usage.included_quantity),
                0n,
              )
              .toString(),
            overage_quantity: invoices
              .reduce(
                (sum, r) =>
                  sum +
                  BigInt((r.data as WorkspaceInvoice).usage.overage_quantity),
                0n,
              )
              .toString(),
            overage_minor: (
              invoices.reduce(
                (sum, r) =>
                  sum +
                  BigInt((r.data as WorkspaceInvoice).usage.overage_minor),
                0n,
              ) +
              adjustments.reduce((sum, r) => {
                const value = BigInt(
                  (r.data as { amount_minor: string }).amount_minor,
                );
                return sum + (value > 0n ? value : 0n);
              }, 0n)
            ).toString(),
          };
        },
      });
      tenants.set(tenant, { records, claims });
      return result;
    },
  };
  return repository;
}
describe("invoice-first workspace commercial billing", () => {
  let billing: BillingService, now: number;
  const revalidate = vi.fn(async (_actor: ControlIdentity) => {});
  const setup = async (commercial: CommercialPlan = plan) => {
    await billing.plan(operator, "workspace", commercial);
    await billing.entitlement(operator, "workspace", {
      ...grant,
      period: { ...grant.period, plan_id: commercial.id },
    });
  };
  beforeEach(() => {
    now = 150;
    revalidate.mockReset();
    billing = new BillingService(
      memoryRepository(),
      () => now,
      revalidate,
      (value) => value === "synthetic-opaque-secret",
      false,
      syntheticInvoicePolicy,
    );
  });
  it("uses the assigned market policy in the real billing constructor without accepting another market's currency or seller", async () => {
    const basis = invoiceBasisFixture();
    const configuration = commercialPolicyConfiguration(
      marketCatalogFixture(basis, {
        revision: 1,
        legal_name: "Synthetic company",
        billing_address: "Owned address",
        jurisdiction: basis.buyer.jurisdiction,
        currency: basis.currency,
        minor_unit_exponent: basis.minor_unit_exponent,
        tax_treatment: basis.tax.treatment,
        payment_terms: basis.payment_terms,
        runtime_placement: "managed_gcp",
        contract_refs: [],
      }),
    );
    billing = new BillingService(
      billing.repository,
      () => now,
      revalidate,
      () => false,
      false,
      configuration.invoicePolicy,
    );
    await setup({ ...plan, subscription_minor: "100" });
    const invoice = await billing.invoice(operator, "workspace", {
      id: "market-source",
      period_id: grant.period.id,
      payer: "customer",
      include_subscription: true,
      usage_ids: [],
      reason: "Synthetic market draft",
    });
    await billing.invoiceBasis(operator, "workspace", basis);
    const snapshot = await billing.invoiceSnapshot(operator, "workspace", {
      id: "market-snapshot",
      invoice_id: invoice.id,
      basis_id: basis.id,
    });
    expect(snapshot.data.policy_approval?.policy_version).toBe(
      '["synthetic-market-v1","synthetic-invoice-v1"]',
    );
    const app = createApp();
    await registerBilling(app, billing, () => operator);
    try {
      const read = await app.inject({
        method: "GET",
        url: "/control/api/billing/tenants/workspace/records/invoice_snapshot/market-snapshot",
      });
      expect(read.statusCode).toBe(200);
      expect(read.json()).toMatchObject({
        data: { policy_approval: snapshot.data.policy_approval },
      });
      const denied = await app.inject({
        method: "POST",
        url: "/control/api/billing/tenants/workspace/invoice-bases",
        payload: {
          ...basis,
          id: "market-http-basis",
          currency: "EUR",
          minor_unit_exponent: 2,
        },
      });
      expect(denied.statusCode).toBe(409);
      expect(denied.json()).toEqual({
        error: "BILLING_MARKET_PROFILE_MISMATCH",
      });
    } finally {
      await app.close();
    }
    for (const patch of [
      { currency: "EUR", minor_unit_exponent: 2 },
      { seller: { ...basis.seller, version_ref: "other-market-seller" } },
      { tax: { ...basis.tax, numerator: "0" } },
    ])
      await expect(
        billing.invoiceBasis(operator, "workspace", {
          ...basis,
          ...patch,
          id: "other-market-basis",
        }),
      ).rejects.toThrow("BILLING_MARKET_PROFILE_MISMATCH");
    await billing.plan(operator, "other", plan);
    await billing.entitlement(operator, "other", grant);
    await expect(
      billing.invoiceBasis(operator, "other", basis),
    ).rejects.toThrow("COMMERCIAL_MARKET_ASSIGNMENT_REQUIRED");
  });
  it("keeps the draft ledger available but gates new bases/snapshots on independent current approval, preserving historical retries", async () => {
    await setup({ ...plan, subscription_minor: "100" });
    const unconfigured = new BillingService(
      billing.repository,
      () => now,
      revalidate,
      () => false,
    );
    const invoice = await unconfigured.invoice(operator, "workspace", {
      id: "policy-source",
      period_id: grant.period.id,
      payer: "customer",
      include_subscription: true,
      usage_ids: [],
      reason: "Synthetic draft, not tax approval",
    });
    expect(invoice.data.tax_calculation).toBe("not_performed");
    const basis = invoiceBasisFixture();
    await expect(
      unconfigured.invoiceBasis(operator, "workspace", basis),
    ).rejects.toThrow("BILLING_POLICY_UNCONFIGURED");
    expect(
      (await billing.list(operator, "workspace", "invoice_identity")).items,
    ).toHaveLength(0);
    const window = {
      status: "approved" as const,
      approval_ref: "synthetic-approval",
      approved_at: 100,
      expires_at: 200,
    };
    const policy = new ConfiguredInvoicePolicy({
      ...window,
      version: "synthetic-approved-policy",
      sellers: [basis.seller],
      buyer_jurisdictions: [basis.buyer.jurisdiction],
      currencies: [
        { currency: "USD", minor_unit_exponent: 2 },
        { currency: "JPY", minor_unit_exponent: 0 },
      ],
      fx_sources: [basis.fx.source_ref],
      assessments: [{ ...window, tenant_id: "workspace", basis }],
    });
    const configured = new BillingService(
      billing.repository,
      () => now,
      revalidate,
      () => false,
      false,
      policy,
    );
    await configured.invoiceBasis(operator, "workspace", basis);
    const request = {
      id: "policy-snapshot",
      invoice_id: invoice.id,
      basis_id: basis.id,
    };
    await expect(
      unconfigured.invoiceSnapshot(operator, "workspace", request),
    ).rejects.toThrow("BILLING_POLICY_UNCONFIGURED");
    const snapshot = await configured.invoiceSnapshot(
      operator,
      "workspace",
      request,
    );
    expect(snapshot.data.policy_approval).toEqual({
      policy_version: "synthetic-approved-policy",
      assessment_ref: "synthetic-approval",
      approved_at: 100,
      expires_at: 200,
    });
    now = 200;
    await expect(
      configured.invoiceSnapshot(operator, "workspace", {
        ...request,
        id: "expired-snapshot",
      }),
    ).rejects.toThrow("BILLING_POLICY_NOT_APPROVED");
    expect(
      await unconfigured.invoiceSnapshot(operator, "workspace", request),
    ).toEqual(snapshot);
    expect(
      await configured.invoiceBasis(operator, "workspace", basis),
    ).toMatchObject({ data: basis });
  });
  it("freezes approved identities, exact FX, assessed tax and the as-of adjustment balance independently of later versions", async () => {
    await setup({ ...plan, subscription_minor: "9007199254740993" });
    const invoice = await billing.invoice(operator, "workspace", {
      id: "snapshot-source",
      period_id: grant.period.id,
      payer: "customer",
      include_subscription: true,
      usage_ids: [],
      reason: "Synthetic draft",
    });
    const basis = await billing.invoiceBasis(
      operator,
      "workspace",
      invoiceBasisFixture(),
    );
    const request = {
      id: "snapshot-v1",
      invoice_id: invoice.id,
      basis_id: basis.id,
    };
    const snapshot = await billing.invoiceSnapshot(
      operator,
      "workspace",
      request,
    );
    // 9007199254740993 USD cents * 3/2 JPY/USD, then invoice tax at 1/10.
    expect(snapshot.data).toMatchObject({
      source_subtotal_minor: "9007199254740993",
      subtotal_minor: "135107988821115",
      tax_minor: "13510798882112",
      total_minor: "148618787703227",
      currency: "JPY",
      minor_unit_exponent: 0,
      tax_calculation: "operator_assessed",
      status: "draft",
      legal_number: null,
      collection: "not_enabled",
      invoice,
      basis,
    });
    const changed = invoiceBasisFixture();
    changed.id = "basis-v2";
    changed.seller = {
      ...changed.seller,
      version_ref: "seller-v2",
      legal_name: "Changed seller",
    };
    changed.buyer = {
      ...changed.buyer,
      version_ref: "buyer-v2",
      legal_name: "Changed buyer",
    };
    changed.fx.numerator = "7";
    await billing.invoiceBasis(operator, "workspace", changed);
    await billing.adjustment(operator, "workspace", {
      id: "later-credit",
      invoice_id: invoice.id,
      amount_minor: "-100",
      reason: "Synthetic later credit",
    });
    expect(
      await billing.invoiceSnapshot(operator, "workspace", request),
    ).toEqual(snapshot);
    const revised = await billing.invoiceSnapshot(operator, "workspace", {
      ...request,
      id: "snapshot-v2",
      basis_id: changed.id,
    });
    expect(revised.data.basis.data.buyer.legal_name).toBe("Changed buyer");
    expect(revised.data.adjustments_minor).toBe("-100");
    expect(revised.data.total_minor).not.toBe(snapshot.data.total_minor);
    await expect(
      billing.invoiceBasis(operator, "workspace", {
        ...changed,
        payment_terms: "changed",
      }),
    ).rejects.toThrow("BILLING_IDEMPOTENCY_CONFLICT");
    await expect(
      billing.invoiceBasis(operator, "workspace", {
        ...changed,
        id: "basis-conflict",
        seller: {
          ...changed.seller,
          legal_name: "Cannot rewrite an approved identity version",
        },
      }),
    ).rejects.toThrow("BILLING_IDENTITY_VERSION_CONFLICT");
    expect(
      (
        await billing.get(
          viewer,
          "workspace",
          "invoice_identity",
          "synthetic-seller-v1",
        )
      ).data,
    ).toEqual(basis.data.seller);
    await expect(
      billing.invoiceSnapshot(operator, "workspace", {
        ...request,
        basis_id: changed.id,
      }),
    ).rejects.toThrow("BILLING_IDEMPOTENCY_CONFLICT");
  });
  it("requires an explicit tax assessment including zero, pins currency/FX boundaries and rejects unauthorised or secret identities", async () => {
    await setup();
    for (const tax of [undefined, null, { status: "pending" }]) {
      const basis = { ...invoiceBasisFixture(), tax };
      expect(() =>
        billing.invoiceBasis(operator, "workspace", basis as never),
      ).toThrow();
    }
    for (const patch of [
      { currency: "JPY", minor_unit_exponent: 2 },
      { currency: "ZZZ", minor_unit_exponent: 2 },
      { fx: { ...invoiceBasisFixture().fx, denominator: "0" } },
      { fx: { ...invoiceBasisFixture().fx, numerator: "1e2" } },
      { fx: { ...invoiceBasisFixture().fx, effective_at: 151 } },
      { tax: { ...invoiceBasisFixture().tax, decision_ref: "" } },
      { rounding_policy: "bankers" },
    ])
      await expect(async () =>
        billing.invoiceBasis(operator, "workspace", {
          ...invoiceBasisFixture(),
          ...patch,
        } as never),
      ).rejects.toThrow("INVALID_BILLING_INPUT");
    await expect(
      billing.invoiceBasis(operator, "workspace", {
        ...invoiceBasisFixture(),
        currency: "USD",
        minor_unit_exponent: 2,
      }),
    ).rejects.toThrow("INVALID_BILLING_INPUT");
    const zero = invoiceBasisFixture();
    zero.tax.numerator = "0";
    await expect(
      billing.invoiceBasis(operator, "workspace", zero),
    ).resolves.toMatchObject({
      data: {
        tax: {
          status: "assessed",
          numerator: "0",
          decision_ref: "synthetic-tax-review",
        },
      },
    });
    expect(() => billing.invoiceBasis(viewer, "workspace", zero)).toThrow(
      "FORBIDDEN",
    );
    expect(() =>
      billing.invoiceSnapshot(viewer, "workspace", {
        id: "x",
        invoice_id: "x",
        basis_id: zero.id,
      }),
    ).toThrow("FORBIDDEN");
    expect(() =>
      billing.invoiceBasis(operator, "workspace", {
        ...zero,
        seller: { ...zero.seller, legal_name: "synthetic-opaque-secret" },
      }),
    ).toThrow("SECRET_PAYLOAD");
    await expect(
      billing.invoiceSnapshot(operator, "workspace", {
        id: "missing",
        invoice_id: "missing",
        basis_id: zero.id,
      }),
    ).rejects.toThrow("BILLING_INVOICE_NOT_FOUND");
    expect(
      (await billing.list(viewer, "workspace", "invoice_basis")).items,
    ).toHaveLength(1);
  });
  it("fails closed for missing, cross-tenant, period and payer bases and applies explicit half-up conversion followed by tax", async () => {
    await setup({ ...plan, subscription_minor: "100" });
    const invoice = await billing.invoice(operator, "workspace", {
      id: "snapshot-source",
      period_id: grant.period.id,
      payer: "customer",
      include_subscription: true,
      usage_ids: [],
      reason: "Synthetic draft",
    });
    const request = {
      id: "snapshot",
      invoice_id: invoice.id,
      basis_id: "basis-v1",
    };
    await expect(
      billing.invoiceSnapshot(operator, "workspace", request),
    ).rejects.toThrow("BILLING_INVOICE_BASIS_REQUIRED");
    await billing.plan(operator, "other", {
      ...plan,
      subscription_minor: "100",
    });
    await billing.entitlement(operator, "other", grant);
    await billing.invoiceBasis(operator, "other", invoiceBasisFixture());
    await expect(
      billing.invoiceSnapshot(operator, "workspace", request),
    ).rejects.toThrow("BILLING_INVOICE_BASIS_REQUIRED");
    const basis = invoiceBasisFixture();
    basis.payer = "sponsor";
    await billing.invoiceBasis(operator, "workspace", basis);
    await expect(
      billing.invoiceSnapshot(operator, "workspace", request),
    ).rejects.toThrow("BILLING_INVOICE_BASIS_SCOPE_MISMATCH");
    const correct = { ...basis, id: "correct", payer: "customer" as const };
    correct.tax.numerator = "1";
    correct.tax.denominator = "4";
    await billing.invoiceBasis(operator, "workspace", correct);
    const snapshot = await billing.invoiceSnapshot(operator, "workspace", {
      ...request,
      basis_id: correct.id,
    });
    // 1 USD at 3/2 JPY/USD -> 2 JPY; 2/4 tax -> 1 JPY.
    expect(snapshot.data).toMatchObject({
      subtotal_minor: "2",
      tax_minor: "1",
      total_minor: "3",
    });
    now = 200;
    await billing.entitlement(operator, "workspace", {
      ...grant,
      id: "next",
      revision: 1,
      period: {
        ...grant.period,
        id: "next-period",
        starts_at: 200,
        ends_at: 300,
      },
    });
    await billing.invoiceBasis(operator, "workspace", {
      ...correct,
      id: "next-basis",
      period_id: "next-period",
    });
    await expect(
      billing.invoiceSnapshot(operator, "workspace", {
        ...request,
        id: "wrong-period",
        basis_id: "next-basis",
      }),
    ).rejects.toThrow("BILLING_INVOICE_BASIS_SCOPE_MISMATCH");
  });
  it("uses exact bounded decimal/minor-unit strings and rejects ambiguous financial inputs", () => {
    expect(decimalToMinor("90071992547409.93", 2)).toBe("9007199254740993");
    expect(decimalToMinor("0.000001", 6)).toBe("1");
    expect(multiplyMinor("9007199254740993", "7")).toBe("63050394783186951");
    for (const value of [
      "1e2",
      "01",
      "-1",
      "1.001",
      "NaN",
      "1.",
      " 1",
      "9999999999999999999",
    ]) {
      expect(() => decimalToMinor(value, 2)).toThrow("INVALID_BILLING_INPUT");
    }
    expect(() => multiplyMinor("999999999999999999", "2")).toThrow();
    expect(() => multiplyMinor("1", "1000000000000")).toThrow();
  });
  it("denies missing, not-yet-active, expired and suspended entitlements without payment calls", async () => {
    await expect(billing.assertEntitled("workspace")).rejects.toMatchObject({
      code: "BILLING_ENTITLEMENT_REQUIRED",
    });
    await setup();
    now = 99;
    await expect(billing.assertEntitled("workspace")).rejects.toMatchObject({
      code: "BILLING_PERIOD_INACTIVE",
    });
    now = 100;
    await expect(billing.assertEntitled("workspace")).resolves.toBeUndefined();
    now = 200;
    await expect(billing.assertEntitled("workspace")).rejects.toMatchObject({
      code: "BILLING_PERIOD_INACTIVE",
    });
    now = 150;
    const suspended = {
      ...grant,
      id: "suspension-1",
      revision: 1,
      state: "suspended" as const,
    };
    await billing.entitlement(operator, "workspace", suspended);
    await expect(billing.assertEntitled("workspace")).rejects.toMatchObject({
      code: "BILLING_SUSPENDED",
    });
    expect((await billing.status(viewer, "workspace")).production_allowed).toBe(
      false,
    );
    await expect(
      billing.entitlement(operator, "workspace", { ...grant, id: "stale" }),
    ).rejects.toMatchObject({ code: "BILLING_ENTITLEMENT_CONFLICT" });
  });
  it("restricts every write to revalidated operators and isolates all customer reads", async () => {
    await setup();
    expect(() => billing.plan(viewer, "workspace", plan)).toThrow("FORBIDDEN");
    for (const role of ["admin", "editor", "viewer"] as const) {
      const actor = { ...viewer, role };
      expect(() => billing.entitlement(actor, "workspace", grant)).toThrow(
        "FORBIDDEN",
      );
      expect(() => billing.usage(actor, "workspace", {} as never)).toThrow(
        "FORBIDDEN",
      );
      expect(() => billing.invoice(actor, "workspace", {} as never)).toThrow(
        "FORBIDDEN",
      );
      expect(() => billing.adjustment(actor, "workspace", {} as never)).toThrow(
        "FORBIDDEN",
      );
    }
    expect(() =>
      billing.plan({ ...operator, development: true }, "workspace", plan),
    ).toThrow("FORBIDDEN");
    await expect(billing.status(viewer, "other")).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(
      billing.get(viewer, "other", "plan", plan.id),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      billing.list(viewer, "other", "invoice"),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(
      (await billing.get(viewer, "workspace", "plan", plan.id)).tenant_id,
    ).toBe("workspace");
    revalidate.mockRejectedValueOnce(new ControlRejected(403, "FORBIDDEN"));
    await expect(
      billing.plan(operator, "workspace", { ...plan, id: "revoked" }),
    ).rejects.toThrow("FORBIDDEN");
    await expect(
      billing.get(operator, "workspace", "plan", "revoked"),
    ).rejects.toMatchObject({ code: "BILLING_RECORD_NOT_FOUND" });
  });
  it("keeps plans/periods immutable, prevents overlapping renewals and requires explicit ownership", async () => {
    await setup();
    expect(await billing.plan(operator, "workspace", plan)).toMatchObject({
      data: plan,
    });
    await expect(
      billing.plan(operator, "workspace", { ...plan, subscription_minor: "1" }),
    ).rejects.toMatchObject({ code: "BILLING_IDEMPOTENCY_CONFLICT" });
    await expect(
      billing.entitlement(operator, "workspace", {
        ...grant,
        id: "edited",
        revision: 1,
        period: { ...grant.period, ends_at: 300 },
      }),
    ).rejects.toMatchObject({ code: "BILLING_PERIOD_IMMUTABLE" });
    await expect(
      billing.entitlement(operator, "workspace", {
        ...grant,
        id: "overlap",
        revision: 1,
        period: { ...grant.period, id: "overlap" },
      }),
    ).rejects.toMatchObject({ code: "BILLING_PERIOD_OVERLAP" });
    const withoutSponsor = { ...plan };
    delete withoutSponsor.sponsor_ref;
    expect(() => billing.plan(operator, "workspace", withoutSponsor)).toThrow(
      "INVALID_BILLING_INPUT",
    );
    const withoutOverageApproval = { ...plan };
    delete withoutOverageApproval.overage_approval_ref;
    expect(() =>
      billing.plan(operator, "workspace", withoutOverageApproval),
    ).toThrow("INVALID_BILLING_INPUT");
    expect(() =>
      billing.plan(operator, "workspace", {
        ...plan,
        subscription_minor: 1 as never,
      }),
    ).toThrow();
  });
  it("records idempotent usage and invoices each subscription/usage source at most once", async () => {
    await setup();
    const usage = {
      id: "session-1",
      period_id: grant.period.id,
      metric: "conversation" as const,
      quantity: "3",
      occurred_at: 150,
    };
    expect(await billing.usage(operator, "workspace", usage)).toEqual(
      await billing.usage(operator, "workspace", usage),
    );
    await expect(
      billing.usage(operator, "workspace", { ...usage, quantity: "4" }),
    ).rejects.toMatchObject({ code: "BILLING_IDEMPOTENCY_CONFLICT" });
    await expect(
      billing.usage(operator, "workspace", {
        ...usage,
        id: "future",
        occurred_at: 151,
      }),
    ).rejects.toThrow("INVALID_BILLING_INPUT");
    const invoice = {
      id: "invoice-1",
      period_id: grant.period.id,
      payer: "customer" as const,
      include_subscription: true,
      usage_ids: [],
      reason: "Synthetic invoice",
    };
    const recorded = await billing.invoice(operator, "workspace", invoice);
    expect(recorded.data.total_minor).toBe("9007199254740993");
    expect(recorded.data.collection).toBe("not_enabled");
    expect(await billing.invoice(operator, "workspace", invoice)).toEqual(
      recorded,
    );
    await expect(
      billing.invoice(operator, "workspace", { ...invoice, id: "duplicate" }),
    ).rejects.toMatchObject({ code: "BILLING_ALREADY_INVOICED" });
    await expect(
      billing.invoice(operator, "workspace", {
        ...invoice,
        id: "wrong-payer",
        include_subscription: false,
        usage_ids: ["session-1"],
      }),
    ).rejects.toThrow("INVALID_BILLING_INPUT");
    const sponsorInvoice = {
      ...invoice,
      id: "sponsor-invoice",
      payer: "sponsor" as const,
      include_subscription: false,
      usage_ids: ["session-1"],
    };
    expect(
      (await billing.invoice(operator, "workspace", sponsorInvoice)).data
        .total_minor,
    ).toBe("21");
    await expect(
      billing.invoice(operator, "workspace", {
        ...sponsorInvoice,
        id: "sponsor-duplicate",
      }),
    ).rejects.toMatchObject({ code: "BILLING_ALREADY_INVOICED" });
  });
  it("makes signed adjustments immutable/idempotent and prevents negative/overflow invoice balances", async () => {
    await setup();
    await billing.invoice(operator, "workspace", {
      id: "invoice",
      period_id: grant.period.id,
      payer: "customer",
      include_subscription: true,
      usage_ids: [],
      reason: "Synthetic",
    });
    const adjustment = {
      id: "credit-note-1",
      invoice_id: "invoice",
      amount_minor: "-9007199254740993",
      reason: "Synthetic correction",
    };
    const record = await billing.adjustment(operator, "workspace", adjustment);
    expect(await billing.adjustment(operator, "workspace", adjustment)).toEqual(
      record,
    );
    await expect(
      billing.adjustment(operator, "workspace", {
        ...adjustment,
        reason: "Changed",
      }),
    ).rejects.toMatchObject({ code: "BILLING_IDEMPOTENCY_CONFLICT" });
    await expect(
      billing.adjustment(operator, "workspace", {
        ...adjustment,
        id: "excess-credit",
        amount_minor: "-1",
      }),
    ).rejects.toThrow("INVALID_BILLING_INPUT");
    expect(() =>
      billing.adjustment(operator, "workspace", {
        ...adjustment,
        amount_minor: "-0",
      }),
    ).toThrow();
    await billing.adjustment(operator, "workspace", {
      ...adjustment,
      id: "debit",
      amount_minor: "999999999999999999",
    });
    await expect(
      billing.adjustment(operator, "workspace", {
        ...adjustment,
        id: "overflow",
        amount_minor: "1",
      }),
    ).rejects.toThrow("BILLING_SPEND_CAP_EXCEEDED");
    expect(
      (await billing.get(viewer, "workspace", "invoice", "invoice")).data,
    ).toMatchObject({ total_minor: "9007199254740993" });
  });
  it("allocates included conversations only once across split provisional invoices and enforces the gross overage cap", async () => {
    await setup({
      ...plan,
      subscription_minor: "100",
      included_usage_quantity: "3",
      usage_owner: "customer",
      overage_spend_cap_minor: "14",
    });
    for (const [id, quantity] of [
      ["a", "2"],
      ["b", "2"],
      ["c", "1"],
      ["d", "1"],
    ] as const) {
      await billing.usage(operator, "workspace", {
        id,
        quantity,
        period_id: grant.period.id,
        metric: "conversation",
        occurred_at: 150,
      });
    }
    const request = (id: string, usage: string, subscription = false) => ({
      id,
      period_id: grant.period.id,
      payer: "customer" as const,
      include_subscription: subscription,
      usage_ids: [usage],
      reason: "Synthetic split invoice",
    });
    const first = await billing.invoice(
      operator,
      "workspace",
      request("first", "a", true),
    );
    expect(first.data).toMatchObject({
      total_minor: "100",
      status: "draft",
      legal_number: null,
      tax_calculation: "not_performed",
      usage: {
        quantity: "2",
        included_quantity: "2",
        overage_quantity: "0",
        overage_minor: "0",
      },
    });
    expect(
      await billing.invoice(operator, "workspace", request("first", "a", true)),
    ).toEqual(first);
    await expect(
      billing.invoice(operator, "workspace", request("duplicate", "a")),
    ).rejects.toMatchObject({ code: "BILLING_ALREADY_INVOICED" });
    const second = await billing.invoice(
      operator,
      "workspace",
      request("second", "b"),
    );
    expect(second.data).toMatchObject({
      total_minor: "7",
      usage: {
        included_quantity: "1",
        overage_quantity: "1",
        overage_minor: "7",
      },
    });
    expect(second.data.lines[0]).toMatchObject({
      quantity: "2",
      included_quantity: "1",
      billable_quantity: "1",
      amount_minor: "7",
    });
    const boundary = await billing.invoice(
      operator,
      "workspace",
      request("boundary", "c"),
    );
    expect(boundary.data.total_minor).toBe("7");
    await expect(
      billing.invoice(operator, "workspace", request("beyond-cap", "d")),
    ).rejects.toMatchObject({ code: "BILLING_SPEND_CAP_EXCEEDED" });
    await billing.adjustment(operator, "workspace", {
      id: "credit-overage",
      invoice_id: "boundary",
      amount_minor: "-7",
      reason: "Synthetic correction",
    });
    await expect(
      billing.invoice(operator, "workspace", request("still-capped", "d")),
    ).rejects.toMatchObject({ code: "BILLING_SPEND_CAP_EXCEEDED" });
    await expect(
      billing.adjustment(operator, "workspace", {
        id: "bypass",
        invoice_id: "first",
        amount_minor: "1",
        reason: "Synthetic debit",
      }),
    ).rejects.toMatchObject({ code: "BILLING_SPEND_CAP_EXCEEDED" });
    expect(
      (await billing.list(viewer, "workspace", "invoice")).items,
    ).toHaveLength(3);
  });
  it("defaults overage off, rolls back failed allowance claims and never invents retry/engine-step charging", async () => {
    const commercial = {
      ...plan,
      included_usage_quantity: "2",
      usage_owner: "customer" as const,
      overage_spend_cap_minor: "7",
    };
    delete commercial.overage_enabled;
    await setup(commercial);
    expect(
      (await billing.get(viewer, "workspace", "plan", plan.id)).data,
    ).toMatchObject({
      overage_enabled: false,
      provider_fee_policy: "customer_direct",
    });
    await expect(
      billing.plan(operator, "workspace", {
        ...commercial,
        overage_enabled: false,
        provider_fee_policy: "customer_direct",
      }),
    ).resolves.toMatchObject({ data: { overage_enabled: false } });
    expect(() =>
      billing.plan(operator, "workspace", {
        ...commercial,
        id: "step-plan",
        usage_metric: "engine_step" as never,
      }),
    ).toThrow("INVALID_BILLING_INPUT");
    for (const [id, quantity] of [
      ["included", "2"],
      ["overage", "1"],
    ] as const) {
      await billing.usage(operator, "workspace", {
        id,
        quantity,
        period_id: grant.period.id,
        metric: "conversation",
        occurred_at: 150,
      });
    }
    const request = {
      id: "unapproved",
      period_id: grant.period.id,
      payer: "customer" as const,
      include_subscription: false,
      usage_ids: ["included", "overage"],
      reason: "Synthetic unapproved overage",
    };
    await expect(
      billing.invoice(operator, "workspace", request),
    ).rejects.toMatchObject({ code: "BILLING_OVERAGE_NOT_APPROVED" });
    expect(
      (
        await billing.invoice(operator, "workspace", {
          ...request,
          id: "included-only",
          usage_ids: ["included"],
        })
      ).data.total_minor,
    ).toBe("0");
    await expect(
      billing.invoice(operator, "workspace", {
        ...request,
        id: "unapproved-single",
        usage_ids: ["overage"],
      }),
    ).rejects.toMatchObject({ code: "BILLING_OVERAGE_NOT_APPROVED" });
    await expect(
      billing.adjustment(operator, "workspace", {
        id: "unapproved-debit",
        invoice_id: "included-only",
        amount_minor: "1",
        reason: "Synthetic",
      }),
    ).rejects.toMatchObject({ code: "BILLING_OVERAGE_NOT_APPROVED" });
  });
  it("rounds cumulative fractional usage once per period so split invoices, replay and caps retain exact minor units", async () => {
    const commercial: CommercialPlan = {
      ...plan,
      subscription_minor: "0",
      usage_owner: "customer",
      usage_unit_minor: "500",
      unit_divisor: "1000",
      overage_spend_cap_minor: "2",
    };
    await setup(commercial);
    const request = (id: string, usage: string) => ({
      id,
      period_id: grant.period.id,
      payer: "customer" as const,
      include_subscription: false,
      usage_ids: [usage],
      reason: "Synthetic fractional invoice",
    });
    const amounts: bigint[] = [];
    for (const id of ["a", "b", "c", "d", "e"]) {
      await billing.usage(operator, "workspace", {
        id,
        period_id: grant.period.id,
        metric: "conversation",
        quantity: "1",
        occurred_at: 150,
      });
      if (id === "e") {
        await expect(
          billing.invoice(operator, "workspace", request(id, id)),
        ).rejects.toThrow("BILLING_SPEND_CAP_EXCEEDED");
      } else {
        const invoice = await billing.invoice(
          operator,
          "workspace",
          request(id, id),
        );
        amounts.push(BigInt(invoice.data.total_minor));
        expect(invoice.data).toMatchObject({
          rounding_policy: "period_half_up",
          plan: {
            unit_divisor: "1000",
            currency: "USD",
            minor_unit_exponent: 2,
          },
        });
        expect(invoice.data.lines[0]).toMatchObject({
          unit_minor: "500",
          unit_divisor: "1000",
        });
        expect(
          await billing.invoice(operator, "workspace", request(id, id)),
        ).toEqual(invoice);
      }
    }
    expect(amounts).toEqual([1n, 0n, 1n, 0n]);
    await billing.plan(operator, "single", commercial);
    await billing.entitlement(operator, "single", grant);
    await billing.usage(operator, "single", {
      id: "batch",
      period_id: grant.period.id,
      metric: "conversation",
      quantity: "4",
      occurred_at: 150,
    });
    const single = await billing.invoice(
      operator,
      "single",
      request("single", "batch"),
    );
    expect(single.data.total_minor).toBe(
      amounts.reduce((sum, amount) => sum + amount, 0n).toString(),
    );
    await expect(
      billing.invoice(operator, "workspace", request("duplicate", "b")),
    ).rejects.toThrow("BILLING_ALREADY_INVOICED");
    for (const divisor of ["0", "01", "1.5", "1e3", "1000000000000", 1000]) {
      expect(() =>
        billing.plan(operator, "workspace", {
          ...commercial,
          unit_divisor: divisor as string,
        }),
      ).toThrow("INVALID_BILLING_INPUT");
    }
    expect(() =>
      billing.plan(operator, "workspace", {
        ...commercial,
        rounding_policy: "event_half_up" as never,
      }),
    ).toThrow("INVALID_BILLING_INPUT");
  });
  it("validates supported ISO currency digits without choosing a currency or tax policy", async () => {
    const yen: CommercialPlan = {
      ...plan,
      currency: "JPY",
      minor_unit_exponent: 0,
    };
    await setup(yen);
    expect(
      (await billing.get(viewer, "workspace", "plan", plan.id)).data,
    ).toMatchObject({
      currency: "JPY",
      minor_unit_exponent: 0,
      unit_divisor: "1",
      rounding_policy: "period_half_up",
      tax_terms: plan.tax_terms,
    });
    for (const [currency, exponent] of [
      ["JPY", 2],
      ["CDF", 0],
      ["USD", 3],
      ["ZZZ", 2],
      ["usd", 2],
    ] as const) {
      await expect(async () =>
        billing.plan(operator, "workspace", {
          ...plan,
          id: "invalid-currency",
          currency,
          minor_unit_exponent: exponent,
        }),
      ).rejects.toThrow("INVALID_BILLING_INPUT");
    }
    await expect(
      billing.plan(operator, "workspace", {
        ...plan,
        id: "dinar",
        currency: "KWD",
        minor_unit_exponent: 3,
      }),
    ).resolves.toMatchObject({
      data: { currency: "KWD", minor_unit_exponent: 3 },
    });
    await expect(
      billing.plan(operator, "workspace", {
        ...plan,
        id: "iraqi-dinar",
        currency: "IQD",
        minor_unit_exponent: 3,
      }),
    ).resolves.toMatchObject({
      data: { currency: "IQD", minor_unit_exponent: 3 },
    });
    await expect(
      billing.plan(operator, "workspace", {
        ...plan,
        id: "incorrect-iraqi-dinar",
        currency: "IQD",
        minor_unit_exponent: 0,
      }),
    ).rejects.toThrow("INVALID_BILLING_INPUT");
  });
  it("keeps accepted immutable currency snapshots authoritative on replay, invoicing and adjustment without consulting ICU", async () => {
    const repository = memoryRepository();
    const legacy = { ...plan, currency: "IQD", minor_unit_exponent: 0 };
    const record = {
      kind: "plan" as const,
      id: plan.id,
      tenant_id: "workspace",
      actor_id: operator.actor_id,
      created_at: 100,
      request: legacy,
      data: legacy,
    };
    await repository.transaction("workspace", (tx) => tx.append(record));
    const spy = vi.spyOn(Intl, "NumberFormat").mockImplementation(() => {
      throw new Error("ICU must not interpret an accepted financial snapshot");
    });
    const service = new BillingService(
      repository,
      () => now,
      revalidate,
      () => false,
    );
    try {
      expect(await service.plan(operator, "workspace", legacy)).toEqual(record);
      await service.entitlement(operator, "workspace", grant);
      const invoice = await service.invoice(operator, "workspace", {
        id: "legacy-invoice",
        period_id: grant.period.id,
        payer: "customer",
        include_subscription: true,
        usage_ids: [],
        reason: "Synthetic historical snapshot",
      });
      expect(invoice.data.plan).toMatchObject({
        currency: "IQD",
        minor_unit_exponent: 0,
      });
      await expect(
        service.adjustment(operator, "workspace", {
          id: "correction",
          invoice_id: invoice.id,
          amount_minor: "1",
          reason: "Synthetic correction",
        }),
      ).resolves.toMatchObject({ data: { amount_minor: "1" } });
      await expect(
        service.plan(operator, "workspace", {
          ...plan,
          id: "new-iso-plan",
          currency: "IQD",
          minor_unit_exponent: 3,
        }),
      ).resolves.toMatchObject({ data: { minor_unit_exponent: 3 } });
    } finally {
      spy.mockRestore();
    }
  });
  it("uses read-only ports for visibility/admission and enforces the tenant binding of scoped publication reads", async () => {
    const repository = memoryRepository();
    const service = new BillingService(
      repository,
      () => now,
      revalidate,
      () => false,
    );
    await service.plan(operator, "workspace", plan);
    await service.entitlement(operator, "workspace", grant);
    const read = repository.read.bind(repository);
    const writer = repository.transaction.bind(repository);
    repository.read = (tenant, work) => writer(tenant, work);
    const forbiddenWrite = vi
      .spyOn(repository, "transaction")
      .mockRejectedValue(new Error("A read must not acquire the writer port"));
    await expect(service.status(viewer, "workspace")).resolves.toMatchObject({
      production_allowed: true,
    });
    await expect(
      service.list(viewer, "workspace", "plan"),
    ).resolves.toMatchObject({ items: [{ id: plan.id }] });
    await expect(
      service.get(viewer, "workspace", "plan", plan.id),
    ).resolves.toMatchObject({ id: plan.id });
    await expect(service.assertEntitled("workspace")).resolves.toBeUndefined();
    expect(forbiddenWrite).not.toHaveBeenCalled();
    await expect(
      service.assertEntitled("workspace", {
        tenant_id: "other",
        latestEntitlement: async () => null,
      }),
    ).rejects.toThrow("FORBIDDEN");
    const scoped = {
      tenant_id: "workspace",
      latestEntitlement: async () => ({ ...grant, revision: 1 }),
    };
    repository.read = async () => {
      throw new Error("Scoped admission must reuse its publication client");
    };
    await expect(
      service.assertEntitled("workspace", scoped),
    ).resolves.toBeUndefined();
    forbiddenWrite.mockRestore();
    repository.read = read;
  });
  it("rejects injected credentials, pasted Bearer tokens and private keys before immutable tenant-visible writes", async () => {
    await setup();
    for (const secret of [
      "synthetic-opaque-secret",
      "Pasted Bearer synthetic-token in a reason",
      "-----BEGIN PRIVATE KEY-----\nsynthetic-private-key-material\n-----END PRIVATE KEY-----",
    ]) {
      expect(() =>
        billing.plan(operator, "workspace", {
          ...plan,
          id: "unsafe-terms",
          terms: secret,
        }),
      ).toThrow("SECRET_PAYLOAD");
      expect(() =>
        billing.plan(operator, "workspace", {
          ...plan,
          id: "unsafe-tax-terms",
          tax_terms: secret,
        }),
      ).toThrow("SECRET_PAYLOAD");
      expect(() =>
        billing.entitlement(operator, "workspace", {
          ...grant,
          id: "unsafe-grant",
          revision: 1,
          reason: secret,
        }),
      ).toThrow("SECRET_PAYLOAD");
      expect(() =>
        billing.invoice(operator, "workspace", {
          id: "unsafe-invoice",
          period_id: grant.period.id,
          payer: "customer",
          include_subscription: true,
          usage_ids: [],
          reason: secret,
        }),
      ).toThrow("SECRET_PAYLOAD");
      expect(() =>
        billing.adjustment(operator, "workspace", {
          id: "unsafe-adjustment",
          invoice_id: "missing",
          amount_minor: "1",
          reason: secret,
        }),
      ).toThrow("SECRET_PAYLOAD");
    }
    expect(() =>
      billing.usage(operator, "workspace", {
        id: "synthetic-opaque-secret",
        period_id: grant.period.id,
        metric: "conversation",
        quantity: "1",
        occurred_at: 150,
      }),
    ).toThrow("SECRET_PAYLOAD");
    expect(
      (await billing.list(viewer, "workspace", "plan")).items,
    ).toHaveLength(1);
    expect(
      (await billing.list(viewer, "workspace", "entitlement")).items,
    ).toHaveLength(1);
    for (const kind of ["usage", "invoice", "adjustment"] as const)
      expect((await billing.list(viewer, "workspace", kind)).items).toEqual([]);
  });
  it("keeps verification distinct and billing admission opt-in", async () => {
    const publication: ChannelPublication = {
      tenant_id: "workspace",
      application_id: "synthetic-app",
      binding: {
        id: "synthetic-binding",
        name: "Synthetic web chat",
        channel: "web_chat",
        enabled: true,
        execution_mode: "production",
        version_id: "synthetic-version",
      },
      version: {
        id: "synthetic-version",
        draft_id: "synthetic-draft",
        version: 1,
        fingerprint: "synthetic",
        published_by: viewer.actor_id,
        published_at: 100,
        capabilities: "[]",
        canvas: { positions: {}, names: {} },
        definition: JSON.stringify({
          schema_version: "1.0",
          id: "synthetic",
          name: "Synthetic",
          entry: "done",
          default_locale: "en",
          messages: { done: "Synthetic end" },
          nodes: { done: { type: "end", message: "done" } },
        }),
      },
    };
    const record: ProductionRecord = {
      workspace_approval: {
        revision: 1,
        state: "approved",
        reference: "synthetic-external",
        approved_by: "operator",
        approved_at: now - 1,
        expires_at: 300,
        changed_by: "operator",
        changed_at: now - 1,
        reason: "Synthetic decision",
      },
      onboarding: {
        status: "approved",
        review_due_at: 300,
        revision: 1,
        profile: {
          name: "Synthetic",
          country: "CD",
          registration_number: "synthetic",
          business_address: "Synthetic",
          representative_name: "Synthetic",
          representative_email: "synthetic@example.test",
          service_description: "Synthetic",
        },
        documents: [
          {
            category: "registration",
            expires_at: 300,
            retention_until: 300,
            stored: true,
          },
        ],
      } as ProductionRecord["onboarding"],
      bound_admin: true,
      publications: [publication],
    };
    const repository: ProductionRepository = {
      transaction: async (_tenant, work) =>
        work(record, async (activation) => {
          record.activation = activation;
        }),
    };
    const legacy = new ProductionService(
      repository,
      () => now,
      { default: ["registration"] },
      revalidate,
    );
    const enforced = new ProductionService(
      repository,
      () => now,
      { default: ["registration"] },
      revalidate,
      (tenant) => billing.assertEntitled(tenant),
    );
    const admin = { ...viewer, role: "admin" as const };
    await expect(legacy.assertVerified(admin)).resolves.toBeUndefined();
    await expect(enforced.assertVerified(admin)).resolves.toBeUndefined();
    expect((await enforced.status(admin, "workspace")).blockers).toContain(
      "BILLING_ENTITLEMENT_REQUIRED",
    );
    await enforced.change(operator, "workspace", {
      revision: 0,
      state: "active",
      reason: "Synthetic approval",
      evidence_ref: "synthetic-case",
      expires_at: 250,
      grants: [
        {
          binding_id: publication.binding.id,
          version_id: publication.version.id,
        },
      ],
    });
    const work = vi.fn(async () => "local-runtime");
    await expect(
      enforced.executeApprovedPublication(publication, work),
    ).rejects.toMatchObject({ code: "BILLING_ENTITLEMENT_REQUIRED" });
    await setup();
    await expect(
      enforced.executeApprovedPublication(publication, work),
    ).resolves.toBe("local-runtime");
    now = 200;
    await expect(
      enforced.executeApprovedPublication(publication, work),
    ).rejects.toMatchObject({ code: "BILLING_PERIOD_INACTIVE" });
    await expect(
      enforced.executeApprovedPublication(
        publication,
        work,
        undefined,
        "admitted_conversation",
      ),
    ).resolves.toBe("local-runtime");
    now = 150;
    await billing.entitlement(operator, "workspace", {
      ...grant,
      id: "suspended",
      revision: 1,
      state: "suspended",
    });
    await expect(
      enforced.executeApprovedPublication(publication, work),
    ).rejects.toMatchObject({ code: "BILLING_SUSPENDED" });
    await expect(
      enforced.executeApprovedPublication(
        publication,
        work,
        undefined,
        "admitted_conversation",
      ),
    ).resolves.toBe("local-runtime");
    expect(work).toHaveBeenCalledTimes(3);
    await expect(
      enforced.executeApprovedPublication(
        publication,
        work,
        async () => {
          throw new ControlRejected(403, "FORBIDDEN");
        },
        "admitted_conversation",
      ),
    ).rejects.toThrow("FORBIDDEN");
    await expect(
      legacy.executeApprovedPublication(publication, work),
    ).resolves.toBe("local-runtime");
    record.workspace_approval!.state = "revoked";
    await expect(enforced.assertVerified(admin)).rejects.toMatchObject({
      code: "PRODUCTION_VERIFICATION_REQUIRED",
    });
    await expect(
      enforced.executeApprovedPublication(
        publication,
        work,
        undefined,
        "admitted_conversation",
      ),
    ).rejects.toThrow("PRODUCTION_NOT_ALLOWED");
    record.onboarding.status = "approved";
    publication.binding.enabled = false;
    await expect(
      enforced.executeApprovedPublication(
        publication,
        work,
        undefined,
        "admitted_conversation",
      ),
    ).rejects.toThrow("PRODUCTION_NOT_ALLOWED");
  });
  it("exposes bounded authenticated invoice-first APIs without tenant write authority", async () => {
    const app = createApp();
    await registerBilling(app, billing, (request) => {
      if (request.headers.authorization === "Bearer synthetic-operator")
        return operator;
      if (request.headers.authorization === "Bearer synthetic-viewer")
        return viewer;
      throw new ControlRejected(401, "AUTH_REQUIRED");
    });
    const root = "/control/api/billing/tenants/workspace";
    const request = (
      path = "",
      payload?: object,
      token = "synthetic-operator",
    ) =>
      app.inject({
        url: root + path,
        method: payload ? "POST" : "GET",
        headers: { authorization: "Bearer " + token },
        ...(payload ? { payload } : {}),
      });
    try {
      expect((await request("", undefined, "unknown")).statusCode).toBe(401);
      expect(
        (await request("/plans", plan, "synthetic-viewer")).statusCode,
      ).toBe(403);
      expect(
        (await request("/plans", { ...plan, subscription_minor: 0.1 }))
          .statusCode,
      ).toBe(422);
      expect(
        (await request("/plans", { ...plan, unexpected_price: "1" }))
          .statusCode,
      ).toBe(422);
      const unsafe = await request("/plans", {
        ...plan,
        id: "unsafe-api-plan",
        terms: "Bearer synthetic-pasted-token",
      });
      expect(unsafe.statusCode).toBe(422);
      expect(unsafe.json()).toEqual({ error: "SECRET_PAYLOAD" });
      expect((await request("/records/plan/unsafe-api-plan")).statusCode).toBe(
        404,
      );
      expect((await request("/plans", plan)).statusCode).toBe(200);
      expect((await request("/entitlements", grant)).statusCode).toBe(200);
      expect(
        (await request("", undefined, "synthetic-viewer")).json(),
      ).toMatchObject({ production_allowed: true });
      expect(
        (
          await request(
            "/records/plan?limit=101",
            undefined,
            "synthetic-viewer",
          )
        ).statusCode,
      ).toBe(422);
      expect(
        (await request("/records/invoice?limit=1&unknown=1")).statusCode,
      ).toBe(422);
      expect(
        (
          await app.inject({
            url: "/control/api/billing/tenants/other/records/plan/" + plan.id,
            headers: { authorization: "Bearer synthetic-viewer" },
          })
        ).statusCode,
      ).toBe(403);
      const invoice = {
        id: "api-invoice",
        period_id: grant.period.id,
        payer: "customer",
        include_subscription: true,
        usage_ids: [],
        reason: "Synthetic API invoice",
      };
      const result = await request("/invoices", invoice);
      expect(result.statusCode).toBe(200);
      expect(result.json()).toMatchObject({
        data: { total_minor: "9007199254740993", collection: "not_enabled" },
      });
      expect(
        (
          await request("/invoice-snapshots", {
            id: "api-snapshot",
            invoice_id: invoice.id,
            basis_id: "basis-v1",
          })
        ).json(),
      ).toEqual({ error: "BILLING_INVOICE_BASIS_REQUIRED" });
      expect(
        (
          await request("/invoice-bases", {
            ...invoiceBasisFixture(),
            tax: { status: "pending" },
          })
        ).statusCode,
      ).toBe(422);
      expect(
        (
          await request("/invoice-bases", {
            ...invoiceBasisFixture(),
            minor_unit_exponent: 2,
          })
        ).statusCode,
      ).toBe(422);
      expect(
        (await request("/invoice-bases", invoiceBasisFixture())).statusCode,
      ).toBe(200);
      const snapshot = (
        await request("/invoice-snapshots", {
          id: "api-snapshot",
          invoice_id: invoice.id,
          basis_id: "basis-v1",
        })
      ).json();
      expect(snapshot.data.tax_calculation).toBe("operator_assessed");
      expect(
        (
          await request(
            "/records/invoice_snapshot/api-snapshot",
            undefined,
            "synthetic-viewer",
          )
        ).json(),
      ).toEqual(snapshot);
      expect(
        (
          await request(
            "/records/invoice_basis?limit=1",
            undefined,
            "synthetic-viewer",
          )
        ).json().items,
      ).toHaveLength(1);
      expect(
        (
          await request(
            "/records/invoice_identity?limit=10",
            undefined,
            "synthetic-viewer",
          )
        ).json().items,
      ).toHaveLength(2);
      expect(
        (
          await app.inject({
            url: "/control/api/billing/tenants/other/records/invoice_snapshot/api-snapshot",
            headers: { authorization: "Bearer synthetic-viewer" },
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (await request("/invoices", { ...invoice, id: "api-duplicate" }))
          .statusCode,
      ).toBe(409);
      for (const endpoint of [
        "usage",
        "invoices",
        "adjustments",
        "entitlements",
        "invoice-bases",
        "invoice-snapshots",
      ]) {
        expect(
          (await request("/" + endpoint, {}, "synthetic-viewer")).statusCode,
        ).toBe(403);
      }
    } finally {
      await app.close();
    }
  });
});
