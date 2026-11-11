import assert from "node:assert/strict";
import { test } from "node:test";
import { generateKeyPairSync } from "node:crypto";
import {
  canonicalJson,
  cloneJson,
  digest,
  parseExperience,
  type ExperienceDocument,
} from "@servinexa/contracts";
import {
  admitHybridRelease,
  authorizeHybridExecution,
  hybridPayloadFromDocument,
  updateHybridAuthority,
  renewHybridEnrollment,
  type HybridRelease,
  type HybridScope,
  type HybridRenewal,
} from "@servinexa/runtime";
import { signHybrid } from "../../scripts/hybrid/crypto.ts";
import { fixture } from "./fixtures.ts";

test("admits exact release, verifies every execution, rejects tampering and replay", () => {
  const f = fixture();
  const state = admitHybridRelease(
    f.enrollment,
    f.state,
    f.signedRelease,
    f.payload,
    f.trust,
    f.now,
  );
  assert.equal(
    authorizeHybridExecution(f.enrollment, state, f.payload, f.trust, f.now)
      .active?.payload.releaseId,
    "release-1",
  );
  assert.throws(
    () =>
      admitHybridRelease(
        f.enrollment,
        state,
        f.signedRelease,
        f.payload,
        f.trust,
        f.now,
      ),
    /Replayed/,
  );
  const tampered = cloneJson(f.signedRelease);
  tampered.payload.publicationId = "tampered";
  assert.throws(
    () =>
      admitHybridRelease(
        f.enrollment,
        f.state,
        tampered,
        f.payload,
        f.trust,
        f.now,
      ),
    /signature/,
  );
  const payload = cloneJson(f.payload);
  payload.experience.name = "tampered";
  assert.throws(
    () =>
      authorizeHybridExecution(f.enrollment, state, payload, f.trust, f.now),
    /hash/,
  );
});

test("rejects correctly signed cross-tenant, environment, runtime and application transfers", () => {
  const f = fixture();
  const scopes: HybridScope[] = [
    { ...f.scope, tenantId: "other" },
    { ...f.scope, environment: "production" },
    { ...f.scope, runtimeId: "other" },
    { ...f.scope, applicationId: "other" },
  ];
  for (const scope of scopes) {
    const release = signHybrid(
      { ...f.release, scope },
      f.releaseKey.privateKey,
    );
    assert.throws(
      () =>
        admitHybridRelease(
          f.enrollment,
          f.state,
          release,
          f.payload,
          f.trust,
          f.now,
        ),
      /scope/,
    );
    const enrollment = signHybrid({ ...f.enrolled, scope }, f.root.privateKey);
    assert.throws(
      () =>
        updateHybridAuthority(enrollment, f.authority, null, f.trust, f.now),
      /scope/,
    );
    const authority = signHybrid({ ...f.auth, scope }, f.root.privateKey);
    assert.throws(
      () =>
        updateHybridAuthority(f.enrollment, authority, f.state, f.trust, f.now),
      /scope/,
    );
  }
});

test("fails closed at offline boundary, refreshes expired snapshot, rejects time regression", () => {
  const f = fixture();
  const state = admitHybridRelease(
    f.enrollment,
    f.state,
    f.signedRelease,
    f.payload,
    f.trust,
    f.now,
  );
  authorizeHybridExecution(f.enrollment, state, f.payload, f.trust, f.now + 98);
  assert.throws(
    () =>
      authorizeHybridExecution(
        f.enrollment,
        state,
        f.payload,
        f.trust,
        f.now + 99,
      ),
    /lease/,
  );
  const refreshed = updateHybridAuthority(
    f.enrollment,
    signHybrid(
      {
        ...f.auth,
        sequence: 2,
        issuedAt: f.now + 99,
        expiresAt: f.now + 199,
      },
      f.root.privateKey,
    ),
    state,
    f.trust,
    f.now + 100,
  );
  assert.equal(
    authorizeHybridExecution(
      f.enrollment,
      refreshed,
      f.payload,
      f.trust,
      f.now + 100,
    ).lastNow,
    f.now + 100,
  );
  assert.throws(
    () =>
      authorizeHybridExecution(
        f.enrollment,
        refreshed,
        f.payload,
        f.trust,
        f.now + 99,
      ),
    /regressed/,
  );
  assert.throws(() =>
    updateHybridAuthority(
      f.enrollment,
      f.authority,
      refreshed,
      f.trust,
      f.now + 100,
    ),
  );
});

test("release and enrollment expiry remain independent of refreshed offline authority", () => {
  const f = fixture();
  const short = signHybrid(
    { ...f.release, expiresAt: f.now + 1 },
    f.releaseKey.privateKey,
  );
  const state = admitHybridRelease(
    f.enrollment,
    f.state,
    short,
    f.payload,
    f.trust,
    f.now,
  );
  assert.throws(
    () =>
      authorizeHybridExecution(
        f.enrollment,
        state,
        f.payload,
        f.trust,
        f.now + 1,
      ),
    /lease/,
  );
  const shortEnrollment = signHybrid(
    { ...f.enrolled, expiresAt: f.now + 1 },
    f.root.privateKey,
  );
  const fresh = updateHybridAuthority(
    shortEnrollment,
    f.authority,
    null,
    f.trust,
    f.now,
  );
  assert.throws(
    () =>
      updateHybridAuthority(
        shortEnrollment,
        f.authority,
        fresh,
        f.trust,
        f.now + 1,
      ),
    /lease/,
  );
  const excessive = signHybrid(
    { ...f.auth, expiresAt: f.now + 101 },
    f.root.privateKey,
  );
  assert.throws(
    () =>
      updateHybridAuthority(f.enrollment, excessive, f.state, f.trust, f.now),
    /lease/,
  );
});

test("revocations persist, block the current release and cannot be undone by later omissions", () => {
  for (const revocation of [
    { revokedEnrollmentIds: ["enrollment-1"] },
    { revokedReleaseIds: ["release-1"] },
    { revokedKeyIds: [fixture().enrolled.releaseKeyId] },
  ]) {
    const f = fixture();
    if ("revokedKeyIds" in revocation)
      revocation.revokedKeyIds = [f.enrolled.releaseKeyId];
    const state = admitHybridRelease(
      f.enrollment,
      f.state,
      f.signedRelease,
      f.payload,
      f.trust,
      f.now,
    );
    const revoked = updateHybridAuthority(
      f.enrollment,
      signHybrid(
        {
          ...f.auth,
          ...revocation,
          sequence: 2,
        },
        f.root.privateKey,
      ),
      state,
      f.trust,
      f.now,
    );
    assert.throws(
      () =>
        authorizeHybridExecution(
          f.enrollment,
          revoked,
          f.payload,
          f.trust,
          f.now,
        ),
      /revoked/,
    );
    const omitted = updateHybridAuthority(
      f.enrollment,
      signHybrid(
        {
          ...f.auth,
          sequence: 3,
        },
        f.root.privateKey,
      ),
      revoked,
      f.trust,
      f.now,
    );
    assert.throws(
      () =>
        authorizeHybridExecution(
          f.enrollment,
          omitted,
          f.payload,
          f.trust,
          f.now,
        ),
      /revoked/,
    );
  }
});

test("requires monotonic releases and exact newly signed rollback, never implicit fallback", () => {
  const f = fixture();
  let state = admitHybridRelease(
    f.enrollment,
    f.state,
    f.signedRelease,
    f.payload,
    f.trust,
    f.now,
  );
  const forward = signHybrid(
    {
      ...f.release,
      sequence: 2,
      publicationSequence: 2,
      publicationId: "publication-2",
      releaseId: "release-2",
    },
    f.releaseKey.privateKey,
  );
  state = admitHybridRelease(
    f.enrollment,
    state,
    forward,
    f.payload,
    f.trust,
    f.now,
  );
  const rollback: HybridRelease = {
    ...f.release,
    sequence: 3,
    releaseId: "rollback-3",
    mode: "rollback",
    rollbackFrom: digest(state.active),
  };
  assert.throws(
    () =>
      admitHybridRelease(
        f.enrollment,
        state,
        signHybrid(
          {
            ...rollback,
            mode: "advance",
            rollbackFrom: null,
          },
          f.releaseKey.privateKey,
        ),
        f.payload,
        f.trust,
        f.now,
      ),
    /rollback/,
  );
  assert.throws(
    () =>
      admitHybridRelease(
        f.enrollment,
        state,
        signHybrid(
          {
            ...rollback,
            rollbackFrom: "0".repeat(64),
          },
          f.releaseKey.privateKey,
        ),
        f.payload,
        f.trust,
        f.now,
      ),
    /rollback/,
  );
  state = admitHybridRelease(
    f.enrollment,
    state,
    signHybrid(rollback, f.releaseKey.privateKey),
    f.payload,
    f.trust,
    f.now,
  );
  assert.equal(state.active?.payload.publicationSequence, 1);
  assert.equal(state.active?.payload.sequence, 3);
  assert.throws(
    () =>
      admitHybridRelease(
        f.enrollment,
        state,
        forward,
        f.payload,
        f.trust,
        f.now,
      ),
    /Replayed/,
  );
});

test("rejects untrusted signers, mismatched code ABI/hash, dependency payloads and unknown fields", () => {
  const f = fixture();
  const stranger = generateKeyPairSync("ed25519");
  assert.throws(
    () =>
      admitHybridRelease(
        f.enrollment,
        f.state,
        signHybrid(f.release, stranger.privateKey),
        f.payload,
        f.trust,
        f.now,
      ),
    /signature/,
  );
  for (const changes of [
    { runtimeDigest: "0".repeat(64) },
    { abi: "other" },
    { sequence: 1.5 },
    { unexpected: "secret" },
  ]) {
    const envelope = signHybrid(
      { ...f.release, ...changes },
      f.releaseKey.privateKey,
    );
    assert.throws(() =>
      admitHybridRelease(
        f.enrollment,
        f.state,
        envelope as typeof f.signedRelease,
        f.payload,
        f.trust,
        f.now,
      ),
    );
  }
  const payload = { ...f.payload, capabilities: [{}] };
  const release = signHybrid(
    { ...f.release, payloadDigest: digest(payload) },
    f.releaseKey.privateKey,
  );
  assert.throws(
    () =>
      admitHybridRelease(
        f.enrollment,
        f.state,
        release,
        payload as unknown as typeof f.payload,
        f.trust,
        f.now,
      ),
    /dependencies/,
  );
});

test("authority conflicts never extend a lease and root revocation stops execution", () => {
  const f = fixture();
  const state = admitHybridRelease(
    f.enrollment,
    f.state,
    f.signedRelease,
    f.payload,
    f.trust,
    f.now,
  );
  const conflict = signHybrid(
    { ...f.auth, expiresAt: f.now + 98 },
    f.root.privateKey,
  );
  assert.throws(
    () => updateHybridAuthority(f.enrollment, conflict, state, f.trust, f.now),
    /conflicting/,
  );
  const future = signHybrid(
    {
      ...f.auth,
      sequence: 2,
      issuedAt: f.now + 1,
      expiresAt: f.now + 90,
    },
    f.root.privateKey,
  );
  assert.throws(
    () => updateHybridAuthority(f.enrollment, future, state, f.trust, f.now),
    /lease/,
  );
  const revoked = updateHybridAuthority(
    f.enrollment,
    signHybrid(
      {
        ...f.auth,
        sequence: 2,
        revokedKeyIds: [f.trust.rootKeyId],
      },
      f.root.privateKey,
    ),
    state,
    f.trust,
    f.now,
  );
  assert.throws(
    () =>
      authorizeHybridExecution(
        f.enrollment,
        revoked,
        f.payload,
        f.trust,
        f.now,
      ),
    /revoked/,
  );
});

test("revocation capacity exhaustion durably disables the enrollment", () => {
  const f = fixture();
  const state = admitHybridRelease(
    f.enrollment,
    f.state,
    f.signedRelease,
    f.payload,
    f.trust,
    f.now,
  );
  const full = updateHybridAuthority(
    f.enrollment,
    signHybrid(
      {
        ...f.auth,
        sequence: 2,
        revokedReleaseIds: Array.from({ length: 1024 }, (_, i) => `old-${i}`),
      },
      f.root.privateKey,
    ),
    state,
    f.trust,
    f.now,
  );
  authorizeHybridExecution(f.enrollment, full, f.payload, f.trust, f.now);
  const exhausted = updateHybridAuthority(
    f.enrollment,
    signHybrid(
      {
        ...f.auth,
        sequence: 3,
        revokedReleaseIds: ["new-1025"],
      },
      f.root.privateKey,
    ),
    full,
    f.trust,
    f.now,
  );
  assert.throws(
    () =>
      authorizeHybridExecution(
        f.enrollment,
        exhausted,
        f.payload,
        f.trust,
        f.now,
      ),
    /revoked/,
  );
  const refresh = updateHybridAuthority(
    f.enrollment,
    signHybrid(
      {
        ...f.auth,
        sequence: 4,
      },
      f.root.privateKey,
    ),
    exhausted,
    f.trust,
    f.now,
  );
  assert.throws(
    () =>
      authorizeHybridExecution(
        f.enrollment,
        refresh,
        f.payload,
        f.trust,
        f.now,
      ),
    /revoked/,
  );
});

test("projects canonical Studio document strings without canvas or loss of large integers", () => {
  const f = fixture();
  const experience = parseExperience({
    ...f.payload.experience,
    variables: {
      amount: {
        type: "integer",
        default: 9007199254740993n,
        minimum: 0,
        maximum: 999999999999999999n,
        sensitivity: "public",
        persistence: "conversation",
      },
    },
  });

  const document: ExperienceDocument = {
    definition: canonicalJson(experience),
    capabilities: "[]",
    canvas: {
      positions: { menu: { x: 1, y: 2 } },
      names: { menu: "Editor only" },
    },
  };
  const payload = hybridPayloadFromDocument(document);
  assert.equal(payload.experience.variables.amount?.default, 9007199254740993n);
  assert.deepEqual(Object.keys(payload).sort(), ["capabilities", "experience"]);
  assert.equal(digest(payload.experience), digest(experience));
  assert.throws(
    () => hybridPayloadFromDocument({ ...document, capabilities: "[{}]" }),
    /capabilities/,
  );
});

test("root-authorized lease renewal preserves identity, release sequence, payload and revocations without extending offline authority", () => {
  const f = fixture();
  const state = admitHybridRelease(
    f.enrollment,
    f.state,
    f.signedRelease,
    f.payload,
    f.trust,
    f.now,
  );
  const enrollment = signHybrid(
    { ...f.enrolled, issuedAt: f.now, expiresAt: f.now + 2000 },
    f.root.privateKey,
  );
  const release = signHybrid(
    { ...f.release, issuedAt: f.now, expiresAt: f.now + 1500 },
    f.releaseKey.privateKey,
  );
  const certificate: HybridRenewal = {
    kind: "servinexa.renewal/1",
    scope: f.scope,
    enrollmentId: f.enrolled.enrollmentId,
    previousEnrollmentDigest: digest(f.enrollment),
    enrollmentDigest: digest(enrollment),
    previousReleaseDigest: digest(state.active),
    releaseDigest: digest(release),
    issuedAt: f.now,
    expiresAt: enrollment.payload.expiresAt,
  };
  const bundle = {
    authorization: signHybrid(certificate, f.root.privateKey),
    enrollment,
    previousRelease: state.active,
    release,
  };
  const renewed = renewHybridEnrollment(
    f.enrollment,
    state,
    bundle,
    f.trust,
    f.now,
  );
  assert.equal(
    renewed.active?.payload.sequence,
    state.active?.payload.sequence,
  );
  authorizeHybridExecution(enrollment, renewed, f.payload, f.trust, f.now);
  assert.throws(
    () =>
      authorizeHybridExecution(
        enrollment,
        renewed,
        f.payload,
        f.trust,
        f.now + 100,
      ),
    /lease/,
  );
  assert.throws(
    () => renewHybridEnrollment(enrollment, renewed, bundle, f.trust, f.now),
    /renewal/,
  );
  for (const change of [
    { enrollmentDigest: "0".repeat(64) },
    { previousEnrollmentDigest: "0".repeat(64) },
    { scope: { ...f.scope, tenantId: "other" } },
  ]) {
    assert.throws(() =>
      renewHybridEnrollment(
        f.enrollment,
        state,
        {
          ...bundle,
          authorization: signHybrid(
            { ...certificate, ...change },
            f.root.privateKey,
          ),
        },
        f.trust,
        f.now,
      ),
    );
  }
  const substituted = signHybrid(
    { ...release.payload, publicationId: "other" },
    f.releaseKey.privateKey,
  );
  assert.throws(
    () =>
      renewHybridEnrollment(
        f.enrollment,
        state,
        {
          ...bundle,
          release: substituted,
          authorization: signHybrid(
            { ...certificate, releaseDigest: digest(substituted) },
            f.root.privateKey,
          ),
        },
        f.trust,
        f.now,
      ),
    /publication/,
  );
  assert.throws(
    () =>
      renewHybridEnrollment(
        f.enrollment,
        {
          ...state,
          revokedEnrollmentIds: [f.enrolled.enrollmentId],
        },
        bundle,
        f.trust,
        f.now,
      ),
    /revoked/,
  );
  const historical = renewHybridEnrollment(
    f.enrollment,
    state,
    bundle,
    f.trust,
    f.now + 1100,
  );
  assert.throws(
    () =>
      authorizeHybridExecution(
        enrollment,
        historical,
        f.payload,
        f.trust,
        f.now + 1100,
      ),
    /lease/,
  );
});
