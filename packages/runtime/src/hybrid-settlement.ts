import type { HybridEnvelope, HybridScope } from "./hybrid.js";

export type HybridConversationAuthority = {
  kind: "servinexa.hybrid-conversation-authority/1";
  purpose: "billable-managed-conversation";
  deployment: string;
  reference: string;
  approvedBy: string;
  scope: HybridScope;
  bindingId: string;
  enrollmentId: string;
  releaseId: string;
  runtimeDigest: string;
  businessDigest: string;
  machineKeyId: string;
  businessApprovalRef: string;
  entitlementDigest: string;
  periodId: string;
  planId: string;
  planDigest: string;
  approvedAt: number;
  expiresAt: number;
};
export type HybridBillableEvent = {
  eventId: string;
  executionId: string;
  releaseId: string;
  startedAt: number;
};
export type HybridBillableExport = {
  kind: "servinexa.hybrid-usage/2";
  purpose: "billable-managed-conversation";
  metric: "conversation";
  authority: HybridEnvelope<HybridConversationAuthority>;
  issuedAt: number;
  expiresAt: number;
  events: HybridBillableEvent[];
};
export type HybridBillableAcknowledgement = {
  kind: "servinexa.hybrid-usage-ack/2";
  purpose: "billable-managed-conversation";
  scope: HybridScope;
  enrollmentId: string;
  authorityDigest: string;
  exportDigest: string;
  receiptId: string;
  acceptedAt: number;
  acceptedEventIds: string[];
};

const exact = (
  value: unknown,
  fields: string,
): value is Record<string, unknown> =>
  !!value &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  Object.keys(value).sort().join(",") === fields.split(",").sort().join(",");
const identifier = (v: unknown) =>
  typeof v === "string" && /^[A-Za-z0-9_.:-]{1,128}$(?![\s\S])/.test(v);
const hash = (v: unknown) =>
  typeof v === "string" && /^[a-f0-9]{64}$(?![\s\S])/.test(v);
const epoch = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
export function isHybridEnvelope(
  value: unknown,
): value is HybridEnvelope<unknown> {
  return (
    exact(value, "keyId,signature,payload") &&
    hash(value.keyId) &&
    typeof value.signature === "string" &&
    /^[A-Za-z0-9_-]{86}$(?![\s\S])/.test(value.signature)
  );
}
export function isHybridConversationAuthority(
  value: unknown,
): value is HybridConversationAuthority {
  if (
    !exact(
      value,
      "kind,purpose,deployment,reference,approvedBy,scope,bindingId,enrollmentId,releaseId,runtimeDigest,businessDigest,machineKeyId,businessApprovalRef,entitlementDigest,periodId,planId,planDigest,approvedAt,expiresAt",
    )
  )
    return false;
  return (
    value.kind === "servinexa.hybrid-conversation-authority/1" &&
    value.purpose === "billable-managed-conversation" &&
    exact(value.scope, "tenantId,applicationId,runtimeId,environment") &&
    [
      value.scope.tenantId,
      value.scope.applicationId,
      value.scope.runtimeId,
      value.deployment,
      value.reference,
      value.approvedBy,
      value.bindingId,
      value.enrollmentId,
      value.releaseId,
      value.businessApprovalRef,
      value.periodId,
      value.planId,
    ].every(identifier) &&
    value.scope.environment === "production" &&
    [
      value.runtimeDigest,
      value.businessDigest,
      value.machineKeyId,
      value.entitlementDigest,
      value.planDigest,
    ].every(hash) &&
    epoch(value.approvedAt) &&
    epoch(value.expiresAt) &&
    value.expiresAt > value.approvedAt &&
    value.expiresAt - value.approvedAt <= 30 * 86400
  );
}
export function isHybridBillableExport(
  value: unknown,
): value is HybridEnvelope<HybridBillableExport> {
  if (!isHybridEnvelope(value)) return false;
  const p = value.payload;
  if (
    !exact(p, "kind,purpose,metric,authority,issuedAt,expiresAt,events") ||
    p.kind !== "servinexa.hybrid-usage/2" ||
    p.purpose !== "billable-managed-conversation" ||
    p.metric !== "conversation" ||
    !isHybridEnvelope(p.authority) ||
    !isHybridConversationAuthority(p.authority.payload) ||
    !epoch(p.issuedAt) ||
    !epoch(p.expiresAt) ||
    p.expiresAt <= p.issuedAt ||
    p.expiresAt - p.issuedAt > 300 ||
    !Array.isArray(p.events) ||
    p.events.length < 1 ||
    p.events.length > 256
  )
    return false;
  const ids = new Set<string>(),
    executions = new Set<string>();
  for (const e of p.events) {
    if (
      !exact(e, "eventId,executionId,releaseId,startedAt") ||
      ![e.eventId, e.executionId, e.releaseId].every(identifier) ||
      !epoch(e.startedAt) ||
      ids.has(String(e.eventId)) ||
      executions.has(String(e.executionId))
    )
      return false;
    ids.add(String(e.eventId));
    executions.add(String(e.executionId));
  }
  return true;
}
