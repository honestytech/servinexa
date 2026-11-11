import type { ControlIdentity, StudioRole } from "@servinexa/contracts";
import { ControlRejected, requireRole } from "./control-plane.js";
import type { ProductionService } from "./production.js";

export interface BusinessProfile {
  name: string;
  country: string;
  registration_number: string;
  business_address: string;
  representative_name: string;
  representative_email: string;
  service_description: string;
}
export type OnboardingStatus =
  | "draft"
  | "submitted"
  | "under_review"
  | "needs_information"
  | "approved"
  | "rejected"
  | "suspended";
export interface OnboardingCase {
  events?: {
    id: string;
    action: string;
    actor: string;
    reason: string;
    created_at: number;
  }[];
  profile: BusinessProfile;
  status: OnboardingStatus;
  revision: number;
  review_due_at: number | null;
  documents: {
    id?: string;
    content_type?: string;
    size?: number;
    created_at?: number;
    stored?: boolean;
    category: string;
    expires_at: number | null;
    retention_until: number;
  }[];
  members: {
    id: string;
    email: string;
    role: Exclude<StudioRole, "operator">;
  }[];
}
export interface PrivateDocumentUpload {
  revision: number;
  category: string;
  content_type: string;
  expires_at: number | null;
  bytes: Uint8Array;
}
export interface PrivateDocuments {
  upload(actor: ControlIdentity, source: PrivateDocumentUpload): Promise<void>;
  download(
    actor: ControlIdentity,
    tenant: string,
    id: string,
  ): Promise<{ bytes: Uint8Array; content_type: string }>;
  remove(actor: ControlIdentity, id: string, revision: number): Promise<void>;
}
export interface PlatformRepository {
  onboarding<T>(
    tenant: string,
    work: (
      record: OnboardingCase,
      audit: (action: string, reason?: string) => void,
    ) => T,
    actor: string,
  ): Promise<T>;
  members(
    tenant: string,
  ): Promise<{ id: string; email: string; role: string }[]>;
  membership(
    issuer: string,
    subject: string,
    verifiedEmail: string,
  ): Promise<
    | { id: string; tenant_id: string; role: Exclude<StudioRole, "operator"> }
    | undefined
  >;
}
const limits: Record<keyof BusinessProfile, number> = {
  name: 120,
  country: 2,
  registration_number: 120,
  business_address: 500,
  representative_name: 120,
  representative_email: 254,
  service_description: 2000,
};
export function businessProfile(source: unknown): BusinessProfile {
  if (
    !source ||
    typeof source !== "object" ||
    Array.isArray(source) ||
    Object.keys(source).some((key) => !Object.hasOwn(limits, key))
  )
    throw new ControlRejected(422, "INVALID_PROFILE");
  const result = {} as BusinessProfile;
  for (const key of Object.keys(limits) as (keyof BusinessProfile)[]) {
    const value = (source as Record<string, unknown>)[key] ?? "";
    if (
      typeof value !== "string" ||
      !value.isWellFormed() ||
      Array.from(value.trim()).length > limits[key]
    )
      throw new ControlRejected(422, "INVALID_PROFILE");
    result[key] = value.trim();
  }
  if (
    !result.name ||
    !/^[A-Z]{2}$/.test(result.country) ||
    !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(result.representative_email)
  )
    throw new ControlRejected(422, "INVALID_PROFILE");
  return result;
}
const transitions: Record<
  Exclude<OnboardingStatus, "draft" | "submitted">,
  OnboardingStatus[]
> = {
  under_review: ["submitted"],
  approved: ["under_review"],
  needs_information: ["submitted", "under_review", "approved"],
  rejected: ["under_review"],
  suspended: ["approved"],
};
export class PlatformService {
  constructor(
    readonly repository: PlatformRepository,
    readonly clock: () => number,
    readonly requirements: Readonly<Record<string, readonly string[]>>,
    readonly newId: () => string,
    readonly production?: ProductionService,
    readonly documents?: PrivateDocuments,
  ) {
    if (
      !requirements.default ||
      Object.values(requirements).some(
        (items) =>
          items.length > 20 ||
          items.some((id) => !/^[a-z][a-z0-9_]{0,63}$/.test(id)),
      )
    )
      throw new Error("Explicit bounded document requirements required");
  }
  #snapshot(record: OnboardingCase) {
    return {
      ...record,
      approval_mode: "external" as const,
      requirements:
        this.requirements[record.profile.country] ?? this.requirements.default,
      production_allowed: false as const,
      production_configured: !!this.production,
      documents_configured: !!this.documents,
    };
  }
  #revision(record: OnboardingCase, revision: number) {
    if (!Number.isSafeInteger(revision) || revision < 1)
      throw new ControlRejected(422, "INVALID_REVISION");
    if (record.revision !== revision)
      throw new ControlRejected(409, "ONBOARDING_CONFLICT");
  }
  #submission(record: OnboardingCase) {
    businessProfile(record.profile);
    if (
      [
        "registration_number",
        "business_address",
        "representative_name",
        "service_description",
      ].some((key) => !record.profile[key as keyof BusinessProfile]?.trim())
    )
      throw new ControlRejected(409, "INCOMPLETE_PROFILE");
    const available = record.documents
      .filter(
        (doc) =>
          (doc.expires_at === null || doc.expires_at > this.clock()) &&
          doc.retention_until > this.clock() &&
          doc.stored !== false,
      )
      .map((doc) => doc.category);
    if (
      (this.requirements[record.profile.country] ??
        this.requirements.default)!.some((key) => !available.includes(key))
    )
      throw new ControlRejected(409, "DOCUMENTS_REQUIRED");
  }
  async get(actor: ControlIdentity, tenant = requireRole(actor)) {
    if (actor.role !== "operator" && tenant !== requireRole(actor))
      throw new ControlRejected(403, "FORBIDDEN");
    const snapshot = await this.repository.onboarding(
      tenant,
      (record) => this.#snapshot(record),
      actor.actor_id,
    );
    if (!this.production) return snapshot;
    const production = await this.production.status(actor, tenant);
    return {
      ...snapshot,
      production_allowed: production.production_allowed,
      workspace_approval: production.workspace_approval ?? null,
      workspace_approval_current:
        production.workspace_approval_current === true,
    };
  }
  async save(actor: ControlIdentity, source: unknown, revision: number) {
    const tenant = requireRole(actor, true, true),
      profile = businessProfile(source);
    return this.repository.onboarding(
      tenant,
      (record, audit) => {
        this.#revision(record, revision);
        if (["submitted", "under_review"].includes(record.status))
          throw new ControlRejected(409, "SUBMISSION_LOCKED");
        record.profile = profile;
        record.status = "draft";
        record.review_due_at = null;
        record.revision++;
        audit("profile.updated");
        return this.#snapshot(record);
      },
      actor.actor_id,
    );
  }
  async submit(actor: ControlIdentity, revision: number) {
    const tenant = requireRole(actor, true, true);
    return this.repository.onboarding(
      tenant,
      (record, audit) => {
        this.#revision(record, revision);
        if (["submitted", "under_review"].includes(record.status))
          throw new ControlRejected(409, "SUBMISSION_LOCKED");
        this.#submission(record);
        record.status = "submitted";
        record.review_due_at = null;
        record.revision++;
        audit("onboarding.submitted");
        return this.#snapshot(record);
      },
      actor.actor_id,
    );
  }
  async review(
    actor: ControlIdentity,
    tenant: string,
    source: {
      revision: number;
      status: keyof typeof transitions;
      reason: string;
      review_due_at?: number | null;
    },
  ) {
    if (actor.role !== "operator")
      throw new ControlRejected(403, "OPERATOR_REQUIRED");
    if (
      !source.reason?.trim() ||
      source.reason.length > 2000 ||
      !Object.hasOwn(transitions, source.status)
    )
      throw new ControlRejected(422, "INVALID_DECISION");
    return this.repository.onboarding(
      tenant,
      (record, audit) => {
        this.#revision(record, source.revision);
        if (!transitions[source.status].includes(record.status))
          throw new ControlRejected(409, "INVALID_TRANSITION");
        let due: number | null = null;
        if (source.status === "approved") {
          this.#submission(record);
          if (
            !source.review_due_at ||
            !Number.isFinite(source.review_due_at) ||
            source.review_due_at <= this.clock()
          )
            throw new ControlRejected(409, "REVIEW_DATE_REQUIRED");
          due = Math.min(
            source.review_due_at,
            this.clock() + 365 * 86400,
            ...record.documents.flatMap((doc) =>
              doc.expires_at === null
                ? [doc.retention_until]
                : [doc.retention_until, doc.expires_at],
            ),
          );
          if (due <= this.clock())
            throw new ControlRejected(409, "DOCUMENTS_EXPIRED");
        }
        record.status = source.status;
        record.review_due_at = due;
        record.revision++;
        audit("onboarding." + source.status, source.reason.trim());
        return this.#snapshot(record);
      },
      actor.actor_id,
    );
  }
  async members(actor: ControlIdentity, tenant = requireRole(actor)) {
    if (actor.role !== "operator" && tenant !== requireRole(actor))
      throw new ControlRejected(403, "FORBIDDEN");
    return { items: await this.repository.members(tenant) };
  }
  #approved(record: OnboardingCase) {
    if (
      record.status !== "approved" ||
      !record.review_due_at ||
      record.review_due_at <= this.clock() ||
      record.documents.some(
        (doc) =>
          (doc.expires_at !== null && doc.expires_at <= this.clock()) ||
          doc.retention_until <= this.clock(),
      )
    )
      throw new ControlRejected(403, "APPROVAL_REQUIRED");
  }
  #memberAdmin(actor: ControlIdentity, record: OnboardingCase) {
    if (
      actor.actor_id.startsWith("member.") &&
      !record.members.some(
        (member) =>
          member.id === actor.actor_id.slice(7) && member.role === "admin",
      )
    )
      throw new ControlRejected(403, "FORBIDDEN");
  }
  async invite(
    actor: ControlIdentity,
    tenant: string,
    email: string,
    role: Exclude<StudioRole, "operator">,
  ) {
    if (!/^[A-Za-z0-9_.-]{1,64}$/.test(tenant))
      throw new ControlRejected(403, "FORBIDDEN");
    if (actor.role !== "operator" && tenant !== requireRole(actor, true, true))
      throw new ControlRejected(403, "FORBIDDEN");
    if (
      typeof email !== "string" ||
      email.length > 254 ||
      !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim()) ||
      !["admin", "editor", "viewer"].includes(role)
    )
      throw new ControlRejected(422, "INVALID_INVITATION");
    return this.repository.onboarding(
      tenant,
      (record, audit) => {
        this.#memberAdmin(actor, record);
        this.#approved(record);
        const member = {
          id: this.newId(),
          email: email.trim().toLowerCase(),
          role,
        };
        if (
          record.members.some(
            (item) => item.email.toLowerCase() === member.email,
          )
        )
          throw new ControlRejected(409, "MEMBER_CONFLICT");
        record.members.push(member);
        audit("member.invited");
        return {
          ...member,
          invitation_delivery_enabled: false,
          production_allowed: false,
        };
      },
      actor.actor_id,
    );
  }
  async changeMember(
    actor: ControlIdentity,
    id: string,
    role: Exclude<StudioRole, "operator"> | null,
  ) {
    const tenant = requireRole(actor, true, true);
    if (role !== null && !["admin", "editor", "viewer"].includes(role))
      throw new ControlRejected(422, "INVALID_ROLE");
    return this.repository.onboarding(
      tenant,
      (record, audit) => {
        this.#memberAdmin(actor, record);
        const member = record.members.find((item) => item.id === id);
        if (!member) throw new ControlRejected(404, "NOT_FOUND");
        if (
          member.role === "admin" &&
          role !== "admin" &&
          record.members.filter((item) => item.role === "admin").length <= 1
        )
          throw new ControlRejected(409, "LAST_ADMIN_REQUIRED");
        if (role === null)
          record.members = record.members.filter((item) => item.id !== id);
        else {
          this.#approved(record);
          member.role = role;
        }
        audit(role === null ? "member.removed" : "member.role_changed");
        return { updated: true, production_allowed: false };
      },
      actor.actor_id,
    );
  }
}
