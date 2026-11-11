import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type {
  CommercialActivationRequest,
  CommercialOfferRequest,
  CommercialProfileChange,
  ControlIdentity,
} from "@servinexa/contracts";
import { BillingService } from "../../apps/api/src/application/billing.js";
import {
  CommercialOnboardingService,
  type CommercialOnboardingDependencies,
} from "../../apps/api/src/application/commercial-onboarding.js";
import { PostgresBillingRepository } from "../../apps/api/src/infrastructure/billing-repository.js";
import { PostgresCommercialOnboardingRepository } from "../../apps/api/src/infrastructure/commercial-onboarding-repository.js";
import { provisionCommercialOnboardingSchema } from "../../apps/api/src/infrastructure/commercial-onboarding-schema.js";
import { fixtureUrl, prepare } from "./support.js";
import { provisionCommercialBrowser } from "../control/commercial-browser-fixture.js";
import { verifyCommercialOnboardingSchema } from "../../apps/api/src/infrastructure/commercial-onboarding-schema.js";
import { verifyBillingSchema } from "../../apps/api/src/bootstrap/billing-schema.js";
import { syntheticCommercialPolicy } from "../http/billing-invoice-fixture.js";

describe("owned PostgreSQL commercial onboarding", () => {
  let pool: Pool, service: CommercialOnboardingService, billing: BillingService;
  let ports: CommercialOnboardingDependencies,
    tenant: string,
    admin: ControlIdentity;
  let profile: CommercialProfileChange,
    offer: CommercialOfferRequest,
    activation: CommercialActivationRequest;
  const operator: ControlIdentity = {
    actor_id: "synthetic-commercial-operator",
    tenant_id: null,
    role: "operator",
    development: false,
    production_allowed: false,
  };
  beforeAll(async () => {
    const schema = await prepare();
    // One connection proves the workflow releases commercial transactions before
    // validators, verification callbacks and independently committed finance work.
    pool = new Pool({
      connectionString: fixtureUrl(),
      ssl: false,
      options: "-csearch_path=" + schema,
      application_name: "servinexa_commercial_owned_fixture",
      max: 1,
      connectionTimeoutMillis: 2500,
    });
    for (const migration of [
      "0001_control_plane.sql",
      "0002_canonical_ussd.sql",
    ])
      await pool.query(
        readFileSync(`apps/api/migrations/${migration}`, "utf8"),
      );
    await provisionCommercialBrowser(pool);
    await verifyBillingSchema(pool);
    await verifyCommercialOnboardingSchema(pool);
  });
  afterAll(async () => {
    await pool?.end();
  });
  beforeEach(async () => {
    tenant = `commercial-${randomUUID()}`;
    await pool.query("INSERT INTO customers(id,name) VALUES($1,$2)", [
      tenant,
      "Synthetic commercial workspace",
    ]);
    admin = {
      ...operator,
      actor_id: "synthetic-customer-admin",
      role: "admin",
      tenant_id: tenant,
    };
    const validate = async () => {
      await pool.query("SELECT 1");
    };
    billing = new BillingService(
      new PostgresBillingRepository(pool, async (_actor, client) => {
        await client.query("SELECT 1");
      }),
      () => 150,
      validate,
      () => false,
    );
    ports = {
      commercialPolicy: syntheticCommercialPolicy,
      repository: new PostgresCommercialOnboardingRepository(pool),
      billing,
      clock: () => 150,
      validateActor: validate,
      isCredential: (value) => value === "synthetic-private-credential",
      assertWorkspaceEligible: async () => {
        await pool.query("SELECT 1");
      },
    };
    service = new CommercialOnboardingService(ports);
    profile = {
      revision: 0,
      legal_name: "Synthetic company",
      billing_address: "Synthetic address",
      jurisdiction: "Synthetic configurable jurisdiction",
      currency: "JPY",
      minor_unit_exponent: 0,
      tax_treatment:
        "Synthetic explicitly agreed treatment, not a tax calculation",
      payment_terms: "Synthetic agreed invoice terms",
      runtime_placement: "hybrid",
      contract_refs: ["synthetic-agreement-v1"],
      source_ref: "synthetic-private-source",
      private_business_note: "Server-only synthetic business metadata",
    };
    offer = {
      id: "synthetic-offer-v1",
      revision: 1,
      profile_revision: 1,
      plan: {
        id: "synthetic-plan-v1",
        version: "synthetic-v1",
        currency: profile.currency,
        minor_unit_exponent: profile.minor_unit_exponent,
        subscription_minor: "9007199254740993",
        usage_unit_minor: "1",
        unit_divisor: "1000",
        usage_metric: "conversation",
        included_usage_quantity: "100",
        overage_spend_cap_minor: "0",
        subscription_owner: "customer",
        usage_owner: "sponsor",
        sponsor_ref: "synthetic-sponsor",
        terms: "Synthetic negotiated fixture terms, not an actual tariff",
        tax_terms: profile.tax_treatment,
        provider_fee_policy: "customer_direct",
      },
    };
    activation = {
      id: "synthetic-activation-v1",
      revision: 3,
      offer_id: offer.id,
      state: "active",
      starts_at: 100,
      ends_at: 200,
      reason: "Synthetic commercial approval",
    };
  });
  async function accepted() {
    await service.configure(operator, tenant, profile);
    await service.publishOffer(operator, tenant, offer);
    await service.accept(admin, tenant, { revision: 2, offer_id: offer.id });
  }
  it("refuses production provisioning on the fixture identity", async () => {
    await expect(provisionCommercialOnboardingSchema(pool)).rejects.toThrow(
      "Existing dedicated Servinexa database and role required",
    );
  });
  it("serializes profile CAS and immutable accepted versions, retaining private metadata only on the server", async () => {
    const configured = await Promise.allSettled(
      Array.from({ length: 5 }, () =>
        service.configure(operator, tenant, profile),
      ),
    );
    expect(
      configured.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    await Promise.all(
      Array.from({ length: 5 }, () =>
        service.publishOffer(operator, tenant, offer),
      ),
    );
    await Promise.all(
      Array.from({ length: 5 }, () =>
        service.accept(admin, tenant, { revision: 2, offer_id: offer.id }),
      ),
    );
    const fresh = new CommercialOnboardingService({
      ...ports,
      repository: new PostgresCommercialOnboardingRepository(pool),
    });
    const status = await fresh.status(admin, tenant);
    expect(status.revision).toBe(3);
    expect(status.offers).toHaveLength(1);
    expect(status.offers[0]?.offer.plan.subscription_minor).toBe(
      "9007199254740993",
    );
    expect(JSON.stringify(status)).not.toContain("Server-only");
    expect(JSON.stringify(status)).not.toContain("synthetic-private-source");
    const privateRecord = await pool.query(
      "SELECT document FROM servinexa_commercial_records WHERE customer_id=$1 AND kind='profile'",
      [tenant],
    );
    expect(privateRecord.rows[0].document).toContain("Server-only");
    const audit = await pool.query(
      "SELECT document FROM servinexa_commercial_records WHERE customer_id=$1 AND kind='audit'",
      [tenant],
    );
    expect(JSON.stringify(audit.rows)).not.toContain("Server-only");
    await expect(
      pool.query(
        "UPDATE servinexa_commercial_records SET document='{}' WHERE customer_id=$1 AND kind='offer'",
        [tenant],
      ),
    ).rejects.toThrow("Commercial history is immutable");
    await expect(
      fresh.publishOffer(operator, tenant, {
        ...offer,
        plan: { ...offer.plan, terms: "Silent repricing" },
      }),
    ).rejects.toMatchObject({ code: "COMMERCIAL_OFFER_IMMUTABLE" });
    await expect(
      fresh.status({ ...admin, tenant_id: "other" }, tenant),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      fresh.configure(admin, tenant, { ...profile, revision: 3 }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  it("reconciles an independently committed finance operation after a lost response and bills a subscription only once", async () => {
    await accepted();
    let lost = true;
    const interrupted = new CommercialOnboardingService({
      ...ports,
      billing: {
        plan: (...args) => billing.plan(...args),
        status: (...args) => billing.status(...args),
        entitlement: async (...args) => {
          const record = await billing.entitlement(...args);
          if (lost) {
            lost = false;
            throw new Error("Synthetic crash after finance commit");
          }
          return record;
        },
      },
    });
    await expect(
      interrupted.activate(operator, tenant, activation),
    ).rejects.toThrow("Synthetic crash");
    const pending = await service.status(admin, tenant);
    expect(pending.pending_activation?.phase).toBe("pending");
    expect(pending.current_activation).toBeNull();
    // Finance has committed even though commercial completion has not. This is
    // deliberately not an atomic transaction spanning both repositories.
    expect((await billing.status(admin, tenant)).entitlement?.state).toBe(
      "active",
    );
    const fresh = new CommercialOnboardingService({
      ...ports,
      repository: new PostgresCommercialOnboardingRepository(pool),
    });
    const retries = await Promise.all(
      Array.from({ length: 5 }, () =>
        fresh.activate(operator, tenant, activation),
      ),
    );
    expect(
      retries.every(
        (value) => JSON.stringify(value) === JSON.stringify(retries[0]),
      ),
    ).toBe(true);
    expect((await fresh.status(admin, tenant)).pending_activation).toBeNull();
    const counts = await pool.query(
      "SELECT kind,count(*)::int AS count FROM servinexa_billing_records WHERE customer_id=$1 GROUP BY kind",
      [tenant],
    );
    expect(counts.rows.find((row) => row.kind === "entitlement")?.count).toBe(
      1,
    );
    expect(counts.rows.find((row) => row.kind === "period")?.count).toBe(1);
    const invoice = await billing.invoice(operator, tenant, {
      id: "synthetic-invoice",
      period_id: retries[0]!.period.id,
      payer: "customer",
      include_subscription: true,
      usage_ids: [],
      reason: "Synthetic draft only",
    });
    expect(invoice.data).toMatchObject({
      total_minor: "9007199254740993",
      status: "draft",
      legal_number: null,
      collection: "not_enabled",
      tax_calculation: "not_performed",
    });
    await expect(
      billing.invoice(operator, tenant, {
        id: "duplicate-subscription",
        period_id: retries[0]!.period.id,
        payer: "customer",
        include_subscription: true,
        usage_ids: [],
        reason: "Synthetic duplicate attempt",
      }),
    ).rejects.toMatchObject({ code: "BILLING_ALREADY_INVOICED" });
  });
  it("keeps a failed pre-finance claim pending, blocks a competing claim and rechecks workspace eligibility on recovery", async () => {
    await accepted();
    const interrupted = new CommercialOnboardingService({
      ...ports,
      billing: {
        plan: (...args) => billing.plan(...args),
        status: (...args) => billing.status(...args),
        entitlement: async () => {
          throw new Error("Synthetic failure before finance commit");
        },
      },
    });
    await expect(
      interrupted.activate(operator, tenant, activation),
    ).rejects.toThrow("Synthetic failure");
    await expect(
      service.activate(operator, tenant, {
        ...activation,
        id: "competing-claim",
        revision: 4,
      }),
    ).rejects.toMatchObject({ code: "COMMERCIAL_ACTIVATION_PENDING" });
    const revoked = new CommercialOnboardingService({
      ...ports,
      assertWorkspaceEligible: async () => {
        throw new Error("PRODUCTION_VERIFICATION_REQUIRED");
      },
    });
    await expect(
      revoked.reconcile(operator, tenant, activation.id),
    ).rejects.toThrow("PRODUCTION_VERIFICATION_REQUIRED");
    expect((await billing.status(admin, tenant)).entitlement).toBeNull();
    expect(
      (await service.reconcile(operator, tenant, activation.id)).phase,
    ).toBe("completed");
  });
});
