import { describe, expect, it, vi } from "vitest";
import Fastify from "fastify";
import { canonicalJson, type ControlIdentity } from "@servinexa/contracts";
import type {
  ProductionGrantDecision,
  ProductionGlobalStandingRule,
  ProductionMarketScope,
  ProductionStandingRule,
  ProductionWorkspaceSuspension,
  ScopedProductionGrant,
  ScopedProductionTarget,
} from "@servinexa/contracts";
import {
  ScopedProductionGrantService,
  ProductionGrantEligibilityUnavailable,
  type ProductionGrantContext,
  type ScopedGrantTransaction,
  type ScopedProductionGrantRepository,
} from "../application/scoped-production-grants.js";
import { ControlRejected } from "../application/control-policy.js";
import { registerScopedProductionGrants } from "./scoped-production-grants.js";

const target: ScopedProductionTarget = {
  tenant_id: "tenant",
  application_id: "app",
  binding_id: "binding",
  publication_id: "publication",
};
const developer: ControlIdentity = {
  actor_id: "developer",
  tenant_id: "tenant",
  role: "admin",
  development: false,
  production_allowed: false,
};
const operator: ControlIdentity = {
  ...developer,
  actor_id: "real-operator",
  role: "operator",
  tenant_id: null,
};
class MemoryRepository implements ScopedProductionGrantRepository {
  grants = new Map<string, ScopedProductionGrant>();
  rules = new Map<string, ProductionStandingRule>();
  globalRules = new Map<string, ProductionGlobalStandingRule>();
  suspensions = new Map<string, ProductionWorkspaceSuspension>();
  suspensionEvents: ProductionWorkspaceSuspension[] = [];
  suspensionProjections = new Map<string, string>();
  bindingProjections = new Map<string, string>();
  requests = new Map<
    string,
    { digest: string; decision: ProductionGrantDecision }
  >();
  tail: Promise<unknown> = Promise.resolve();
  locked = false;
  globalTransaction<T>(
    _profileId: string,
    _market: ProductionMarketScope,
    work: (transaction: ScopedGrantTransaction) => Promise<T>,
  ): Promise<T> {
    return this.transaction("", work);
  }
  guard<T>(
    tenant: string,
    work: (transaction: ScopedGrantTransaction) => Promise<T>,
  ): Promise<T> {
    return this.transaction(tenant, work);
  }
  transaction<T>(
    tenant: string,
    work: (transaction: ScopedGrantTransaction) => Promise<T>,
  ): Promise<T> {
    const task = this.tail.then(async () => {
      const before = structuredClone({
        grants: this.grants,
        rules: this.rules,
        globalRules: this.globalRules,
        suspensions: this.suspensions,
        suspensionEvents: this.suspensionEvents,
        suspensionProjections: this.suspensionProjections,
        bindingProjections: this.bindingProjections,
        requests: this.requests,
      });
      this.locked = true;
      const tx: ScopedGrantTransaction = {
        authority: this,
        globalRule: async (profileId, market) =>
          this.globalRules.get(canonicalJson({ profileId, market })) ?? null,
        saveGlobalRule: async (rule, revision) => {
          const key = canonicalJson({
            profileId: rule.market_profile_id,
            market: rule.market,
          });
          if ((this.globalRules.get(key)?.revision ?? 0) !== revision)
            throw new ControlRejected(409, "GLOBAL_STANDING_RULE_CONFLICT");
          this.globalRules.set(key, structuredClone(rule));
        },
        suspension: async (tenant) => this.suspensions.get(tenant) ?? null,
        saveSuspension: async (suspension, revision) => {
          if (
            (this.suspensions.get(suspension.tenant_id)?.revision ?? 0) !==
            revision
          )
            throw new ControlRejected(409, "WORKSPACE_SUSPENSION_CONFLICT");
          this.suspensions.set(
            suspension.tenant_id,
            structuredClone(suspension),
          );
          this.suspensionEvents.push(structuredClone(suspension));
        },
        grant: async (target) => this.grants.get(canonicalJson(target)) ?? null,
        saveGrant: async (grant, revision) => {
          const key = canonicalJson({
            tenant_id: grant.tenant_id,
            application_id: grant.application_id,
            binding_id: grant.binding_id,
            publication_id: grant.publication_id,
          });
          if ((this.grants.get(key)?.revision ?? 0) !== revision)
            throw new ControlRejected(409, "PRODUCTION_GRANT_CONFLICT");
          this.grants.set(key, structuredClone(grant));
        },
        rule: async (tenant, market) =>
          this.rules.get(canonicalJson({ tenant, market })) ?? null,
        saveRule: async (rule, revision) => {
          const key = canonicalJson({
            tenant: rule.tenant_id,
            market: rule.market,
          });
          if ((this.rules.get(key)?.revision ?? 0) !== revision)
            throw new ControlRejected(409, "PRODUCTION_GRANT_CONFLICT");
          this.rules.set(key, structuredClone(rule));
        },
        request: async (tenant, id) =>
          this.requests.get(`${tenant}/${id}`) ?? null,
        appendDecision: async (digest, decision) => {
          this.requests.set(`${tenant}/${decision.request_id}`, {
            digest,
            decision: structuredClone(decision),
          });
        },
        list: async (tenant, application, limit, cursor) =>
          [...this.grants.values()]
            .filter(
              (row) =>
                row.tenant_id === tenant &&
                row.application_id === application &&
                (!cursor ||
                  row.binding_id > cursor.binding_id ||
                  (row.binding_id === cursor.binding_id &&
                    row.publication_id > cursor.publication_id)),
            )
            .sort(
              (a, b) =>
                a.binding_id.localeCompare(b.binding_id) ||
                a.publication_id.localeCompare(b.publication_id),
            )
            .slice(0, limit),
      };
      try {
        return await work(tx);
      } catch (error) {
        this.grants = before.grants;
        this.rules = before.rules;
        this.globalRules = before.globalRules;
        this.suspensions = before.suspensions;
        this.suspensionEvents = before.suspensionEvents;
        this.suspensionProjections = before.suspensionProjections;
        this.bindingProjections = before.bindingProjections;
        this.requests = before.requests;
        throw error;
      } finally {
        this.locked = false;
      }
    });
    this.tail = task.catch(() => undefined);
    return task;
  }
}
function fixture(isCredential: (value: string) => boolean = () => false) {
  let now = 1000;
  const repository = new MemoryRepository();
  let operatorValid = true,
    actorValid = true,
    contextAvailable = true,
    commitFails = false,
    suspensionCommitFails = false;
  const context: ProductionGrantContext = {
    target,
    fingerprint: "immutable-fingerprint",
    market_profile_id: "approved-market",
    market: {
      country: "CD",
      sector: "generic",
      channel: "web_chat",
      provider: "none",
      runtime_placement: "managed_gcp",
      processing_region: "europe-west1",
    },
    production: true,
    workspace_verified: true,
    verification_revision: 1,
    verification_digest: "verification-1",
    eligibility_digest: "market-provider-sector-1",
    verification_expires_at: 10000,
    tenant_suspended: false,
    application_active: true,
    publication_current: true,
    provider_eligible: true,
    market_eligible: true,
    capability_free: true,
    low_risk: true,
  };
  const authority = {
    commitWorkspaceSuspension: async (
      suspension: ProductionWorkspaceSuspension,
      transaction: ScopedGrantTransaction,
    ) => {
      expect(transaction.authority).toBe(repository);
      expect(repository.locked).toBe(true);
      expect(repository.suspensions.get(suspension.tenant_id)).toEqual(
        suspension,
      );
      repository.suspensionProjections.set(
        suspension.tenant_id,
        suspension.state,
      );
      if (suspensionCommitFails)
        throw new Error("Synthetic suspension projection failure");
    },
    commitGrant: async (grant: ScopedProductionGrant) => {
      expect(repository.locked).toBe(true);
      repository.bindingProjections.set(canonicalJson(target), grant.state);
      if (commitFails) throw new Error("Synthetic projection failure");
    },
    validateGlobalOperator: async (actor: ControlIdentity) => {
      if (!operatorValid || !actorValid || actor.actor_id !== "real-operator")
        throw new ControlRejected(403, "OPERATOR_INVALID");
    },
    validateMarketProfile: async (profileId: string) => {
      if (profileId !== "approved-market")
        throw new ControlRejected(409, "MARKET_PROFILE_UNAPPROVED");
    },
    validateActor: async () => {
      if (!actorValid) throw new ControlRejected(403, "ACTOR_INVALID");
    },
    validateOperator: async (actor: ControlIdentity) => {
      if (!operatorValid || actor.actor_id !== "real-operator")
        throw new ControlRejected(403, "OPERATOR_INVALID");
    },
    validateWorkspace: async () => {
      expect(repository.locked).toBe(true);
    },
    context: async () => {
      expect(repository.locked).toBe(true);
      if (!contextAvailable)
        throw new ControlRejected(404, "PUBLICATION_NOT_FOUND");
      return structuredClone(context);
    },
  };
  const service = new ScopedProductionGrantService(
    repository,
    authority,
    () => now,
    { enabled: true, schema_qualified: true },
    isCredential,
  );
  const rule = (expected_revision = 0) =>
    service.setGlobalRule(operator, context.market_profile_id, context.market, {
      expected_revision,
      state: "approved",
      expires_at: 9000,
      max_grant_seconds: 5000,
      reason: "Approved exact market",
    });
  const input = (request_id = "request", expected_revision = 0) => ({
    request_id,
    expected_revision,
    expires_at: 4000,
    reason: "Explicit activation",
  });
  const admission = (scope = target) =>
    service.guard(scope, async (result) => {
      expect(repository.locked).toBe(true);
      return result;
    });
  return {
    service,
    repository,
    context,
    rule,
    input,
    admission,
    authority,
    time: (value: number) => {
      now = value;
    },
    operatorValid: (value: boolean) => {
      operatorValid = value;
    },
    actorValid: (value: boolean) => {
      actorValid = value;
    },
    contextAvailable: (value: boolean) => {
      contextAvailable = value;
    },
    commitFails: (value: boolean) => {
      commitFails = value;
    },
    suspensionCommitFails: (value: boolean) => {
      suspensionCommitFails = value;
    },
  };
}
it("reports channel expiry independently of still-valid workspace verification", async () => {
  const f = fixture();
  await f.rule();
  f.context.channel_eligibility_expires_at = 3000;
  const result = await f.service.change(developer, target, f.input(), "request");
  expect(result.outcome).toBe("denied");
  expect(result.blockers).toContain("PRODUCTION_ELIGIBILITY_WINDOW_EXCEEDED");
  expect(result.blockers).not.toContain("WORKSPACE_APPROVAL_REQUIRED");
  expect(result.blockers).not.toContain("WORKSPACE_APPROVAL_EXPIRES");
});

it("authenticates channel selection inspection before loading any other tenant's choices", async () => {
  const f = fixture();
  const selections = vi.fn(async () => [{channel: "ussd", binding_id: "current-binding",
    publication_id: "current-publication", service_key: "779"}]);
  Object.assign(f.authority, {menuSelections: selections});
  expect((await f.service.menuSelections({...developer, role: "viewer"}, "tenant", "app")).items)
    .toHaveLength(1);
  await expect(f.service.menuSelections({...developer, tenant_id: "another"}, "tenant", "app"))
    .rejects.toMatchObject({code: "FORBIDDEN"});
  expect(selections).toHaveBeenCalledOnce();
});

const reasonMutations = [
  "request",
  "approve",
  "revoke",
  "global-rule",
  "workspace-rule",
  "suspension",
] as const;
function mutateReason(
  f: ReturnType<typeof fixture>,
  mutation: (typeof reasonMutations)[number],
  reason: string,
) {
  const rule = {
    expected_revision: 0,
    state: "approved" as const,
    expires_at: 9000,
    max_grant_seconds: 5000,
    reason,
  };
  if (mutation === "global-rule")
    return f.service.setGlobalRule(
      operator,
      f.context.market_profile_id,
      f.context.market,
      rule,
    );
  if (mutation === "workspace-rule")
    return f.service.setRule(operator, "tenant", f.context.market, rule);
  if (mutation === "suspension")
    return f.service.setWorkspaceSuspension(operator, "tenant", {
      expected_revision: 0,
      state: "suspended",
      reason,
    });
  return f.service.change(
    mutation === "request" ? developer : operator,
    target,
    {
      ...f.input(
        "reason-request",
        [...f.repository.grants.values()][0]?.revision ?? 0,
      ),
      reason,
    },
    mutation,
  );
}
describe("scoped Production grants", () => {
  it("keeps independent owner grants admitted when compatible rules are added, while enforcing their restrictions", async () => {
    const f = fixture();
    f.context.customer_owned = true;
    await f.service.change(developer, target, f.input());
    await f.rule();
    expect(await f.admission()).toBe("allowed");
    await f.service.change(developer, target, f.input("owner-under-rule", 1));
    await f.rule(1);
    expect(await f.admission()).toBe("allowed");
    const key = canonicalJson({profileId: f.context.market_profile_id, market: f.context.market});
    const current = f.repository.globalRules.get(key)!;
    f.repository.globalRules.set(key, {...current, state: "revoked"});
    expect(await f.admission()).toBe("denied");
    f.repository.globalRules.set(key, {...current, max_grant_seconds: 1});
    expect(await f.admission()).toBe("denied");
  });
  it.each(["whatsapp", "ussd"])("lets the verified %s owner activate successive menu versions without an operator rule", async channel => {
    const f = fixture();
    f.context.market.channel = channel;
    f.context.customer_owned = true;
    f.context.capability_free = false;
    f.context.low_risk = false;
    f.operatorValid(false);
    const first = await f.service.change(developer, target, f.input("owner-first"));
    expect(first).toMatchObject({ outcome: "active", blockers: [], grant: { authorization: "channel_owner" } });
    expect(await f.admission()).toBe("allowed");
    const next = { ...target, binding_id: "binding-next", publication_id: "publication-next" };
    f.context.target = next;
    f.context.fingerprint = "next-immutable-menu";
    const second = await f.service.change(developer, next, f.input("owner-next"));
    expect(second.outcome).toBe("active");
    expect(await f.admission(next)).toBe("allowed");
    expect(f.repository.grants.size).toBe(2);
  });
  it("withdraws owner admission when ownership or approved operation eligibility changes", async () => {
    const f = fixture();
    f.context.customer_owned = true;
    await f.service.change(developer, target, f.input());
    f.context.customer_owned = false;
    expect(await f.admission()).toBe("denied");
    f.context.customer_owned = true;
    f.context.eligibility_digest = "provider-or-operation-authority-changed";
    expect(await f.admission()).toBe("denied");
  });
  it.each(["workspace_verified", "provider_eligible", "market_eligible", "application_active", "publication_current"] as const)(
    "keeps %s enforced for a verified channel owner", async key => {
      const f = fixture();
      f.context.customer_owned = true;
      f.context[key] = false;
      expect((await f.service.change(developer, target, f.input())).outcome).toBe("denied");
    },
  );
  it("does not let channel ownership override an explicit platform restriction or revocation", async () => {
    const f = fixture();
    f.context.customer_owned = true;
    await f.service.setGlobalRule(operator, f.context.market_profile_id, f.context.market, {
      expected_revision: 0, state: "revoked", expires_at: 9000, max_grant_seconds: 5000, reason: "Platform restriction",
    });
    expect((await f.service.change(developer, target, f.input("restricted"))).blockers).toContain("STANDING_RULE_REQUIRED");
    await f.service.change(operator, target, f.input("operator", 1), "approve");
    await f.service.change(operator, target, f.input("revoke", 2), "revoke");
    expect((await f.service.change(developer, target, f.input("owner-retry", 3))).blockers).toContain("OPERATOR_REVOKED");
  });
  it("keeps channel revocation enforced for standing-rule requests without route ownership proof", async () => {
    const f = fixture();
    f.context.customer_owned = false;
    f.context.channel_restricted = true;
    await f.service.setGlobalRule(operator, f.context.market_profile_id, f.context.market, {
      expected_revision: 0, state: "approved", expires_at: 9000, max_grant_seconds: 5000, reason: "Compatible rule",
    });
    expect((await f.service.change(developer, target, f.input("restricted-before-webhook"))).blockers)
      .toContain("OPERATOR_REVOKED");
  });
  it.each([
    { ...developer, role: "editor" as const },
    { ...developer, tenant_id: "another-tenant" },
    { ...developer, development: true },
  ])("does not grant verified-channel authority to an unauthorized actor", async actor => {
    const f = fixture();
    f.context.customer_owned = true;
    await expect(f.service.change(actor, target, f.input())).rejects.toMatchObject({ status: 403 });
    expect(f.repository.grants.size).toBe(0);
  });
  it.each(reasonMutations)(
    "rejects unsafe %s reasons before writing records, decisions or projections",
    async (mutation) => {
      const f = fixture((value) => value === "fixture-credential");
      for (const reason of [
        "fixture-credential",
        "  fixture-credential  ",
        "bEaReR synthetic",
        "-----BEGIN PRIVATE KEY-----\nsynthetic\n-----END PRIVATE KEY-----",
        "\ud800",
      ])
        await expect(mutateReason(f, mutation, reason)).rejects.toMatchObject({
          status: 422,
        });
      expect([
        ...f.repository.grants,
        ...f.repository.requests,
        ...f.repository.globalRules,
        ...f.repository.rules,
        ...f.repository.suspensions,
        ...f.repository.suspensionEvents,
        ...f.repository.bindingProjections,
        ...f.repository.suspensionProjections,
      ]).toEqual([]);
    },
  );
  it.each(reasonMutations)(
    "authorizes %s before invoking credential recognition",
    async (mutation) => {
      const predicate = vi.fn(() => true);
      const f = fixture(predicate);
      f.actorValid(false);
      await expect(
        mutateReason(f, mutation, "fixture-credential"),
      ).rejects.toMatchObject({ status: 403 });
      expect(predicate).not.toHaveBeenCalled();
    },
  );
  it.each([
    "Reviewed evidence; production access approved.",
    "Vérification terminée — accès à la Production approuvé.",
  ])("preserves ordinary authored reasons: %s", async (reason) => {
    for (const mutation of reasonMutations) {
      const f = fixture((value) => value === "fixture-credential");
      if (mutation === "revoke")
        await f.service.change(operator, target, f.input("seed"), "approve");
      await mutateReason(f, mutation, reason);
      const records = [
        ...f.repository.grants.values(),
        ...f.repository.globalRules.values(),
        ...f.repository.rules.values(),
        ...f.repository.suspensions.values(),
      ];
      expect(records).toHaveLength(1);
      expect(records[0]?.reason).toBe(reason);
    }
  });
  it("only falls back when absent; requests are explicit, idempotent and CAS-scoped", async () => {
    const f = fixture();
    expect(await f.admission()).toBe("absent");
    await f.rule();
    expect(await f.admission()).toBe("absent");
    const decision = await f.service.change(developer, target, f.input());
    expect(f.repository.rules.size).toBe(0);
    expect(decision.outcome).toBe("active");
    expect(await f.admission()).toBe("allowed");
    expect(await f.service.change(developer, target, f.input())).toEqual(
      decision,
    );
    expect(f.repository.requests.size).toBe(1);
    await expect(
      f.service.change(developer, target, {
        ...f.input(),
        reason: "different",
      }),
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      f.service.change(developer, target, f.input("stale")),
    ).rejects.toMatchObject({ status: 409 });
    expect(await f.admission({ ...target, publication_id: "other" })).toBe(
      "absent",
    );
    f.time(5000);
    expect(await f.admission()).toBe("denied");
    expect(await f.service.change(developer, target, f.input())).toEqual(
      decision,
    );
  });
  it("persists denied tombstones instead of falling back and never invents Operators", async () => {
    const f = fixture();
    expect((await f.service.change(developer, target, f.input())).outcome).toBe(
      "denied",
    );
    expect(await f.admission()).toBe("denied");
    await expect(f.rule()).resolves.toMatchObject({
      approved_by: "real-operator",
    });
    await expect(
      f.service.globalStandingRule(
        operator,
        f.context.market_profile_id,
        f.context.market,
      ),
    ).resolves.toMatchObject({ revision: 1 });
    await expect(
      f.service.globalStandingRule(
        developer,
        f.context.market_profile_id,
        f.context.market,
      ),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      f.service.change(
        { ...operator, actor_id: "fabricated" },
        target,
        f.input("fake", 1),
        "approve",
      ),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      f.service.change(developer, target, f.input("fake", 1), "approve"),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      f.service.change(operator, target, f.input("wrong-operation", 1)),
    ).rejects.toMatchObject({ status: 403 });
    f.operatorValid(false);
    await expect(f.rule(1)).rejects.toMatchObject({ status: 403 });
    expect(f.repository.globalRules.values().next().value?.revision).toBe(1);
  });
  it.each([
    "workspace_verified",
    "provider_eligible",
    "market_eligible",
    "application_active",
    "publication_current",
    "production",
  ] as const)(
    "standing rules and Operator exceptions cannot bypass %s",
    async (field) => {
      const f = fixture();
      await f.rule();
      f.context[field] = false;
      expect(
        (await f.service.change(developer, target, f.input())).outcome,
      ).toBe("denied");
      expect(
        (
          await f.service.change(
            operator,
            target,
            f.input("exception", 1),
            "approve",
          )
        ).outcome,
      ).toBe("denied");
      expect(await f.admission()).toBe("denied");
    },
  );
  it("requires genuine exact-publication approval for nontrivial actions and binds the proof", async () => {
    const f = fixture();
    await f.rule();
    f.context.capability_free = false;
    expect(
      (await f.service.change(developer, target, f.input())).blockers,
    ).toContain("EXACT_OPERATOR_APPROVAL_REQUIRED");
    const exact = await f.service.change(
      operator,
      target,
      f.input("exception", 1),
      "approve",
    );
    expect(exact.grant.authorization).toBe("operator");
    expect(exact.grant.eligibility_digest).toBe(f.context.eligibility_digest);
    expect(await f.admission()).toBe("allowed");
    f.context.eligibility_digest = "provider-assets-or-market-policy-changed";
    expect(await f.admission()).toBe("denied");
  });
  it.each([
    "verification_digest",
    "eligibility_digest",
    "fingerprint",
  ] as const)(
    "invalidates an otherwise active exact grant on changed %s",
    async (field) => {
      const f = fixture();
      await f.rule();
      await f.service.change(developer, target, f.input());
      f.context[field] = "changed";
      expect(await f.admission()).toBe("denied");
    },
  );
  it("invalidates grants on rule revision/expiry and tenant suspension independently", async () => {
    const f = fixture();
    await f.rule();
    await f.service.change(developer, target, f.input());
    await f.rule(1);
    expect(await f.admission()).toBe("denied");
    await f.service.change(developer, target, f.input("renew", 1));
    f.context.tenant_suspended = true;
    expect(await f.admission()).toBe("denied");
    f.context.tenant_suspended = false;
    expect(await f.admission()).toBe("allowed");
    const storedRule = f.repository.globalRules.values().next().value!;
    storedRule.expires_at = 1100;
    f.time(1200);
    expect(await f.admission()).toBe("denied");
  });
  it("serializes the complete absent/legacy callback against concurrent scoped activation", async () => {
    const f = fixture();
    await f.rule();
    let release!: () => void, entered!: () => void;
    const enteredPromise = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const holding = new Promise<void>((resolve) => {
      release = resolve;
    });
    const admitted = f.service.guard(target, async (result) => {
      expect(result).toBe("absent");
      entered();
      await holding;
      expect(f.repository.locked).toBe(true);
      expect(f.repository.grants.size).toBe(0);
    });
    await enteredPromise;
    const activate = f.service.change(developer, target, f.input());
    await Promise.resolve();
    expect(f.repository.grants.size).toBe(0);
    release();
    await admitted;
    await activate;
    expect(await f.admission()).toBe("allowed");
    f.contextAvailable(false);
    await expect(
      f.service.change(operator, target, f.input("revoke-again", 1), "revoke"),
    ).resolves.toMatchObject({ outcome: "revoked" });
  });
  it("revokes historical grants from stored proof when publication/profile/provider no longer resolves", async () => {
    const f = fixture();
    await f.rule();
    const original = (await f.service.change(developer, target, f.input()))
      .grant;
    f.context.target = { ...target, publication_id: "new-current-publication" };
    f.context.market_profile_id = "removed-profile";
    f.context.fingerprint = "new-current-binding";
    f.contextAvailable(false);
    await expect(
      f.service.change(
        operator,
        { ...target, publication_id: "never-granted" },
        f.input("absent"),
        "revoke",
      ),
    ).rejects.toMatchObject({
      status: 404,
      code: "PRODUCTION_GRANT_NOT_FOUND",
    });
    const revoked = await f.service.change(
      operator,
      target,
      f.input("historical-revoke", 1),
      "revoke",
    );
    expect(revoked.grant).toMatchObject({
      state: "revoked",
      revision: 2,
      fingerprint: original.fingerprint,
      eligibility_digest: original.eligibility_digest,
      market_profile_id: original.market_profile_id,
      verification_digest: original.verification_digest,
      global_rule_revision: original.global_rule_revision,
    });
    expect(
      await f.service.change(
        operator,
        target,
        f.input("historical-revoke", 1),
        "revoke",
      ),
    ).toEqual(revoked);
    expect(f.repository.requests.size).toBe(2);
    await expect(
      f.service.change(
        operator,
        target,
        f.input("stale-historical", 1),
        "revoke",
      ),
    ).rejects.toMatchObject({ status: 409 });
  });
  it("keeps Operator revocation sticky across customer requests and failed Operator approval", async () => {
    const f = fixture();
    await f.rule();
    await f.service.change(developer, target, f.input());
    await f.service.change(operator, target, f.input("revoke", 1), "revoke");
    // Historical revoked rows may predate the explicit sticky marker.
    delete [...f.repository.grants.values()][0]!.operator_revoked;
    f.contextAvailable(false);
    const denied = await f.service.change(
      developer,
      target,
      f.input("customer-retry", 2),
    );
    expect(denied).toMatchObject({
      outcome: "denied",
      blockers: ["OPERATOR_REVOKED"],
      grant: { operator_revoked: true },
    });
    expect(
      await f.service.change(developer, target, f.input("customer-retry", 2)),
    ).toEqual(denied);
    expect(
      (
        await f.service.change(
          developer,
          target,
          f.input("another-customer-retry", 3),
        )
      ).blockers,
    ).toEqual(["OPERATOR_REVOKED"]);
    f.contextAvailable(true);
    f.context.provider_eligible = false;
    expect(
      (
        await f.service.change(
          operator,
          target,
          f.input("failed-approval", 4),
          "approve",
        )
      ).grant,
    ).toMatchObject({ state: "denied", operator_revoked: true });
    f.context.provider_eligible = true;
    expect(
      (await f.service.change(developer, target, f.input("still-revoked", 5)))
        .blockers,
    ).toEqual(["OPERATOR_REVOKED"]);
    expect(await f.admission()).toBe("denied");
    const approved = await f.service.change(
      operator,
      target,
      f.input("explicit-approval", 6),
      "approve",
    );
    expect(approved.outcome).toBe("active");
    expect(approved.grant.operator_revoked).toBeUndefined();
    expect(await f.admission()).toBe("allowed");
  });
  it.each([
    "PRODUCTION_PUBLICATION_CHANGED",
    "SCOPED_PRODUCTION_CHANNEL_NOT_QUALIFIED",
    "MARKET_QUALIFICATION_REQUIRED",
    "ONBOARDING_NOT_FOUND",
    "COMMERCIAL_MARKET_PROFILE_REQUIRED",
    "COMMERCIAL_MARKET_ASSIGNMENT_REQUIRED",
    "COMMERCIAL_MARKET_PROFILE_NOT_APPROVED",
    "COMMERCIAL_POLICY_NOT_APPROVED",
    "COMMERCIAL_POLICY_UNCONFIGURED",
  ])(
    "reports known authority failure %s as denied without hiding the recorded grant",
    async (code) => {
      const f = fixture();
      await f.rule();
      await f.service.change(developer, target, f.input());
      f.authority.context = async () => {
        throw new ControlRejected(
          code === "COMMERCIAL_POLICY_UNCONFIGURED" ? 503 : 409,
          code,
        );
      };
      expect(await f.service.inspectGrant(developer, target)).toMatchObject({
        grant: { state: "active" },
        admission: "denied",
      });
      expect(await f.admission()).toBe("denied");
    },
  );
  it.each([
    "COMMERCIAL_POLICY_SCHEMA_UNAVAILABLE",
    "COMMERCIAL_MARKET_DATABASE_UNAVAILABLE",
    "COMMERCIAL_POLICY_STORAGE_FAILED",
  ])(
    "propagates storage authority failure %s instead of reporting eligibility denial",
    async (code) => {
      const f = fixture();
      await f.rule();
      await f.service.change(developer, target, f.input());
      const error = new ProductionGrantEligibilityUnavailable(code);
      f.authority.context = async () => {
        throw error;
      };
      await expect(f.service.inspectGrant(developer, target)).rejects.toBe(
        error,
      );
    },
  );
  it("inspects effective health without confusing recorded active state with changed/expired eligibility", async () => {
    const f = fixture();
    await f.rule();
    await f.service.change(developer, target, f.input());
    expect(await f.service.inspectGrant(developer, target)).toMatchObject({
      grant: { state: "active" },
      admission: "allowed",
    });
    f.context.workspace_verified = false;
    expect(await f.service.inspectGrant(developer, target)).toMatchObject({
      grant: { state: "active" },
      admission: "denied",
    });
    f.context.workspace_verified = true;
    f.contextAvailable(false);
    expect((await f.service.inspectGrant(developer, target)).admission).toBe(
      "denied",
    );
    f.authority.context = async () => {
      throw new ProductionGrantEligibilityUnavailable(
        "EXPIRED_PROVIDER_ASSIGNMENT",
      );
    };
    expect((await f.service.inspectGrant(developer, target)).admission).toBe(
      "denied",
    );
    f.authority.context = async () => {
      throw new ControlRejected(503, "SCOPED_PRODUCTION_SCHEMA_NOT_QUALIFIED");
    };
    await expect(
      f.service.inspectGrant(developer, target),
    ).rejects.toMatchObject({ status: 503 });
    f.authority.context = async () => {
      throw new Error("Synthetic database failure");
    };
    await expect(f.service.inspectGrant(developer, target)).rejects.toThrow(
      "Synthetic database failure",
    );
  });
  it("enforces tenant/developer identity and bounded stable pages", async () => {
    const f = fixture();
    await f.rule();
    for (const actor of [
      { ...developer, tenant_id: "foreign" },
      { ...developer, role: "editor" as const },
      { ...developer, development: true },
    ]) {
      await expect(
        f.service.change(actor, target, f.input()),
      ).rejects.toMatchObject({ status: 403 });
    }
    await f.service.change(developer, target, f.input());
    const other = { ...target, publication_id: "publication2" };
    await expect(
      f.service.change(developer, other, f.input("other")),
    ).rejects.toMatchObject({ status: 403 });
    f.context.target = other;
    await f.service.change(developer, other, f.input("other"));
    const first = await f.service.list(developer, "tenant", "app", 1);
    expect(first.grants.map((grant) => grant.publication_id)).toEqual([
      "publication",
    ]);
    expect(first.next_cursor).not.toBeNull();
    const second = await f.service.list(
      developer,
      "tenant",
      "app",
      1,
      first.next_cursor!,
    );
    expect(second.grants.map((grant) => grant.publication_id)).toEqual([
      "publication2",
    ]);
    expect(second.next_cursor).toBeNull();
    await expect(
      f.service.list(developer, "tenant", "app", 101),
    ).rejects.toMatchObject({ status: 422 });
  });
  it("owns independent workspace suspension and blocks absent legacy fallback without rewriting grants", async () => {
    const f = fixture();
    expect(await f.service.workspaceSuspension(developer, "tenant")).toBeNull();
    await expect(
      f.service.setWorkspaceSuspension(developer, "tenant", {
        expected_revision: 0,
        state: "suspended",
        reason: "Not Operator",
      }),
    ).rejects.toMatchObject({ status: 403 });
    await f.service.setWorkspaceSuspension(operator, "tenant", {
      expected_revision: 0,
      state: "suspended",
      reason: "Independent suspension",
    });
    expect(await f.admission()).toBe("denied");
    await f.rule();
    expect(
      (await f.service.change(developer, target, f.input())).blockers,
    ).toContain("TENANT_SUSPENDED");
    await expect(
      f.service.setWorkspaceSuspension(operator, "tenant", {
        expected_revision: 0,
        state: "active",
        reason: "Stale resume",
      }),
    ).rejects.toMatchObject({ status: 409 });
    await f.service.setWorkspaceSuspension(operator, "tenant", {
      expected_revision: 1,
      state: "active",
      reason: "Resume",
    });
    // Resuming cannot turn a persisted denied request into legacy authority.
    expect(await f.admission()).toBe("denied");
    await f.service.change(
      developer,
      target,
      f.input("explicit-after-resume", 1),
    );
    const grant = structuredClone([...f.repository.grants.values()]);
    await f.service.setWorkspaceSuspension(operator, "tenant", {
      expected_revision: 2,
      state: "suspended",
      reason: "Pause",
    });
    expect(await f.admission()).toBe("denied");
    expect([...f.repository.grants.values()]).toEqual(grant);
  });
  it("binds standing rules to exact canonical sector and processing region", async () => {
    const f = fixture();
    await f.rule();
    f.context.market.sector = "different-sector";
    expect(
      (await f.service.change(developer, target, f.input())).blockers,
    ).toContain("STANDING_RULE_REQUIRED");
    f.context.market.sector = "generic";
    f.context.market.processing_region = "different-region";
    expect(
      (await f.service.change(developer, target, f.input("region", 1)))
        .blockers,
    ).toContain("STANDING_RULE_REQUIRED");
  });
  it("reuses one independently approved global rule across workspaces and binds the selected profile", async () => {
    const f = fixture();
    await f.rule();
    await f.service.change(developer, target, f.input());
    const other = { ...target, tenant_id: "another-workspace" };
    f.context.target = other;
    await f.service.change(
      { ...developer, tenant_id: other.tenant_id },
      other,
      f.input("other-workspace"),
    );
    expect(await f.admission(other)).toBe("allowed");
    expect(f.repository.globalRules.size).toBe(1);
    expect(f.repository.rules.size).toBe(0);
    f.context.market_profile_id = "different-profile";
    expect(await f.admission(other)).toBe("denied");
    await expect(
      f.service.setGlobalRule(operator, "invented-profile", f.context.market, {
        expected_revision: 0,
        state: "approved",
        expires_at: 9000,
        max_grant_seconds: 5000,
        reason: "Unapproved",
      }),
    ).rejects.toMatchObject({ code: "MARKET_PROFILE_UNAPPROVED" });
  });
  it("treats workspace rules only as optional narrowing, never global authorization", async () => {
    const f = fixture();
    const localInput = {
      expected_revision: 0,
      state: "approved" as const,
      expires_at: 9500,
      max_grant_seconds: 6000,
      reason: "Local restriction",
    };
    await f.service.setRule(operator, "tenant", f.context.market, localInput);
    expect(
      (await f.service.change(developer, target, f.input())).blockers,
    ).toContain("STANDING_RULE_REQUIRED");
    await f.rule();
    await f.service.change(developer, target, f.input("global-applies", 1));
    expect(await f.admission()).toBe("allowed");
    await f.service.setRule(operator, "tenant", f.context.market, {
      ...localInput,
      expected_revision: 1,
      state: "revoked",
    });
    expect(await f.admission()).toBe("denied");
    await f.service.setRule(operator, "tenant", f.context.market, {
      ...localInput,
      expected_revision: 2,
    });
    await f.service.setGlobalRule(
      operator,
      f.context.market_profile_id,
      f.context.market,
      {
        expected_revision: 1,
        state: "revoked",
        expires_at: 9000,
        max_grant_seconds: 5000,
        reason: "Global revoked",
      },
    );
    expect(
      (await f.service.change(developer, target, f.input("cannot-widen", 2)))
        .blockers,
    ).toContain("STANDING_RULE_REQUIRED");
  });
  it("rolls back grant, projection and decision when transaction-bound commitGrant fails", async () => {
    const f = fixture();
    await f.rule();
    f.commitFails(true);
    await expect(
      f.service.change(developer, target, f.input()),
    ).rejects.toThrow("Synthetic projection failure");
    expect(f.repository.grants.size).toBe(0);
    expect(f.repository.requests.size).toBe(0);
    expect(f.repository.bindingProjections.size).toBe(0);
    f.commitFails(false);
    await f.service.change(developer, target, f.input());
    f.commitFails(true);
    await expect(
      f.service.change(operator, target, f.input("revoke", 1), "revoke"),
    ).rejects.toThrow("Synthetic projection failure");
    expect((await f.service.getGrant(developer, target))?.state).toBe("active");
    expect(f.repository.requests.size).toBe(1);
    expect([...f.repository.bindingProjections.values()]).toEqual(["active"]);
  });
  it("fails closed until both explicit configuration and schema are qualified", async () => {
    const f = fixture();
    const disabled = new ScopedProductionGrantService(
      f.repository,
      f.authority,
      () => 1000,
    );
    await expect(
      disabled.guard(target, async (result) => result),
    ).rejects.toMatchObject({ status: 503 });
    await expect(
      disabled.change(developer, target, f.input()),
    ).rejects.toMatchObject({ status: 503 });
  });
  it("rejects tenant impersonation, body actor injection and partial pagination at HTTP boundary", async () => {
    const f = fixture();
    const app = Fastify({
      ajv: { customOptions: { removeAdditional: false, coerceTypes: false } },
    });
    app.setErrorHandler(
      (
        error: Error & { status?: number; statusCode?: number },
        _request,
        reply,
      ) => {
        reply
          .code(error.status ?? error.statusCode ?? 500)
          .send({ error: error.message });
      },
    );
    await registerScopedProductionGrants(app, f.service, async () => developer);
    try {
      const root = "/control/api/workspaces/tenant/apps/app/production-grants";
      const requestPath = `${root}/bindings/binding/publications/publication/request`;
      const absent = await app.inject({
        method: "GET",
        url: requestPath.replace(/\/request$/, ""),
      });
      expect(absent.statusCode).toBe(200);
      expect(absent.json()).toEqual({ grant: null, admission: "absent" });
      const bounded = await app.inject({
        method: "GET",
        url: root + "?limit=50",
      });
      expect(bounded.statusCode).toBe(200);
      expect(bounded.json().state_basis).toBe("recorded");
      for (const limit of ["0", "101", "01", "1.5", "1e2", "1&limit=2"]) {
        expect(
          (await app.inject({ method: "GET", url: root + "?limit=" + limit }))
            .statusCode,
        ).toBe(400);
      }
      const injection = await app.inject({
        method: "POST",
        url: requestPath,
        payload: { ...f.input(), actor_id: "real-operator" },
      });
      expect(injection.statusCode).toBe(400);
      const impersonation = await app.inject({
        method: "POST",
        url: requestPath.replace("/tenant/", "/foreign/"),
        payload: f.input(),
      });
      expect(impersonation.statusCode).toBe(403);
      const partial = await app.inject({
        method: "GET",
        url: root + "?after_binding=binding",
      });
      expect(partial.statusCode).toBe(422);
      const denied = await app.inject({
        method: "POST",
        url: requestPath,
        payload: f.input(),
      });
      expect(denied.statusCode).toBe(200);
      expect(denied.json().outcome).toBe("denied");
      expect(denied.headers["cache-control"]).toBe("no-store");
      const exact = await app.inject({
        method: "GET",
        url: requestPath.replace(/\/request$/, ""),
      });
      expect(exact.json().grant).toMatchObject({
        state: "denied",
        revision: 1,
      });
      expect(exact.json().admission).toBe("denied");
    } finally {
      await app.close();
    }
  });
  it("commits suspension/resume projections after save and rolls back state, audit and projection together on hook failure", async () => {
    const f = fixture();
    const suspend = {
      expected_revision: 0,
      state: "suspended" as const,
      reason: "Synthetic suspension",
    };
    f.suspensionCommitFails(true);
    await expect(
      f.service.setWorkspaceSuspension(operator, "tenant", suspend),
    ).rejects.toThrow("Synthetic suspension projection failure");
    expect(await f.service.workspaceSuspension(developer, "tenant")).toBeNull();
    expect(f.repository.suspensionEvents).toHaveLength(0);
    expect(f.repository.suspensionProjections.size).toBe(0);
    f.suspensionCommitFails(false);
    await f.service.setWorkspaceSuspension(operator, "tenant", suspend);
    expect(f.repository.suspensionProjections.get("tenant")).toBe("suspended");
    const resume = {
      expected_revision: 1,
      state: "active" as const,
      reason: "Synthetic resume",
    };
    f.suspensionCommitFails(true);
    await expect(
      f.service.setWorkspaceSuspension(operator, "tenant", resume),
    ).rejects.toThrow("Synthetic suspension projection failure");
    expect(
      await f.service.workspaceSuspension(developer, "tenant"),
    ).toMatchObject({ state: "suspended", revision: 1 });
    expect(f.repository.suspensionEvents).toHaveLength(1);
    expect(f.repository.suspensionProjections.get("tenant")).toBe("suspended");
    f.suspensionCommitFails(false);
    await f.service.setWorkspaceSuspension(operator, "tenant", resume);
    expect(
      await f.service.workspaceSuspension(developer, "tenant"),
    ).toMatchObject({ state: "active", revision: 2 });
    expect(f.repository.suspensionEvents).toHaveLength(2);
    expect(f.repository.suspensionProjections.get("tenant")).toBe("active");
  });
  it("serves global profile-scoped Operator policy and independent suspension HTTP APIs", async () => {
    const f = fixture();
    const app = Fastify({
      ajv: { customOptions: { removeAdditional: false, coerceTypes: false } },
    });
    app.setErrorHandler(
      (
        error: Error & { status?: number; statusCode?: number },
        _request,
        reply,
      ) => {
        reply
          .code(error.status ?? error.statusCode ?? 500)
          .send({ error: error.message });
      },
    );
    await registerScopedProductionGrants(app, f.service, async () => operator);
    try {
      const url = "/control/api/operator/production-standing-rule";
      const body = {
        market_profile_id: f.context.market_profile_id,
        market: f.context.market,
        expected_revision: 0,
        state: "approved",
        expires_at: 9000,
        max_grant_seconds: 5000,
        reason: "Synthetic approved global policy",
      };
      const query = new URLSearchParams({
        ...f.context.market,
        market_profile_id: f.context.market_profile_id,
      }).toString();
      expect(
        (await app.inject({ method: "GET", url: `${url}?${query}` })).json(),
      ).toEqual({ rule: null });
      expect(
        (
          await app.inject({
            method: "PUT",
            url,
            payload: { ...body, market_profile_id: "unapproved" },
          })
        ).statusCode,
      ).toBe(409);
      expect(
        (await app.inject({ method: "PUT", url, payload: body })).statusCode,
      ).toBe(200);
      expect(
        (await app.inject({ method: "GET", url: `${url}?${query}` })).json()
          .rule,
      ).toMatchObject({ market_profile_id: "approved-market", revision: 1 });
      expect(f.repository.grants.size).toBe(0);
      expect(
        (await app.inject({ method: "PUT", url, payload: body })).statusCode,
      ).toBe(409);
      const suspension = await app.inject({
        method: "PUT",
        url: "/control/api/operator/workspaces/tenant/production-suspension",
        payload: {
          expected_revision: 0,
          state: "suspended",
          reason: "Independent suspension",
        },
      });
      expect(suspension.statusCode).toBe(200);
      expect(
        (
          await app.inject({
            method: "GET",
            url: "/control/api/workspaces/tenant/production-suspension",
          })
        ).json().suspension,
      ).toMatchObject({ revision: 1, state: "suspended" });
      expect(await f.admission()).toBe("denied");
    } finally {
      await app.close();
    }
  });
});
