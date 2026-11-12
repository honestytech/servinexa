import { describe, expect, it } from "vitest";
import type {
  BillingRecord,
  CommercialActivationRequest,
  CommercialPlan,
  CommercialProfileChange,
  ControlIdentity,
  WorkspaceEntitlement,
} from "@servinexa/contracts";
import {
  BillingService,
  type BillingReader,
  type BillingRepository,
  type BillingTransaction,
} from "../../apps/api/src/application/billing.js";
import {
  CommercialOnboardingService,
  type CommercialOnboardingDependencies,
} from "../../apps/api/src/application/commercial-onboarding.js";
import {
  initialCommercialHead,
  type CommercialHead,
  type CommercialReader,
  type CommercialRecord,
  type CommercialRecordKind,
  type CommercialRepository,
  type CommercialTransaction,
} from "../../apps/api/src/application/commercial-repository.js";
import { createApp } from "../../apps/api/src/app.js";
import { registerCommercialOnboarding } from "../../apps/api/src/http/commercial-onboarding.js";
import { ControlRejected } from "../../apps/api/src/application/control-policy.js";
import { syntheticCommercialPolicy } from "./billing-invoice-fixture.js";
import { invoiceBasisFixture } from "./billing-invoice-fixture.js";
import { marketCatalogFixture } from "./commercial-market-fixture.js";
import { commercialPolicyConfiguration } from "../../apps/api/src/config/commercial-policy.js";

class MemoryCommercial implements CommercialRepository {
  records = new Map<string, CommercialRecord>();
  state = initialCommercialHead();
  locked = false;
  failCompletion = false;
  #queue: Promise<unknown> = Promise.resolve();
  #reader(records = this.records, state = this.state): CommercialReader {
    return {
      head: async () => structuredClone(state),
      get: async <T>(kind: CommercialRecordKind, id: string) =>
        structuredClone(
          records.get(`${kind}:${id}`) as CommercialRecord<T> | undefined,
        ) ?? null,
      list: async <T>(
        kind: CommercialRecordKind,
        offset: number,
        limit: number,
      ) =>
        structuredClone(
          [...records.entries()]
            .filter(([key]) => key.startsWith(kind + ":"))
            .reverse()
            .slice(offset, offset + limit)
            .map(([, record]) => record as CommercialRecord<T>),
        ),
    };
  }
  async read<T>(
    _tenant: string,
    work: (reader: CommercialReader) => Promise<T>,
  ) {
    return work(this.#reader());
  }
  transaction<T>(
    _tenant: string,
    work: (tx: CommercialTransaction) => Promise<T>,
  ): Promise<T> {
    const result = this.#queue.then(async () => {
      this.locked = true;
      const records = structuredClone(this.records);
      let head: CommercialHead = structuredClone(this.state);
      try {
        const value = await work({
          ...this.#reader(records, head),
          append: async (kind, record) => {
            if (kind === "completion" && this.failCompletion) {
              this.failCompletion = false;
              throw new Error(
                "Synthetic crash before commercial completion commit",
              );
            }
            if (records.has(`${kind}:${record.id}`))
              throw new Error("Duplicate commercial record");
            records.set(`${kind}:${record.id}`, structuredClone(record));
          },
          setHead: async (next) => {
            head = structuredClone(next);
          },
        });
        this.records = records;
        this.state = head;
        return value;
      } finally {
        this.locked = false;
      }
    });
    this.#queue = result.catch(() => {});
    return result;
  }
}
class MemoryFinance implements BillingRepository {
  records = new Map<string, BillingRecord>();
  #queue: Promise<unknown> = Promise.resolve();
  #reader(records = this.records): BillingReader {
    return {
      get: async <T>(kind: string, id: string) =>
        records.get(`${kind}:${id}`) as BillingRecord<T> | undefined,
      latestEntitlement: async () =>
        ([...records.values()]
          .filter((record) => record.kind === "entitlement")
          .at(-1)?.data as WorkspaceEntitlement | undefined) ?? null,
      list: async (kind, offset, limit) =>
        [...records.values()]
          .filter((record) => record.kind === kind)
          .reverse()
          .slice(offset, offset + limit),
    };
  }
  async read<T>(_tenant: string, work: (reader: BillingReader) => Promise<T>) {
    return work(this.#reader());
  }
  transaction<T>(
    _tenant: string,
    work: (tx: BillingTransaction) => Promise<T>,
  ): Promise<T> {
    const result = this.#queue.then(async () => {
      const records = structuredClone(this.records);
      const result = await work({
        ...this.#reader(records),
        append: async (record) => {
          if (records.has(`${record.kind}:${record.id}`))
            throw new Error("Duplicate finance record");
          records.set(`${record.kind}:${record.id}`, record);
        },
        claim: async () => {},
        adjustmentTotal: async () => "0",
        periodConsumption: async () => ({
          included_quantity: "0",
          overage_quantity: "0",
          overage_minor: "0",
        }),
      });
      this.records = records;
      return result;
    });
    this.#queue = result.catch(() => {});
    return result;
  }
}
const operator: ControlIdentity = {
  actor_id: "commercial-operator",
  role: "operator",
  tenant_id: null,
  development: false,
  production_allowed: false,
};
const admin: ControlIdentity = {
  ...operator,
  actor_id: "workspace-admin",
  role: "admin",
  tenant_id: "workspace",
};
const profile: CommercialProfileChange = {
  revision: 0,
  legal_name: "Synthetic workspace",
  billing_address: "Synthetic billing address",
  jurisdiction: "Synthetic agreed jurisdiction",
  currency: "EUR",
  minor_unit_exponent: 2,
  tax_treatment: "Synthetic treatment; not an actual tax assessment",
  payment_terms: "Synthetic negotiated invoice terms",
  runtime_placement: "managed_gcp",
  contract_refs: ["synthetic-contract-v1"],
  source_ref: "synthetic-private-source",
  private_business_note: "Private synthetic business metadata",
};
const plan: CommercialPlan = {
  id: "synthetic-plan-v1",
  version: "synthetic-v1",
  currency: "EUR",
  minor_unit_exponent: 2,
  subscription_minor: "9007199254740993",
  included_usage_quantity: "10",
  usage_unit_minor: "3",
  usage_metric: "conversation",
  unit_divisor: "1000",
  overage_spend_cap_minor: "0",
  subscription_owner: "customer",
  usage_owner: "customer",
  terms: "Synthetic offer terms; not an actual tariff",
  tax_terms: profile.tax_treatment,
};
function fixture() {
  const repository = new MemoryCommercial();
  const finance = new MemoryFinance();
  let checkLocks = false;
  const billing = new BillingService(
    finance,
    () => 150,
    async () => {
      if (checkLocks) expect(repository.locked).toBe(false);
    },
    (value) => value === "synthetic-opaque-credential",
  );
  let eligible = true;
  let financeFailure: "before" | "after" | null = null;
  const ports: CommercialOnboardingDependencies = {
    commercialPolicy: syntheticCommercialPolicy,
    repository,
    clock: () => 150,
    validateActor: async () => {
      if (checkLocks) expect(repository.locked).toBe(false);
    },
    isCredential: (value) => value === "synthetic-opaque-credential",
    assertWorkspaceEligible: async () => {
      if (checkLocks) expect(repository.locked).toBe(false);
      if (!eligible) throw new Error("PRODUCTION_VERIFICATION_REQUIRED");
    },
    billing: {
      plan: (...args) => billing.plan(...args),
      status: (...args) => billing.status(...args),
      entitlement: async (...args) => {
        if (financeFailure === "before") {
          financeFailure = null;
          throw new Error("Synthetic finance failure");
        }
        const record = await billing.entitlement(...args);
        if (financeFailure === "after") {
          financeFailure = null;
          throw new Error("Synthetic lost finance response");
        }
        return record;
      },
    },
  };
  const service = new CommercialOnboardingService(ports);
  const offer = { id: "offer-v1", revision: 1, profile_revision: 1, plan };
  const activation: CommercialActivationRequest = {
    id: "activation-v1",
    revision: 3,
    offer_id: offer.id,
    state: "active",
    starts_at: 100,
    ends_at: 200,
    reason: "Synthetic commercial activation",
  };
  const prepare = async () => {
    await service.configure(operator, "workspace", profile);
    await service.publishOffer(operator, "workspace", offer);
    await service.accept(admin, "workspace", {
      revision: 2,
      offer_id: offer.id,
    });
  };
  return {
    repository,
    finance,
    billing,
    service,
    ports,
    offer,
    activation,
    prepare,
    eligibility: (value: boolean) => {
      eligible = value;
    },
    checkLocks: () => {
      checkLocks = true;
    },
    failFinance: (value: typeof financeFailure) => {
      financeFailure = value;
    },
  };
}

describe("workspace commercial onboarding", () => {
  it("uses exact assigned market qualification in the onboarding constructor and rejects cross-market provider choices", async () => {
    const f = fixture();
    const basis = invoiceBasisFixture();
    basis.currency = profile.currency;
    basis.minor_unit_exponent = profile.minor_unit_exponent;
    basis.buyer.jurisdiction = profile.jurisdiction;
    basis.tax.treatment = profile.tax_treatment;
    basis.payment_terms = profile.payment_terms;
    const catalog = marketCatalogFixture(basis, {
      revision: 1, legal_name: profile.legal_name, billing_address: profile.billing_address,
      jurisdiction: profile.jurisdiction, currency: profile.currency,
      minor_unit_exponent: profile.minor_unit_exponent, tax_treatment: profile.tax_treatment,
      payment_terms: profile.payment_terms, runtime_placement: profile.runtime_placement,
      contract_refs: profile.contract_refs,
    });
    const policies = commercialPolicyConfiguration(catalog);
    f.ports.commercialPolicy = policies.commercialPolicy!;
    const service = new CommercialOnboardingService(f.ports);
    await service.configure(operator, "workspace", profile);
    const offer = await service.publishOffer(operator, "workspace", f.offer);
    expect(offer.eligibility_approval?.policy_version).toBe('["synthetic-market-v1","synthetic-commercial-v1"]');
    await service.accept(admin, "workspace", { revision: 2, offer_id: f.offer.id });
    const qualification = catalog.profiles[0]!.commercial!.qualifications[0]!;
    qualification.scope[0]!.provider = "different-provider";
    qualification.provider_asset_ownership = "customer";
    catalog.profiles[0]!.commercial!.markets[0]!.provider = "different-provider";
    f.ports.commercialPolicy = commercialPolicyConfiguration(catalog).commercialPolicy!;
    await expect(service.activate(operator, "workspace", f.activation)).rejects.toThrow("COMMERCIAL_MARKET_PROFILE_MISMATCH");
    expect((await f.billing.status(operator, "workspace")).entitlement).toBeNull();
    f.ports.commercialPolicy = policies.commercialPolicy!;
    expect((await service.activate(operator, "workspace", f.activation)).phase).toBe("completed");
  });
  it("fails closed before publishing or activating unqualified commercial terms without changing historical reads or suspension", async () => {
    const f = fixture();
    delete f.ports.commercialPolicy;
    await f.service.configure(operator, "workspace", profile);
    await expect(f.service.publishOffer(operator, "workspace", f.offer))
      .rejects.toThrow("COMMERCIAL_POLICY_UNCONFIGURED");
    expect(f.finance.records.size).toBe(0);
    f.ports.commercialPolicy = syntheticCommercialPolicy;
    const offer = await f.service.publishOffer(operator, "workspace", f.offer);
    expect(offer.eligibility_approval).toMatchObject({ qualification_ref: "synthetic-qualification" });
    await f.service.accept(admin, "workspace", { revision: 2, offer_id: f.offer.id });
    delete f.ports.commercialPolicy;
    await expect(f.service.activate(operator, "workspace", f.activation))
      .rejects.toThrow("COMMERCIAL_POLICY_UNCONFIGURED");
    expect(f.repository.state.pending_id).toBeNull();
    expect((await f.billing.status(operator, "workspace")).entitlement).toBeNull();
    expect((await f.service.offer(admin, "workspace", f.offer.id)).offer).toEqual(offer);
    expect(await f.service.publishOffer(operator, "workspace", f.offer)).toEqual(offer);
    f.ports.commercialPolicy = syntheticCommercialPolicy;
    await f.service.activate(operator, "workspace", f.activation);
    delete f.ports.commercialPolicy;
    const suspended = await f.service.activate(operator, "workspace", {
      ...f.activation, id: "policy-suspended", revision: 5, state: "suspended",
    });
    expect(suspended.phase).toBe("completed");
    expect((await f.billing.status(operator, "workspace")).blocker).toBe("BILLING_SUSPENDED");
  });
  it("rechecks qualification before a pending active operation grants any finance entitlement", async () => {
    const f = fixture();
    await f.prepare();
    f.failFinance("before");
    await expect(f.service.activate(operator, "workspace", f.activation)).rejects.toThrow("Synthetic finance failure");
    delete f.ports.commercialPolicy;
    await expect(f.service.reconcile(operator, "workspace", f.activation.id))
      .rejects.toThrow("COMMERCIAL_POLICY_UNCONFIGURED");
    expect((await f.billing.status(operator, "workspace")).entitlement).toBeNull();
    f.ports.commercialPolicy = syntheticCommercialPolicy;
    expect((await f.service.reconcile(operator, "workspace", f.activation.id)).phase).toBe("completed");
  });
  it("does not silently replace accepted market/data terms with a changed qualification", async () => {
    const f = fixture();
    await f.prepare();
    f.ports.commercialPolicy = {
      assertApproved: (...args) => ({
        ...syntheticCommercialPolicy.assertApproved(...args),
        qualification_ref: "synthetic-replacement-qualification",
      }),
    };
    await expect(f.service.activate(operator, "workspace", f.activation))
      .rejects.toThrow("COMMERCIAL_QUALIFICATION_CHANGED");
    expect((await f.billing.status(operator, "workspace")).entitlement).toBeNull();
    expect(f.repository.state.pending_id).toBeNull();
  });
  it("rejects new acceptance without current qualification and active periods outside the approved window", async () => {
    const f = fixture();
    await f.service.configure(operator, "workspace", profile);
    await f.service.publishOffer(operator, "workspace", f.offer);
    delete f.ports.commercialPolicy;
    await expect(f.service.accept(admin, "workspace", { revision: 2, offer_id: f.offer.id }))
      .rejects.toThrow("COMMERCIAL_POLICY_UNCONFIGURED");
    expect(f.repository.state.revision).toBe(2);
    f.ports.commercialPolicy = syntheticCommercialPolicy;
    await f.service.accept(admin, "workspace", { revision: 2, offer_id: f.offer.id });
    for (const bounds of [{ starts_at: 99 }, { ends_at: 1001 }]) {
      await expect(f.service.activate(operator, "workspace", { ...f.activation, ...bounds }))
        .rejects.toThrow("COMMERCIAL_QUALIFICATION_PERIOD_MISMATCH");
      expect(f.repository.state.pending_id).toBeNull();
    }
    expect((await f.billing.status(operator, "workspace")).entitlement).toBeNull();
  });
  it("rechecks qualification after asynchronous workspace verification before finance can grant access", async () => {
    const f = fixture();
    let now = 150;
    let verifications = 0;
    f.ports.clock = () => now;
    f.ports.commercialPolicy = {
      assertApproved: (...args) => {
        if (args[2] >= 200) throw new ControlRejected(409, "COMMERCIAL_POLICY_NOT_APPROVED");
        return { ...syntheticCommercialPolicy.assertApproved(...args), expires_at: 200 };
      },
    };
    f.ports.assertWorkspaceEligible = async () => {
      if (++verifications === 2) now = 200;
    };
    await f.prepare();
    await expect(f.service.activate(operator, "workspace", f.activation))
      .rejects.toThrow("COMMERCIAL_POLICY_NOT_APPROVED");
    expect(f.repository.state.pending_id).toBe(f.activation.id);
    expect((await f.billing.status(operator, "workspace")).entitlement).toBeNull();
  });
  it("serves authenticated bounded HTTP actions using server identity, never body-supplied tenant or role authority", async () => {
    const f = fixture();
    const app = createApp();
    await registerCommercialOnboarding(app, f.service, (request) => {
      if (request.headers.authorization === "Bearer synthetic-operator")
        return operator;
      if (request.headers.authorization === "Bearer synthetic-admin")
        return admin;
      throw new ControlRejected(401, "AUTH_REQUIRED");
    });
    const root = "/control/api/commercial/tenants/workspace";
    const request = (
      path = "",
      payload?: object,
      token = "synthetic-operator",
    ) =>
      app.inject({
        url: root + path,
        method: payload === undefined ? "GET" : "POST",
        headers: { authorization: `Bearer ${token}` },
        ...(payload === undefined ? {} : { payload }),
      });
    try {
      expect((await request("", undefined, "unknown")).statusCode).toBe(401);
      expect(
        (await request("/profile", profile, "synthetic-admin")).statusCode,
      ).toBe(403);
      expect((await request("?offset=-1")).statusCode).toBe(422);
      expect((await request("?limit=100000")).statusCode).toBe(422);
      expect(
        (await request("/profile", { ...profile, role: "operator" }))
          .statusCode,
      ).toBe(422);
      expect((await request("/profile", profile)).statusCode).toBe(200);
      expect((await request("/offers", f.offer)).statusCode).toBe(200);
      expect(
        (await request("/acceptances", { revision: 2, offer_id: f.offer.id }))
          .statusCode,
      ).toBe(403);
      expect(
        (
          await request(
            "/acceptances",
            { revision: 2, offer_id: f.offer.id, tenant_id: "other" },
            "synthetic-admin",
          )
        ).statusCode,
      ).toBe(422);
      expect(
        (
          await request(
            "/acceptances",
            { revision: 2, offer_id: f.offer.id },
            "synthetic-admin",
          )
        ).statusCode,
      ).toBe(200);
      expect(
        (await request("/activations", f.activation, "synthetic-admin"))
          .statusCode,
      ).toBe(403);
      const activated = await request("/activations", f.activation);
      expect(activated.statusCode).toBe(200);
      expect(activated.json().phase).toBe("completed");
      expect(
        (await request(`/activations/${f.activation.id}/reconcile`, {}))
          .statusCode,
      ).toBe(200);
      expect(
        (
          await request(`/activations/${f.activation.id}/reconcile`, {
            reason: "mutated",
          })
        ).statusCode,
      ).toBe(422);
      const status = await request("", undefined, "synthetic-admin");
      expect(status.statusCode).toBe(200);
      expect(status.body).not.toContain("Private synthetic");
      expect(status.body).not.toContain("synthetic-private-source");
    } finally {
      await app.close();
    }
  });
  it("does not nest validator, verification or finance pool usage inside a commercial transaction", async () => {
    const f = fixture();
    f.checkLocks();
    await f.prepare();
    await f.service.activate(operator, "workspace", f.activation);
  });
  it("keeps Sandbox document-free and fails closed for customer finance writes, cross-tenant access and untrusted roles", async () => {
    const { service, finance } = fixture();
    expect(await service.status(admin, "workspace")).toMatchObject({
      revision: 0,
      profile: null,
      offers: [],
      collection: "not_enabled",
    });
    expect(finance.records.size).toBe(0);
    for (const actor of [
      admin,
      { ...admin, role: "editor" as const },
      { ...operator, development: true },
    ]) {
      await expect(
        service.configure(actor, "workspace", profile),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    await expect(service.status(admin, "other")).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    for (const actor of [
      operator,
      { ...admin, role: "viewer" as const },
      { ...admin, role: "editor" as const },
      { ...admin, role: undefined } as unknown as ControlIdentity,
    ]) {
      await expect(
        service.accept(actor, "workspace", { revision: 0, offer_id: "offer" }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
  });
  it("uses CAS, immutable exact offers, once-only customer acceptance and private server-only metadata", async () => {
    const f = fixture();
    await f.prepare();
    const before = await f.service.status(admin, "workspace");
    expect(JSON.stringify(before)).not.toContain("Private synthetic");
    expect(JSON.stringify(before)).not.toContain("synthetic-private-source");
    expect(before.offers[0]?.offer.plan.subscription_minor).toBe(
      "9007199254740993",
    );
    expect(
      await f.service.publishOffer(operator, "workspace", f.offer),
    ).toEqual(before.offers[0]?.offer);
    await expect(
      f.service.publishOffer(operator, "workspace", {
        ...f.offer,
        plan: { ...plan, subscription_minor: "1" },
      }),
    ).rejects.toMatchObject({ code: "COMMERCIAL_OFFER_IMMUTABLE" });
    await expect(
      f.service.configure(operator, "workspace", profile),
    ).rejects.toMatchObject({ code: "COMMERCIAL_REVISION_CONFLICT" });
    await Promise.all(
      Array.from({ length: 5 }, () =>
        f.service.accept(admin, "workspace", {
          revision: 2,
          offer_id: f.offer.id,
        }),
      ),
    );
    expect((await f.service.status(admin, "workspace")).revision).toBe(3);
    await f.service.configure(operator, "workspace", {
      ...profile,
      revision: 3,
      payment_terms: "New negotiated terms",
    });
    expect(
      (await f.service.offer(admin, "workspace", f.offer.id)).offer.profile
        .payment_terms,
    ).toBe(profile.payment_terms);
    const audit = [...f.repository.records.entries()].filter(([key]) =>
      key.startsWith("audit:"),
    );
    expect(JSON.stringify(audit)).not.toContain("Private synthetic");
    expect(JSON.stringify(audit)).not.toContain("synthetic-private-source");
  });
  it("rejects secrets, signed contract URLs, malformed structures and mismatched configured currency/tax terms", async () => {
    const { service, offer } = fixture();
    for (const change of [
      { ...profile, payment_terms: "synthetic-opaque-credential" },
      { ...profile, private_business_note: "Bearer forbidden-private-content" },
      {
        ...profile,
        contract_refs: ["https://private.invalid/document?signature=secret"],
      },
      { ...profile, token: "hidden" },
      { ...profile, currency: "ZZZ" },
    ])
      await expect(
        service.configure(operator, "workspace", change),
      ).rejects.toBeDefined();
    await expect(
      service.configure(
        operator,
        "workspace",
        null as unknown as CommercialProfileChange,
      ),
    ).rejects.toMatchObject({ code: "INVALID_COMMERCIAL_INPUT" });
    await service.configure(operator, "workspace", profile);
    await expect(
      service.publishOffer(operator, "workspace", {
        ...offer,
        plan: { ...plan, currency: "GBP" },
      }),
    ).rejects.toMatchObject({ code: "INVALID_COMMERCIAL_INPUT" });
    await expect(
      service.publishOffer(operator, "workspace", {
        ...offer,
        plan: { ...plan, tax_terms: "Silent different treatment" },
      }),
    ).rejects.toMatchObject({ code: "INVALID_COMMERCIAL_INPUT" });
  });
  it("requires customer acceptance and current workspace verification, never creates either on behalf of the customer", async () => {
    const f = fixture();
    await f.service.configure(operator, "workspace", profile);
    await f.service.publishOffer(operator, "workspace", f.offer);
    await expect(
      f.service.activate(operator, "workspace", {
        ...f.activation,
        revision: 2,
      }),
    ).rejects.toMatchObject({ code: "COMMERCIAL_ACCEPTANCE_REQUIRED" });
    await f.service.accept(admin, "workspace", {
      revision: 2,
      offer_id: f.offer.id,
    });
    f.eligibility(false);
    await expect(
      f.service.activate(operator, "workspace", f.activation),
    ).rejects.toThrow("PRODUCTION_VERIFICATION_REQUIRED");
    expect(
      [...f.finance.records.values()].some(
        (record) => record.kind === "entitlement",
      ),
    ).toBe(false);
  });
  it("can leave only an unused immutable plan when configuration changes between independent plan and offer commits", async () => {
    const f = fixture();
    await f.service.configure(operator, "workspace", profile);
    let changeProfile = true;
    f.ports.billing = {
      ...f.ports.billing,
      plan: async (...args) => {
        const record = await f.billing.plan(...args);
        if (changeProfile) {
          changeProfile = false;
          await f.service.configure(operator, "workspace", {
            ...profile,
            revision: 1,
            payment_terms: "New explicit invoice terms",
          });
        }
        return record;
      },
    };
    await expect(
      f.service.publishOffer(operator, "workspace", f.offer),
    ).rejects.toMatchObject({ code: "COMMERCIAL_REVISION_CONFLICT" });
    expect(
      [...f.finance.records.values()].map((record) => record.kind),
    ).toEqual(["plan"]);
    expect((await f.service.status(admin, "workspace")).offers).toEqual([]);
    const published = await f.service.publishOffer(operator, "workspace", {
      ...f.offer,
      id: "refreshed-offer",
      revision: 2,
      profile_revision: 2,
    });
    expect(published.profile.payment_terms).toBe("New explicit invoice terms");
    expect(
      [...f.finance.records.values()].map((record) => record.kind),
    ).toEqual(["plan"]);
  });
  for (const failure of ["before", "after", "completion"] as const) {
    it(`reconciles an explicit ${failure} finance/completion crash without double periods or entitlements`, async () => {
      const f = fixture();
      await f.prepare();
      if (failure === "completion") f.repository.failCompletion = true;
      else f.failFinance(failure);
      await expect(
        f.service.activate(operator, "workspace", f.activation),
      ).rejects.toThrow("Synthetic");
      expect(
        (await f.service.status(admin, "workspace")).pending_activation?.phase,
      ).toBe("pending");
      const fresh = new CommercialOnboardingService(f.ports);
      const retries = await Promise.all(
        Array.from({ length: 5 }, () =>
          fresh.activate(operator, "workspace", f.activation),
        ),
      );
      expect(
        retries.every(
          (value) => JSON.stringify(value) === JSON.stringify(retries[0]),
        ),
      ).toBe(true);
      expect(retries[0]?.phase).toBe("completed");
      expect(
        [...f.finance.records.values()].filter(
          (record) => record.kind === "period",
        ),
      ).toHaveLength(1);
      expect(
        [...f.finance.records.values()].filter(
          (record) => record.kind === "entitlement",
        ),
      ).toHaveLength(1);
      expect(
        (await fresh.status(admin, "workspace")).pending_activation,
      ).toBeNull();
      await expect(
        fresh.activate(operator, "workspace", {
          ...f.activation,
          reason: "Different terms",
        }),
      ).rejects.toMatchObject({ code: "COMMERCIAL_ACTIVATION_IMMUTABLE" });
    });
  }
  it("serializes competing claims and reuses the billed period on suspension and resume", async () => {
    const f = fixture();
    await f.prepare();
    const results = await Promise.allSettled([
      f.service.activate(operator, "workspace", f.activation),
      f.service.activate(operator, "workspace", {
        ...f.activation,
        id: "competing",
      }),
    ]);
    expect(
      results.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    const current = (await f.service.status(admin, "workspace"))
      .current_activation!;
    let revision = (await f.service.status(admin, "workspace")).revision;
    const suspended = await f.service.activate(operator, "workspace", {
      ...f.activation,
      revision,
      id: "suspension",
      state: "suspended",
    });
    expect(suspended.period.id).toBe(current.period.id);
    f.eligibility(false);
    revision = (await f.service.status(admin, "workspace")).revision;
    await expect(
      f.service.activate(operator, "workspace", {
        ...f.activation,
        revision,
        id: "resume",
      }),
    ).rejects.toThrow("PRODUCTION_VERIFICATION_REQUIRED");
    f.eligibility(true);
    const resumed = await f.service.activate(operator, "workspace", {
      ...f.activation,
      revision,
      id: "resume",
    });
    expect(resumed.period.id).toBe(current.period.id);
    expect(
      [...f.finance.records.values()].filter(
        (record) => record.kind === "period",
      ),
    ).toHaveLength(1);
  });
  it("rejects known overlapping renewal periods before creating a durable pending claim", async () => {
    const f = fixture();
    await f.prepare();
    await f.service.activate(operator, "workspace", f.activation);
    const revision = (await f.service.status(admin, "workspace")).revision;
    await expect(
      f.service.activate(operator, "workspace", {
        ...f.activation,
        id: "overlapping-renewal",
        revision,
        starts_at: 150,
        ends_at: 250,
      }),
    ).rejects.toMatchObject({ code: "COMMERCIAL_PERIOD_CONFLICT" });
    expect(
      (await f.service.status(admin, "workspace")).pending_activation,
    ).toBeNull();
    expect(
      [...f.finance.records.values()].filter(
        (record) => record.kind === "period",
      ),
    ).toHaveLength(1);
  });
});
