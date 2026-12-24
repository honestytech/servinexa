import {
  canonicalJson,
  digest,
  parseExperience,
  parseJson,
  parseCapability,
  type ControlIdentity,
  type ProductionGrant,
  type ProductionStatus,
  type WorkspaceApproval,
  type WorkspaceApprovalEvent,
  type WorkspaceApprovalChange,
} from "@servinexa/contracts";
import { ControlRejected, requireRole } from "./control-plane.js";
import type { ChannelPublication } from "./channels.js";
import type { OnboardingCase } from "./platform.js";
import type { BillingEntitlementReader } from "./billing.js";

export interface ProductionActivation {
  revision: number;
  state: "active" | "suspended";
  // Retained JSON key; new releases bind this to the external approval revision.
  onboarding_revision: number;
  verification_digest: string;
  evidence_ref: string;
  expires_at: number;
  grants: ProductionGrant[];
}
export interface ProductionAuthorityRecord {
  /** Opaque persistence transaction; only the owning adapter may use it. */
  transaction?: unknown;
  billing?: BillingEntitlementReader;
  revalidateActor?: (actor: ControlIdentity) => Promise<void>;
}
export interface ProductionRecord extends ProductionAuthorityRecord {
  workspace_suspended?: boolean;
  workspace_approval?: WorkspaceApproval;
  workspace_approval_events?: WorkspaceApprovalEvent[];
  loadApprovalEvents?: () => Promise<WorkspaceApprovalEvent[]>;
  onboarding: OnboardingCase;
  bound_admin: boolean;
  publications: ChannelPublication[];
  activation?: ProductionActivation;
}
export interface ProductionRepository {
  guard?<T>(
    tenant: string,
    work: (record: ProductionRecord) => Promise<T>,
  ): Promise<T>;
  transaction<T>(
    tenant: string,
    work: (
      record: ProductionRecord,
      save: (
        activation: ProductionActivation,
        actor: string,
        reason: string,
      ) => Promise<void>,
      saveApproval?: (
        approval: WorkspaceApproval,
        actor: string,
        reason: string,
      ) => Promise<void>,
    ) => Promise<T>,
  ): Promise<T>;
}
export type ProductionAdmission = "new_conversation" | "admitted_conversation";
export class ProductionGrantExpired extends ControlRejected {
  constructor() {
    super(403, "PRODUCTION_NOT_ALLOWED");
  }
}
export interface ProductionExecutionFence {
  source?: "static";
  provider_connection_id: string;
  provider_revision: number;
  configuration_digest: string;
  pending_event_key?: string;
}
export interface ProductionScopedAdmission {
  guard<T>(
    publication: ChannelPublication,
    work: (
      result: "absent" | "allowed" | "denied",
      authority: ProductionAuthorityRecord,
      legacy: <R>(action: (record: ProductionRecord) => Promise<R>) => Promise<R>,
    ) => Promise<T>,
    fence?: ProductionExecutionFence,
  ): Promise<T>;
}
export function productionPublication(publication: ChannelPublication) {
  const { binding, version } = publication;
  const definition = parseExperience(parseJson(version.definition));
  const nativeChannel = ["ussd", "whatsapp"].includes(binding.channel);
  const hybridHttp =
    binding.channel === "web_chat" && binding.runtime_placement === "hybrid";
  const capabilities = parseJson(version.capabilities);
  const parsedCapabilities =
    (nativeChannel || hybridHttp) &&
    Array.isArray(capabilities) &&
    capabilities.length <= 64
      ? capabilities.map(parseCapability)
      : [];
  const nativeCapabilities =
    (nativeChannel || hybridHttp) &&
    Array.isArray(capabilities) &&
    capabilities.length <= 64 &&
    parsedCapabilities.every(
      (capability) =>
        capability.execution.kind === "http" ||
        (nativeChannel && capability.execution.kind === "generic_operation"),
    );
  const unsupportedAction = Object.values(definition.nodes).some((node) => {
    if (node.type !== "action") return false;
    if (hybridHttp) return node.confirmation_required !== true;
    const ref = definition.capability_refs[node.capability];
    if (!ref) return true;
    const capability = parsedCapabilities.find(
      (item) => item.id === ref.id && item.contract_version === ref.version,
    );
    return (
      !capability ||
      (capability.execution.kind === "http" && !node.confirmation_required) ||
      (capability.policy.effect === "write" &&
        (!node.confirmation_required ||
          !capability.policy.confirmation_required))
    );
  });
  if (
    (!nativeChannel && binding.channel !== "web_chat") ||
    binding.execution_mode !== "production" ||
    !binding.enabled ||
    binding.local_active ||
    binding.version_id !== version.id ||
    Object.keys(binding.responses ?? {}).length ||
    (nativeChannel || hybridHttp
      ? !nativeCapabilities || unsupportedAction
      : canonicalJson(capabilities) !== "[]" ||
        Object.keys(definition.capability_refs).length ||
        Object.values(definition.nodes).some(
          (node) => node.type === "action",
        )) ||
    (binding.runtime_placement !== undefined && !hybridHttp)
  )
    throw new ControlRejected(409, "PRODUCTION_PUBLICATION_UNSUPPORTED");
}
export const grantFor = (publication: ChannelPublication): ProductionGrant => {
  // Tester admission policy cannot alter the approved Production content.
  const binding = { ...publication.binding };
  delete binding.sandbox_test_routing;
  return {
    binding_id: publication.binding.id,
    version_id: publication.version.id,
    fingerprint: digest({
      binding,
      version: publication.version,
    }),
  };
};
const verificationDigest = (record: ProductionRecord) =>
  digest({ mode: "external", approval: record.workspace_approval ?? null });
export class ProductionService {
  constructor(
    readonly repository: ProductionRepository,
    readonly clock: () => number,
    readonly requirements: Readonly<Record<string, readonly string[]>>,
    readonly validateActor: (
      actor: ControlIdentity,
      record?: ProductionAuthorityRecord,
    ) => Promise<void>,
    readonly billingAdmission?: (
      tenant: string,
      scoped?: BillingEntitlementReader,
    ) => Promise<void>,
    readonly isCredential: (value: string) => boolean = () => false,
    readonly scopedAdmission?: ProductionScopedAdmission,
  ) {}
  #blockers(record: ProductionRecord): string[] {
    const now = this.clock(),
      blockers: string[] = [];
    if (record.workspace_suspended) blockers.push("TENANT_SUSPENDED");
    const approval = record.workspace_approval;
    if (
      !approval ||
      approval.state !== "approved" ||
      !Number.isSafeInteger(approval.revision) ||
      approval.revision < 1 ||
      typeof approval.reference !== "string" ||
      !/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,199}$/.test(approval.reference) ||
      !approval.approved_by ||
      !Number.isFinite(approval.approved_at) ||
      approval.approved_at > now ||
      !Number.isFinite(approval.expires_at) ||
      approval.expires_at <= now
    )
      blockers.push("WORKSPACE_APPROVAL_REQUIRED");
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
        activation.onboarding_revision !==
          record.workspace_approval?.revision ||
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
      approval_mode: "external",
      workspace_approval: record.workspace_approval ?? null,
      workspace_approval_current: !blockers.includes(
        "WORKSPACE_APPROVAL_REQUIRED",
      ),
      workspace_approval_events: record.workspace_approval_events ?? [],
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
  #read<T>(tenant: string, work: (record: ProductionRecord) => Promise<T>) {
    return this.repository.guard
      ? this.repository.guard(tenant, work)
      : this.repository.transaction(tenant, work);
  }
  async status(actor: ControlIdentity, tenant: string) {
    this.#authorize(actor, tenant, false);
    return this.#read(tenant, async (record) => {
      await this.validateActor(actor, record);
      if (actor.role === "operator" && record.loadApprovalEvents)
        record.workspace_approval_events = await record.loadApprovalEvents();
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
    return this.#read(tenant, async (record) => {
      await this.validateActor(actor, record);
      if (this.#blockers(record).length)
        throw new ControlRejected(403, "PRODUCTION_VERIFICATION_REQUIRED");
    });
  }
  async assertWorkspaceVerified(tenant: string) {
    return this.#read(tenant, async (record) => {
      if (this.#blockers(record).length)
        throw new ControlRejected(403, "PRODUCTION_VERIFICATION_REQUIRED");
    });
  }
  async changeWorkspaceApproval(
    actor: ControlIdentity,
    tenant: string,
    source: WorkspaceApprovalChange,
  ) {
    this.#authorize(actor, tenant, true);
    if (
      !Number.isSafeInteger(source.revision) ||
      source.revision < 0 ||
      !["approved", "revoked"].includes(source.state) ||
      typeof source.reason !== "string" ||
      !source.reason.trim() ||
      source.reason.length > 2000 ||
      !source.reason.isWellFormed() ||
      /\p{Cc}/u.test(source.reason) ||
      this.isCredential(source.reason)
    )
      throw new ControlRejected(422, "INVALID_WORKSPACE_APPROVAL");
    return this.repository.transaction(
      tenant,
      async (record, _save, saveApproval) => {
        await this.validateActor(actor, record);
        if ((record.workspace_approval?.revision ?? 0) !== source.revision)
          throw new ControlRejected(409, "WORKSPACE_APPROVAL_CONFLICT");
        if (!saveApproval)
          throw new ControlRejected(503, "WORKSPACE_APPROVAL_UNAVAILABLE");
        const now = this.clock();
        let approval: WorkspaceApproval;
        if (source.state === "approved") {
          if (
            typeof source.reference !== "string" ||
            !/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,199}$/.test(source.reference) ||
            /^svx_session_/.test(source.reference) ||
            this.isCredential(source.reference) ||
            !Number.isFinite(source.expires_at) ||
            source.expires_at! <= now ||
            source.expires_at! > now + 365 * 86400
          )
            throw new ControlRejected(422, "INVALID_WORKSPACE_APPROVAL");
          approval = {
            revision: source.revision + 1,
            state: "approved",
            reference: source.reference,
            approved_by: actor.actor_id,
            approved_at: now,
            expires_at: source.expires_at!,
            changed_by: actor.actor_id,
            changed_at: now,
            reason: source.reason.trim(),
          };
        } else {
          if (!record.workspace_approval)
            throw new ControlRejected(409, "WORKSPACE_APPROVAL_REQUIRED");
          approval = {
            ...record.workspace_approval,
            revision: source.revision + 1,
            state: "revoked",
            changed_by: actor.actor_id,
            changed_at: now,
            reason: source.reason.trim(),
          };
        }
        if (record.loadApprovalEvents)
          record.workspace_approval_events = await record.loadApprovalEvents();
        await saveApproval(approval, actor.actor_id, approval.reason);
        record.workspace_approval = approval;
        // Workspace approval neither grants a publication nor evaluates paid admission.
        return this.#status(record);
      },
    );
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
          source.expires_at! > record.workspace_approval!.expires_at ||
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
          onboarding_revision: record.workspace_approval!.revision,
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
      (record) => this.validateActor(actor, record),
    );
  }
  // Anonymous adapters must authenticate their own scoped session before entering here.
  async executeApprovedPublication<T>(
    publication: ChannelPublication,
    work: (authority: ProductionAuthorityRecord) => Promise<T>,
    validate?: (record: ProductionRecord) => Promise<void>,
    admission: ProductionAdmission = "new_conversation",
    validateScoped?: (record: ProductionAuthorityRecord) => Promise<void>,
    fence?: ProductionExecutionFence,
  ): Promise<T> {
    const legacy = async (record: ProductionRecord) => {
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
      return work(record);
    };
    if (this.scopedAdmission)
      return this.scopedAdmission.guard(publication, async (result, authority, fallback) => {
        if (result === "absent") return fallback(legacy);
        if (result !== "allowed") throw new ControlRejected(403, "PRODUCTION_NOT_ALLOWED");
        if (validateScoped) await validateScoped(authority);
        else if (validate) await fallback(validate);
        productionPublication(publication);
        if (admission === "new_conversation")
          await this.billingAdmission?.(publication.tenant_id, authority.billing);
        return work(authority);
      }, fence);
    if (fence) throw new ControlRejected(403, "PRODUCTION_EXECUTION_FENCE_REQUIRED");
    return this.#read(publication.tenant_id, legacy);
  }
}
