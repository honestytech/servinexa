import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CommercialPlan, ControlIdentity } from "@servinexa/contracts";
import { BillingService } from "../../apps/api/src/application/billing.js";
import { PostgresBillingRepository } from "../../apps/api/src/infrastructure/billing-repository.js";
import {
  provisionBillingSchema,
  verifyBillingSchema,
} from "../../apps/api/src/bootstrap/billing-schema.js";
import { PostgresProductionRepository } from "../../apps/api/src/infrastructure/production-repository.js";
import { poolFor, prepare, fixtureUrl } from "./support.js";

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
        "apps/api/migrations/production/0001_activation.sql",
        "utf8",
      ),
    );
    billing = new BillingService(
      new PostgresBillingRepository(pool),
      () => 150,
      async () => {},
      (value) => value === "synthetic-opaque-secret",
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
          "SELECT count(*)::text AS count FROM servinexa_billing_charges",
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
      "Explicit billing index migration provisioning required",
    );
    await pool.query(
      "INSERT INTO servinexa_billing_migrations VALUES('0002_period_indexes',$1)",
      [digest("0002_period_indexes.sql")],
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
