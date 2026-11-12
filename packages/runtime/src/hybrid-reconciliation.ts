import {
  canonicalJson,
  digest,
  parseInvocationResult,
  requireCondition,
  unsignedResult,
  type InvocationRequest,
  type InvocationResult,
} from "@servinexa/contracts";
import { isHybridEnvelope } from "./hybrid-settlement.js";
import type { HybridEnvelope, HybridScope, HybridTrust } from "./hybrid.js";

export type HybridEvidenceGrant = {
  capability_id: string;
  version: string;
  permission: string;
  risks: string[];
  resource_field?: string;
  resource_ids?: string[];
};
type EvidenceApproval = {
  scope: HybridScope;
  enrollmentId: string;
  releaseId: string;
  runtimeDigest: string;
  actionPolicyDigest: string;
  conversationId: string;
  ownerKeyId: string;
  operatorId: string;
  approvalRef: string;
  approvedAt: number;
  expiresAt: number;
};
export type HybridReconciliationApproval = EvidenceApproval & {
  kind: "servinexa.hybrid-effect-reconciliation/1";
  invocationId: string;
  requestDigest: string;
  expectedRevision: number;
  expectedAcknowledgementDigest: string;
  reconcilerId: string;
  grants: HybridEvidenceGrant[];
  evidence: { reference: string; digest: string; observedAt: number };
  result: Omit<InvocationResult, "signature">;
};
export type HybridRetentionApproval = EvidenceApproval & {
  kind: "servinexa.hybrid-local-retention/1";
  marketId: string;
  retentionSeconds: number;
  legalHold: boolean;
};
export function verifyHybridEvidenceApproval(
  value: unknown,
  trust: HybridTrust,
  expected: {
    enrollmentId: string;
    releaseId: string;
    actionPolicyDigest: string;
    conversationId: string;
    ownerKeyId: string;
  },
  now: number,
): HybridReconciliationApproval | HybridRetentionApproval {
  requireCondition(
    isHybridEnvelope(value),
    "Signed operator evidence approval required",
  );
  const envelope = value as HybridEnvelope<
    HybridReconciliationApproval | HybridRetentionApproval
  >;
  const p = envelope.payload;
  requireCondition(
    envelope.keyId === trust.rootKeyId &&
      trust.verify(trust.rootKeyId, canonicalJson(p), envelope.signature) &&
      canonicalJson(p.scope) === canonicalJson(trust.scope) &&
      p.runtimeDigest === trust.runtimeDigest &&
      Object.entries(expected).every(
        ([key, value]) => p[key as keyof typeof p] === value,
      ) &&
      typeof p.operatorId === "string" &&
      /^[A-Za-z0-9_.-]{1,64}$/.test(p.operatorId) &&
      p.operatorId !== p.ownerKeyId &&
      typeof p.approvalRef === "string" &&
      /^[A-Za-z0-9_.-]{1,64}$/.test(p.approvalRef) &&
      Number.isSafeInteger(p.approvedAt) &&
      Number.isSafeInteger(p.expiresAt) &&
      p.approvedAt <= now &&
      now < p.expiresAt &&
      p.expiresAt > p.approvedAt &&
      p.expiresAt - p.approvedAt <= 3600,
    "Expired or incorrectly scoped operator evidence approval",
  );
  const common =
    "actionPolicyDigest,approvalRef,approvedAt,conversationId,enrollmentId,expiresAt,kind,operatorId,ownerKeyId,releaseId,runtimeDigest,scope";
  const keys =
    p.kind === "servinexa.hybrid-effect-reconciliation/1"
      ? common +
        ",evidence,expectedAcknowledgementDigest,expectedRevision,grants,invocationId,reconcilerId,requestDigest,result"
      : common + ",legalHold,marketId,retentionSeconds";
  requireCondition(
    Object.keys(p).sort().join(",") === keys.split(",").sort().join(","),
    "Exact evidence approval fields required",
  );
  if (p.kind === "servinexa.hybrid-effect-reconciliation/1") {
    requireCondition(
      typeof p.reconcilerId === "string" &&
        /^[A-Za-z0-9_.-]{1,64}$/.test(p.reconcilerId) &&
        p.reconcilerId !== p.operatorId &&
        p.reconcilerId !== p.ownerKeyId &&
        Number.isSafeInteger(p.expectedRevision) &&
        p.expectedRevision >= 0 &&
        typeof p.expectedAcknowledgementDigest === "string" &&
        /^[a-f0-9]{64}$/.test(p.expectedAcknowledgementDigest) &&
        Array.isArray(p.grants) &&
        p.grants.length > 0 &&
        p.grants.length <= 16 &&
        !!p.evidence &&
        Object.keys(p.evidence).sort().join(",") ===
          "digest,observedAt,reference" &&
        typeof p.evidence.reference === "string" &&
        /^[A-Za-z0-9_.:-]{1,256}$/.test(p.evidence.reference) &&
        typeof p.evidence.digest === "string" &&
        /^[a-f0-9]{64}$/.test(p.evidence.digest) &&
        Number.isSafeInteger(p.evidence.observedAt) &&
        p.evidence.observedAt <= p.approvedAt &&
        p.evidence.observedAt >= 0,
      "Exact nonhuman reconciliation evidence required",
    );
    const result = parseInvocationResult({
      ...p.result,
      signature: "0".repeat(64),
    });
    for (const grant of p.grants) {
      requireCondition(
        !!grant &&
          typeof grant === "object" &&
          !Array.isArray(grant) &&
          Object.keys(grant).every((key) =>
            [
              "capability_id",
              "version",
              "permission",
              "risks",
              "resource_field",
              "resource_ids",
            ].includes(key),
          ) &&
          [grant.capability_id, grant.version, grant.permission].every(
            (field) =>
              typeof field === "string" &&
              /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(field),
          ) &&
          Array.isArray(grant.risks) &&
          grant.risks.length > 0 &&
          grant.risks.every((risk) =>
            ["R0", "R1", "R2", "R3"].includes(risk),
          ) &&
          (grant.resource_field === undefined ||
            (typeof grant.resource_field === "string" &&
              /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(
                grant.resource_field,
              ))) &&
          (grant.resource_ids === undefined ||
            (Array.isArray(grant.resource_ids) &&
              grant.resource_ids.length <= 128 &&
              grant.resource_ids.every(
                (id) => typeof id === "string" && id.length <= 256,
              ))),
        "Exact nonhuman capability grants required",
      );
    }
    requireCondition(
      ["succeeded", "failed"].includes(result.status) &&
        canonicalJson(unsignedResult(result)) === canonicalJson(p.result),
      "Terminal evidence result required",
    );
  } else {
    requireCondition(
      p.kind === "servinexa.hybrid-local-retention/1" &&
        typeof p.marketId === "string" &&
        /^[A-Za-z0-9_.-]{1,64}$/.test(p.marketId) &&
        Number.isSafeInteger(p.retentionSeconds) &&
        p.retentionSeconds >= 1 &&
        typeof p.legalHold === "boolean",
      "Approved market retention required",
    );
  }
  return p;
}

export function verifyHybridReconciliationRequest(
  approval: HybridReconciliationApproval,
  request: InvocationRequest,
) {
  requireCondition(
    approval.invocationId === request.invocation_id &&
      approval.requestDigest === digest(request) &&
      approval.result.invocation_id === request.invocation_id &&
      approval.result.input_digest === request.input_digest &&
      approval.result.capability_digest === request.capability_digest,
    "Reconciliation must pin the original invocation and request version",
  );
}
