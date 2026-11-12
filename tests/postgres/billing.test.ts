import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CommercialPlan, ControlIdentity } from "@servinexa/contracts";
import { BillingService } from "../../apps/api/src/application/billing.js";
import { PostgresBillingRepository } from "../../apps/api/src/infrastructure/billing-repository.js";
import {
  provisionBillingSchema,
  verifyBillingSchema,
} from "../../apps/api/src/bootstrap/billing-schema.js";
import { PostgresProductionRepository } from "../../apps/api/src/infrastructure/production-repository.js";
import { poolFor, prepare, fixtureUrl } from "./support.js";
import { invoiceBasisFixture, syntheticInvoicePolicy } from "../http/billing-invoice-fixture.js";
import { marketCatalogFixture } from "../http/commercial-market-fixture.js";
import { commercialPolicyConfiguration } from "../../apps/api/src/config/commercial-policy.js";

describe("persistent invoice-first billing on owned PostgreSQL", () => {
  let pool: ReturnType<typeof poolFor>, billing: BillingService;
  let schema: string;
  const operator: ControlIdentity = {
    actor_id: "synthetic-operator",
    role: "operator",
    tenant_id: null,
    development: false,
    production_allowed: false,
  };
  const viewer: ControlIdentity = {
    ...operator,
    actor_id: "synthetic-viewer",
    tenant_id: "default",
    role: "viewer",
  };
  const plan: CommercialPlan = {
    id: "fixture-v1",
    version: "1",
    currency: "CDF",
    minor_unit_exponent: 2,
    subscription_minor: "9007199254740993",
    usage_unit_minor: "11",
    usage_metric: "conversation",
    included_usage_quantity: "0",
    overage_enabled: true,
    overage_spend_cap_minor: "999999999999999999",
    overage_approval_ref: "synthetic-commercial-approval",
    subscription_owner: "customer",
    usage_owner: "customer",
    terms: "Explicit synthetic fixture terms; not a proposed commercial price.",
    tax_terms: "Explicit synthetic tax treatment.",
  };
  beforeAll(async () => {
    schema = await prepare();
    pool = poolFor(schema);
    await pool.query(
      readFileSync("apps/api/migrations/0001_control_plane.sql", "utf8"),
    );
    await pool.query(
      readFileSync("apps/api/migrations/0002_canonical_ussd.sql", "utf8"),
    );
    await pool.query(
      readFileSync(
        "apps/api/migrations/billing/0001_invoice_ledger.sql",
        "utf8",
      ),
    );
    await pool.query(
      readFileSync(
        "apps/api/migrations/billing/0002_period_indexes.sql",
        "utf8",
      ),
    );
    await pool.query(
      readFileSync(
        "apps/api/migrations/billing/0003_runtime_usage.sql",
        "utf8",
      ),
    );
    await pool.query(readFileSync("apps/api/migrations/billing/0004_invoice_snapshots.sql", "utf8"));
    await pool.query(
      readFileSync(
        "apps/api/migrations/production/0001_activation.sql",
        "utf8",
      ),
    );
    billing = new BillingService(
      new PostgresBillingRepository(pool),
      () => 150,
      async () => {},
      (value) => value === "synthetic-opaque-secret",
      false,
      syntheticInvoicePolicy,
    );
    await billing.plan(operator, "default", plan);
    await billing.entitlement(operator, "default", {
      id: "grant",
      revision: 0,
      period: { id: "period", plan_id: plan.id, starts_at: 100, ends_at: 200 },
      state: "active",
      reason: "Synthetic approval",
    });
  });
  afterAll(async () => {
    await pool?.end();
  });
  it("guards provisioning against the fixture identity instead of silently applying production DDL", async () => {
    await expect(provisionBillingSchema(pool)).rejects.toThrow(
      "Existing dedicated Servinexa database and role required",
    );
  });
  it("persists market-selected exact invoice approval and keeps historical retries independent of later assignment removal", async () => {
    const tenant = "synthetic-market-snapshot";
    await pool.query("INSERT INTO customers(id,name) VALUES($1,$2)", [tenant, "Synthetic market snapshot"]);
    const basis = invoiceBasisFixture("period");
    const document = marketCatalogFixture(basis, {
      revision: 1, legal_name: "Synthetic company", billing_address: "Owned address",
      jurisdiction: basis.buyer.jurisdiction, currency: basis.currency,
      minor_unit_exponent: basis.minor_unit_exponent, tax_treatment: basis.tax.treatment,
      payment_terms: basis.payment_terms, runtime_placement: "managed_gcp", contract_refs: [],
    });
    document.assignments[0]!.tenant_id = tenant;
    document.profiles[0]!.commercial = null;
    document.profiles[0]!.invoice!.assessments[0]!.tenant_id = tenant;
    document.profiles[0]!.invoice!.currencies[0] = { currency: "CDF", minor_unit_exponent: 2 };
    const policies = commercialPolicyConfiguration(document);
    const service = new BillingService(new PostgresBillingRepository(pool), () => 150, async () => {}, () => false, false, policies.invoicePolicy);
    await service.plan(operator, tenant, { ...plan, subscription_minor: "100" });
    await service.entitlement(operator, tenant, {
      id: "grant", revision: 0,
      period: { id: "period", plan_id: plan.id, starts_at: 100, ends_at: 200 },
      state: "active", reason: "Synthetic market approval",
    });
    const invoice = await service.invoice(operator, tenant, {
      id: "source", period_id: "period", payer: "customer", include_subscription: true,
      usage_ids: [], reason: "Synthetic draft",
    });
    await service.invoiceBasis(operator, tenant, basis);
    const request = { id: "snapshot", invoice_id: invoice.id, basis_id: basis.id };
    const snapshot = await service.invoiceSnapshot(operator, tenant, request);
    expect(snapshot.data).toMatchObject({
      currency: "JPY", total_minor: "2",
      policy_approval: { policy_version: '["synthetic-market-v1","synthetic-invoice-v1"]' },
    });
    document.assignments = [];
    const replacement = new BillingService(new PostgresBillingRepository(pool), () => 150, async () => {}, () => false,
      false, commercialPolicyConfiguration(document).invoicePolicy);
    expect(await replacement.invoiceSnapshot(operator, tenant, request)).toEqual(snapshot);
    await expect(replacement.invoiceSnapshot(operator, tenant, { ...request, id: "new-snapshot" }))
      .rejects.toThrow("COMMERCIAL_MARKET_ASSIGNMENT_REQUIRED");
    expect((await replacement.list(operator, tenant, "invoice_snapshot")).items).toHaveLength(1);
  });
  it("persists immutable assessed snapshots across reconstruction, later identity/FX versions and corrections", async () => {
    const tenant = "snapshot-fixture";
    await pool.query("INSERT INTO customers(id,name) VALUES($1,$2)", [tenant, "Synthetic snapshot workspace"]);
    await billing.plan(operator, tenant, { ...plan, subscription_minor: "100" });
    await billing.entitlement(operator, tenant, {
      id: "grant", revision: 0,
      period: { id: "period", plan_id: plan.id, starts_at: 100, ends_at: 200 },
      state: "active", reason: "Synthetic approval",
    });
    const invoice = await billing.invoice(operator, tenant, {
      id: "source", period_id: "period", payer: "customer", include_subscription: true,
      usage_ids: [], reason: "Synthetic draft",
    });
    const request = { id: "snapshot-v1", invoice_id: invoice.id, basis_id: "basis-v1" };
    await expect(billing.invoiceSnapshot(operator, tenant, request)).rejects.toThrow("BILLING_INVOICE_BASIS_REQUIRED");
    const basis = invoiceBasisFixture("period");
    await billing.invoiceBasis(operator, tenant, basis);
    const snapshots = await Promise.all(Array.from({ length: 5 }, () =>
      billing.invoiceSnapshot(operator, tenant, request)));
    expect(snapshots.every((snapshot) => JSON.stringify(snapshot) === JSON.stringify(snapshots[0]))).toBe(true);
    expect(snapshots[0]!.data).toMatchObject({ subtotal_minor: "2", tax_minor: "0", total_minor: "2", currency: "JPY" });
    const revised = invoiceBasisFixture("period");
    revised.id = "basis-v2";
    revised.buyer.legal_name = "Synthetic changed buyer";
    revised.buyer.version_ref = "synthetic-buyer-v2";
    revised.fx.numerator = "7";
    await billing.invoiceBasis(operator, tenant, revised);
    await expect(billing.invoiceBasis(operator, tenant, {
      ...revised, id: "conflicting-identity",
      buyer: { ...revised.buyer, legal_name: "Unversioned change" },
    })).rejects.toThrow("BILLING_IDENTITY_VERSION_CONFLICT");
    await billing.adjustment(operator, tenant, { id: "credit", invoice_id: invoice.id, amount_minor: "-50", reason: "Synthetic credit" });
    const fresh = new BillingService(new PostgresBillingRepository(pool), () => 150, async () => {}, () => false, false, syntheticInvoicePolicy);
    expect(await fresh.invoiceSnapshot(operator, tenant, request)).toEqual(snapshots[0]);
    const next = await fresh.invoiceSnapshot(operator, tenant, { ...request, id: "snapshot-v2", basis_id: revised.id });
    expect(next.data).toMatchObject({ adjustments_minor: "-50", subtotal_minor: "2" });
    expect(next.data.basis.data.buyer.legal_name).toBe("Synthetic changed buyer");
    await expect(pool.query("UPDATE servinexa_billing_records SET document=document WHERE customer_id=$1 AND kind IN ('invoice_identity','invoice_basis','invoice_snapshot')", [tenant]))
      .rejects.toThrow("immutable");
    await expect(fresh.get({ ...viewer, tenant_id: "default" }, tenant, "invoice_snapshot", request.id))
      .rejects.toThrow("FORBIDDEN");
    const missingTax = { ...basis, id: "unassessed", tax: undefined };
    expect(() => fresh.invoiceBasis(operator, tenant, missingTax as never)).toThrow();
    expect((await fresh.list(operator, tenant, "invoice_basis")).items).toHaveLength(2);
  });
  it("serializes concurrent usage retries and invoice claims and survives repository reconstruction", async () => {
    const usage = {
      id: "usage",
      period_id: "period",
      metric: "conversation" as const,
      quantity: "3",
      occurred_at: 140,
    };
    const retries = await Promise.all(
      Array.from({ length: 5 }, () =>
        billing.usage(operator, "default", usage),
      ),
    );
    expect(
      retries.every(
        (entry) => JSON.stringify(entry) === JSON.stringify(retries[0]),
      ),
    ).toBe(true);
    const request = {
      id: "invoice",
      period_id: "period",
      payer: "customer" as const,
      include_subscription: true,
      usage_ids: ["usage"],
      reason: "Synthetic invoice",
    };
    const invoices = await Promise.allSettled(
      ["invoice", "duplicate"].map((id) =>
        billing.invoice(operator, "default", { ...request, id }),
      ),
    );
    expect(
      invoices.filter((entry) => entry.status === "fulfilled"),
    ).toHaveLength(1);
    expect(
      invoices.filter((entry) => entry.status === "rejected"),
    ).toMatchObject([{ reason: { code: "BILLING_ALREADY_INVOICED" } }]);
    const winner = invoices.find((entry) => entry.status === "fulfilled")!;
    if (winner.status !== "fulfilled") throw new Error("Missing invoice");
    const fresh = new BillingService(
      new PostgresBillingRepository(pool),
      () => 150,
      async () => {},
      () => false,
    );
    expect(
      await fresh.invoice(operator, "default", {
        ...request,
        id: winner.value.id,
      }),
    ).toEqual(winner.value);
    expect(winner.value.data.total_minor).toBe("9007199254741026");
    const adjustment = {
      id: "adjustment",
      invoice_id: winner.value.id,
      amount_minor: "-26",
      reason: "Synthetic correction",
    };
    const adjustments = await Promise.all(
      Array.from({ length: 5 }, () =>
        fresh.adjustment(operator, "default", adjustment),
      ),
    );
    expect(
      adjustments.every(
        (entry) => JSON.stringify(entry) === JSON.stringify(adjustments[0]),
      ),
    ).toBe(true);
    expect(
      (
        await pool.query(
          "SELECT count(*)::text AS count FROM servinexa_billing_charges WHERE customer_id='default'",
        )
      ).rows[0].count,
    ).toBe("2");
    expect(
      (await fresh.list(viewer, "default", "adjustment")).items,
    ).toHaveLength(1);
    await expect(
      fresh.get(
        { ...viewer, tenant_id: "other" },
        "default",
        "invoice",
        winner.value.id,
      ),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      pool.query(
        "UPDATE servinexa_billing_records SET document=document WHERE kind='invoice'",
      ),
    ).rejects.toThrow("immutable");
    await expect(
      pool.query("DELETE FROM servinexa_billing_charges"),
    ).rejects.toThrow("immutable");
  });
  it("rolls back all new charge claims when any invoice source is already claimed", async () => {
    await billing.usage(operator, "default", {
      id: "unbilled",
      period_id: "period",
      metric: "conversation",
      quantity: "1",
      occurred_at: 140,
    });
    await expect(
      billing.invoice(operator, "default", {
        id: "partial",
        period_id: "period",
        payer: "customer",
        include_subscription: false,
        usage_ids: ["unbilled", "usage"],
        reason: "Synthetic collision",
      }),
    ).rejects.toMatchObject({ code: "BILLING_ALREADY_INVOICED" });
    expect(
      (
        await billing.invoice(operator, "default", {
          id: "recovered",
          period_id: "period",
          payer: "customer",
          include_subscription: false,
          usage_ids: ["unbilled"],
          reason: "Synthetic isolated invoice",
        })
      ).data.total_minor,
    ).toBe("11");
  });
  it("atomically consumes a period allowance across concurrent split invoices, replay and the exact spend-cap boundary", async () => {
    const tenant = "included-usage";
    await pool.query("INSERT INTO customers(id,name) VALUES($1,$2)", [
      tenant,
      "Synthetic included-usage workspace",
    ]);
    await billing.plan(operator, tenant, {
      ...plan,
      subscription_minor: "100",
      included_usage_quantity: "3",
      overage_spend_cap_minor: "11",
    });
    await billing.entitlement(operator, tenant, {
      id: "grant",
      revision: 0,
      period: { id: "period", plan_id: plan.id, starts_at: 100, ends_at: 200 },
      state: "active",
      reason: "Synthetic approval",
    });
    const request = (id: string, usage: string) => ({
      id,
      period_id: "period",
      payer: "customer" as const,
      include_subscription: false,
      usage_ids: [usage],
      reason: "Synthetic split invoice",
    });
    for (const id of ["a", "b", "c"])
      await billing.usage(operator, tenant, {
        id,
        period_id: "period",
        metric: "conversation",
        quantity: id === "c" ? "1" : "2",
        occurred_at: 140,
      });
    const invoices = await Promise.all(
      ["a", "b"].map((id) =>
        billing.invoice(operator, tenant, request(id, id)),
      ),
    );
    expect(invoices.map((entry) => entry.data.total_minor).sort()).toEqual([
      "0",
      "11",
    ]);
    expect(
      invoices.reduce(
        (sum, entry) => sum + BigInt(entry.data.usage.included_quantity),
        0n,
      ),
    ).toBe(3n);
    expect(
      invoices.every(
        (entry) =>
          entry.data.status === "draft" &&
          entry.data.legal_number === null &&
          entry.data.tax_calculation === "not_performed",
      ),
    ).toBe(true);
    const fresh = new BillingService(
      new PostgresBillingRepository(pool),
      () => 150,
      async () => {},
      () => false,
    );
    for (const invoice of invoices)
      expect(
        await fresh.invoice(operator, tenant, request(invoice.id, invoice.id)),
      ).toEqual(invoice);
    await expect(
      fresh.invoice(operator, tenant, request("duplicate", "a")),
    ).rejects.toMatchObject({ code: "BILLING_ALREADY_INVOICED" });
    await expect(
      fresh.invoice(operator, tenant, request("beyond-cap", "c")),
    ).rejects.toMatchObject({ code: "BILLING_SPEND_CAP_EXCEEDED" });
    const paid = invoices.find((entry) => entry.data.total_minor === "11")!;
    await fresh.adjustment(operator, tenant, {
      id: "credit",
      invoice_id: paid.id,
      amount_minor: "-11",
      reason: "Synthetic credit",
    });
    await expect(
      fresh.invoice(
        operator,
        tenant,
        request("credit-does-not-reset-cap", "c"),
      ),
    ).rejects.toMatchObject({ code: "BILLING_SPEND_CAP_EXCEEDED" });
    await expect(
      fresh.adjustment(operator, tenant, {
        id: "debit",
        invoice_id: paid.id,
        amount_minor: "1",
        reason: "Synthetic debit",
      }),
    ).rejects.toMatchObject({ code: "BILLING_SPEND_CAP_EXCEEDED" });
    const claims = await pool.query(
      "SELECT source FROM servinexa_billing_charges WHERE customer_id=$1 ORDER BY source",
      [tenant],
    );
    expect(claims.rows.map((row) => row.source)).toEqual([
      "usage:a",
      "usage:b",
    ]);
  });
  it("keeps overage disabled unless explicitly approved and rolls back denied allowance claims", async () => {
    const tenant = "no-overage";
    await pool.query("INSERT INTO customers(id,name) VALUES($1,$2)", [
      tenant,
      "Synthetic no-overage workspace",
    ]);
    const commercial = {
      ...plan,
      included_usage_quantity: "1",
      overage_spend_cap_minor: "11",
    };
    delete commercial.overage_enabled;
    await billing.plan(operator, tenant, commercial);
    await billing.entitlement(operator, tenant, {
      id: "grant",
      revision: 0,
      period: { id: "period", plan_id: plan.id, starts_at: 100, ends_at: 200 },
      state: "active",
      reason: "Synthetic approval",
    });
    for (const id of ["a", "b"])
      await billing.usage(operator, tenant, {
        id,
        period_id: "period",
        metric: "conversation",
        quantity: "1",
        occurred_at: 140,
      });
    const request = {
      id: "denied",
      period_id: "period",
      payer: "customer" as const,
      include_subscription: false,
      usage_ids: ["a", "b"],
      reason: "Synthetic unapproved overage",
    };
    await expect(
      billing.invoice(operator, tenant, request),
    ).rejects.toMatchObject({ code: "BILLING_OVERAGE_NOT_APPROVED" });
    const accepted = await billing.invoice(operator, tenant, {
      ...request,
      id: "accepted",
      usage_ids: ["a"],
    });
    expect(accepted.data).toMatchObject({
      total_minor: "0",
      usage: { included_quantity: "1", overage_minor: "0" },
    });
    await expect(
      billing.invoice(operator, tenant, {
        ...request,
        id: "still-denied",
        usage_ids: ["b"],
      }),
    ).rejects.toMatchObject({ code: "BILLING_OVERAGE_NOT_APPROVED" });
    expect(
      (await billing.list(operator, tenant, "invoice")).items,
    ).toHaveLength(1);
  });
  it("preserves fractional-rate rounding across persistent split invoices, replay and capped non-USD billing", async () => {
    const split = "fractional-split",
      single = "fractional-single";
    const commercial: CommercialPlan = {
      ...plan,
      currency: "JPY",
      minor_unit_exponent: 0,
      subscription_minor: "0",
      usage_unit_minor: "5",
      unit_divisor: "1000",
      overage_spend_cap_minor: "1",
    };
    const request = (id: string, usage: string) => ({
      id,
      period_id: "period",
      payer: "customer" as const,
      include_subscription: false,
      usage_ids: [usage],
      reason: "Synthetic fractional invoice",
    });
    for (const tenant of [split, single]) {
      await pool.query("INSERT INTO customers(id,name) VALUES($1,$2)", [
        tenant,
        "Synthetic fractional workspace",
      ]);
      await billing.plan(operator, tenant, commercial);
      await billing.entitlement(operator, tenant, {
        id: "grant",
        revision: 0,
        period: {
          id: "period",
          plan_id: plan.id,
          starts_at: 100,
          ends_at: 200,
        },
        state: "active",
        reason: "Synthetic approval",
      });
    }
    for (const id of ["a", "b", "c"])
      await billing.usage(operator, split, {
        id,
        period_id: "period",
        metric: "conversation",
        quantity: "100",
        occurred_at: 140,
      });
    const first = await billing.invoice(operator, split, request("first", "a"));
    const fresh = new BillingService(
      new PostgresBillingRepository(pool),
      () => 150,
      async () => {},
      () => false,
    );
    const second = await fresh.invoice(operator, split, request("second", "b"));
    expect(first.data).toMatchObject({
      total_minor: "1",
      rounding_policy: "period_half_up",
      plan: { currency: "JPY", minor_unit_exponent: 0, unit_divisor: "1000" },
    });
    expect(second.data.total_minor).toBe("0");
    expect(await fresh.invoice(operator, split, request("first", "a"))).toEqual(
      first,
    );
    await expect(
      fresh.invoice(operator, split, request("beyond-cap", "c")),
    ).rejects.toThrow("BILLING_SPEND_CAP_EXCEEDED");
    await billing.usage(operator, single, {
      id: "batch",
      period_id: "period",
      metric: "conversation",
      quantity: "200",
      occurred_at: 140,
    });
    expect(
      (await billing.invoice(operator, single, request("single", "batch"))).data
        .total_minor,
    ).toBe(
      (
        BigInt(first.data.total_minor) + BigInt(second.data.total_minor)
      ).toString(),
    );
    const consumption = await new PostgresBillingRepository(pool).transaction(
      split,
      (tx) => tx.periodConsumption("period"),
    );
    expect(consumption).toEqual({
      included_quantity: "0",
      overage_quantity: "200",
      overage_minor: "1",
    });
  });
  it("does not persist credentials or private keys in tenant-visible billing records", async () => {
    for (const terms of [
      "synthetic-opaque-secret",
      "Pasted Bearer synthetic-token in contract text",
      "-----BEGIN RSA PRIVATE KEY-----\nsynthetic\n-----END RSA PRIVATE KEY-----",
    ]) {
      expect(() =>
        billing.plan(operator, "default", { ...plan, id: "unsafe", terms }),
      ).toThrow("SECRET_PAYLOAD");
    }
    const row = (
      await pool.query(
        "SELECT count(*)::text AS count FROM servinexa_billing_records WHERE id='unsafe'",
      )
    ).rows[0];
    expect(row.count).toBe("0");
  });
  it("allows tenant visibility and admission while an independent finance writer owns the tenant lock", async () => {
    const writer = await pool.connect();
    try {
      await writer.query("BEGIN");
      await writer.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1,770618))",
        ["default"],
      );
      const [status, page, record] = await Promise.all([
        billing.status(viewer, "default"),
        billing.list(viewer, "default", "plan"),
        billing.get(viewer, "default", "plan", plan.id),
        billing.assertEntitled("default"),
      ]);
      expect(status.production_allowed).toBe(true);
      expect(page.items).toHaveLength(1);
      expect(record.id).toBe(plan.id);
    } finally {
      await writer.query("ROLLBACK");
      writer.release();
    }
  });
  it("reuses a two-connection publication scope for queued concurrent admissions without a third checkout", async () => {
    await pool.query(
      "INSERT INTO customer_onboarding(customer_id,profile,status,revision,updated_at) VALUES('default','{}','draft',1,100)",
    );
    const small = new Pool({
      connectionString: fixtureUrl(),
      ssl: false,
      options: "-csearch_path=" + schema,
      max: 2,
      connectionTimeoutMillis: 1000,
    });
    const outer = await small.connect();
    try {
      await outer.query("BEGIN");
      const publication = new PostgresProductionRepository(
        small,
        () => 150,
        () => "synthetic",
      );
      const service = new BillingService(
        new PostgresBillingRepository(small),
        () => 150,
        async () => {},
        () => false,
      );
      await Promise.all(
        Array.from({ length: 6 }, () =>
          publication.transaction("default", async (record) => {
            expect(record.billing).toBeDefined();
            await service.assertEntitled("default", record.billing);
            expect(small.totalCount).toBe(2);
          }),
        ),
      );
    } finally {
      await outer.query("ROLLBACK");
      outer.release();
      await small.end();
    }
  });
  it("revalidates finance writes on the held client with a one-connection pool", async () => {
    const small = new Pool({
      connectionString: fixtureUrl(),
      ssl: false,
      options: "-csearch_path=" + schema,
      max: 1,
      connectionTimeoutMillis: 1000,
    });
    const scoped = vi.fn(
      async (_actor: ControlIdentity, client: import("pg").PoolClient) => {
        await client.query("SELECT 1");
      },
    );
    const fallback = vi.fn(async () => {
      throw new Error("Unexpected nested identity checkout");
    });
    try {
      const service = new BillingService(
        new PostgresBillingRepository(small, scoped),
        () => 150,
        fallback,
        () => false,
      );
      await service.plan(operator, "default", {
        ...plan,
        id: "single-client-plan",
      });
      expect(scoped).toHaveBeenCalledOnce();
      expect(fallback).not.toHaveBeenCalled();
      expect(small.totalCount).toBe(1);
    } finally {
      await small.end();
    }
  });
  it("permits concurrent workspace guards while keeping verification changes fenced", async () => {
    const repository = new PostgresProductionRepository(
      pool,
      () => 150,
      () => "synthetic",
    );
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let entered = 0;
    const guards = Promise.all(
      Array.from({ length: 2 }, () =>
        repository.guard("default", async () => {
          entered++;
          await gate;
        }),
      ),
    );
    const writer = await pool.connect();
    try {
      await vi.waitFor(() => expect(entered).toBe(2), {
        timeout: 1000,
        interval: 10,
      });
      await writer.query("BEGIN");
      await writer.query("SET LOCAL lock_timeout='50ms'");
      await expect(
        writer.query(
          "UPDATE customer_onboarding SET updated_at=updated_at WHERE customer_id='default'",
        ),
      ).rejects.toMatchObject({ code: "55P03" });
    } finally {
      await writer.query("ROLLBACK");
      writer.release();
      release();
      await guards;
    }
    await expect(
      pool.query(
        "UPDATE customer_onboarding SET updated_at=updated_at WHERE customer_id='default'",
      ),
    ).resolves.toMatchObject({ rowCount: 1 });
  });
  it("requires the separately hashed additive migration and preserves immutable base metadata", async () => {
    const digest = (file: string) =>
      createHash("sha256")
        .update(readFileSync("apps/api/migrations/billing/" + file, "utf8"))
        .digest("hex");
    const base = digest("0001_invoice_ledger.sql");
    await pool.query(
      "CREATE TABLE servinexa_billing_metadata(singleton boolean PRIMARY KEY CHECK(singleton),digest text NOT NULL)",
    );
    await pool.query("INSERT INTO servinexa_billing_metadata VALUES(true,$1)", [
      base,
    ]);
    await pool.query(
      "CREATE TABLE servinexa_billing_migrations(version text PRIMARY KEY,digest text NOT NULL)",
    );
    await pool.query(`CREATE TRIGGER billing_fixture_base_immutable BEFORE UPDATE OR DELETE ON servinexa_billing_metadata
      FOR EACH ROW EXECUTE FUNCTION studio_immutable_record()`);
    await pool.query(`CREATE TRIGGER billing_fixture_updates_immutable BEFORE UPDATE OR DELETE ON servinexa_billing_migrations
      FOR EACH ROW EXECUTE FUNCTION studio_immutable_record()`);
    await expect(verifyBillingSchema(pool)).rejects.toThrow(
      "Explicit billing additive migration provisioning required",
    );
    await pool.query(
      "INSERT INTO servinexa_billing_migrations VALUES('0002_period_indexes',$1)",
      [digest("0002_period_indexes.sql")],
    );
    await expect(verifyBillingSchema(pool)).rejects.toThrow(
      "Explicit billing additive migration provisioning required",
    );
    await pool.query(
      "INSERT INTO servinexa_billing_migrations VALUES('0003_runtime_usage',$1)",
      [digest("0003_runtime_usage.sql")],
    );
    await expect(verifyBillingSchema(pool)).rejects.toThrow(
      "Explicit billing additive migration provisioning required",
    );
    await pool.query(
      "INSERT INTO servinexa_billing_migrations VALUES('0004_invoice_snapshots',$1)",
      [digest("0004_invoice_snapshots.sql")],
    );
    await expect(verifyBillingSchema(pool)).resolves.toBeUndefined();
    expect(
      (await pool.query("SELECT digest FROM servinexa_billing_metadata"))
        .rows[0].digest,
    ).toBe(base);
    await expect(
      pool.query("UPDATE servinexa_billing_migrations SET digest='changed'"),
    ).rejects.toThrow("immutable");
    const indexes = (
      await pool.query(
        "SELECT indexname FROM pg_indexes WHERE schemaname=$1 AND indexname IN ('servinexa_billing_invoice_period','servinexa_billing_adjustment_invoice')",
        [schema],
      )
    ).rows;
    expect(indexes).toHaveLength(2);
  });
});
