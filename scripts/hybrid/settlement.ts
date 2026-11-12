import { canonicalJson, digest } from "@servinexa/contracts";
import {
  isHybridBillableExport,
  isHybridConversationAuthority,
  isHybridEnvelope,
  type HybridBillableEvent,
  type HybridConversationAuthority,
  type HybridEnvelope,
  type HybridPayload,
  type HybridTrust,
} from "@servinexa/runtime";

export type PendingHybridConversation = {
  event: HybridBillableEvent;
  authority: HybridEnvelope<HybridConversationAuthority>;
};
export function settlementAuthority(
  value: unknown,
  trust: HybridTrust,
  payload: HybridPayload,
  enrollmentId: string,
  releaseId: string,
  machineKeyId: string,
  now: number,
): HybridEnvelope<HybridConversationAuthority> {
  if (
    !isHybridEnvelope(value) ||
    !isHybridConversationAuthority(value.payload) ||
    value.keyId !== trust.rootKeyId ||
    !trust.verify(value.keyId, canonicalJson(value.payload), value.signature)
  )
    throw new Error(
      "Trusted explicit conversation settlement authority required",
    );
  const approval = value.payload,
    business = payload.business;
  if (
    !business ||
    payload.capabilities.length ||
    canonicalJson(approval.scope) !== canonicalJson(trust.scope) ||
    approval.enrollmentId !== enrollmentId ||
    approval.releaseId !== releaseId ||
    approval.runtimeDigest !== trust.runtimeDigest ||
    approval.machineKeyId !== machineKeyId ||
    approval.businessDigest !== digest(business) ||
    approval.bindingId !== business.bindingId ||
    approval.businessApprovalRef !== business.approvalRef ||
    approval.approvedAt < business.approvedAt ||
    approval.expiresAt > business.expiresAt ||
    now < approval.approvedAt ||
    now >= approval.expiresAt
  )
    throw new Error(
      "Conversation settlement authority does not match this business execution",
    );
  return value as HybridEnvelope<HybridConversationAuthority>;
}
export function acknowledgeSettlement(
  queue: PendingHybridConversation[],
  exported: unknown,
  acknowledgement: unknown,
  trust: HybridTrust,
  enrollmentId: string,
  now: number,
) {
  if (
    !isHybridBillableExport(exported) ||
    !isHybridEnvelope(acknowledgement) ||
    acknowledgement.keyId !== trust.rootKeyId ||
    !trust.verify(
      trust.rootKeyId,
      canonicalJson(acknowledgement.payload),
      acknowledgement.signature,
    )
  )
    throw new Error("Trusted billable conversation receipt required");
  const ack = acknowledgement.payload;
  const report = exported.payload,
    authority = report.authority.payload;
  if (
    !ack ||
    typeof ack !== "object" ||
    Array.isArray(ack) ||
    Object.keys(ack).sort().join(",") !==
      "acceptedAt,acceptedEventIds,authorityDigest,enrollmentId,exportDigest,kind,purpose,receiptId,scope"
  )
    throw new Error("Invalid billable receipt");
  const receipt = ack as Record<string, unknown>;
  if (
    receipt.kind !== "servinexa.hybrid-usage-ack/2" ||
    receipt.purpose !== "billable-managed-conversation" ||
    canonicalJson(receipt.scope) !== canonicalJson(trust.scope) ||
    canonicalJson(authority.scope) !== canonicalJson(trust.scope) ||
    receipt.enrollmentId !== enrollmentId ||
    authority.enrollmentId !== enrollmentId ||
    exported.keyId !== authority.machineKeyId ||
    receipt.authorityDigest !== digest(report.authority) ||
    receipt.exportDigest !== digest(exported) ||
    typeof receipt.receiptId !== "string" ||
    !/^[A-Za-z0-9_.:-]{1,128}$/.test(receipt.receiptId) ||
    !Number.isSafeInteger(receipt.acceptedAt) ||
    Number(receipt.acceptedAt) < authority.approvedAt ||
    Number(receipt.acceptedAt) >= authority.expiresAt ||
    Number(receipt.acceptedAt) > now ||
    canonicalJson(receipt.acceptedEventIds) !==
      canonicalJson(report.events.map((e) => e.eventId)) ||
    !Array.isArray(queue) ||
    queue.length > 256 ||
    new Set(queue.map((e) => e.event.eventId)).size !== queue.length
  )
    throw new Error("Conflicting billable conversation receipt");
  const events = new Map(report.events.map((e) => [e.eventId, e]));
  for (const pending of queue) {
    if (
      events.has(pending.event.eventId) &&
      (canonicalJson(events.get(pending.event.eventId)) !==
        canonicalJson(pending.event) ||
        digest(pending.authority) !== receipt.authorityDigest)
    )
      throw new Error("Conflicting pending billable conversation");
  }
  return queue.filter((e) => !events.has(e.event.eventId));
}
