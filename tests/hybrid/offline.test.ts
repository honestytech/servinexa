import assert from "node:assert/strict";
import { test } from "node:test";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { digest } from "@servinexa/contracts";
import {
  admitHybridRelease,
  updateHybridAuthority,
  verifyOfflineReservation,
  offlineConversationId,
  TransitionEngine,
  type HybridPayload,
  type HybridConversationAuthority,
  type OfflineReservation,
  type OfflineReceipt,
} from "@servinexa/runtime";
import { fixture } from "./fixtures.ts";
import { publicKeyId, signHybrid } from "../../scripts/hybrid/crypto.ts";
import { offlineOperation } from "../../scripts/hybrid/offline.ts";
import type { Installation } from "../../scripts/hybrid/runner.ts";

function governed() {
  const f = fixture(),
    machine = generateKeyPairSync("ed25519");
  const scope = { ...f.scope, environment: "production" as const },
    trust = { ...f.trust, scope };
  const payload: HybridPayload = {
    ...f.payload,
    business: {
      kind: "servinexa.business-publication/1",
      scope,
      approvedAt: f.now - 1,
      expiresAt: f.now + 50,
      bindingId: "binding",
      publicationId: f.release.publicationId,
      fingerprint: f.release.provenanceDigest,
      definitionDigest: digest(f.payload.experience),
      capabilitiesDigest: digest([]),
      enrollmentId: f.enrolled.enrollmentId,
      releaseId: f.release.releaseId,
      runtimeDigest: trust.runtimeDigest,
      machineKeyId: publicKeyId(machine.publicKey),
      approvalRef: "approval",
      marketProfileId: "market",
      marketApprovalRef: "market-approval",
      marketScopeDigest: digest({ runtime_placement: "hybrid" }),
      workspaceApprovalRevision: 1,
      activationRevision: 1,
      authority: "managed-business-publication",
      phonePolicy: "no-end-user-authority",
    },
  };
  const authority: HybridConversationAuthority = {
    kind: "servinexa.hybrid-conversation-authority/1",
    purpose: "billable-managed-conversation",
    deployment: "synthetic",
    reference: "offline",
    approvedBy: "synthetic-operator",
    scope,
    bindingId: "binding",
    enrollmentId: f.enrolled.enrollmentId,
    releaseId: f.release.releaseId,
    runtimeDigest: trust.runtimeDigest,
    businessDigest: digest(payload.business),
    machineKeyId: publicKeyId(machine.publicKey),
    businessApprovalRef: "approval",
    entitlementDigest: "a".repeat(64),
    periodId: "period",
    planId: "plan",
    planDigest: "b".repeat(64),
    approvedAt: f.now - 1,
    expiresAt: f.now + 50,
  };
  const grant = signHybrid<OfflineReservation>(
    {
      kind: "servinexa.hybrid-offline-reservation/1",
      id: "reservation",
      publicationId: payload.business!.publicationId,
      definitionDigest: digest(payload.experience),
      authority,
      marketProfileId: "market",
      units: 2,
      reservedSpendMinor: "0",
      issuedAt: f.now,
      expiresAt: f.now + 40,
      reconcileUntil: f.now + 100,
    },
    f.root.privateKey,
  );
  const enrollment = signHybrid({ ...f.enrolled, scope }, f.root.privateKey);
  const lease = signHybrid({ ...f.auth, scope }, f.root.privateKey);
  const state = updateHybridAuthority(enrollment, lease, null, trust, f.now);
  const release = signHybrid(
    {
      ...f.release,
      scope,
      expiresAt: f.now + 50,
      payloadDigest: digest(payload),
    },
    f.releaseKey.privateKey,
  );
  return {
    f,
    machine,
    payload,
    authority,
    grant,
    trust,
    enrollment,
    state: admitHybridRelease(
      enrollment,
      state,
      release,
      payload,
      trust,
      f.now,
    ),
  };
}
test("offline root slots refuse expired, cross-peer and phone-authorized HTTP artifacts even with a genuine root signature", () => {
  const g = governed(),
    verify = (
      grant = g.grant,
      payload = g.payload,
      at = g.f.now,
      machine = g.authority.machineKeyId,
    ) =>
      verifyOfflineReservation(
        grant,
        g.trust,
        payload,
        g.authority.enrollmentId,
        g.authority.releaseId,
        machine,
        at,
      );
  verify();
  assert.throws(() => verify(g.grant, g.payload, g.grant.payload.expiresAt));
  assert.throws(() => verify(g.grant, g.payload, g.f.now, "f".repeat(64)));
  const http = {
    ...g.payload,
    business: {
      ...g.payload.business!,
      phonePolicy: "twilio-verify-per-action" as const,
      actionPolicyDigest: "e".repeat(64),
    },
  };
  const signedUnsafe = signHybrid(
    {
      ...g.grant.payload,
      authority: { ...g.authority, businessDigest: digest(http.business) },
    },
    g.f.root.privateKey,
  );
  assert.throws(() => verify(signedUnsafe, http));
});
test("a full offline queue exports bounded signed batches and acknowledgements retain every unaccepted slot", () => {
  const g = governed(),
    directory = resolve("test-results/offline-batch-" + randomUUID());
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  try {
    const key = join(directory, "machine.pem");
    writeFileSync(
      key,
      g.machine.privateKey.export({ type: "pkcs8", format: "pem" }),
      { mode: 0o600 },
    );
    const grant = signHybrid(
      { ...g.grant.payload, units: 256 },
      g.f.root.privateKey,
    );
    const pending: OfflineReceipt[] = Array.from(
      { length: 256 },
      (_, slot) => ({
        slot,
        conversationId: offlineConversationId(grant.payload.id, slot),
        reservationDigest: digest(grant),
        definitionDigest: grant.payload.definitionDigest,
        startedAt: g.f.now,
      }),
    );
    const installation: Installation = {
      version: 1,
      enrollment: g.enrollment,
      state: g.state,
      payload: g.payload,
      checkpoint: null,
      offlineReservations: {
        [grant.payload.id]: {
          reservation: grant,
          consumed: 256,
          pending,
          receiptSignatures: Object.fromEntries(
            pending.map((r) => [
              String(r.slot),
              signHybrid(r, g.machine.privateKey).signature,
            ]),
          ),
          quarantined: false,
        },
      },
    };
    const exported = offlineOperation({
      command: "offline-export",
      inputs: ["grant", key],
      installation,
      trust: g.trust,
      packageRoot: join(directory, "package"),
      read: () => grant,
      now: g.f.now,
      persist: () => {},
    });
    assert.ok("report" in exported && exported.report);
    const report = exported.report;
    assert.ok(Buffer.byteLength(JSON.stringify(report)) <= 65536);
    assert.ok(report.payload.receipts.length < pending.length);
    const acknowledgement = signHybrid(
      {
        kind: "servinexa.hybrid-offline-ack/1",
        reservationDigest: digest(grant),
        exportDigest: digest(report),
        acceptedSlots: report.payload.receipts.map((r) => r.slot),
        quarantinedSlots: [],
        acceptedAt: g.f.now,
      },
      g.f.root.privateKey,
    );
    const acknowledge = () =>
      offlineOperation({
        command: "offline-ack",
        inputs: ["export", "ack"],
        installation,
        trust: g.trust,
        packageRoot: join(directory, "package"),
        read: (path) => (path === "export" ? report : acknowledgement),
        now: g.f.now,
        persist: () => {},
      });
    const expected = pending.length - report.payload.receipts.length;
    acknowledge();
    acknowledge();
    assert.equal(
      installation.offlineReservations![grant.payload.id]!.pending.length,
      expected,
    );
    assert.equal(
      installation.offlineReservations![grant.payload.id]!.consumed,
      256,
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
test("a crash after the durable slot claim burns that exact identity; restart cannot reuse it or exceed the signed budget", () => {
  const g = governed(),
    directory = resolve("test-results/offline-crash-" + randomUUID());
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  try {
    const key = join(directory, "machine.pem"),
      state = join(directory, "state.json");
    writeFileSync(
      key,
      g.machine.privateKey.export({ type: "pkcs8", format: "pem" }),
      { mode: 0o600 },
    );
    let installation: Installation = {
      version: 1,
      enrollment: g.enrollment,
      state: g.state,
      payload: g.payload,
      checkpoint: null,
    };
    let crash = true;
    const start = () =>
      offlineOperation({
        command: "start-offline",
        inputs: ["grant", key],
        installation,
        trust: g.trust,
        packageRoot: join(directory, "package"),
        read: () => g.grant,
        now: g.f.now,
        persist: () => {
          writeFileSync(state, JSON.stringify(installation), {
            mode: 0o600,
            flush: true,
          });
          if (crash) throw new Error("owned injected power loss");
        },
      });
    assert.throws(start);
    installation = JSON.parse(readFileSync(state, "utf8"));
    crash = false;
    assert.equal(installation.offlineReservations!.reservation!.consumed, 1);
    assert.equal(start().slot, 1);
    installation.checkpoint!.outcome = new TransitionEngine(
      g.payload.experience,
    ).advance(installation.checkpoint!.outcome.state!, {
      type: "selection",
      choice_id: "1",
    });
    assert.throws(start);
    assert.equal(installation.offlineReservations!.reservation!.consumed, 2);
    assert.equal(
      new Set(
        installation.offlineReservations!.reservation!.pending.map(
          (r) => r.conversationId,
        ),
      ).size,
      2,
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
