import { generateKeyPairSync } from "node:crypto";
import { digest, parseExperience } from "@servinexa/contracts";
import {
  HYBRID_ABI,
  updateHybridAuthority,
  type HybridAuthority,
  type HybridEnrollment,
  type HybridPayload,
  type HybridRelease,
  type HybridScope,
} from "@servinexa/runtime";
import {
  loadHybridTrust,
  publicKeyId,
  signHybrid,
} from "../../scripts/hybrid/crypto.ts";

export function fixture(runtimeDigest = "d".repeat(64), now = 1000) {
  const root = generateKeyPairSync("ed25519");
  const releaseKey = generateKeyPairSync("ed25519");
  const scope: HybridScope = {
    tenantId: "synthetic-tenant",
    environment: "sandbox",
    runtimeId: "synthetic-runtime",
    applicationId: "synthetic-app",
  };
  const rootKeyId = publicKeyId(root.publicKey);
  const releaseKeyId = publicKeyId(releaseKey.publicKey);
  const trustFile = {
    scope,
    rootKeyId,
    runtimeDigest,
    keys: {
      [rootKeyId]: root.publicKey
        .export({ type: "spki", format: "pem" })
        .toString(),
      [releaseKeyId]: releaseKey.publicKey
        .export({ type: "spki", format: "pem" })
        .toString(),
    },
  };
  const trust = loadHybridTrust(trustFile);
  const payload: HybridPayload = {
    experience: parseExperience({
      schema_version: "1.0",
      id: "synthetic-app",
      name: "Synthetic hybrid proof",
      entry: "menu",
      default_locale: "en",
      messages: { choose: "Continue", done: "Complete", next: "Next" },
      nodes: {
        menu: {
          type: "menu",
          message: "choose",
          choices: [{ id: "1", label: "Next", target: "done" }],
        },
        done: { type: "end", message: "done" },
      },
    }),
    capabilities: [],
  };
  const enrolled: HybridEnrollment = {
    kind: "servinexa.enrollment/1",
    scope,
    enrollmentId: "enrollment-1",
    releaseKeyId,
    runtimeDigest,
    maxOfflineSeconds: 100,
    issuedAt: now - 1,
    expiresAt: now + 1000,
  };
  const auth: HybridAuthority = {
    kind: "servinexa.authority/1",
    scope,
    enrollmentId: enrolled.enrollmentId,
    sequence: 1,
    issuedAt: now - 1,
    expiresAt: now + 99,
    revokedEnrollmentIds: [],
    revokedReleaseIds: [],
    revokedKeyIds: [],
  };
  const release: HybridRelease = {
    kind: "servinexa.release/1",
    scope,
    enrollmentId: enrolled.enrollmentId,
    releaseId: "release-1",
    sequence: 1,
    publicationSequence: 1,
    publicationId: "publication-1",
    provenanceDigest: digest({ reviewed: "synthetic-publication" }),
    runtimeDigest,
    abi: HYBRID_ABI,
    payloadDigest: digest(payload),
    mode: "advance",
    rollbackFrom: null,
    issuedAt: now - 1,
    expiresAt: now + 500,
  };
  const enrollment = signHybrid(enrolled, root.privateKey);
  const authority = signHybrid(auth, root.privateKey);
  const signedRelease = signHybrid(release, releaseKey.privateKey);
  const state = updateHybridAuthority(enrollment, authority, null, trust, now);
  return {
    root,
    releaseKey,
    scope,
    trustFile,
    trust,
    payload,
    enrolled,
    enrollment,
    auth,
    authority,
    release,
    signedRelease,
    state,
    now,
  };
}
