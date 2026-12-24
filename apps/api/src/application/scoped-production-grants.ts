import {
  canonicalJson,
  digest,
  type ControlIdentity,
} from "@servinexa/contracts";
import type {
  ProductionActivationRequest,
  ProductionGrantDecision,
  ProductionGlobalStandingRule,
  ProductionMarketScope,
  ProductionStandingRule,
  ProductionWorkspaceSuspension,
  ScopedProductionGrant,
  ScopedProductionGrantPage,
  ScopedProductionGrantInspection,
  ScopedProductionTarget,
} from "@servinexa/contracts";
import { ControlRejected } from "./control-policy.js";
import { validProductionReason } from "./production-reason.js";

export type GrantCursor = NonNullable<ScopedProductionGrantPage["next_cursor"]>;
export interface ScopedGrantTransaction {
  /** SQL implementations expose the transaction client for authoritative row locks. */
  readonly authority: unknown;
  globalRule(
    profileId: string,
    market: ProductionMarketScope,
  ): Promise<ProductionGlobalStandingRule | null>;
  saveGlobalRule(
    rule: ProductionGlobalStandingRule,
    expectedRevision: number,
  ): Promise<void>;
  suspension(tenant: string): Promise<ProductionWorkspaceSuspension | null>;
  saveSuspension(
    suspension: ProductionWorkspaceSuspension,
    expectedRevision: number,
  ): Promise<void>;
  grant(target: ScopedProductionTarget): Promise<ScopedProductionGrant | null>;
  saveGrant(
    grant: ScopedProductionGrant,
    expectedRevision: number,
  ): Promise<void>;
  rule(
    tenant: string,
    market: ProductionMarketScope,
  ): Promise<ProductionStandingRule | null>;
  saveRule(
    rule: ProductionStandingRule,
    expectedRevision: number,
  ): Promise<void>;
  request(
    tenant: string,
    id: string,
  ): Promise<{ digest: string; decision: ProductionGrantDecision } | null>;
  appendDecision(
    requestDigest: string,
    decision: ProductionGrantDecision,
  ): Promise<void>;
  list(
    tenant: string,
    application: string,
    limit: number,
    cursor?: GrantCursor,
  ): Promise<ScopedProductionGrant[]>;
}
export interface ScopedProductionGrantRepository {
  globalTransaction<T>(
    profileId: string,
    market: ProductionMarketScope,
    work: (transaction: ScopedGrantTransaction) => Promise<T>,
  ): Promise<T>;
  transaction<T>(
    tenant: string,
    work: (transaction: ScopedGrantTransaction) => Promise<T>,
  ): Promise<T>;
  guard<T>(
    tenant: string,
    work: (transaction: ScopedGrantTransaction) => Promise<T>,
  ): Promise<T>;
}
export interface ProductionGrantContext {
  target: ScopedProductionTarget;
  fingerprint: string;
  market: ProductionMarketScope;
  market_profile_id: string;
  production: boolean;
  workspace_verified: boolean;
  verification_revision: number;
  verification_digest: string;
  /** Digest of authoritative country/sector/provider assets + revisions/market policy. */
  eligibility_digest: string;
  /** Exact current configuration which requires human review, never a standing-rule shortcut. */
  approval_context?: {
    eligibility_digest: string;
    provider_connection_id: string;
    configuration_revision: number;
  };
  operator_approval_required?: boolean;
  verification_expires_at: number;
  channel_eligibility_expires_at?: number;
  tenant_suspended: boolean;
  application_active: boolean;
  publication_current: boolean;
  privacy_policy_eligible?: boolean;
  privacy_policy_static_only?: boolean;
  provider_eligible: boolean;
  market_eligible: boolean;
  capability_free: boolean;
  low_risk: boolean;
  /** Server-verified channel ownership with no expansion of approved operations. */
  customer_owned?: boolean;
  next_channel_revision?: number;
  channel_restricted?: boolean;
}
export interface ScopedProductionGrantAuthority {
  menuSelections?(
    tenant: string, application: string, transaction: ScopedGrantTransaction,
  ): Promise<ProductionMenuSelection[]>;
  /** Optional transaction-bound queue/projection invalidation on suspension or resume. */
  commitWorkspaceSuspension?(
    suspension: ProductionWorkspaceSuspension,
    transaction: ScopedGrantTransaction,
  ): Promise<void>;
  /** Optional transaction-bound projection update; never perform provider I/O here. */
  commitGrant?(
    grant: ScopedProductionGrant,
    transaction: ScopedGrantTransaction,
    decision?: ProductionGrantDecision,
  ): Promise<void>;
  /** Current platform Operator session/allowlist validation without tenant wildcard authority. */
  validateGlobalOperator(
    actor: ControlIdentity,
    transaction: ScopedGrantTransaction,
  ): Promise<void>;
  /** Validate this exact market/profile against the independently approved platform catalog. */
  validateMarketProfile(
    profileId: string,
    market: ProductionMarketScope,
    transaction: ScopedGrantTransaction,
  ): Promise<void>;
  /** Revalidate current sessions/membership; lock authority rows through transaction. */
  validateActor(
    actor: ControlIdentity,
    tenant: string,
    transaction: ScopedGrantTransaction,
  ): Promise<void>;
  /** Independent Operator allowlist/authentication check, not a role assertion. */
  validateOperator(
    actor: ControlIdentity,
    tenant: string,
    transaction: ScopedGrantTransaction,
  ): Promise<void>;
  /** Load exact tenant/app/binding/publication and current verification/eligibility.
   * Mutations must lock relevant source rows until commit; admissions revalidate on every call.
   */
  context(
    target: ScopedProductionTarget,
    transaction: ScopedGrantTransaction,
    changing?: boolean,
  ): Promise<ProductionGrantContext>;
  /** Lock workspace/suspension/verification authority through callback completion,
   * including when no scoped grant exists and the caller uses legacy fallback.
   */
  validateWorkspace(
    tenant: string,
    transaction: ScopedGrantTransaction,
  ): Promise<void>;
}
export interface ProductionMenuSelection {
  channel: "ussd" | "whatsapp";
  binding_id: string;
  publication_id: string;
  service_key?: string;
  provider_connection_id?: string;
}
export interface ScopedProductionGrantQualification {
  enabled: boolean;
  schema_qualified: boolean;
}
const fail = (status: number, code: string): never => {
  throw new ControlRejected(status, code);
};
const same = (left: unknown, right: unknown) =>
  canonicalJson(left) === canonicalJson(right);
const validId = (value: string) =>
  typeof value === "string" &&
  /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value);
const revision = (value: number) =>
  Number.isSafeInteger(value) && value >= 0 && value <= 2147483646;
const validMarket = (market: ProductionMarketScope) =>
  market &&
  same(Object.keys(market).sort(), [
    "channel",
    "country",
    "processing_region",
    "provider",
    "runtime_placement",
    "sector",
  ]) &&
  ["managed_gcp", "customer_premises", "hybrid"].includes(
    market.runtime_placement,
  ) &&
  Object.values(market).every(
    (value) =>
      typeof value === "string" &&
      /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/.test(value),
  );

/** A known current publication/profile/provider eligibility failure, not a storage failure. */
export class ProductionGrantEligibilityUnavailable extends ControlRejected {
  constructor(code = "PRODUCTION_ELIGIBILITY_UNAVAILABLE") {
    super(409, code);
  }
}
const knownEligibilityFailure = (error: unknown) =>
  error instanceof ControlRejected &&
  !/(?:^|_)(?:SCHEMA|DATABASE|STORAGE|DB)(?:_|$)/.test(error.code) &&
  (error instanceof ProductionGrantEligibilityUnavailable ||
    [
      "PUBLICATION_NOT_FOUND",
      "PRODUCTION_PUBLICATION_NOT_FOUND",
      "PRODUCTION_PUBLICATION_UNSUPPORTED",
      "PRODUCTION_PUBLICATION_CHANGED",
      "PRODUCTION_CONTEXT_INVALID",
      "SCOPED_PRODUCTION_CHANNEL_NOT_QUALIFIED",
      "MARKET_QUALIFICATION_REQUIRED",
      "ONBOARDING_NOT_FOUND",
      "MARKET_PROFILE_UNAPPROVED",
      "MARKET_INELIGIBLE",
      "PROVIDER_INELIGIBLE",
      "PROVIDER_EXPIRED",
    ].includes(error.code) ||
    error.code.startsWith("COMMERCIAL_MARKET_") ||
    error.code.startsWith("COMMERCIAL_POLICY_"));

export class ScopedProductionGrantService {
  constructor(
    readonly repository: ScopedProductionGrantRepository,
    readonly authority: ScopedProductionGrantAuthority,
    readonly clock: () => number,
    private readonly qualification: ScopedProductionGrantQualification = {
      enabled: false,
      schema_qualified: false,
    },
    private readonly isCredential: (value: string) => boolean = () => false,
  ) {
    this.qualification = { ...qualification };
  }

  private enabled() {
    if (!this.qualification.enabled || !this.qualification.schema_qualified)
      fail(503, "SCOPED_PRODUCTION_GRANTS_DISABLED");
  }
  private reason(value: string, code: string) {
    if (!validProductionReason(value, this.isCredential)) fail(422, code);
  }
  private target(target: ScopedProductionTarget) {
    if (
      !target ||
      ![
        target.tenant_id,
        target.application_id,
        target.binding_id,
        target.publication_id,
      ].every(validId)
    )
      fail(422, "INVALID_PRODUCTION_TARGET");
  }
  private async actor(
    actor: ControlIdentity,
    tenant: string,
    tx: ScopedGrantTransaction,
    operator: boolean,
    read = false,
  ) {
    if (
      actor.development ||
      !actor.actor_id ||
      (actor.session_expires_at !== undefined &&
        actor.session_expires_at <= this.clock())
    )
      fail(403, "FORBIDDEN");
    if (operator) {
      if (actor.role !== "operator") fail(403, "FORBIDDEN");
      await this.authority.validateOperator(actor, tenant, tx);
    } else if (actor.role === "operator") {
      if (!read) fail(403, "DEVELOPER_REQUEST_REQUIRED");
      await this.authority.validateOperator(actor, tenant, tx);
    } else if (actor.tenant_id !== tenant || (!read && actor.role !== "admin"))
      fail(403, "FORBIDDEN");
    await this.authority.validateActor(actor, tenant, tx);
    await this.authority.validateWorkspace(tenant, tx);
  }
  private async context(
    target: ScopedProductionTarget,
    tx: ScopedGrantTransaction,
    changing = false,
  ) {
    const context = await this.authority.context(target, tx, changing);
    if (
      !same(context.target, target) ||
      !validMarket(context.market) ||
      !validId(context.market_profile_id) ||
      !context.fingerprint ||
      !revision(context.verification_revision) ||
      !context.verification_digest ||
      !context.eligibility_digest
    )
      fail(403, "PRODUCTION_CONTEXT_INVALID");
    return context;
  }
  private blockers(context: ProductionGrantContext, now: number, owner = false) {
    return [
      ...(!context.production ? ["PRODUCTION_REQUIRED"] : []),
      ...(!context.workspace_verified ||
      !Number.isFinite(context.verification_expires_at) ||
      context.verification_expires_at <= now
        ? ["WORKSPACE_APPROVAL_REQUIRED"]
        : []),
      ...(context.tenant_suspended ? ["TENANT_SUSPENDED"] : []),
      ...(context.channel_eligibility_expires_at !== undefined &&
        (!Number.isFinite(context.channel_eligibility_expires_at) || context.channel_eligibility_expires_at <= now)
        ? ["PRODUCTION_ELIGIBILITY_WINDOW_EXCEEDED"] : []),
      ...(!context.application_active ? ["APPLICATION_INACTIVE"] : []),
      ...(!context.publication_current ? ["PUBLICATION_CHANGED"] : []),
      ...(context.privacy_policy_eligible === false && (owner || !context.privacy_policy_static_only)
        ? ["PRIVACY_POLICY_LIMIT_EXCEEDED"] : []),
      ...(!context.provider_eligible ? ["PROVIDER_INELIGIBLE"] : []),
      ...(!context.market_eligible ? ["MARKET_INELIGIBLE"] : []),
    ];
  }
  async change(
    actor: ControlIdentity,
    target: ScopedProductionTarget,
    input: ProductionActivationRequest,
    operation: ProductionGrantDecision["operation"] = "request",
  ) {
    this.enabled();
    this.target(target);
    if (
      !["request", "approve", "revoke"].includes(operation) ||
      !validId(input.request_id) ||
      !revision(input.expected_revision) ||
      !Number.isFinite(input.expires_at) ||
      typeof input.reason !== "string" ||
      !input.reason.trim() ||
      input.reason.length > 1000
    )
      fail(422, "INVALID_PRODUCTION_REQUEST");
    return this.repository.transaction(target.tenant_id, async (tx) => {
      await this.actor(actor, target.tenant_id, tx, operation !== "request");
      this.reason(input.reason, "INVALID_PRODUCTION_REQUEST");
      const requestDigest = digest({
        actor: actor.actor_id,
        target,
        input,
        operation,
      });
      const previous = await tx.request(target.tenant_id, input.request_id);
      if (previous) {
        if (previous.digest !== requestDigest)
          fail(409, "ACTIVATION_REQUEST_CONFLICT");
        return previous.decision;
      }
      const now = this.clock();
      if (
        operation !== "revoke" &&
        (input.expires_at <= now || input.expires_at > now + 366 * 86400)
      )
        fail(422, "INVALID_PRODUCTION_REQUEST");
      const current = await tx.grant(target);
      if (operation === "revoke" && !current)
        fail(404, "PRODUCTION_GRANT_NOT_FOUND");
      if ((current?.revision ?? 0) !== input.expected_revision)
        fail(409, "PRODUCTION_GRANT_CONFLICT");
      const operatorRevoked =
        current?.state === "revoked" || current?.operator_revoked === true;
      // Historical revocation and sticky denials never depend on resolvable current content.
      if (
        current &&
        (operation === "revoke" || (operation === "request" && operatorRevoked))
      ) {
        const state = operation === "revoke" ? "revoked" : "denied";
        const grant: ScopedProductionGrant = {
          ...current,
          revision: current.revision + 1,
          state,
          operator_revoked: true,
          authorized_by: actor.actor_id,
          updated_at: now,
          expires_at: operation === "revoke" ? now : input.expires_at,
          reason: input.reason,
        };
        const decision: ProductionGrantDecision = {
          id: digest({ tenant: target.tenant_id, request: input.request_id }),
          request_id: input.request_id,
          target,
          actor_id: actor.actor_id,
          operation,
          decided_at: now,
          outcome: state,
          blockers: operation === "revoke" ? [] : ["OPERATOR_REVOKED"],
          grant,
        };
        await tx.saveGrant(grant, input.expected_revision);
        await this.authority.commitGrant?.(grant, tx, decision);
        await tx.appendDecision(requestDigest, decision);
        return decision;
      }
      const context = await this.context(target, tx, true);
      if (operation === "approve" && context.approval_context) {
        if (!input.expected_eligibility_digest)
          fail(409, "PRODUCTION_ELIGIBILITY_CONFIRMATION_REQUIRED");
        if (input.expected_eligibility_digest !== context.eligibility_digest)
          fail(409, "PRODUCTION_ELIGIBILITY_CHANGED");
      }
      const blockers =
        operation === "revoke" ? [] : this.blockers(context, now,
          operation === "request" && context.customer_owned === true);
      if (operation === "request" && context.channel_restricted)
        blockers.push("OPERATOR_REVOKED");
      if (
        operation !== "revoke" &&
        (await tx.suspension(target.tenant_id))?.state === "suspended" &&
        !blockers.includes("TENANT_SUSPENDED")
      )
        blockers.push("TENANT_SUSPENDED");
      const rule =
        operation === "request"
          ? await tx.rule(target.tenant_id, context.market)
          : null;
      const globalRule =
        operation === "request"
          ? await tx.globalRule(context.market_profile_id, context.market)
          : null;
      if (operation === "request") {
        if (context.approval_context || context.operator_approval_required ||
          (!context.customer_owned && (!context.capability_free || !context.low_risk)))
          blockers.push("EXACT_OPERATOR_APPROVAL_REQUIRED");
        if (
          (!context.customer_owned || globalRule) && (
          !globalRule ||
          globalRule.state !== "approved" ||
          globalRule.expires_at <= now ||
          globalRule.market_profile_id !== context.market_profile_id ||
          !same(globalRule.market, context.market) ||
          input.expires_at > globalRule.expires_at ||
          input.expires_at > now + globalRule.max_grant_seconds)
        )
          blockers.push("STANDING_RULE_REQUIRED");
        if (context.customer_owned && input.expires_at > now + 30 * 86400)
          blockers.push("PRODUCTION_ELIGIBILITY_WINDOW_EXCEEDED");
        if (
          rule &&
          (rule.state !== "approved" ||
            rule.expires_at <= now ||
            !same(rule.market, context.market) ||
            rule.tenant_id !== target.tenant_id ||
            input.expires_at > rule.expires_at ||
            input.expires_at > now + rule.max_grant_seconds)
        )
          blockers.push("WORKSPACE_RULE_RESTRICTED");
      }
      if (
        operation !== "revoke" &&
        input.expires_at > context.verification_expires_at
      )
        blockers.push("WORKSPACE_APPROVAL_EXPIRES");
      if (operation !== "revoke" && context.channel_eligibility_expires_at !== undefined &&
        input.expires_at > context.channel_eligibility_expires_at)
        blockers.push("PRODUCTION_ELIGIBILITY_WINDOW_EXCEEDED");
      const state =
        operation === "revoke"
          ? "revoked"
          : blockers.length
            ? "denied"
            : "active";
      const grant: ScopedProductionGrant = {
        ...target,
        revision: input.expected_revision + 1,
        state,
        fingerprint: context.fingerprint,
        market: context.market,
        market_profile_id: context.market_profile_id,
        verification_revision: context.verification_revision,
        verification_digest: context.verification_digest,
        eligibility_digest: context.eligibility_digest,
        authorization: operation === "request"
          ? context.customer_owned ? "channel_owner" : "standing_rule"
          : "operator",
        ...(state === "active" && context.next_channel_revision
          ? {channel_revision: context.next_channel_revision}
          : current?.channel_revision ? {channel_revision: current.channel_revision} : {}),
        rule_revision: rule?.revision ?? null,
        global_rule_revision: globalRule?.revision ?? null,
        authorized_by: actor.actor_id,
        updated_at: now,
        expires_at: operation === "revoke" ? now : input.expires_at,
        reason: input.reason,
        ...(operatorRevoked && state !== "active"
          ? { operator_revoked: true as const }
          : {}),
      };
      const decision: ProductionGrantDecision = {
        id: digest({ tenant: target.tenant_id, request: input.request_id }),
        request_id: input.request_id,
        target,
        actor_id: actor.actor_id,
        operation,
        decided_at: now,
        outcome: state,
        blockers,
        grant,
      };
      await tx.saveGrant(grant, input.expected_revision);
      await this.authority.commitGrant?.(grant, tx, decision);
      await tx.appendDecision(requestDigest, decision);
      return decision;
    });
  }
  private async globalActor(
    actor: ControlIdentity,
    tx: ScopedGrantTransaction,
  ) {
    if (
      actor.development ||
      actor.role !== "operator" ||
      !actor.actor_id ||
      (actor.session_expires_at !== undefined &&
        actor.session_expires_at <= this.clock())
    )
      fail(403, "FORBIDDEN");
    await this.authority.validateGlobalOperator(actor, tx);
  }
  async globalStandingRule(
    actor: ControlIdentity,
    profileId: string,
    market: ProductionMarketScope,
  ): Promise<ProductionGlobalStandingRule | null> {
    this.enabled();
    if (!validId(profileId) || !validMarket(market))
      fail(422, "INVALID_STANDING_RULE");
    return this.repository.globalTransaction(profileId, market, async (tx) => {
      await this.globalActor(actor, tx);
      await this.authority.validateMarketProfile(profileId, market, tx);
      return tx.globalRule(profileId, market);
    });
  }
  async setGlobalRule(
    actor: ControlIdentity,
    profileId: string,
    market: ProductionMarketScope,
    input: {
      expected_revision: number;
      state: ProductionStandingRule["state"];
      expires_at: number;
      max_grant_seconds: number;
      reason: string;
    },
  ): Promise<ProductionGlobalStandingRule> {
    this.enabled();
    const now = this.clock();
    if (
      !validId(profileId) ||
      !validMarket(market) ||
      !revision(input.expected_revision) ||
      !["approved", "revoked"].includes(input.state) ||
      !Number.isFinite(input.expires_at) ||
      (input.state === "approved" &&
        (input.expires_at <= now || input.expires_at > now + 366 * 86400)) ||
      !Number.isSafeInteger(input.max_grant_seconds) ||
      input.max_grant_seconds < 1 ||
      input.max_grant_seconds > 366 * 86400 ||
      typeof input.reason !== "string" ||
      !input.reason.trim() ||
      input.reason.length > 1000
    )
      fail(422, "INVALID_STANDING_RULE");
    return this.repository.globalTransaction(profileId, market, async (tx) => {
      await this.globalActor(actor, tx);
      this.reason(input.reason, "INVALID_STANDING_RULE");
      if (input.state === "approved")
        await this.authority.validateMarketProfile(profileId, market, tx);
      const rule: ProductionGlobalStandingRule = {
        market_profile_id: profileId,
        market,
        revision: input.expected_revision + 1,
        state: input.state,
        expires_at: input.expires_at,
        max_grant_seconds: input.max_grant_seconds,
        approved_by: actor.actor_id,
        approved_at: this.clock(),
        reason: input.reason,
      };
      await tx.saveGlobalRule(rule, input.expected_revision);
      return rule;
    });
  }
  async setRule(
    actor: ControlIdentity,
    tenant: string,
    market: ProductionMarketScope,
    input: {
      expected_revision: number;
      state: ProductionStandingRule["state"];
      expires_at: number;
      max_grant_seconds: number;
      reason: string;
    },
  ) {
    this.enabled();
    const now = this.clock();
    if (
      !validId(tenant) ||
      !validMarket(market) ||
      !revision(input.expected_revision) ||
      !["approved", "revoked"].includes(input.state) ||
      !Number.isFinite(input.expires_at) ||
      (input.state === "approved" &&
        (input.expires_at <= now || input.expires_at > now + 366 * 86400)) ||
      !Number.isSafeInteger(input.max_grant_seconds) ||
      input.max_grant_seconds < 1 ||
      input.max_grant_seconds > 366 * 86400 ||
      typeof input.reason !== "string" ||
      !input.reason.trim() ||
      input.reason.length > 1000
    )
      fail(422, "INVALID_STANDING_RULE");
    return this.repository.transaction(tenant, async (tx) => {
      await this.actor(actor, tenant, tx, true);
      this.reason(input.reason, "INVALID_STANDING_RULE");
      const rule: ProductionStandingRule = {
        tenant_id: tenant,
        market,
        revision: input.expected_revision + 1,
        state: input.state,
        expires_at: input.expires_at,
        max_grant_seconds: input.max_grant_seconds,
        approved_by: actor.actor_id,
        approved_at: now,
        reason: input.reason,
      };
      await tx.saveRule(rule, input.expected_revision);
      return rule;
    });
  }
  async workspaceSuspension(
    actor: ControlIdentity,
    tenant: string,
  ): Promise<ProductionWorkspaceSuspension | null> {
    this.enabled();
    if (!validId(tenant)) fail(422, "INVALID_WORKSPACE_SUSPENSION");
    return this.repository.guard(tenant, async (tx) => {
      await this.actor(actor, tenant, tx, false, true);
      return tx.suspension(tenant);
    });
  }
  async setWorkspaceSuspension(
    actor: ControlIdentity,
    tenant: string,
    input: {
      expected_revision: number;
      state: ProductionWorkspaceSuspension["state"];
      reason: string;
    },
  ): Promise<ProductionWorkspaceSuspension> {
    this.enabled();
    if (
      !validId(tenant) ||
      !revision(input.expected_revision) ||
      !["active", "suspended"].includes(input.state) ||
      typeof input.reason !== "string" ||
      !input.reason.trim() ||
      input.reason.length > 1000
    )
      fail(422, "INVALID_WORKSPACE_SUSPENSION");
    return this.repository.transaction(tenant, async (tx) => {
      await this.actor(actor, tenant, tx, true);
      this.reason(input.reason, "INVALID_WORKSPACE_SUSPENSION");
      const suspension: ProductionWorkspaceSuspension = {
        tenant_id: tenant,
        revision: input.expected_revision + 1,
        state: input.state,
        changed_by: actor.actor_id,
        changed_at: this.clock(),
        reason: input.reason,
      };
      await tx.saveSuspension(suspension, input.expected_revision);
      await this.authority.commitWorkspaceSuspension?.(suspension, tx);
      return suspension;
    });
  }
  async standingRule(
    actor: ControlIdentity,
    tenant: string,
    market: ProductionMarketScope,
  ): Promise<ProductionStandingRule | null> {
    this.enabled();
    if (!validId(tenant) || !validMarket(market))
      fail(422, "INVALID_STANDING_RULE");
    return this.repository.guard(tenant, async (tx) => {
      await this.actor(actor, tenant, tx, true);
      return tx.rule(tenant, market);
    });
  }
  async inspectGrant(
    actor: ControlIdentity,
    target: ScopedProductionTarget,
  ): Promise<ScopedProductionGrantInspection> {
    this.enabled();
    this.target(target);
    return this.repository.guard(target.tenant_id, async (tx) => {
      await this.actor(actor, target.tenant_id, tx, false, true);
      const grant = await tx.grant(target);
      const admission =
        (await tx.suspension(target.tenant_id))?.state === "suspended"
          ? "denied"
          : await this.admission(target, tx, grant);
      let approval_context: ProductionGrantContext["approval_context"];
      try {
        approval_context = (await this.context(target, tx)).approval_context;
      } catch (error) {
        if (!knownEligibilityFailure(error)) throw error;
      }
      return { grant, admission, ...(approval_context ? {approval_context} : {}) };
    });
  }
  /** Recorded audit state only; use inspectGrant for effective admission health. */
  async getGrant(
    actor: ControlIdentity,
    target: ScopedProductionTarget,
  ): Promise<ScopedProductionGrant | null> {
    this.enabled();
    this.target(target);
    return this.repository.guard(target.tenant_id, async (tx) => {
      await this.actor(actor, target.tenant_id, tx, false, true);
      return tx.grant(target);
    });
  }
  async menuSelections(actor: ControlIdentity, tenant: string, application: string) {
    this.enabled();
    if (!validId(tenant) || !validId(application)) fail(422, "INVALID_PRODUCTION_PAGE");
    return this.repository.guard(tenant, async tx => {
      await this.actor(actor, tenant, tx, false, true);
      return {items: await this.authority.menuSelections?.(tenant, application, tx) ?? []};
    });
  }
  async list(
    actor: ControlIdentity,
    tenant: string,
    application: string,
    limit = 50,
    cursor?: GrantCursor,
  ): Promise<ScopedProductionGrantPage> {
    this.enabled();
    if (
      !validId(tenant) ||
      !validId(application) ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 100 ||
      (cursor &&
        (!validId(cursor.binding_id) || !validId(cursor.publication_id)))
    )
      fail(422, "INVALID_PRODUCTION_PAGE");
    return this.repository.guard(tenant, async (tx) => {
      await this.actor(actor, tenant, tx, false, true);
      const rows = await tx.list(tenant, application, limit + 1, cursor);
      const grants = rows.slice(0, limit),
        last = grants.at(-1);
      return {
        state_basis: "recorded",
        grants,
        next_cursor:
          rows.length > limit && last
            ? {
                binding_id: last.binding_id,
                publication_id: last.publication_id,
              }
            : null,
      };
    });
  }
  /** Execute admission (including absent-only legacy fallback) inside this guard.
   * Workspace, exact grant and policy authority remain locked through `work`.
   * Never retain an admission result for work outside the callback.
   */
  async guard<T>(
    target: ScopedProductionTarget,
    work: (
      admission: "absent" | "allowed" | "denied",
      transaction: ScopedGrantTransaction,
    ) => Promise<T>,
  ): Promise<T> {
    this.enabled();
    this.target(target);
    return this.repository.guard(target.tenant_id, async (tx) => {
      await this.authority.validateWorkspace(target.tenant_id, tx);
      if ((await tx.suspension(target.tenant_id))?.state === "suspended")
        return work("denied", tx);
      return work(await this.admission(target, tx), tx);
    });
  }
  private async admission(
    target: ScopedProductionTarget,
    tx: ScopedGrantTransaction,
    recorded?: ScopedProductionGrant | null,
  ): Promise<"absent" | "allowed" | "denied"> {
    const grant = recorded === undefined ? await tx.grant(target) : recorded;
    if (!grant) return "absent";
    const now = this.clock();
    if (
      grant.operator_revoked === true ||
      grant.state !== "active" ||
      grant.expires_at <= now
    )
      return "denied";
    let context: ProductionGrantContext;
    try {
      context = await this.context(target, tx);
    } catch (error) {
      if (knownEligibilityFailure(error)) return "denied";
      throw error;
    }
    if (
      this.blockers(context, now, grant.authorization === "channel_owner").length ||
      grant.fingerprint !== context.fingerprint ||
      !same(grant.market, context.market) ||
      grant.market_profile_id !== context.market_profile_id ||
      grant.verification_revision !== context.verification_revision ||
      grant.verification_digest !== context.verification_digest ||
      grant.eligibility_digest !== context.eligibility_digest ||
      ((context.approval_context || context.operator_approval_required) && grant.authorization !== "operator")
    )
      return "denied";
    if (grant.authorization === "standing_rule" || grant.authorization === "channel_owner") {
      const globalRule = await tx.globalRule(
        context.market_profile_id,
        context.market,
      );
      const rule = await tx.rule(target.tenant_id, context.market);
      const dependsOnGlobalRule = grant.authorization !== "channel_owner";
      const dependsOnWorkspaceRule = grant.authorization !== "channel_owner";
      if (
        (grant.authorization === "channel_owner"
          ? !context.customer_owned
          : !context.capability_free || !context.low_risk) ||
        (grant.authorization === "channel_owner" && grant.expires_at - grant.updated_at > 30 * 86400) ||
        (dependsOnGlobalRule && !globalRule) ||
        (globalRule && (
        globalRule.state !== "approved" ||
        globalRule.expires_at <= now ||
        globalRule.market_profile_id !== context.market_profile_id ||
        !same(globalRule.market, context.market) ||
        (dependsOnGlobalRule && globalRule.revision !== grant.global_rule_revision) ||
        grant.expires_at > globalRule.expires_at ||
        grant.expires_at - grant.updated_at > globalRule.max_grant_seconds)) ||
        (dependsOnWorkspaceRule && (rule?.revision ?? null) !== grant.rule_revision) ||
        (rule &&
          (rule.state !== "approved" ||
            rule.expires_at <= now ||
            grant.expires_at > rule.expires_at ||
            grant.expires_at - grant.updated_at > rule.max_grant_seconds))
      )
        return "denied";
    }
    return "allowed";
  }
}
