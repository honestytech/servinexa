import {
  billingCurrencyExponent,
  canonicalJson,
  type CommercialAcceptance,
  type CommercialAcceptanceRequest,
  type CommercialActivation,
  type CommercialActivationRequest,
  type CommercialOffer,
  type CommercialOfferRequest,
  type CommercialOnboardingStatus,
  type CommercialProfile,
  type CommercialProfileChange,
  type ControlIdentity,
} from "@servinexa/contracts";
import type { BillingService } from "./billing.js";
import {
  type CommercialHead,
  type CommercialReader,
  type CommercialRepository,
  type CommercialTransaction,
  type StoredCommercialProfile,
} from "./commercial-repository.js";
import { ControlRejected } from "./control-policy.js";
import { assertPublicContent } from "./public-content.js";
import type { CommercialPolicy } from "./commercial-policy.js";

export interface CommercialOnboardingDependencies {
  repository: CommercialRepository;
  // Pass the existing BillingService, not a second implementation of finance.
  billing: Pick<BillingService, "plan" | "status" | "entitlement">;
  clock: () => number;
  validateActor: (actor: ControlIdentity) => Promise<void>;
  isCredential: (value: string) => boolean;
  // Must check current, workspace-level verification. Never provider-specific KYC.
  assertWorkspaceEligible: (tenant: string) => Promise<void>;
  commercialPolicy?: CommercialPolicy;
}
interface StoredOffer {
  request: CommercialOfferRequest;
  offer: CommercialOffer;
}
interface StoredActivation {
  request: CommercialActivationRequest;
  activation: CommercialActivation;
}
const invalid = (): never => {
  throw new ControlRejected(422, "INVALID_COMMERCIAL_INPUT");
};
const conflict = (): never => {
  throw new ControlRejected(409, "COMMERCIAL_REVISION_CONFLICT");
};
function fields(value: unknown, required: string[], optional: string[] = []) {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  const keys = Object.keys(value as object);
  if (
    required.some((key) => !keys.includes(key)) ||
    keys.some((key) => !required.includes(key) && !optional.includes(key))
  )
    invalid();
}
function text(value: unknown, max = 2000): asserts value is string {
  if (typeof value !== "string" || !value.trim() || value.length > max)
    invalid();
}
function identifier(value: unknown): asserts value is string {
  if (
    typeof value !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/.test(value)
  )
    invalid();
}
function revision(value: unknown): asserts value is number {
  if (
    !Number.isSafeInteger(value) ||
    (value as number) < 0 ||
    (value as number) >= 2147483647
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

export class CommercialOnboardingService {
  constructor(private readonly ports: CommercialOnboardingDependencies) {}
  #qualification(tenant: string, profile: CommercialProfile) {
    if (!this.ports.commercialPolicy)
      throw new ControlRejected(503, "COMMERCIAL_POLICY_UNCONFIGURED");
    return this.ports.commercialPolicy.assertApproved(tenant, profile, this.ports.clock());
  }
  #assertOfferQualified(
    tenant: string,
    offer: CommercialOffer,
    period?: { starts_at: number; ends_at: number },
  ) {
    const approval = this.#qualification(tenant, offer.profile);
    if (!offer.eligibility_approval)
      throw new ControlRejected(409, "COMMERCIAL_OFFER_REQUALIFICATION_REQUIRED");
    if (canonicalJson(offer.eligibility_approval) !== canonicalJson(approval))
      throw new ControlRejected(409, "COMMERCIAL_QUALIFICATION_CHANGED");
    if (period && (period.starts_at < approval.approved_at || period.ends_at > approval.expires_at))
      throw new ControlRejected(409, "COMMERCIAL_QUALIFICATION_PERIOD_MISMATCH");
  }
  async #authorize(
    actor: ControlIdentity,
    tenant: string,
    action: "read" | "operator" | "accept",
  ) {
    identifier(tenant);
    if (
      actor.development ||
      (action === "operator"
        ? actor.role !== "operator"
        : action === "accept"
          ? actor.role !== "admin" || actor.tenant_id !== tenant
          : actor.role !== "operator" &&
            (!["admin", "editor", "viewer"].includes(actor.role) ||
              actor.tenant_id !== tenant))
    )
      throw new ControlRejected(403, "FORBIDDEN");
    // Outside commercial transactions: validators may use their own pool clients.
    await this.ports.validateActor(actor);
  }
  #safe(value: unknown) {
    assertPublicContent(
      value,
      (candidate) =>
        this.ports.isCredential(candidate) ||
        /\bBearer\s+\S+|-----BEGIN [^\r\n]*PRIVATE KEY(?: BLOCK)?-----/i.test(
          candidate,
        ),
    );
  }
  #record<T>(actor: ControlIdentity, id: string, data: T) {
    return {
      id,
      actor_id: actor.actor_id,
      created_at: this.ports.clock(),
      data,
    };
  }
  async #advance(
    tx: CommercialTransaction,
    actor: ControlIdentity,
    head: CommercialHead,
    event: string,
    target: string,
  ) {
    head.revision++;
    await tx.append(
      "audit",
      this.#record(actor, String(head.revision), { event, target }),
    );
    await tx.setHead(head);
  }
  async #profile(reader: CommercialReader, head: CommercialHead) {
    if (head.profile_revision === null) return null;
    return (
      (
        await reader.get<StoredCommercialProfile>(
          "profile",
          String(head.profile_revision),
        )
      )?.data ?? null
    );
  }
  async #operation(
    reader: CommercialReader,
    id: string | null,
  ): Promise<CommercialActivation | null> {
    if (!id) return null;
    return (
      (await reader.get<CommercialActivation>("completion", id))?.data ??
      (await reader.get<StoredActivation>("activation", id))?.data.activation ??
      null
    );
  }
  async status(
    actor: ControlIdentity,
    tenant: string,
    offset = 0,
  ): Promise<CommercialOnboardingStatus> {
    await this.#authorize(actor, tenant, "read");
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 2147483647)
      invalid();
    return this.ports.repository.read(tenant, async (reader) => {
      const head = await reader.head();
      const profile = await this.#profile(reader, head);
      const offers = await reader.list<StoredOffer>("offer", offset, 20);
      return {
        revision: head.revision,
        profile: profile?.public ?? null,
        offers: await Promise.all(
          offers.map(async (record) => ({
            offer: record.data.offer,
            acceptance:
              (await reader.get<CommercialAcceptance>("acceptance", record.id))
                ?.data ?? null,
          })),
        ),
        pending_activation: await this.#operation(reader, head.pending_id),
        current_activation: await this.#operation(reader, head.current_id),
        collection: "not_enabled",
      };
    });
  }
  async offer(actor: ControlIdentity, tenant: string, id: string) {
    await this.#authorize(actor, tenant, "read");
    identifier(id);
    return this.ports.repository.read(tenant, async (reader) => {
      const record = await reader.get<StoredOffer>("offer", id);
      if (!record) throw new ControlRejected(404, "COMMERCIAL_OFFER_NOT_FOUND");
      return {
        offer: record.data.offer,
        acceptance:
          (await reader.get<CommercialAcceptance>("acceptance", id))?.data ??
          null,
      };
    });
  }
  async configure(
    actor: ControlIdentity,
    tenant: string,
    source: CommercialProfileChange,
  ): Promise<CommercialProfile> {
    await this.#authorize(actor, tenant, "operator");
    fields(
      source,
      [
        "revision",
        "legal_name",
        "billing_address",
        "jurisdiction",
        "currency",
        "minor_unit_exponent",
        "tax_treatment",
        "payment_terms",
        "runtime_placement",
        "contract_refs",
      ],
      ["source_ref", "private_business_note"],
    );
    revision(source.revision);
    text(source.legal_name, 300);
    text(source.billing_address);
    text(source.jurisdiction, 200);
    text(source.tax_treatment);
    text(source.payment_terms);
    if (
      typeof source.currency !== "string" ||
      !/^[A-Z]{3}$/.test(source.currency) ||
      billingCurrencyExponent(source.currency) !== source.minor_unit_exponent ||
      !["managed_gcp", "customer_premises", "hybrid"].includes(
        source.runtime_placement,
      ) ||
      !Array.isArray(source.contract_refs) ||
      source.contract_refs.length > 20
    )
      invalid();
    source.contract_refs.forEach(identifier);
    if (new Set(source.contract_refs).size !== source.contract_refs.length)
      invalid();
    if (source.source_ref !== undefined) identifier(source.source_ref);
    if (source.private_business_note !== undefined)
      text(source.private_business_note);
    this.#safe(source);
    return this.ports.repository.transaction(tenant, async (tx) => {
      const head = await tx.head();
      if (head.revision !== source.revision) conflict();
      const { source_ref, private_business_note, ...publicFields } = source;
      const profile: CommercialProfile = {
        ...publicFields,
        revision: head.revision + 1,
      };
      await tx.append(
        "profile",
        this.#record(actor, String(profile.revision), {
          public: profile,
          ...(source_ref === undefined ? {} : { source_ref }),
          ...(private_business_note === undefined
            ? {}
            : { private_business_note }),
        } satisfies StoredCommercialProfile),
      );
      head.profile_revision = profile.revision;
      await this.#advance(
        tx,
        actor,
        head,
        "profile_configured",
        String(profile.revision),
      );
      return profile;
    });
  }
  async publishOffer(
    actor: ControlIdentity,
    tenant: string,
    source: CommercialOfferRequest,
  ): Promise<CommercialOffer> {
    await this.#authorize(actor, tenant, "operator");
    fields(source, ["id", "revision", "profile_revision", "plan"]);
    identifier(source.id);
    revision(source.revision);
    revision(source.profile_revision);
    this.#safe(source);
    const check = async (reader: CommercialReader) => {
      const existing = await reader.get<StoredOffer>("offer", source.id);
      if (existing) {
        if (canonicalJson(existing.data.request) !== canonicalJson(source))
          throw new ControlRejected(409, "COMMERCIAL_OFFER_IMMUTABLE");
        return {
          existing: existing.data.offer,
          profile: existing.data.offer.profile,
        };
      }
      const head = await reader.head();
      if (
        head.revision !== source.revision ||
        head.profile_revision !== source.profile_revision
      )
        conflict();
      const profile = await this.#profile(reader, head);
      if (!profile)
        throw new ControlRejected(409, "COMMERCIAL_PROFILE_REQUIRED");
      if (
        !source.plan ||
        source.plan.currency !== profile.public.currency ||
        source.plan.minor_unit_exponent !==
          profile.public.minor_unit_exponent ||
        source.plan.tax_terms !== profile.public.tax_treatment
      )
        invalid();
      return {
        existing: null, profile: profile.public,
        approval: this.#qualification(tenant, profile.public),
      };
    };
    const before = await this.ports.repository.read(tenant, check);
    if (before.existing) return before.existing;
    // Independent finance commit. A later CAS conflict can leave an unused immutable
    // plan, never an entitlement or subscription charge. Retry with a fresh offer ID.
    const plan = await this.ports.billing.plan(actor, tenant, source.plan);
    return this.ports.repository.transaction(tenant, async (tx) => {
      const checked = await check(tx);
      if (checked.existing) return checked.existing;
      const offer: CommercialOffer = {
        id: source.id,
        created_at: this.ports.clock(),
        profile: checked.profile,
        plan: plan.data,
        eligibility_approval: checked.approval,
      };
      await tx.append(
        "offer",
        this.#record(actor, source.id, {
          request: source,
          offer,
        } satisfies StoredOffer),
      );
      await this.#advance(
        tx,
        actor,
        await tx.head(),
        "offer_published",
        source.id,
      );
      return offer;
    });
  }
  async accept(
    actor: ControlIdentity,
    tenant: string,
    source: CommercialAcceptanceRequest,
  ): Promise<CommercialAcceptance> {
    await this.#authorize(actor, tenant, "accept");
    fields(source, ["revision", "offer_id"]);
    revision(source.revision);
    identifier(source.offer_id);
    return this.ports.repository.transaction(tenant, async (tx) => {
      const existing = await tx.get<CommercialAcceptance>(
        "acceptance",
        source.offer_id,
      );
      if (existing) return existing.data;
      const head = await tx.head();
      if (head.revision !== source.revision) conflict();
      const offer = (await tx.get<StoredOffer>("offer", source.offer_id))?.data.offer;
      if (!offer) throw new ControlRejected(404, "COMMERCIAL_OFFER_NOT_FOUND");
      this.#assertOfferQualified(tenant, offer);
      const acceptance: CommercialAcceptance = {
        offer_id: source.offer_id,
        actor_id: actor.actor_id,
        accepted_at: this.ports.clock(),
      };
      await tx.append(
        "acceptance",
        this.#record(actor, source.offer_id, acceptance),
      );
      await this.#advance(tx, actor, head, "offer_accepted", source.offer_id);
      return acceptance;
    });
  }
  async activate(
    actor: ControlIdentity,
    tenant: string,
    source: CommercialActivationRequest,
  ): Promise<CommercialActivation> {
    await this.#authorize(actor, tenant, "operator");
    fields(source, [
      "id",
      "revision",
      "offer_id",
      "state",
      "starts_at",
      "ends_at",
      "reason",
    ]);
    identifier(source.id);
    identifier(source.offer_id);
    revision(source.revision);
    epoch(source.starts_at);
    epoch(source.ends_at);
    text(source.reason);
    if (
      !["active", "suspended"].includes(source.state) ||
      source.ends_at <= source.starts_at ||
      source.ends_at - source.starts_at > 366 * 86400
    )
      invalid();
    this.#safe(source);
    const previous = await this.ports.repository.read(tenant, (reader) =>
      reader.get<StoredActivation>("activation", source.id),
    );
    if (previous) {
      if (canonicalJson(previous.data.request) !== canonicalJson(source))
        throw new ControlRejected(409, "COMMERCIAL_ACTIVATION_IMMUTABLE");
      return this.reconcile(actor, tenant, source.id);
    }
    if (source.state === "active")
      await this.ports.assertWorkspaceEligible(tenant);
    const billing = await this.ports.billing.status(actor, tenant);
    await this.ports.repository.transaction(tenant, async (tx) => {
      const duplicate = await tx.get<StoredActivation>("activation", source.id);
      if (duplicate) {
        if (canonicalJson(duplicate.data.request) !== canonicalJson(source))
          throw new ControlRejected(409, "COMMERCIAL_ACTIVATION_IMMUTABLE");
        return;
      }
      const head = await tx.head();
      if (head.pending_id)
        throw new ControlRejected(409, "COMMERCIAL_ACTIVATION_PENDING");
      if (head.revision !== source.revision) conflict();
      const offer = (await tx.get<StoredOffer>("offer", source.offer_id))?.data
        .offer;
      if (!offer) throw new ControlRejected(404, "COMMERCIAL_OFFER_NOT_FOUND");
      if (!(await tx.get("acceptance", source.offer_id)))
        throw new ControlRejected(409, "COMMERCIAL_ACCEPTANCE_REQUIRED");
      if (source.state === "active") this.#assertOfferQualified(tenant, offer, source);
      const current = await this.#operation(tx, head.current_id);
      if (
        source.state === "suspended" &&
        (!current ||
          current.offer_id !== source.offer_id ||
          current.period.starts_at !== source.starts_at ||
          current.period.ends_at !== source.ends_at)
      )
        throw new ControlRejected(409, "COMMERCIAL_SUSPENSION_CONFLICT");
      // Reusing a period preserves subscription deduplication on suspension/resume.
      const samePeriod =
        current?.offer_id === source.offer_id &&
        current.period.starts_at === source.starts_at &&
        current.period.ends_at === source.ends_at;
      const activation: CommercialActivation = {
        id: source.id,
        offer_id: source.offer_id,
        state: source.state,
        period: samePeriod
          ? current.period
          : {
              id: `commercial.${source.id}`,
              plan_id: offer.plan.id,
              starts_at: source.starts_at,
              ends_at: source.ends_at,
            },
        entitlement_id: `commercial.${source.id}`,
        entitlement_revision: billing.entitlement?.revision ?? 0,
        reason: source.reason,
        requested_at: this.ports.clock(),
        requested_by: actor.actor_id,
        phase: "pending",
      };
      // Reject a known period conflict before claiming. Finance remains the
      // authority and its CAS also catches changes after this status snapshot.
      if (
        billing.entitlement &&
        billing.entitlement.period.id !== activation.period.id &&
        (activation.period.starts_at < billing.entitlement.period.ends_at ||
          this.ports.clock() < billing.entitlement.period.ends_at)
      )
        throw new ControlRejected(409, "COMMERCIAL_PERIOD_CONFLICT");
      await tx.append(
        "activation",
        this.#record(actor, source.id, {
          request: source,
          activation,
        } satisfies StoredActivation),
      );
      head.pending_id = source.id;
      await this.#advance(tx, actor, head, "activation_claimed", source.id);
    });
    return this.reconcile(actor, tenant, source.id);
  }
  async reconcile(
    actor: ControlIdentity,
    tenant: string,
    id: string,
  ): Promise<CommercialActivation> {
    await this.#authorize(actor, tenant, "operator");
    identifier(id);
    const qualified = await this.ports.repository.read(
      tenant,
      async (reader) => {
        const completed = await reader.get<CommercialActivation>(
          "completion",
          id,
        );
        if (completed) return { operation: completed.data, offer: null };
        const stored = await reader.get<StoredActivation>("activation", id);
        if (!stored)
          throw new ControlRejected(404, "COMMERCIAL_ACTIVATION_NOT_FOUND");
        const head = await reader.head();
        if (head.pending_id !== id) conflict();
        let offer: CommercialOffer | null = null;
        if (stored.data.activation.state === "active") {
          offer = (await reader.get<StoredOffer>("offer", stored.data.activation.offer_id))?.data.offer ?? null;
          if (!offer) throw new ControlRejected(404, "COMMERCIAL_OFFER_NOT_FOUND");
          this.#assertOfferQualified(tenant, offer, stored.data.activation.period);
        }
        return { operation: stored.data.activation, offer };
      },
    );
    const { operation, offer } = qualified;
    if (operation.phase === "completed") return operation;
    if (operation.state === "active") {
      await this.ports.assertWorkspaceEligible(tenant);
      if (!offer) throw new ControlRejected(404, "COMMERCIAL_OFFER_NOT_FOUND");
      this.#assertOfferQualified(tenant, offer, operation.period);
    }
    // No commercial transaction/client/lock is held over finance calls. Stable
    // entitlement and period IDs make a crash after finance commit recoverable.
    await this.ports.billing.entitlement(actor, tenant, {
      id: operation.entitlement_id,
      revision: operation.entitlement_revision,
      period: operation.period,
      state: operation.state,
      reason: operation.reason,
    });
    return this.ports.repository.transaction(tenant, async (tx) => {
      const existing = await tx.get<CommercialActivation>("completion", id);
      if (existing) return existing.data;
      const head = await tx.head();
      if (head.pending_id !== id) conflict();
      const completed: CommercialActivation = {
        ...operation,
        phase: "completed",
      };
      await tx.append("completion", this.#record(actor, id, completed));
      head.pending_id = null;
      head.current_id = id;
      await this.#advance(tx, actor, head, "activation_completed", id);
      return completed;
    });
  }
}

export function createCommercialOnboarding(
  dependencies: CommercialOnboardingDependencies,
) {
  return new CommercialOnboardingService(dependencies);
}
