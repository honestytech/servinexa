import { createPrivateKey, createPublicKey } from "node:crypto";
import { canonicalJson, digest } from "@servinexa/contracts";
import {
  authorizeHybridExecution,
  isHybridEnvelope,
  offlineConversationId,
  verifyOfflineReservation,
  TransitionEngine,
  type HybridEnvelope,
  type OfflineReservation,
  type OfflineReceipt,
  type OfflineExport,
  type OfflineAcknowledgement,
  type HybridTrust,
} from "@servinexa/runtime";
import type { Installation } from "./runner.ts";
import { privateActionFile } from "./actions.ts";
import { publicKeyId, signHybrid } from "./crypto.ts";

export type OfflineLedger = Record<
  string,
  {
    reservation: HybridEnvelope<OfflineReservation>;
    consumed: number;
    pending: OfflineReceipt[];
    receiptSignatures: Record<string, string>;
    quarantined: boolean;
    acknowledgedExports?: string[];
  }
>;
export function authorizeOfflineContinuation(
  i: Installation,
  trust: HybridTrust,
  machine: string | undefined,
  now: number,
) {
  if (!i.offlineSession) return;
  const ledger = i.offlineReservations?.[i.offlineSession];
  if (
    !ledger ||
    ledger.quarantined ||
    !i.payload ||
    !i.state.active ||
    !machine
  )
    throw new Error("Pinned offline conversation authority required");
  verifyOfflineReservation(
    ledger.reservation,
    trust,
    i.payload,
    i.enrollment.payload.enrollmentId,
    i.state.active.payload.releaseId,
    machine,
    now,
  );
}
export function offlineOperation(p: {
  command: string;
  inputs: string[];
  installation: Installation;
  trust: HybridTrust;
  packageRoot: string;
  read: (path: string) => unknown;
  persist: () => void;
  now: number;
}) {
  const i = p.installation,
    [first, second] = p.inputs;
  if (!first || !second || p.inputs.length !== 2)
    throw new Error("Offline operation requires two private files");
  i.offlineReservations ??= {};
  const ledgers = i.offlineReservations;
  if (p.command === "offline-ack") {
    const report = p.read(first) as HybridEnvelope<OfflineExport>,
      ack = p.read(second) as HybridEnvelope<OfflineAcknowledgement>;
    if (
      !isHybridEnvelope(report) ||
      !isHybridEnvelope(ack) ||
      ack.keyId !== p.trust.rootKeyId ||
      !p.trust.verify(ack.keyId, canonicalJson(ack.payload), ack.signature) ||
      ack.payload.kind !== "servinexa.hybrid-offline-ack/1" ||
      ack.payload.exportDigest !== digest(report) ||
      ack.payload.reservationDigest !== digest(report.payload.reservation)
    )
      throw new Error("Exact signed offline acknowledgement required");
    const ledger = ledgers[report.payload.reservation.payload.id];
    if (ledger?.acknowledgedExports?.includes(digest(report)))
      return {
        command: p.command,
        pending: ledger.pending.length,
        quarantined: ledger.quarantined,
      };
    if (
      !ledger ||
      digest(ledger.reservation) !== ack.payload.reservationDigest ||
      !Array.isArray(ack.payload.acceptedSlots) ||
      !Array.isArray(ack.payload.quarantinedSlots) ||
      ack.payload.acceptedSlots.some(
        (slot) =>
          !report.payload.receipts.some(
            (r) =>
              r.slot === slot &&
              ledger.pending.some((v) => canonicalJson(v) === canonicalJson(r)),
          ),
      )
    )
      throw new Error("Conflicting offline acknowledgement");
    ledger.pending = ledger.pending.filter(
      (r) => !ack.payload.acceptedSlots.includes(r.slot),
    );
    if (ack.payload.quarantinedSlots.length) ledger.quarantined = true;
    ledger.acknowledgedExports ??= [];
    if (ledger.acknowledgedExports.length >= 256)
      throw new Error("Offline receipt history capacity reached");
    ledger.acknowledgedExports.push(digest(report));
    p.persist();
    return {
      command: p.command,
      pending: ledger.pending.length,
      quarantined: ledger.quarantined,
    };
  }
  const key = createPrivateKey(privateActionFile(second, p.packageRoot, 8192)),
    machine = publicKeyId(
      createPublicKey(key.export({ type: "pkcs8", format: "pem" })),
    );
  const grant = p.read(first) as HybridEnvelope<OfflineReservation>;
  if (
    !isHybridEnvelope(grant) ||
    grant.keyId !== p.trust.rootKeyId ||
    !p.trust.verify(
      grant.keyId,
      canonicalJson(grant.payload),
      grant.signature,
    ) ||
    grant.payload.authority.machineKeyId !== machine ||
    canonicalJson(grant.payload.authority.scope) !==
      canonicalJson(p.trust.scope)
  )
    throw new Error("Exact enrolled offline grant required");
  const existing = ledgers[grant.payload.id];
  if (existing && digest(existing.reservation) !== digest(grant))
    throw new Error("Conflicting offline reservation");
  if (p.command === "offline-export") {
    if (!existing || !existing.pending.length)
      throw new Error("No offline receipts pending");
    let batch = existing.pending.slice(0, 128);
    while (batch.length) {
      const report = signHybrid<OfflineExport>(
        {
          kind: "servinexa.hybrid-offline-export/1",
          reservation: grant,
          receipts: batch,
          receiptSignatures: Object.fromEntries(
            batch.map((r) => [
              String(r.slot),
              existing.receiptSignatures[String(r.slot)]!,
            ]),
          ),
        },
        key,
      );
      if (Buffer.byteLength(canonicalJson(report)) <= 65536)
        return {
          command: p.command,
          status: "pending-central-reconciliation",
          report,
        };
      batch = batch.slice(0, Math.floor(batch.length / 2));
    }
    throw new Error("Offline receipt exceeds collector limit");
  }
  if (!i.payload || !i.state.active)
    throw new Error("Installed governed publication required");
  verifyOfflineReservation(
    grant,
    p.trust,
    i.payload,
    i.enrollment.payload.enrollmentId,
    i.state.active.payload.releaseId,
    machine,
    p.now,
  );
  i.state = authorizeHybridExecution(
    i.enrollment,
    i.state,
    i.payload,
    p.trust,
    p.now,
    machine,
  );
  if (!existing && Object.keys(ledgers).length >= 32)
    throw new Error("Offline reservation journal capacity reached");
  const ledger = existing ?? {
    reservation: grant,
    consumed: 0,
    pending: [],
    receiptSignatures: {},
    quarantined: false,
  };
  ledgers[grant.payload.id] = ledger;
  if (ledger.quarantined)
    throw new Error("Offline fork requires reconciliation");
  if (p.command === "offline-reserve") {
    p.persist();
    return {
      command: p.command,
      remaining: grant.payload.units - ledger.consumed,
    };
  }
  if (
    p.command !== "start-offline" ||
    ledger.consumed >= grant.payload.units ||
    ledger.pending.length >= 256
  )
    throw new Error("Offline allowance exhausted");
  if (
    i.checkpoint &&
    !["completed", "error"].includes(i.checkpoint.outcome.status)
  )
    throw new Error("Finish the pinned conversation first");
  const slot = ledger.consumed++,
    conversationId = offlineConversationId(grant.payload.id, slot);
  i.offlineSession = grant.payload.id;
  ledger.pending.push({
    reservationDigest: digest(grant),
    slot,
    conversationId,
    startedAt: p.now,
    definitionDigest: grant.payload.definitionDigest,
  });
  ledger.receiptSignatures[String(slot)] = signHybrid(
    ledger.pending.at(-1)!,
    key,
  ).signature;
  p.persist();
  const outcome = new TransitionEngine(i.payload.experience).initialize({
    execution_id: conversationId,
  });
  if (outcome.status === "error")
    throw new Error(
      "Offline conversation initialization refused; slot retained",
    );
  i.checkpoint = { releaseDigest: digest(i.state.active), outcome };
  p.persist();
  return {
    command: p.command,
    status: outcome.status,
    conversationId,
    slot,
    remaining: grant.payload.units - ledger.consumed,
  };
}
