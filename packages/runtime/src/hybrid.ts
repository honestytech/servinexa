import {
  canonicalJson,
  cloneJson,
  digest,
  parseExperience,
  parseJson,
  parseCapability,
  type CapabilityVersion,
  requireCondition,
  type ExperienceDocument,
  type ExperienceDefinition,
} from "@servinexa/contracts";

export const HYBRID_ABI = "servinexa-runtime/1";
function requireQualifiedHybridSchema(
  experience: ExperienceDefinition,
  capabilities: readonly CapabilityVersion[],
): void {
  requireCondition(
    experience.schema_version !== "1.3" &&
      capabilities.every((capability) =>
        Object.values(capability.outputs.properties).every(
          (field) => field.type !== "array",
        ),
      ),
    "Schema 1.3 and response arrays are not qualified for this bounded hybrid Runtime",
  );
}
export type HybridScope = {
  tenantId: string;
  environment: "sandbox" | "production";
  runtimeId: string;
  applicationId: string;
};
export type HybridEnvelope<T> = {
  keyId: string;
  signature: string;
  payload: T;
};
type Lease = { issuedAt: number; expiresAt: number };
export type HybridEnrollment = Lease & {
  kind: "servinexa.enrollment/1";
  scope: HybridScope;
  enrollmentId: string;
  releaseKeyId: string;
  runtimeDigest: string;
  maxOfflineSeconds: number;
};
export type HybridAuthority = Lease & {
  kind: "servinexa.authority/1";
  scope: HybridScope;
  enrollmentId: string;
  sequence: number;
  revokedEnrollmentIds: string[];
  revokedReleaseIds: string[];
  revokedKeyIds: string[];
};
export type HybridRelease = Lease & {
  kind: "servinexa.release/1";
  scope: HybridScope;
  enrollmentId: string;
  releaseId: string;
  sequence: number;
  publicationSequence: number;
  publicationId: string;
  provenanceDigest: string;
  runtimeDigest: string;
  abi: typeof HYBRID_ABI;
  payloadDigest: string;
  mode: "advance" | "rollback";
  rollbackFrom: string | null;
};
export type HybridPayload = {
  experience: ExperienceDefinition;
  capabilities: CapabilityVersion[];
  operations?: HybridOperation[];
  business?: HybridBusinessApproval;
};
export type HybridBusinessApproval = {
  kind: "servinexa.business-publication/1";
  approvedAt: number;
  expiresAt: number;
  scope: HybridScope;
  bindingId: string;
  publicationId: string;
  fingerprint: string;
  definitionDigest: string;
  capabilitiesDigest: string;
  enrollmentId: string;
  releaseId: string;
  runtimeDigest: string;
  machineKeyId: string;
  approvalRef: string;
  marketProfileId: string;
  marketApprovalRef: string;
  marketScopeDigest: string;
  workspaceApprovalRevision: number;
  activationRevision: number;
  authority: "managed-business-publication";
  phonePolicy: "no-end-user-authority" | "twilio-verify-per-action";
  actionPolicyDigest?: string;
};
export type HybridOperation = {
  operationId: string;
  version: string;
  capabilityDigest: string;
  permission: string;
  authority: "operator-machine";
  phonePolicy: "not-applicable-machine";
  machineKeyId: string;
  credentialReference: string;
  origin: string;
  addresses: string[];
  method: "POST";
  path: string;
  timeoutMilliseconds: number;
  requestLimit: number;
  responseLimit: number;
};
export type HybridState = {
  version: 1;
  enrollmentDigest: string;
  lastNow: number;
  authority: HybridEnvelope<HybridAuthority>;
  revokedEnrollmentIds: string[];
  revokedReleaseIds: string[];
  revokedKeyIds: string[];
  active: HybridEnvelope<HybridRelease> | null;
};
export type HybridTrust = {
  scope: HybridScope;
  rootKeyId: string;
  runtimeDigest: string;
  verify: (keyId: string, message: string, signature: string) => boolean;
};
export type HybridDeliveryRequest = {
  kind: "servinexa.delivery-request/1";
  scope: HybridScope;
  enrollmentId: string;
  sequence: number;
  issuedAt: number;
  expiresAt: number;
};
export type HybridDelivery = {
  enrollment: HybridEnvelope<HybridEnrollment>;
  authority: HybridEnvelope<HybridAuthority>;
  release: HybridEnvelope<HybridRelease> | null;
  payload: HybridPayload | null;
  renewals?: HybridRenewalBundle[];
};
export type HybridRenewal = Lease & {
  kind: "servinexa.renewal/1";
  scope: HybridScope;
  enrollmentId: string;
  previousEnrollmentDigest: string;
  enrollmentDigest: string;
  previousReleaseDigest: string | null;
  releaseDigest: string | null;
};
export type HybridRenewalBundle = {
  authorization: HybridEnvelope<HybridRenewal>;
  enrollment: HybridEnvelope<HybridEnrollment>;
  previousRelease: HybridEnvelope<HybridRelease> | null;
  release: HybridEnvelope<HybridRelease> | null;
};

const hash = (value: unknown) =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const identifier = (value: unknown) =>
  typeof value === "string" && /^[A-Za-z0-9_.:-]{1,128}$/.test(value);
const integer = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
function exact(
  value: unknown,
  keys: string,
): asserts value is Record<string, unknown> {
  requireCondition(
    value !== null && typeof value === "object" && !Array.isArray(value),
    "Invalid hybrid record",
  );
  requireCondition(
    Object.keys(value).sort().join(",") === keys.split(",").sort().join(","),
    "Unexpected hybrid fields",
  );
}
function scope(value: unknown, expected: HybridScope) {
  exact(value, "tenantId,environment,runtimeId,applicationId");
  requireCondition(
    identifier(value.tenantId) &&
      identifier(value.runtimeId) &&
      identifier(value.applicationId) &&
      (value.environment === "sandbox" || value.environment === "production") &&
      canonicalJson(value) === canonicalJson(expected),
    "Hybrid scope mismatch",
  );
}
function lease(value: Lease, now: number, maximum: number) {
  requireCondition(
    integer(now) &&
      integer(value.issuedAt) &&
      integer(value.expiresAt) &&
      value.issuedAt <= now &&
      now < value.expiresAt &&
      value.expiresAt > value.issuedAt &&
      value.expiresAt - value.issuedAt <= maximum,
    "Hybrid lease expired, future or excessive",
  );
}
function signed<T>(
  envelope: HybridEnvelope<T>,
  keyId: string,
  trust: HybridTrust,
): T {
  exact(envelope, "keyId,signature,payload");
  requireCondition(
    hash(keyId) &&
      envelope.keyId === keyId &&
      typeof envelope.signature === "string" &&
      /^[A-Za-z0-9_-]{85}[AQgw]$/.test(envelope.signature) &&
      trust.verify(keyId, canonicalJson(envelope.payload), envelope.signature),
    "Invalid hybrid signature",
  );
  return envelope.payload;
}
function ids(value: unknown, hashes = false): asserts value is string[] {
  requireCondition(
    Array.isArray(value) &&
      value.length <= 1024 &&
      value.every(hashes ? hash : identifier) &&
      new Set(value).size === value.length,
    "Invalid hybrid revocations",
  );
}
function enrollment(
  envelope: HybridEnvelope<HybridEnrollment>,
  trust: HybridTrust,
  now: number,
): HybridEnrollment {
  const value = signed(envelope, trust.rootKeyId, trust);
  exact(
    value,
    "kind,scope,enrollmentId,releaseKeyId,runtimeDigest,maxOfflineSeconds,issuedAt,expiresAt",
  );
  scope(value.scope, trust.scope);
  lease(value, now, 30 * 86400);
  requireCondition(
    value.kind === "servinexa.enrollment/1" &&
      identifier(value.enrollmentId) &&
      hash(value.releaseKeyId) &&
      hash(value.runtimeDigest) &&
      value.runtimeDigest === trust.runtimeDigest &&
      integer(value.maxOfflineSeconds) &&
      value.maxOfflineSeconds > 0 &&
      value.maxOfflineSeconds <= 86400,
    "Invalid hybrid enrollment",
  );
  return value;
}
function authority(
  envelope: HybridEnvelope<HybridAuthority>,
  enrolled: HybridEnrollment,
  trust: HybridTrust,
  now: number,
): HybridAuthority {
  const value = signed(envelope, trust.rootKeyId, trust);
  exact(
    value,
    "kind,scope,enrollmentId,sequence,revokedEnrollmentIds,revokedReleaseIds,revokedKeyIds,issuedAt,expiresAt",
  );
  scope(value.scope, trust.scope);
  lease(value, now, enrolled.maxOfflineSeconds);
  ids(value.revokedEnrollmentIds);
  ids(value.revokedReleaseIds);
  ids(value.revokedKeyIds, true);
  requireCondition(
    value.kind === "servinexa.authority/1" &&
      value.enrollmentId === enrolled.enrollmentId &&
      integer(value.sequence) &&
      value.sequence > 0,
    "Invalid hybrid authority",
  );
  return value;
}
function release(
  envelope: HybridEnvelope<HybridRelease>,
  enrolled: HybridEnrollment,
  trust: HybridTrust,
  now: number,
): HybridRelease {
  const value = signed(envelope, enrolled.releaseKeyId, trust);
  exact(
    value,
    "kind,scope,enrollmentId,releaseId,sequence,publicationSequence,publicationId,provenanceDigest,runtimeDigest,abi,payloadDigest,mode,rollbackFrom,issuedAt,expiresAt",
  );
  scope(value.scope, trust.scope);
  lease(value, now, 7 * 86400);
  requireCondition(
    value.kind === "servinexa.release/1" &&
      value.enrollmentId === enrolled.enrollmentId &&
      identifier(value.releaseId) &&
      integer(value.sequence) &&
      value.sequence > 0 &&
      integer(value.publicationSequence) &&
      value.publicationSequence > 0 &&
      identifier(value.publicationId) &&
      hash(value.provenanceDigest) &&
      value.abi === HYBRID_ABI &&
      value.runtimeDigest === trust.runtimeDigest &&
      hash(value.payloadDigest) &&
      ((value.mode === "advance" && value.rollbackFrom === null) ||
        (value.mode === "rollback" && hash(value.rollbackFrom))),
    "Invalid hybrid release",
  );
  return value;
}
function stateShape(state: HybridState) {
  exact(
    state,
    "version,enrollmentDigest,lastNow,authority,revokedEnrollmentIds,revokedReleaseIds,revokedKeyIds,active",
  );
  requireCondition(
    state.version === 1 &&
      hash(state.enrollmentDigest) &&
      integer(state.lastNow),
    "Invalid hybrid state",
  );
  ids(state.revokedEnrollmentIds);
  ids(state.revokedReleaseIds);
  ids(state.revokedKeyIds, true);
}
function unrevoked(
  state: HybridState,
  enrolled: HybridEnrollment,
  trust: HybridTrust,
  active?: HybridRelease,
) {
  requireCondition(
    !state.revokedEnrollmentIds.includes(enrolled.enrollmentId) &&
      !state.revokedKeyIds.includes(trust.rootKeyId) &&
      !state.revokedKeyIds.includes(enrolled.releaseKeyId) &&
      (!active || !state.revokedReleaseIds.includes(active.releaseId)),
    "Hybrid authority revoked",
  );
}
function union(a: string[], b: string[]) {
  const values = [...new Set([...a, ...b])].sort();
  return values.length <= 1024 ? values : null;
}

/** Pure policy; callers must serialize and durably commit state before execution. */
export function updateHybridAuthority(
  enrolledEnvelope: HybridEnvelope<HybridEnrollment>,
  authorityEnvelope: HybridEnvelope<HybridAuthority>,
  previous: HybridState | null,
  trust: HybridTrust,
  now: number,
): HybridState {
  const enrolled = enrollment(enrolledEnvelope, trust, now);
  const next = authority(authorityEnvelope, enrolled, trust, now);
  if (previous) {
    stateShape(previous);
    requireCondition(
      previous.enrollmentDigest === digest(enrolledEnvelope) &&
        now >= previous.lastNow,
      "Hybrid enrollment changed or clock regressed",
    );
    // The old authority may be expired; refreshing it must still be possible.
    const old = signed(previous.authority, trust.rootKeyId, trust);
    requireCondition(
      next.sequence > old.sequence ||
        (next.sequence === old.sequence &&
          digest(authorityEnvelope) === digest(previous.authority)),
      "Stale or conflicting hybrid authority",
    );
  }
  const revokedEnrollmentIds = union(
    previous?.revokedEnrollmentIds ?? [],
    next.revokedEnrollmentIds,
  );
  const revokedReleaseIds = union(
    previous?.revokedReleaseIds ?? [],
    next.revokedReleaseIds,
  );
  const revokedKeyIds = union(
    previous?.revokedKeyIds ?? [],
    next.revokedKeyIds,
  );
  const exhausted =
    !revokedEnrollmentIds || !revokedReleaseIds || !revokedKeyIds;
  return cloneJson({
    version: 1,
    enrollmentDigest: digest(enrolledEnvelope),
    lastNow: now,
    authority: authorityEnvelope,
    // Exhaustion disables this enrollment rather than retaining usable stale authority.
    revokedEnrollmentIds: exhausted
      ? [enrolled.enrollmentId]
      : (revokedEnrollmentIds ?? []),
    revokedReleaseIds: exhausted ? [] : (revokedReleaseIds ?? []),
    revokedKeyIds: exhausted ? [] : (revokedKeyIds ?? []),
    active: previous?.active ?? null,
  });
}

export function admitHybridRelease(
  enrolledEnvelope: HybridEnvelope<HybridEnrollment>,
  state: HybridState,
  envelope: HybridEnvelope<HybridRelease>,
  payload: HybridPayload,
  trust: HybridTrust,
  now: number,
): HybridState {
  const current = updateHybridAuthority(
    enrolledEnvelope,
    state.authority,
    state,
    trust,
    now,
  );
  const enrolled = enrollment(enrolledEnvelope, trust, now);
  const next = release(envelope, enrolled, trust, now);
  unrevoked(current, enrolled, trust, next);
  if (current.active) {
    const old = signed(current.active, enrolled.releaseKeyId, trust);
    requireCondition(
      next.sequence > old.sequence && next.releaseId !== old.releaseId,
      "Replayed hybrid release",
    );
    requireCondition(
      next.mode === "rollback"
        ? next.rollbackFrom === digest(current.active)
        : next.publicationSequence > old.publicationSequence,
      "Hybrid rollback requires exact signed authorization",
    );
  } else {
    requireCondition(next.mode === "advance", "Cannot rollback empty runtime");
  }
  validateHybridPayload(payload, next.payloadDigest);
  businessExecution(payload, next, trust, now, null);
  return cloneJson({ ...current, active: envelope });
}

export function validateHybridPayload(
  payload: HybridPayload,
  expectedDigest: string,
): ExperienceDefinition {
  exact(
    payload,
    "experience,capabilities" +
      (payload.operations === undefined ? "" : ",operations") +
      (payload.business === undefined ? "" : ",business"),
  );
  requireCondition(
    Array.isArray(payload.capabilities) &&
      payload.capabilities.length <= 16 &&
      digest(payload) === expectedDigest,
    "Hybrid payload hash or dependencies mismatch",
  );
  const experience = parseExperience(payload.experience);
  requireQualifiedHybridSchema(experience, []);
  if (payload.business !== undefined) {
    const approval = payload.business;
    exact(
      approval,
      "kind,approvedAt,expiresAt,scope,bindingId,publicationId,fingerprint,definitionDigest,capabilitiesDigest,enrollmentId,releaseId,runtimeDigest,machineKeyId,approvalRef,marketProfileId,marketApprovalRef,marketScopeDigest,workspaceApprovalRevision,activationRevision,authority,phonePolicy" +
        (approval.actionPolicyDigest === undefined
          ? ""
          : ",actionPolicyDigest"),
    );
    scope(approval.scope, approval.scope);
    requireCondition(
      approval.kind === "servinexa.business-publication/1" &&
        approval.authority === "managed-business-publication" &&
        (approval.phonePolicy === "no-end-user-authority" ||
          approval.phonePolicy === "twilio-verify-per-action") &&
        approval.scope.environment === "production" &&
        [
          approval.bindingId,
          approval.publicationId,
          approval.enrollmentId,
          approval.releaseId,
          approval.approvalRef,
          approval.marketProfileId,
        ].every(identifier) &&
        [
          approval.fingerprint,
          approval.definitionDigest,
          approval.capabilitiesDigest,
          approval.runtimeDigest,
          approval.machineKeyId,
          approval.marketScopeDigest,
        ].every(hash) &&
        typeof approval.marketApprovalRef === "string" &&
        approval.marketApprovalRef.length > 0 &&
        approval.marketApprovalRef.length <= 2000 &&
        !/\p{Cc}/u.test(approval.marketApprovalRef) &&
        integer(approval.workspaceApprovalRevision) &&
        approval.workspaceApprovalRevision > 0 &&
        integer(approval.activationRevision) &&
        approval.activationRevision > 0 &&
        approval.definitionDigest === digest(experience) &&
        approval.capabilitiesDigest === digest(payload.capabilities) &&
        (approval.phonePolicy === "no-end-user-authority"
          ? payload.capabilities.length === 0 &&
            approval.actionPolicyDigest === undefined
          : payload.capabilities.length > 0 &&
            hash(approval.actionPolicyDigest)) &&
        payload.operations === undefined,
      "Unapproved business publication or capability authority",
    );
    if (approval.phonePolicy === "twilio-verify-per-action") {
      const projected = hybridHttpPayloadFromDocument({
        definition: canonicalJson(experience),
        capabilities: canonicalJson(payload.capabilities),
      });
      requireCondition(
        digest(projected.experience) === digest(experience),
        "Invalid hybrid HTTP publication",
      );
      return experience;
    }
  }
  if (!payload.capabilities.length) {
    requireCondition(
      payload.operations === undefined &&
        Object.keys(experience.capability_refs ?? {}).length === 0 &&
        Object.values(experience.nodes).every((node) => node.type !== "action"),
      "This bounded Runtime package does not execute unapproved capabilities",
    );
    return experience;
  }
  requireCondition(
    experience.schema_version !== "1.0" &&
      Array.isArray(payload.operations) &&
      payload.operations.length === payload.capabilities.length,
    "Hybrid dependencies require exact approved operation grants",
  );
  const catalog = payload.capabilities.map(parseCapability);
  requireQualifiedHybridSchema(experience, catalog);
  requireCondition(
    new Set(catalog.map((cap) => `${cap.id}:${cap.contract_version}`)).size ===
      catalog.length,
    "Duplicate hybrid capability",
  );
  const operations = payload.operations!;
  for (const operation of operations) {
    exact(
      operation,
      "operationId,version,capabilityDigest,permission,authority,phonePolicy,machineKeyId,credentialReference,origin,addresses,method,path,timeoutMilliseconds,requestLimit,responseLimit",
    );
    const cap = catalog.find(
      (item) => digest(item) === operation.capabilityDigest,
    );
    requireCondition(
      cap?.execution.kind === "generic_operation" &&
        cap.execution.operation_id === operation.operationId &&
        cap.execution.operation_version === operation.version &&
        cap.policy.confirmation_required &&
        identifier(operation.permission) &&
        operation.authority === "operator-machine" &&
        operation.phonePolicy === "not-applicable-machine" &&
        hash(operation.machineKeyId) &&
        typeof operation.credentialReference === "string" &&
        /^CONNECTOR_[A-Z0-9_]{1,100}$/.test(operation.credentialReference) &&
        typeof operation.origin === "string" &&
        operation.origin.length <= 2048 &&
        /^https:\/\/[^/?#@\s\\]+$/.test(operation.origin) &&
        Array.isArray(operation.addresses) &&
        operation.addresses.length > 0 &&
        operation.addresses.length <= 8 &&
        operation.addresses.every(
          (address) =>
            typeof address === "string" &&
            /^\d{1,3}(\.\d{1,3}){3}$/.test(address),
        ) &&
        operation.method === "POST" &&
        typeof operation.path === "string" &&
        /^\/[A-Za-z0-9/_-]{0,255}$/.test(operation.path) &&
        !operation.path.includes("//") &&
        integer(operation.timeoutMilliseconds) &&
        operation.timeoutMilliseconds >= 100 &&
        operation.timeoutMilliseconds <= 5000 &&
        integer(operation.requestLimit) &&
        operation.requestLimit > 0 &&
        operation.requestLimit <= 65536 &&
        integer(operation.responseLimit) &&
        operation.responseLimit > 0 &&
        operation.responseLimit <= 65536,
      "Invalid hybrid operation grant",
    );
  }
  requireCondition(
    new Set(operations.map((operation) => operation.capabilityDigest)).size ===
      catalog.length &&
      Object.entries(experience.capability_refs).every(([, reference]) =>
        catalog.some(
          (cap) =>
            cap.id === reference.id &&
            cap.contract_version === reference.version,
        ),
      ) &&
      Object.values(experience.nodes).every((node) => {
        if (node.type !== "action") return true;
        const reference = experience.capability_refs[node.capability];
        const cap = catalog.find(
          (item) =>
            item.id === reference?.id &&
            item.contract_version === reference.version,
        );
        const grant = operations.find(
          (item) => item.capabilityDigest === digest(cap ?? null),
        );
        return (
          node.confirmation_required &&
          grant?.permission === node.authorization.permission
        );
      }),
    "Unapproved hybrid capability or permission",
  );
  return experience;
}

/** Only the online central broker may dispatch these HTTP capabilities. */
export function hybridHttpPayloadFromDocument(
  document: Pick<ExperienceDocument, "definition" | "capabilities">,
): HybridPayload {
  const experience = parseExperience(parseJson(document.definition));
  const raw = parseJson(document.capabilities);
  requireCondition(
    Array.isArray(raw) && raw.length > 0 && raw.length <= 16,
    "Bounded hybrid HTTP catalog required",
  );
  const capabilities = raw.map(parseCapability);
  requireQualifiedHybridSchema(experience, capabilities);
  requireCondition(
    capabilities.every(
      (cap) =>
        cap.execution.kind === "http" && cap.policy.confirmation_required,
    ) &&
      new Set(capabilities.map((cap) => `${cap.id}:${cap.contract_version}`))
        .size === capabilities.length &&
      Object.values(experience.capability_refs).every((ref) =>
        capabilities.some(
          (cap) => cap.id === ref.id && cap.contract_version === ref.version,
        ),
      ) &&
      Object.values(experience.nodes).every(
        (node) => node.type !== "action" || node.confirmation_required === true,
      ),
    "Hybrid HTTP actions require per-action confirmation",
  );
  return { experience, capabilities };
}

/** Project an existing immutable Studio document; approval remains the issuer's job. */
export function hybridPayloadFromDocument(
  document: Pick<ExperienceDocument, "definition" | "capabilities">,
  operations?: readonly HybridOperation[],
): HybridPayload {
  const capabilities = parseJson(document.capabilities);
  requireCondition(
    Array.isArray(capabilities) &&
      (capabilities.length === 0 || operations !== undefined),
    "Hybrid capabilities require explicit operation approval",
  );
  const payload: HybridPayload = {
    experience: parseExperience(parseJson(document.definition)),
    capabilities: capabilities.map(parseCapability),
    ...(operations ? { operations: cloneJson([...operations]) } : {}),
  };
  validateHybridPayload(payload, digest(payload));
  return payload;
}

/** Must be called for every start/transition, including offline execution. */
export function authorizeHybridExecution(
  enrolledEnvelope: HybridEnvelope<HybridEnrollment>,
  state: HybridState,
  payload: HybridPayload,
  trust: HybridTrust,
  now: number,
  machineKeyId?: string,
): HybridState {
  const current = updateHybridAuthority(
    enrolledEnvelope,
    state.authority,
    state,
    trust,
    now,
  );
  const enrolled = enrollment(enrolledEnvelope, trust, now);
  requireCondition(current.active, "No active hybrid release");
  const active = release(current.active, enrolled, trust, now);
  unrevoked(current, enrolled, trust, active);
  validateHybridPayload(payload, active.payloadDigest);
  businessExecution(payload, active, trust, now, machineKeyId);
  return current;
}

function businessExecution(
  payload: HybridPayload,
  active: HybridRelease,
  trust: HybridTrust,
  now: number,
  machineKeyId: string | null | undefined,
) {
  const approval = payload.business;
  if (!approval) return;
  scope(approval.scope, trust.scope);
  lease(
    { issuedAt: approval.approvedAt, expiresAt: approval.expiresAt },
    now,
    30 * 86400,
  );
  requireCondition(
    approval.enrollmentId === active.enrollmentId &&
      approval.releaseId === active.releaseId &&
      approval.publicationId === active.publicationId &&
      approval.fingerprint === active.provenanceDigest &&
      approval.runtimeDigest === active.runtimeDigest &&
      active.expiresAt <= approval.expiresAt &&
      (machineKeyId === null || machineKeyId === approval.machineKeyId),
    "Business publication does not match enrolled release authority",
  );
}

/** Root-authorized lease renewal, not publication/key replacement or replay reset. */
export function renewHybridEnrollment(
  previous: HybridEnvelope<HybridEnrollment>,
  state: HybridState,
  bundle: HybridRenewalBundle,
  trust: HybridTrust,
  now: number,
): HybridState {
  stateShape(state);
  exact(bundle, "authorization,enrollment,previousRelease,release");
  const before = enrollment(
    previous,
    trust,
    Math.min(now, previous.payload.expiresAt - 1),
  );
  const next = enrollment(
    bundle.enrollment,
    trust,
    Math.min(now, bundle.enrollment.payload.expiresAt - 1),
  );
  const authorization = signed(bundle.authorization, trust.rootKeyId, trust);
  exact(
    authorization,
    "kind,scope,enrollmentId,previousEnrollmentDigest,enrollmentDigest,previousReleaseDigest,releaseDigest,issuedAt,expiresAt",
  );
  scope(authorization.scope, trust.scope);
  lease(authorization, Math.min(now, authorization.expiresAt - 1), 30 * 86400);
  requireCondition(
    now >= state.lastNow &&
      state.enrollmentDigest === digest(previous) &&
      authorization.kind === "servinexa.renewal/1" &&
      authorization.enrollmentId === before.enrollmentId &&
      authorization.previousEnrollmentDigest === digest(previous) &&
      authorization.enrollmentDigest === digest(bundle.enrollment) &&
      authorization.previousReleaseDigest ===
        (bundle.previousRelease ? digest(bundle.previousRelease) : null) &&
      authorization.releaseDigest ===
        (bundle.release ? digest(bundle.release) : null) &&
      authorization.issuedAt < before.expiresAt &&
      authorization.issuedAt === next.issuedAt &&
      authorization.expiresAt <= next.expiresAt &&
      next.enrollmentId === before.enrollmentId &&
      next.releaseKeyId === before.releaseKeyId &&
      next.maxOfflineSeconds === before.maxOfflineSeconds &&
      next.issuedAt >= before.issuedAt &&
      next.expiresAt > before.expiresAt,
    "Invalid or replayed hybrid renewal",
  );
  let active = state.active;
  if (bundle.previousRelease) {
    requireCondition(bundle.release, "Renewal cannot remove active release");
    const previousRelease = signed(
      bundle.previousRelease,
      before.releaseKeyId,
      trust,
    );
    const replacement = release(
      bundle.release,
      next,
      trust,
      Math.min(now, bundle.release.payload.expiresAt - 1),
    );
    const unchanged = (value: HybridRelease) => ({
      ...value,
      issuedAt: 0,
      expiresAt: 0,
    });
    requireCondition(
      digest(unchanged(previousRelease)) === digest(unchanged(replacement)) &&
        replacement.issuedAt >= previousRelease.issuedAt &&
        replacement.issuedAt === next.issuedAt &&
        replacement.expiresAt > previousRelease.expiresAt &&
        replacement.expiresAt <= next.expiresAt,
      "Renewal cannot replace publication or release sequence",
    );
    if (active) {
      if (digest(active) === digest(bundle.previousRelease))
        active = bundle.release;
      else
        requireCondition(
          signed(active, before.releaseKeyId, trust).sequence <
            replacement.sequence,
          "Conflicting hybrid renewal release",
        );
    }
  } else
    requireCondition(
      bundle.release === null && active === null,
      "Renewal cannot issue a release",
    );
  unrevoked(state, next, trust, active?.payload);
  return cloneJson({
    ...state,
    enrollmentDigest: digest(bundle.enrollment),
    lastNow: now,
    active,
  });
}
