import { canonicalJson, digest } from "@servinexa/contracts";
import {
  isHybridEnvelope,
  type HybridConversationAuthority,
} from "./hybrid-settlement.js";
import type { HybridEnvelope, HybridPayload, HybridTrust } from "./hybrid.js";

export type OfflineReservation = {
  kind: "servinexa.hybrid-offline-reservation/1";
  id: string;
  publicationId: string;
  definitionDigest: string;
  authority: HybridConversationAuthority;
  marketProfileId: string;
  units: number;
  reservedSpendMinor: string;
  issuedAt: number;
  expiresAt: number;
  reconcileUntil: number;
};
export type OfflineReceipt = {
  reservationDigest: string;
  slot: number;
  conversationId: string;
  startedAt: number;
  definitionDigest: string;
};
export type OfflineExport = {
  kind: "servinexa.hybrid-offline-export/1";
  reservation: HybridEnvelope<OfflineReservation>;
  receipts: OfflineReceipt[];
  receiptSignatures: Record<string, string>;
};
export type OfflineAcknowledgement = {
  kind: "servinexa.hybrid-offline-ack/1";
  reservationDigest: string;
  exportDigest: string;
  acceptedSlots: number[];
  quarantinedSlots: number[];
  acceptedAt: number;
};
export const offlineConversationId = (id: string, slot: number) =>
  "offline." + digest([id, slot]).slice(0, 48);
export function verifyOfflineReservation(
  value: unknown,
  trust: HybridTrust,
  payload: HybridPayload,
  enrollment: string,
  release: string,
  machine: string,
  now: number,
): asserts value is HybridEnvelope<OfflineReservation> {
  if (!isHybridEnvelope(value))
    throw new Error("Signed offline reservation required");
  const p = value.payload as OfflineReservation,
    b = payload.business;
  if (
    value.keyId !== trust.rootKeyId ||
    !trust.verify(value.keyId, canonicalJson(p), value.signature) ||
    p.kind !== "servinexa.hybrid-offline-reservation/1" ||
    !/^[A-Za-z0-9_.:-]{1,128}$/.test(p.id) ||
    !Number.isSafeInteger(p.units) ||
    p.units < 1 ||
    p.units > 256 ||
    !Number.isSafeInteger(p.issuedAt) ||
    !Number.isSafeInteger(p.expiresAt) ||
    now < p.issuedAt ||
    now >= p.expiresAt ||
    !b ||
    b.phonePolicy !== "no-end-user-authority" ||
    payload.capabilities.length ||
    canonicalJson(p.authority.scope) !== canonicalJson(trust.scope) ||
    p.authority.enrollmentId !== enrollment ||
    p.authority.releaseId !== release ||
    p.authority.runtimeDigest !== trust.runtimeDigest ||
    p.authority.machineKeyId !== machine ||
    p.authority.businessDigest !== digest(b) ||
    p.marketProfileId !== b.marketProfileId ||
    p.publicationId !== b.publicationId ||
    p.definitionDigest !== digest(payload.experience) ||
    p.expiresAt > p.authority.expiresAt ||
    p.expiresAt > b.expiresAt
  )
    throw new Error(
      "Offline authority refused; HTTP and phone delegation unsupported",
    );
}
