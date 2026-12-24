import { createHmac, generateKeyPairSync, sign } from "node:crypto";
import { expect, test } from "vitest";
import {
  VerifiedOperationAdmissions,
  type VerifiedAdmissionConfiguration,
} from "../../apps/api/src/infrastructure/verified-operation-admission.js";
import type { OperationScope } from "../../apps/api/src/infrastructure/operation-dispatcher.js";

const keys = generateKeyPairSync("ed25519");
const environment = {
  FIXTURE_ADMISSION_PUBLIC: keys.publicKey
    .export({ type: "spki", format: "pem" })
    .toString(),
  FIXTURE_SUBJECT_KEY: "ab".repeat(32),
};
const config = (): VerifiedAdmissionConfiguration => ({
  tenant_id: "fixture-tenant",
  application_id: "a".repeat(32),
  permission: "account.access",
  admission_issuer: "https://gateway.example.invalid",
  admission_audience: "servinexa.operations",
  admission_public_key_environment: "FIXTURE_ADMISSION_PUBLIC",
  subject_key_environment: "FIXTURE_SUBJECT_KEY",
  channels: ["ussd", "whatsapp"],
  subject_prefix: "account.subject.v1",
  subject_namespace: ["fixture-account", "https://gateway.example.invalid"],
  claim_bindings: { account_reference: "fixture-account" },
});
const scope: OperationScope = {
  tenant_id: config().tenant_id,
  application_id: config().application_id,
  actor_id: "fixture-actor",
  run_id: "b".repeat(32),
  conversation_id: "operations.fixture",
};
function proof(
  changes: Record<string, unknown> = {},
  header: Record<string, unknown> = { alg: "EdDSA" },
  privateKey = keys.privateKey,
) {
  const data = [
    header,
    {
      iss: config().admission_issuer,
      aud: config().admission_audience,
      sub: "verified-opaque-subject",
      jti: "verified-opaque-assertion",
      iat: 490,
      exp: 550,
      admission: "verified-channel",
      verified_at: 490,
      channel: "ussd",
      tenant_id: scope.tenant_id,
      application_id: scope.application_id,
      actor_id: scope.actor_id,
      run_id: scope.run_id,
      account_reference: "fixture-account",
      ...changes,
    },
  ]
    .map((part) => Buffer.from(JSON.stringify(part)).toString("base64url"))
    .join(".");
  return (
    data + "." + sign(null, Buffer.from(data), privateKey).toString("base64url")
  );
}
const denied = "VERIFIED_OPERATION_ADMISSION_REQUIRED";

test("verified evidence yields an opaque frozen admission with a stable, precisely namespaced subject", async () => {
  const source = config();
  const verifier = new VerifiedOperationAdmissions(
    source,
    () => 500,
    environment,
  );
  const accepted = await verifier.verify(proof(), scope);
  expect(accepted).toEqual({
    subject: createHmac(
      "sha256",
      Buffer.from(environment.FIXTURE_SUBJECT_KEY, "hex"),
    )
      .update(
        JSON.stringify([
          source.subject_prefix,
          source.tenant_id,
          source.application_id,
          ...source.subject_namespace,
          "verified-opaque-subject",
        ]),
      )
      .digest("base64url"),
    permission: source.permission,
    expires_at: 550,
  });
  expect(Object.isFrozen(accepted)).toBe(true);
  expect(JSON.stringify(verifier)).toBe("{}");
  expect(
    (
      await verifier.verify(
        proof({
          jti: "another-opaque-assertion",
          channel: "whatsapp",
          run_id: "next-run",
        }),
        { ...scope, run_id: "next-run" },
      )
    ).subject,
  ).toBe(accepted.subject);
  for (const change of [
    { tenant_id: "other-tenant" },
    { application_id: "c".repeat(32) },
    { subject_prefix: "account.subject.v2" },
    { subject_namespace: ["other-account", source.admission_issuer] },
    { subject_namespace: [...source.subject_namespace].reverse() },
  ]) {
    const changed = { ...config(), ...change };
    const isolated = new VerifiedOperationAdmissions(
      changed,
      () => 500,
      environment,
    );
    expect(
      (
        await isolated.verify(
          proof({
            tenant_id: changed.tenant_id,
            application_id: changed.application_id,
          }),
          {
            ...scope,
            tenant_id: changed.tenant_id,
            application_id: changed.application_id,
          },
        )
      ).subject,
    ).not.toBe(accepted.subject);
  }
  source.channels.push("webchat");
  source.claim_bindings.account_reference = "attacker";
  source.subject_namespace[0] = "attacker";
  expect((await verifier.verify(proof(), scope)).subject).toBe(
    accepted.subject,
  );
  await expect(
    verifier.verify(proof({ channel: "webchat" }), scope),
  ).rejects.toThrow(denied);
});

test("the legacy v1 namespace remains byte-for-byte compatible when supplied by its adapter", async () => {
  const source = {
    ...config(),
    subject_prefix: "rent.tenant.subject.v1",
    subject_namespace: ["synthetic-landlord", config().admission_issuer],
  };
  const admission = await new VerifiedOperationAdmissions(
    source,
    () => 500,
    environment,
  ).verify(proof(), scope);
  expect(admission.subject).toBe(
    createHmac("sha256", Buffer.from(environment.FIXTURE_SUBJECT_KEY, "hex"))
      .update(
        JSON.stringify([
          "rent.tenant.subject.v1",
          source.tenant_id,
          source.application_id,
          "synthetic-landlord",
          source.admission_issuer,
          "verified-opaque-subject",
        ]),
      )
      .digest("base64url"),
  );
});

test("untrusted proofs cannot replace exact scope, verified channel, bindings or fresh opaque claims", async () => {
  const verifier = new VerifiedOperationAdmissions(
    config(),
    () => 500,
    environment,
  );
  for (const changes of [
    { iss: "another-issuer" },
    { aud: "another-audience" },
    { aud: [config().admission_audience] },
    { aud: [config().admission_audience, "another-audience"] },
    { sub: undefined },
    { sub: "243123456789012345" },
    { sub: "short" },
    { sub: "opaque-but-unsafe\n" },
    { jti: undefined },
    { jti: "243123456789012345" },
    { jti: "short" },
    { jti: "x".repeat(129) },
    { iat: undefined },
    { iat: 501 },
    { iat: 439, exp: 499 },
    { iat: 490.5 },
    { exp: undefined },
    { exp: 500 },
    { exp: 550.5 },
    { exp: 551 },
    { nbf: 501 },
    { verified_at: undefined },
    { verified_at: 501 },
    { verified_at: 439 },
    { verified_at: 490.5 },
    { admission: "self-asserted" },
    { channel: "webchat" },
    { channel: ["ussd"] },
    { tenant_id: "other-tenant" },
    { application_id: "other-app" },
    { actor_id: "other-actor" },
    { run_id: "other-run" },
    { actor_id: undefined },
    { run_id: undefined },
    { account_reference: undefined },
    { account_reference: "other-account" },
    { account_reference: ["fixture-account"] },
  ])
    await expect(verifier.verify(proof(changes), scope)).rejects.toThrow(
      denied,
    );
  for (const changes of [
    { tenant_id: "other-tenant" },
    { application_id: "other-app" },
    { actor_id: "other-actor" },
    { run_id: "other-run" },
    { actor_id: undefined },
    { run_id: undefined },
  ])
    await expect(
      verifier.verify(proof(), { ...scope, ...changes } as OperationScope),
    ).rejects.toThrow(denied);
  for (const invalid of [
    undefined,
    null,
    {},
    [],
    "subject-only",
    "",
    "x".repeat(8193),
    proof() + "x",
  ])
    await expect(verifier.verify(invalid, scope)).rejects.toThrow(denied);
  for (const header of [
    { alg: "none" },
    { alg: "HS256" },
    { alg: "RS256" },
    { alg: "EdDSA", crit: ["unknown"], unknown: true },
  ])
    await expect(verifier.verify(proof({}, header), scope)).rejects.toThrow(
      denied,
    );
  await expect(
    verifier.verify(
      proof({}, undefined, generateKeyPairSync("ed25519").privateKey),
      scope,
    ),
  ).rejects.toThrow(denied);
});

test("freshness accepts sixty seconds exactly, rejects later and fails closed on clock or private key configuration failures", async () => {
  const assertion = proof({ iat: 440, exp: 501, verified_at: 440 });
  const verifier = new VerifiedOperationAdmissions(
    config(),
    () => 500,
    environment,
  );
  await expect(verifier.verify(assertion, scope)).rejects.toThrow(denied);
  await expect(
    verifier.verify(proof({ verified_at: 440 }), scope),
  ).resolves.toMatchObject({ expires_at: 550 });
  await expect(
    new VerifiedOperationAdmissions(config(), () => 500.1, environment).verify(
      proof({ verified_at: 440 }),
      scope,
    ),
  ).rejects.toThrow(denied);
  for (const now of [NaN, Infinity, -1, 550])
    await expect(
      new VerifiedOperationAdmissions(config(), () => now, environment).verify(
        proof(),
        scope,
      ),
    ).rejects.toThrow(denied);
  await expect(
    new VerifiedOperationAdmissions(
      config(),
      () => {
        throw new Error("clock failed");
      },
      environment,
    ).verify(proof(), scope),
  ).rejects.toThrow(denied);
  const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
  for (const changes of [
    { FIXTURE_ADMISSION_PUBLIC: undefined },
    { FIXTURE_ADMISSION_PUBLIC: "not-a-public-key" },
    {
      FIXTURE_ADMISSION_PUBLIC: keys.privateKey
        .export({ type: "pkcs8", format: "pem" })
        .toString(),
    },
    {
      FIXTURE_ADMISSION_PUBLIC: rsa.publicKey
        .export({ type: "spki", format: "pem" })
        .toString(),
    },
    { FIXTURE_SUBJECT_KEY: undefined },
    { FIXTURE_SUBJECT_KEY: "not-a-secret" },
    { FIXTURE_SUBJECT_KEY: "ab".repeat(31) },
    { FIXTURE_SUBJECT_KEY: "AB".repeat(32) },
    { FIXTURE_SUBJECT_KEY: environment.FIXTURE_SUBJECT_KEY + "\n" },
  ])
    await expect(
      new VerifiedOperationAdmissions(config(), () => 500, {
        ...environment,
        ...changes,
      }).verify(proof(), scope),
    ).rejects.toThrow(denied);
  await expect(
    new VerifiedOperationAdmissions(
      config(),
      () => 500,
      Object.create(environment),
    ).verify(proof(), scope),
  ).rejects.toThrow(denied);
});

test("malformed configuration, unsafe namespaces, public references and reserved claim overrides are rejected", () => {
  for (const changes of [
    { tenant_id: "" },
    { application_id: undefined },
    { permission: "permission\n" },
    { subject_prefix: "" },
    { subject_namespace: undefined },
    { subject_namespace: [null] },
    { subject_namespace: [{}] },
    { subject_namespace: [["nested"]] },
    { subject_namespace: [""] },
    { subject_namespace: ["has whitespace"] },
    { subject_namespace: ["control\n"] },
    { subject_namespace: ["x".repeat(2049)] },
    { subject_namespace: Array(1) },
    { subject_namespace: Array(17).fill("namespace") },
    { admission_issuer: "" },
    { admission_audience: "" },
    { admission_public_key_environment: "direct-public-key" },
    { admission_public_key_environment: "NEXT_PUBLIC_KEY" },
    { subject_key_environment: "VITE_SECRET" },
    { subject_key_environment: "PUBLIC_SECRET" },
    { subject_key_environment: config().admission_public_key_environment },
    { channels: [] },
    { channels: ["ussd", "ussd"] },
    { channels: [undefined] },
    { claim_bindings: undefined },
    { claim_bindings: [] },
    { claim_bindings: { account_reference: 42 } },
    { claim_bindings: { account_reference: "" } },
    { claim_bindings: Object.create({ account_reference: "inherited" }) },
    ...[
      "iss",
      "aud",
      "sub",
      "iat",
      "exp",
      "nbf",
      "jti",
      "admission",
      "verified_at",
      "channel",
      "tenant_id",
      "application_id",
      "actor_id",
      "run_id",
      "conversation_id",
      "permission",
      "__proto__",
      "constructor",
      "prototype",
    ].map((claim) => ({ claim_bindings: { [claim]: "override" } })),
    { unexpected_field: "not-allowed" },
  ])
    expect(
      () =>
        new VerifiedOperationAdmissions(
          { ...config(), ...changes } as VerifiedAdmissionConfiguration,
          () => 500,
          environment,
        ),
    ).toThrow("Invalid verified operation admission configuration");
  for (const source of [null, [], undefined])
    expect(
      () =>
        new VerifiedOperationAdmissions(
          source as unknown as VerifiedAdmissionConfiguration,
          () => 500,
          environment,
        ),
    ).toThrow();
});
