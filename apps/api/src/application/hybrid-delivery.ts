import {
  canonicalJson,
  cloneJson,
  digest,
  parseJson,
  type ControlIdentity,
} from "@servinexa/contracts";
import {
  admitHybridRelease,
  hybridPayloadFromDocument,
  hybridHttpPayloadFromDocument,
  HYBRID_ABI,
  updateHybridAuthority,
  renewHybridEnrollment,
  type HybridAuthority,
  type HybridDelivery,
  type HybridDeliveryRequest,
  type HybridEnrollment,
  type HybridEnvelope,
  type HybridPayload,
  type HybridRelease,
  type HybridScope,
  type HybridState,
  type HybridTrust,
  type HybridRenewal,
  type HybridRenewalBundle,
} from "@servinexa/runtime";
import { ControlRejected } from "./control-policy.js";
import type { BillingEntitlementReader, BillingService } from "./billing.js";
import type { ChannelPublication } from "./channels.js";
import type { ProductionRecord, ProductionService } from "./production.js";
import type { HybridBusinessPolicy } from "./hybrid-business.js";

export interface HybridSigning {
  rootKeyId: string;
  releaseKeyId: string;
  signingKeyIds: readonly string[];
  root<T>(payload: T, keyId?: string): HybridEnvelope<T>;
  release<T>(payload: T, keyId?: string): HybridEnvelope<T>;
  runtimeKeyId(publicKey: string): string;
  verifyRuntime(publicKey: string, message: string, signature: string): boolean;
  trust(
    scope: HybridScope,
    runtimeDigest: string,
    rootKeyId?: string,
  ): HybridTrust;
}
export type HybridEnrollmentRecord = {
  scope: HybridScope;
  enrollment: HybridEnvelope<HybridEnrollment>;
  guard: HybridState;
  runtimePublicKey: string;
  runtimeKeyId: string;
  bindingId: string;
  fingerprint: string | null;
  payload: HybridPayload | null;
  requestSequence: number;
  revision: number;
  revoked: boolean;
  renewals?: HybridRenewalBundle[];
  audit: { actor: string; operation: string; at: number; reason: string }[];
};
export interface HybridDeliveryRepository {
  read(scope: HybridScope): Promise<HybridEnrollmentRecord | null>;
  transaction<T>(
    scope: HybridScope,
    work: (
      record: HybridEnrollmentRecord | null,
      save: (next: HybridEnrollmentRecord) => void,
    ) => Promise<T>,
  ): Promise<T>;
}
export interface HybridPublicationReader {
  publication(
    scope: HybridScope,
    bindingId: string,
  ): Promise<ChannelPublication>;
}
export type HybridEnrollmentInput = {
  scope: HybridScope;
  bindingId: string;
  runtimeDigest: string;
  runtimePublicKey: string;
  reason: string;
};
export type HybridIssueInput = {
  businessApprovalRef?: string;
  revision: number;
  reason: string;
  mode: "advance" | "rollback";
  rollbackFrom: string | null;
};
export interface HybridDeliveryPorts {
  business?: HybridBusinessPolicy;
  repository: HybridDeliveryRepository;
  publications: HybridPublicationReader;
  production: Pick<
    ProductionService,
    "executeApprovedPublication" | "validateActor"
  >;
  commercial: Pick<BillingService, "assertEntitled">;
  signing: HybridSigning;
  clock: () => number;
  newId: () => string;
}
const identifier = (value: unknown) =>
  typeof value === "string" && /^[A-Za-z0-9_.:-]{1,128}$/.test(value);
function exact(
  value: unknown,
  fields: string,
): asserts value is Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).sort().join(",") !== fields.split(",").sort().join(",")
  )
    throw new ControlRejected(422, "INVALID_HYBRID_INPUT");
}
function reason(value: unknown) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > 500 ||
    !value.isWellFormed() ||
    /\p{Cc}/u.test(value)
  )
    throw new ControlRejected(422, "INVALID_HYBRID_INPUT");
}
export function validateHybridScope(
  value: unknown,
): asserts value is HybridScope {
  exact(value, "tenantId,environment,runtimeId,applicationId");
  if (
    !identifier(value.tenantId) ||
    !identifier(value.runtimeId) ||
    !identifier(value.applicationId) ||
    value.environment !== "production"
  )
    throw new ControlRejected(422, "INVALID_HYBRID_SCOPE");
}

export class HybridDeliveryService {
  constructor(readonly ports: HybridDeliveryPorts) {}
  #now() {
    return Math.floor(this.ports.clock());
  }
  async #operator(actor: ControlIdentity) {
    if (actor.development || actor.role !== "operator")
      throw new ControlRejected(403, "FORBIDDEN");
    await this.ports.production.validateActor(actor);
  }
  #audit(
    record: HybridEnrollmentRecord,
    actor: ControlIdentity,
    operation: string,
    text: string,
  ) {
    record.revision++;
    record.audit = [
      ...record.audit,
      {
        actor: actor.actor_id,
        operation,
        reason: text.trim(),
        at: this.#now(),
      },
    ].slice(-128);
  }
  async #approved<T>(
    scope: HybridScope,
    bindingId: string,
    actor: ControlIdentity | undefined,
    work: (
      publication: ChannelPublication,
      expiry: number,
      production: ProductionRecord,
    ) => Promise<T>,
  ) {
    const publication = await this.ports.publications.publication(
      scope,
      bindingId,
    );
    if (
      publication.tenant_id !== scope.tenantId ||
      publication.application_id !== scope.applicationId ||
      publication.binding.id !== bindingId
    )
      throw new ControlRejected(403, "HYBRID_SCOPE_MISMATCH");
    let expiry = 0;
    let billing: BillingEntitlementReader | undefined;
    let productionRecord: ProductionRecord;
    return this.ports.production.executeApprovedPublication(
      publication,
      async () => {
        // Mandatory even when the existing ProductionService's optional billing hook is absent.
        if (!billing)
          throw new ControlRejected(503, "HYBRID_SCOPED_BILLING_REQUIRED");
        const entitlement = await billing.latestEntitlement();
        await this.ports.commercial.assertEntitled(scope.tenantId, {
          tenant_id: billing.tenant_id,
          latestEntitlement: async () => entitlement,
        });
        expiry = Math.floor(Math.min(expiry, entitlement?.period.ends_at ?? 0));
        if (expiry <= this.#now())
          throw new ControlRejected(403, "HYBRID_APPROVAL_EXPIRED");
        return work(publication, expiry, productionRecord);
      },
      async (record) => {
        productionRecord = record;
        if (actor) await this.ports.production.validateActor(actor, record);
        billing = record.billing;
        expiry = Math.floor(
          Math.min(
            record.workspace_approval?.expires_at ?? 0,
            record.activation?.expires_at ?? 0,
          ),
        );
      },
    );
  }
  #authority(record: HybridEnrollmentRecord, expiry: number, revoked: boolean) {
    const now = this.#now();
    const expiresAt = Math.min(
      expiry,
      record.enrollment.payload.expiresAt,
      now + record.enrollment.payload.maxOfflineSeconds,
    );
    if (expiresAt <= now)
      throw new ControlRejected(403, "HYBRID_ENROLLMENT_EXPIRED");
    const payload: HybridAuthority = {
      kind: "servinexa.authority/1",
      scope: record.scope,
      enrollmentId: record.enrollment.payload.enrollmentId,
      sequence: record.guard.authority.payload.sequence + 1,
      issuedAt: now,
      expiresAt,
      revokedEnrollmentIds: revoked
        ? [record.enrollment.payload.enrollmentId]
        : [],
      revokedReleaseIds: [],
      revokedKeyIds: [],
    };
    record.guard = updateHybridAuthority(
      record.enrollment,
      this.ports.signing.root(payload, record.enrollment.keyId),
      record.guard,
      this.ports.signing.trust(
        record.scope,
        record.enrollment.payload.runtimeDigest,
        record.enrollment.keyId,
      ),
      now,
    );
  }
  #delivery(record: HybridEnrollmentRecord): HybridDelivery {
    return cloneJson({
      enrollment: record.enrollment,
      authority: record.guard.authority,
      release: record.revoked ? null : record.guard.active,
      payload: record.revoked ? null : record.payload,
      ...(record.renewals?.length ? { renewals: record.renewals } : {}),
    });
  }
  async enroll(actor: ControlIdentity, source: HybridEnrollmentInput) {
    await this.#operator(actor);
    exact(source, "scope,bindingId,runtimeDigest,runtimePublicKey,reason");
    validateHybridScope(source.scope);
    reason(source.reason);
    if (
      !identifier(source.bindingId) ||
      typeof source.runtimeDigest !== "string" ||
      !/^[a-f0-9]{64}$/.test(source.runtimeDigest) ||
      typeof source.runtimePublicKey !== "string" ||
      source.runtimePublicKey.length > 2048
    )
      throw new ControlRejected(422, "INVALID_HYBRID_INPUT");
    let runtimeKeyId: string;
    try {
      runtimeKeyId = this.ports.signing.runtimeKeyId(source.runtimePublicKey);
    } catch {
      throw new ControlRejected(422, "INVALID_HYBRID_KEY");
    }
    if (this.ports.signing.signingKeyIds.includes(runtimeKeyId))
      throw new ControlRejected(422, "INVALID_HYBRID_KEY");
    return this.#approved(
      source.scope,
      source.bindingId,
      actor,
      async (_publication, expiry) =>
        this.ports.repository.transaction(
          source.scope,
          async (current, save) => {
            if (current)
              throw new ControlRejected(409, "HYBRID_ALREADY_ENROLLED");
            const now = this.#now();
            const enrollment = this.ports.signing.root<HybridEnrollment>({
              kind: "servinexa.enrollment/1",
              scope: source.scope,
              enrollmentId: this.ports.newId(),
              releaseKeyId: this.ports.signing.releaseKeyId,
              runtimeDigest: source.runtimeDigest,
              maxOfflineSeconds: 300,
              issuedAt: now,
              expiresAt: Math.min(now + 86400, expiry),
            });
            const authority = this.ports.signing.root<HybridAuthority>({
              kind: "servinexa.authority/1",
              scope: source.scope,
              enrollmentId: enrollment.payload.enrollmentId,
              sequence: 1,
              issuedAt: now,
              expiresAt: Math.min(now + 300, enrollment.payload.expiresAt),
              revokedEnrollmentIds: [],
              revokedReleaseIds: [],
              revokedKeyIds: [],
            });
            const record: HybridEnrollmentRecord = {
              scope: source.scope,
              enrollment,
              guard: updateHybridAuthority(
                enrollment,
                authority,
                null,
                this.ports.signing.trust(source.scope, source.runtimeDigest),
                now,
              ),
              runtimePublicKey: source.runtimePublicKey,
              runtimeKeyId,
              bindingId: source.bindingId,
              fingerprint: null,
              payload: null,
              requestSequence: 0,
              revision: 0,
              revoked: false,
              audit: [],
            };
            this.#audit(record, actor, "enroll", source.reason);
            save(record);
            return { revision: record.revision, ...this.#delivery(record) };
          },
        ),
    );
  }
  async issue(
    actor: ControlIdentity,
    scope: HybridScope,
    source: HybridIssueInput,
  ) {
    await this.#operator(actor);
    validateHybridScope(scope);
    exact(
      source,
      "revision,reason,mode,rollbackFrom" +
        (source.businessApprovalRef === undefined
          ? ""
          : ",businessApprovalRef"),
    );
    reason(source.reason);
    if (
      !Number.isSafeInteger(source.revision) ||
      source.revision < 1 ||
      (source.businessApprovalRef !== undefined &&
        !identifier(source.businessApprovalRef)) ||
      !["advance", "rollback"].includes(source.mode) ||
      !(
        source.rollbackFrom === null ||
        (typeof source.rollbackFrom === "string" &&
          /^[a-f0-9]{64}$/.test(source.rollbackFrom))
      )
    )
      throw new ControlRejected(422, "INVALID_HYBRID_INPUT");
    const enrolled = await this.ports.repository.read(scope);
    if (!enrolled) throw new ControlRejected(404, "HYBRID_NOT_ENROLLED");
    return this.#approved(
      scope,
      enrolled.bindingId,
      actor,
      async (publication, expiry, productionRecord) =>
        this.ports.repository.transaction(scope, async (record, save) => {
          if (!record || record.revoked)
            throw new ControlRejected(403, "HYBRID_REVOKED");
          if (record.revision !== source.revision)
            throw new ControlRejected(409, "HYBRID_REVISION_CONFLICT");
          const fingerprint = digest({
            binding: publication.binding,
            version: publication.version,
          });
          if (
            source.businessApprovalRef !== undefined &&
            (publication.binding.channel !== "web_chat" ||
              (publication.binding.runtime_placement !== "hybrid" &&
               canonicalJson(parseJson(publication.version.capabilities)) !== "[]"))
          )
            throw new ControlRejected(
              409,
              "HYBRID_BUSINESS_ACTIONS_UNSUPPORTED",
            );
          if (
            publication.version.fingerprint !==
            digest((publication.binding.runtime_placement === "hybrid" ? hybridHttpPayloadFromDocument : hybridPayloadFromDocument)(publication.version).experience)
          )
            throw new ControlRejected(409, "HYBRID_PUBLICATION_CORRUPT");
          this.#authority(record, expiry, false);
          if (publication.binding.runtime_placement === "hybrid" && !source.businessApprovalRef)
            throw new ControlRejected(403, "HYBRID_BUSINESS_NOT_APPROVED");
          const payload = (publication.binding.runtime_placement === "hybrid" ? hybridHttpPayloadFromDocument : hybridPayloadFromDocument)(publication.version);
          if (source.businessApprovalRef !== undefined) {
            if (!this.ports.business)
              throw new ControlRejected(403, "HYBRID_BUSINESS_NOT_CONFIGURED");
            payload.business = this.ports.business.approve(
              record,
              publication,
              productionRecord,
              source.businessApprovalRef,
            );
            expiry = Math.min(expiry, payload.business.expiresAt);
          } else if (record.payload?.business) {
            throw new ControlRejected(403, "HYBRID_BUSINESS_DOWNGRADE_REFUSED");
          }
          const now = this.#now();
          const release = this.ports.signing.release<HybridRelease>(
            {
              kind: "servinexa.release/1",
              scope,
              enrollmentId: record.enrollment.payload.enrollmentId,
              releaseId: payload.business?.releaseId ?? this.ports.newId(),
              sequence: (record.guard.active?.payload.sequence ?? 0) + 1,
              publicationSequence: publication.version.version,
              publicationId: publication.version.id,
              provenanceDigest: fingerprint,
              runtimeDigest: record.enrollment.payload.runtimeDigest,
              abi: HYBRID_ABI,
              payloadDigest: digest(payload),
              mode: source.mode,
              rollbackFrom: source.rollbackFrom,
              issuedAt: now,
              expiresAt: Math.min(
                now + 7 * 86400,
                expiry,
                record.enrollment.payload.expiresAt,
              ),
            },
            record.enrollment.payload.releaseKeyId,
          );
          try {
            record.guard = admitHybridRelease(
              record.enrollment,
              record.guard,
              release,
              payload,
              this.ports.signing.trust(
                scope,
                record.enrollment.payload.runtimeDigest,
                record.enrollment.keyId,
              ),
              now,
            );
          } catch {
            throw new ControlRejected(409, "HYBRID_RELEASE_REFUSED");
          }
          record.payload = payload;
          record.fingerprint = fingerprint;
          this.#audit(record, actor, "issue", source.reason);
          save(record);
          return { revision: record.revision, ...this.#delivery(record) };
        }),
    );
  }
  #request(
    record: HybridEnrollmentRecord | null,
    envelope: HybridEnvelope<HybridDeliveryRequest>,
  ) {
    if (!record) throw new ControlRejected(403, "HYBRID_RUNTIME_UNAUTHORIZED");
    const value = envelope.payload,
      now = this.#now();
    if (
      envelope.keyId !== record.runtimeKeyId ||
      value.enrollmentId !== record.enrollment.payload.enrollmentId ||
      canonicalJson(value.scope) !== canonicalJson(record.scope) ||
      !Number.isSafeInteger(value.sequence) ||
      value.sequence <= record.requestSequence ||
      !Number.isSafeInteger(value.issuedAt) ||
      !Number.isSafeInteger(value.expiresAt) ||
      value.issuedAt > now ||
      value.expiresAt <= now ||
      value.expiresAt - value.issuedAt > 60 ||
      !/^[A-Za-z0-9_-]{85}[AQgw]$/.test(envelope.signature) ||
      !this.ports.signing.verifyRuntime(
        record.runtimePublicKey,
        canonicalJson(value),
        envelope.signature,
      )
    )
      throw new ControlRejected(403, "HYBRID_RUNTIME_UNAUTHORIZED");
  }
  async retrieve(
    envelope: HybridEnvelope<HybridDeliveryRequest>,
  ): Promise<HybridDelivery> {
    exact(envelope, "keyId,signature,payload");
    exact(
      envelope.payload,
      "kind,scope,enrollmentId,sequence,issuedAt,expiresAt",
    );
    if (
      envelope.payload.kind !== "servinexa.delivery-request/1" ||
      typeof envelope.signature !== "string" ||
      typeof envelope.keyId !== "string"
    )
      throw new ControlRejected(422, "INVALID_HYBRID_INPUT");
    validateHybridScope(envelope.payload.scope);
    const scope = envelope.payload.scope;
    const current = await this.ports.repository.read(scope);
    this.#request(current, envelope);
    const deliver = (
      allowed: boolean,
      publication?: ChannelPublication,
      expiry = current!.enrollment.payload.expiresAt,
      productionRecord?: ProductionRecord,
    ) =>
      this.ports.repository.transaction(scope, async (record, save) => {
        this.#request(record, envelope);
        const next = record!;
        if (allowed && publication && next.payload?.business) {
          if (!this.ports.business || !productionRecord)
            throw new ControlRejected(403, "HYBRID_BUSINESS_NOT_CONFIGURED");
          const approved = this.ports.business.approve(
            next,
            publication,
            productionRecord,
            next.payload.business.approvalRef,
          );
          if (
            canonicalJson(approved) !== canonicalJson(next.payload.business) ||
            approved.releaseId !== next.guard.active?.payload.releaseId
          )
            throw new ControlRejected(403, "HYBRID_BUSINESS_NOT_APPROVED");
          expiry = Math.min(expiry, approved.expiresAt);
        }
        if (
          !allowed ||
          (publication &&
            next.guard.active &&
            next.fingerprint !==
              digest({
                binding: publication.binding,
                version: publication.version,
              }))
        )
          next.revoked = true;
        this.#authority(next, expiry, next.revoked);
        next.requestSequence = envelope.payload.sequence;
        save(next);
        return this.#delivery(next);
      });
    if (current!.revoked) return deliver(false);
    try {
      return await this.#approved(
        scope,
        current!.bindingId,
        undefined,
        (publication, expiry, productionRecord) =>
          deliver(true, publication, expiry, productionRecord),
      );
    } catch (error) {
      if (
        !(error instanceof ControlRejected) ||
        ![403, 404, 409].includes(error.status)
      )
        throw error;
      return deliver(false);
    }
  }
  async revoke(
    actor: ControlIdentity,
    scope: HybridScope,
    source: { revision: number; reason: string },
  ) {
    await this.#operator(actor);
    validateHybridScope(scope);
    exact(source, "revision,reason");
    reason(source.reason);
    return this.ports.repository.transaction(scope, async (record, save) => {
      if (!record) throw new ControlRejected(404, "HYBRID_NOT_ENROLLED");
      if (source.revision !== record.revision)
        throw new ControlRejected(409, "HYBRID_REVISION_CONFLICT");
      record.revoked = true;
      if (record.enrollment.payload.expiresAt > this.#now())
        this.#authority(record, record.enrollment.payload.expiresAt, true);
      this.#audit(record, actor, "revoke", source.reason);
      save(record);
      return { revision: record.revision, ...this.#delivery(record) };
    });
  }
  async renew(
    actor: ControlIdentity,
    scope: HybridScope,
    source: { revision: number; reason: string },
  ) {
    await this.#operator(actor);
    validateHybridScope(scope);
    exact(source, "revision,reason");
    reason(source.reason);
    const current = await this.ports.repository.read(scope);
    if (!current) throw new ControlRejected(404, "HYBRID_NOT_ENROLLED");
    return this.#approved(
      scope,
      current.bindingId,
      actor,
      async (publication, expiry, productionRecord) =>
        this.ports.repository.transaction(scope, async (record, save) => {
          if (!record || record.revoked)
            throw new ControlRejected(403, "HYBRID_REVOKED");
          if (record.revision !== source.revision)
            throw new ControlRejected(409, "HYBRID_REVISION_CONFLICT");
          const now = this.#now();
          if (record.payload?.business) {
            if (!this.ports.business)
              throw new ControlRejected(403, "HYBRID_BUSINESS_NOT_CONFIGURED");
            const approved = this.ports.business.approve(
              record,
              publication,
              productionRecord,
              record.payload.business.approvalRef,
            );
            if (
              canonicalJson(approved) !== canonicalJson(record.payload.business)
            )
              throw new ControlRejected(403, "HYBRID_BUSINESS_NOT_APPROVED");
            expiry = Math.min(expiry, approved.expiresAt);
          }
          if (
            now >= record.enrollment.payload.expiresAt ||
            (record.renewals?.length ?? 0) >= 8 ||
            (record.guard.active &&
              record.fingerprint !==
                digest({
                  binding: publication.binding,
                  version: publication.version,
                }))
          )
            throw new ControlRejected(409, "HYBRID_RENEWAL_REFUSED");
          const enrollment = this.ports.signing.root(
            {
              ...record.enrollment.payload,
              issuedAt: now,
              expiresAt: Math.min(now + 86400, expiry),
            },
            record.enrollment.keyId,
          );
          const release = record.guard.active
            ? this.ports.signing.release(
                {
                  ...record.guard.active.payload,
                  issuedAt: now,
                  expiresAt: Math.min(
                    now + 7 * 86400,
                    expiry,
                    enrollment.payload.expiresAt,
                  ),
                },
                record.enrollment.payload.releaseKeyId,
              )
            : null;
          const authorization = this.ports.signing.root<HybridRenewal>(
            {
              kind: "servinexa.renewal/1",
              scope,
              enrollmentId: record.enrollment.payload.enrollmentId,
              previousEnrollmentDigest: digest(record.enrollment),
              enrollmentDigest: digest(enrollment),
              previousReleaseDigest: record.guard.active
                ? digest(record.guard.active)
                : null,
              releaseDigest: release ? digest(release) : null,
              issuedAt: now,
              expiresAt: enrollment.payload.expiresAt,
            },
            record.enrollment.keyId,
          );
          const bundle = {
            authorization,
            enrollment,
            previousRelease: record.guard.active,
            release,
          };
          try {
            record.guard = renewHybridEnrollment(
              record.enrollment,
              record.guard,
              bundle,
              this.ports.signing.trust(
                scope,
                enrollment.payload.runtimeDigest,
                enrollment.keyId,
              ),
              now,
            );
          } catch {
            throw new ControlRejected(409, "HYBRID_RENEWAL_REFUSED");
          }
          record.enrollment = enrollment;
          record.renewals = [...(record.renewals ?? []), bundle];
          this.#authority(record, expiry, false);
          this.#audit(record, actor, "renew", source.reason);
          save(record);
          return { revision: record.revision, ...this.#delivery(record) };
        }),
    );
  }
  async status(actor: ControlIdentity, scope: HybridScope) {
    await this.#operator(actor);
    validateHybridScope(scope);
    const record = await this.ports.repository.read(scope);
    if (!record) throw new ControlRejected(404, "HYBRID_NOT_ENROLLED");
    return {
      scope: record.scope,
      revision: record.revision,
      enrollmentId: record.enrollment.payload.enrollmentId,
      runtimeKeyId: record.runtimeKeyId,
      rootKeyId: record.enrollment.keyId,
      releaseKeyId: record.enrollment.payload.releaseKeyId,
      renewalCount: record.renewals?.length ?? 0,
      runtimeDigest: record.enrollment.payload.runtimeDigest,
      expiresAt: record.enrollment.payload.expiresAt,
      revoked: record.revoked,
      releaseId: record.guard.active?.payload.releaseId ?? null,
      businessProvenance: record.payload?.business ?? null,
      requestSequence: record.requestSequence,
      authoritySequence: record.guard.authority.payload.sequence,
    };
  }
}
