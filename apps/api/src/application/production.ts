import {
  canonicalJson,
  digest,
  parseExperience,
  parseJson,
  type ControlIdentity,
  type ProductionGrant,
  type ProductionStatus,
} from "@servinexa/contracts";
import { ControlRejected, requireRole } from "./control-plane.js";
import type { ChannelPublication } from "./channels.js";
import { businessProfile, type OnboardingCase } from "./platform.js";
import type { BillingEntitlementReader } from "./billing.js";

export interface ProductionActivation {
  revision: number;
  state: "active" | "suspended";
  onboarding_revision: number;
  verification_digest: string;
  evidence_ref: string;
  expires_at: number;
  grants: ProductionGrant[];
}
export interface ProductionRecord {
  onboarding: OnboardingCase;
  bound_admin: boolean;
  publications: ChannelPublication[];
  activation?: ProductionActivation;
  billing?: BillingEntitlementReader;
  revalidateActor?: (actor: ControlIdentity) => Promise<void>;
}
export interface ProductionRepository {
  transaction<T>(
    tenant: string,
    work: (
      record: ProductionRecord,
      save: (
        activation: ProductionActivation,
        actor: string,
        reason: string,
      ) => Promise<void>,
    ) => Promise<T>,
  ): Promise<T>;
}
export type ProductionAdmission = "new_conversation" | "admitted_conversation";
export function productionPublication(publication: ChannelPublication) {
  const { binding, version } = publication;
  const definition = parseExperience(parseJson(version.definition));
  if (
    binding.channel !== "web_chat" ||
    binding.execution_mode !== "production" ||
    !binding.enabled ||
    binding.local_active ||
    binding.version_id !== version.id ||
    Object.keys(binding.responses ?? {}).length ||
    canonicalJson(parseJson(version.capabilities)) !== "[]" ||
    Object.keys(definition.capability_refs).length ||
    Object.values(definition.nodes).some((node) => node.type === "action")
  )
    throw new ControlRejected(409, "PRODUCTION_PUBLICATION_UNSUPPORTED");
}
const grantFor = (publication: ChannelPublication): ProductionGrant => ({
  binding_id: publication.binding.id,
  version_id: publication.version.id,
  fingerprint: digest({
    binding: publication.binding,
    version: publication.version,
  }),
});
const verificationDigest = (record: ProductionRecord) =>
  digest({
    profile: record.onboarding.profile,
    documents: record.onboarding.documents
      .map((document) => canonicalJson(document))
      .sort(),
  });
export class ProductionService {
  constructor(
    readonly repository: ProductionRepository,
    readonly clock: () => number,
    readonly requirements: Readonly<Record<string, readonly string[]>>,
    readonly validateActor: (
      actor: ControlIdentity,
      record?: ProductionRecord,
    ) => Promise<void>,
    readonly billingAdmission?: (
      tenant: string,
      scoped?: BillingEntitlementReader,
    ) => Promise<void>,
  ) {
    if (!requirements.default?.length)
      throw new Error("Production evidence requirements required");
  }
  #blockers(record: ProductionRecord): string[] {
    const { onboarding } = record,
      now = this.clock(),
      blockers: string[] = [];
    if (
      onboarding.status !== "approved" ||
      !onboarding.review_due_at ||
      onboarding.review_due_at <= now
    )
      blockers.push("VERIFICATION_REQUIRED");
    try {
      businessProfile(onboarding.profile);
      if (Object.values(onboarding.profile).some((value) => !value.trim()))
        throw new Error("Incomplete profile");
    } catch {
      blockers.push("INCOMPLETE_PROFILE");
    }
    const required =
      this.requirements[onboarding.profile.country] ??
      this.requirements.default!;
    if (
      required.some(
        (category) =>
          !onboarding.documents.some(
            (doc) =>
              doc.category === category &&
              doc.stored !== false &&
              (doc.expires_at === null || doc.expires_at > now) &&
              doc.retention_until > now,
          ),
      ) ||
      onboarding.documents.some(
        (doc) =>
          (doc.expires_at !== null && doc.expires_at <= now) ||
          doc.retention_until <= now,
      )
    )
      blockers.push("DOCUMENTS_REQUIRED");
    if (!record.bound_admin) blockers.push("BOUND_ADMIN_REQUIRED");
    return blockers;
  }
  #status(record: ProductionRecord): ProductionStatus {
    const activation = record.activation,
      blockers = this.#blockers(record);
    const candidates = record.publications.flatMap((publication) => {
      try {
        if (publication.binding.website_chat?.enabled === false) return [];
        productionPublication(publication);
        return [
          {
            ...grantFor(publication),
            name: publication.binding.name,
            ...(publication.binding.website_chat
              ? {
                  audience: "website_visitors" as const,
                  origins: publication.binding.website_chat.origins,
                }
              : {}),
          },
        ];
      } catch {
        return [];
      }
    });
    if (activation?.state === "active") {
      if (activation.expires_at <= this.clock())
        blockers.push("ACTIVATION_EXPIRED");
      if (
        activation.onboarding_revision !== record.onboarding.revision ||
        activation.verification_digest !== verificationDigest(record)
      )
        blockers.push("VERIFICATION_CHANGED");
      if (
        !activation.grants.length ||
        activation.grants.some(
          (grant) =>
            !candidates.some(
              (candidate) =>
                canonicalJson(grant) ===
                canonicalJson({
                  binding_id: candidate.binding_id,
                  version_id: candidate.version_id,
                  fingerprint: candidate.fingerprint,
                }),
            ),
        )
      )
        blockers.push("PUBLICATION_CHANGED");
    }
    const allowed = activation?.state === "active" && !blockers.length;
    return {
      configured: true,
      production_allowed: allowed,
      state:
        activation?.state === "active"
          ? allowed
            ? "active"
            : "blocked"
          : (activation?.state ?? "inactive"),
      revision: activation?.revision ?? 0,
      expires_at: activation?.expires_at ?? null,
      blockers,
      grants: activation?.grants ?? [],
      candidates,
    };
  }
  #authorize(actor: ControlIdentity, tenant: string, edit: boolean) {
    if (
      actor.development ||
      (edit
        ? actor.role !== "operator"
        : actor.role !== "operator" && requireRole(actor) !== tenant)
    )
      throw new ControlRejected(403, "FORBIDDEN");
  }
  async status(actor: ControlIdentity, tenant: string) {
    this.#authorize(actor, tenant, false);
    return this.repository.transaction(tenant, async (record) => {
      await this.validateActor(actor, record);
      return this.#admissionStatus(record, tenant);
    });
  }
  async #admissionStatus(record: ProductionRecord, tenant: string) {
    const status = this.#status(record);
    try {
      await this.billingAdmission?.(tenant, record.billing);
    } catch (error) {
      if (!(error instanceof ControlRejected) || error.status !== 403)
        throw error;
      status.production_allowed = false;
      if (status.state === "active") status.state = "blocked";
      status.blockers.push(error.code);
    }
    return status;
  }
  async assertVerified(actor: ControlIdentity) {
    const tenant = requireRole(actor, false, true);
    this.#authorize(actor, tenant, false);
    return this.repository.transaction(tenant, async (record) => {
      await this.validateActor(actor, record);
      if (this.#blockers(record).length)
        throw new ControlRejected(403, "PRODUCTION_VERIFICATION_REQUIRED");
    });
  }
  async change(
    actor: ControlIdentity,
    tenant: string,
    source: {
      revision: number;
      state: "active" | "suspended";
      reason: string;
      evidence_ref?: string;
      expires_at?: number;
      grants?: { binding_id: string; version_id: string }[];
    },
  ) {
    this.#authorize(actor, tenant, true);
    if (
      !Number.isSafeInteger(source.revision) ||
      source.revision < 0 ||
      !["active", "suspended"].includes(source.state) ||
      typeof source.reason !== "string" ||
      !source.reason.trim() ||
      source.reason.length > 2000
    )
      throw new ControlRejected(422, "INVALID_ACTIVATION");
    return this.repository.transaction(tenant, async (record, save) => {
      await this.validateActor(actor, record);
      if ((record.activation?.revision ?? 0) !== source.revision)
        throw new ControlRejected(409, "ACTIVATION_CONFLICT");
      let activation: ProductionActivation;
      if (source.state === "active") {
        const status = this.#status(record),
          now = this.clock();
        if (this.#blockers(record).length)
          throw new ControlRejected(409, "PRODUCTION_PREREQUISITES_REQUIRED");
        if (
          !source.evidence_ref ||
          !/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,199}$/.test(source.evidence_ref) ||
          !Number.isFinite(source.expires_at) ||
          source.expires_at! <= now ||
          source.expires_at! > now + 30 * 86400 ||
          source.expires_at! > record.onboarding.review_due_at! ||
          record.onboarding.documents.some(
            (doc) =>
              source.expires_at! >
              Math.min(doc.expires_at ?? Infinity, doc.retention_until),
          ) ||
          !Array.isArray(source.grants) ||
          !source.grants.length ||
          source.grants.length > 20 ||
          new Set(source.grants.map((grant) => grant.binding_id)).size !==
            source.grants.length
        )
          throw new ControlRejected(422, "INVALID_ACTIVATION");
        const grants = source.grants.map((requested) => {
          const candidate = status.candidates.find(
            (item) =>
              item.binding_id === requested.binding_id &&
              item.version_id === requested.version_id,
          );
          if (!candidate)
            throw new ControlRejected(
              409,
              "PRODUCTION_PUBLICATION_UNSUPPORTED",
            );
          return {
            binding_id: candidate.binding_id,
            version_id: candidate.version_id,
            fingerprint: candidate.fingerprint,
          };
        });
        activation = {
          revision: source.revision + 1,
          state: "active",
          onboarding_revision: record.onboarding.revision,
          verification_digest: verificationDigest(record),
          evidence_ref: source.evidence_ref,
          expires_at: source.expires_at!,
          grants,
        };
      } else {
        if (!record.activation)
          throw new ControlRejected(409, "ACTIVATION_REQUIRED");
        activation = {
          ...record.activation,
          revision: source.revision + 1,
          state: "suspended",
        };
      }
      await save(activation, actor.actor_id, source.reason.trim());
      record.activation = activation;
      return this.#admissionStatus(record, tenant);
    });
  }
  async execute<T>(
    publication: ChannelPublication,
    actor: ControlIdentity,
    work: () => Promise<T>,
    admission: ProductionAdmission = "new_conversation",
  ): Promise<T> {
    this.#authorize(actor, publication.tenant_id, false);
    if (actor.role === "operator") throw new ControlRejected(403, "FORBIDDEN");
    return this.executeApprovedPublication(
      publication,
      work,
      (record) => this.validateActor(actor, record),
      admission,
    );
  }
  // Anonymous adapters must authenticate their own scoped session before entering here.
  async executeApprovedPublication<T>(
    publication: ChannelPublication,
    work: () => Promise<T>,
    validate?: (record: ProductionRecord) => Promise<void>,
    admission: ProductionAdmission = "new_conversation",
  ): Promise<T> {
    return this.repository.transaction(
      publication.tenant_id,
      async (record) => {
        await validate?.(record);
        const status = this.#status(record);
        if (
          !status.production_allowed ||
          !status.grants.some(
            (grant) =>
              canonicalJson(grant) === canonicalJson(grantFor(publication)),
          )
        )
          throw new ControlRejected(403, "PRODUCTION_NOT_ALLOWED");
        productionPublication(publication);
        if (admission === "new_conversation")
          await this.billingAdmission?.(publication.tenant_id, record.billing);
        return work();
      },
    );
  }
}
