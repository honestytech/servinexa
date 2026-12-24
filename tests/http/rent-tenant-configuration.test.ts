import { generateKeyPairSync, randomBytes, sign } from "node:crypto";
import {
  chmodSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import {
  loadRentTenantConfiguration,
  rentTenantConfiguration,
} from "../../apps/api/src/integrations/rent-tenant/configuration.js";
import { VerifiedOperationAdmissions } from "../../apps/api/src/integrations/rent-tenant/verified-admission.js";
import { TransitionEngine } from "@servinexa/runtime";
import { parseExperience, parseJson } from "@servinexa/contracts";
import { rentTenantCapabilities } from "../../apps/api/src/integrations/rent-tenant/contracts.js";
import { loadRentTenantDemo } from "../../scripts/rent-tenant-demo.ts";

const app = "a".repeat(32);
const configuration = () => ({
  schema_version: 1 as const,
  connections: [
    {
      tenant_id: "fixture-tenant",
      application_id: app,
      revision: app + ".r1",
      egress: {
        origin: "https://rent.example.invalid",
        addresses: ["93.184.216.34"],
      },
      credential_reference: "CONNECTOR_RENT_TENANT",
      credential_scope: "tenants:access" as const,
      credential_environment: "RENT_FIXTURE_TOKEN",
      approval_ref: "synthetic-approval",
      approved_at: 490,
      expires_at: 600,
      landlord_reference: "synthetic-landlord",
      tenant_issuer: "synthetic-tenant-issuer",
      admission_issuer: "https://admission.example.invalid",
      admission_audience: "servinexa.rent.tenant",
      admission_public_key_environment: "RENT_FIXTURE_PUBLIC",
      subject_key_environment: "RENT_FIXTURE_MAPPING",
      channels: ["ussd" as const],
    },
  ],
});
const scope = {
  tenant_id: "fixture-tenant",
  application_id: app,
  actor_id: "fixture-actor",
  run_id: "b".repeat(32),
  conversation_id: "operations.fixture",
};
afterEach(() => vi.unstubAllEnvs());

test.each([
  { connection: {}, support: false },
  { connection: { support_enabled: false }, support: false },
  {
    connection: { support_enabled: true, contract_mode: "native_http" as const },
    support: true,
  },
  {
    connection: { support_enabled: true, contract_mode: "legacy_raw_api" as const },
    support: false,
  },
])("loads an executable demo for the approved profile (%j)", ({ connection, support }) => {
  const document = loadRentTenantDemo(connection);
  const definition = parseExperience(parseJson(document.definition));
  const engine = new TransitionEngine(definition, {
    capabilities: rentTenantCapabilities({ support_enabled: support }),
    result_key: new Uint8Array(32),
  });
  const opened = engine.initialize({ execution_id: "synthetic-demo-profile" });
  expect(opened.status).toBe("waiting");
  expect(definition.capability_refs["rent.tenant.support"] !== undefined).toBe(support);
});

test("support requires an explicit boolean opt-in and normalized provider bindings", () => {
  const source = configuration();
  for (const support_enabled of [false, true]) {
    Object.assign(source.connections[0]!, { support_enabled });
    expect(
      rentTenantConfiguration(source, 500).connections[0]!.support_enabled,
    ).toBe(support_enabled);
  }
  for (const support_enabled of ["true", 1, null]) {
    Object.assign(source.connections[0]!, { support_enabled });
    expect(() => rentTenantConfiguration(source, 500)).toThrow();
  }
  Object.assign(source.connections[0]!, {
    support_enabled: true,
    contract_mode: "legacy_raw_api",
  });
  expect(() => rentTenantConfiguration(source, 500)).toThrow();
});

test("protected configuration rejects unsafe, ambiguous, invalid-period, broadly scoped and cross-app bindings", () => {
  expect(
    rentTenantConfiguration(configuration(), 500).connections,
  ).toHaveLength(1);
  const enrollment = configuration();
  Object.assign(enrollment.connections[0]!, { access_mode: "enrollment" });
  expect(
    rentTenantConfiguration(enrollment, 500).connections[0]!.access_mode,
  ).toBe("enrollment");
  const changed: Record<string, unknown>[] = [
    { credential_scope: "admin" },
    { revision: "other-app.r1" },
    { credential_environment: "RENT_FIXTURE_MAPPING" },
    { admission_issuer: "http://admission.example.invalid" },
    { expires_at: 490 },
    { approved_at: 600 },
    { expires_at: 500 + 31 * 86400 },
    { channels: [] },
    { channels: ["ussd", "ussd"] },
    { channels: ["email"] },
    { timeout_ms: 99 },
    { timeout_ms: 5001 },
    { untrusted_field: "ignored" },
    {
      egress: {
        origin: "http://127.0.0.1:23456",
        addresses: ["127.0.0.1"],
        local_fixture: true,
      },
    },
    {
      egress: {
        origin: "https://rent.example.invalid/tenant",
        addresses: ["93.184.216.34"],
      },
    },
    { credential_reference: "Authorization" },
    { tenant_issuer: undefined },
    { tenant_issuer: "" },
    { tenant_issuer: "https://not-the-credential-issuer.example" },
    { tenant_issuer: "a".repeat(65) },
    { access_mode: "write" },
    { access_mode: "fixture_enrollment" },
  ];
  for (const mutation of changed) {
    const source = configuration();
    Object.assign(source.connections[0]!, mutation);
    expect(() => rentTenantConfiguration(source, 500)).toThrow();
  }
  const duplicate = configuration();
  duplicate.connections.push(structuredClone(duplicate.connections[0]!));
  expect(() => rentTenantConfiguration(duplicate, 500)).toThrow();
  vi.stubEnv("NODE_ENV", "production");
  const fixture = configuration();
  Object.assign(fixture.connections[0]!, changed[13]);
  expect(() => rentTenantConfiguration(fixture, 500, true)).toThrow();
  for (const now of [100, 700])
    expect(
      rentTenantConfiguration(configuration(), now).connections,
    ).toHaveLength(1);
  const shared = configuration();
  shared.connections.push({
    ...shared.connections[0]!,
    application_id: "b".repeat(32),
    revision: "b".repeat(32) + ".r1",
  });
  expect(() => rentTenantConfiguration(shared, 500)).toThrow();
  shared.connections[1]!.credential_environment = "SEPARATE_FIXTURE_CREDENTIAL";
  expect(rentTenantConfiguration(shared, 500).connections).toHaveLength(2);
  shared.connections[1]!.tenant_id = "another-workspace";
  expect(() => rentTenantConfiguration(shared, 500)).toThrow();
});

test("additional signing aliases cannot share environments, overwrite credentials or cross scopes", () => {
  const source = {
    ...configuration(),
    secret_references: [
      {
        tenant: "fixture-tenant",
        revision: app + ".r1",
        reference: "CONNECTOR_REQUEST_SIGNER",
        environment: "SERVINEXA_OPERATION_SECRET_SIGNER",
      },
    ],
  };
  expect(rentTenantConfiguration(source, 500).secret_references).toHaveLength(
    1,
  );
  for (const change of [
    { tenant: "another-tenant" },
    { revision: app + ".unapproved" },
    { reference: "CONNECTOR_RENT_TENANT" },
    { environment: "RENT_FIXTURE_MAPPING" },
  ]) {
    const invalid = structuredClone(source);
    Object.assign(invalid.secret_references[0]!, change);
    expect(() => rentTenantConfiguration(invalid, 500)).toThrow();
  }
  source.secret_references.push({
    ...source.secret_references[0]!,
    reference: "CONNECTOR_OTHER_SIGNER",
  });
  expect(() => rentTenantConfiguration(source, 500)).toThrow();
  source.secret_references[1]!.environment = "SERVINEXA_OPERATION_SECRET_OTHER";
  source.secret_references[1]!.reference = "CONNECTOR_REQUEST_SIGNER";
  expect(() => rentTenantConfiguration(source, 500)).toThrow();
});

test("configuration is read only from an owner-protected regular file, never uploads or symlinks", () => {
  const directory = mkdtempSync(join(tmpdir(), "servinexa-rent-config-"));
  const path = join(directory, "connection.json");
  try {
    writeFileSync(path, JSON.stringify(configuration()), { mode: 0o600 });
    expect(
      loadRentTenantConfiguration(
        { SERVINEXA_RENT_TENANT_CONFIG_FILE: path },
        500,
      )?.connections,
    ).toHaveLength(1);
    chmodSync(path, 0o644);
    expect(() =>
      loadRentTenantConfiguration(
        { SERVINEXA_RENT_TENANT_CONFIG_FILE: path },
        500,
      ),
    ).toThrow();
    chmodSync(path, 0o600);
    const link = join(directory, "link.json");
    symlinkSync(path, link);
    expect(() =>
      loadRentTenantConfiguration(
        { SERVINEXA_RENT_TENANT_CONFIG_FILE: link },
        500,
      ),
    ).toThrow();
    expect(() =>
      loadRentTenantConfiguration(
        { SERVINEXA_RENT_TENANT_CONFIG_FILE: "relative.json" },
        500,
      ),
    ).toThrow();
    expect(loadRentTenantConfiguration({}, 500)).toBeUndefined();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("admission requires fresh scoped Ed25519 evidence, not identity or privilege claims supplied by a workflow", async () => {
  const keys = generateKeyPairSync("ed25519");
  const environment = {
    RENT_FIXTURE_PUBLIC: keys.publicKey
      .export({ type: "spki", format: "pem" })
      .toString(),
    RENT_FIXTURE_MAPPING: randomBytes(32).toString("hex"),
  };
  const connection = configuration().connections[0]!;
  const verifier = new VerifiedOperationAdmissions(
    connection,
    () => 500,
    environment,
  );
  function proof(changes: Record<string, unknown> = {}) {
    const header = Buffer.from(JSON.stringify({ alg: "EdDSA" })).toString(
      "base64url",
    );
    const payload = Buffer.from(
      JSON.stringify({
        iss: connection.admission_issuer,
        aud: connection.admission_audience,
        iat: 490,
        exp: 550,
        sub: "verified-opaque-user-identifier",
        jti: randomBytes(16).toString("base64url"),
        admission: "verified-channel",
        verified_at: 490,
        channel: "ussd",
        tenant_id: scope.tenant_id,
        application_id: scope.application_id,
        actor_id: scope.actor_id,
        rent_landlord_reference: connection.landlord_reference,
        rent_tenant_issuer: connection.tenant_issuer,
        run_id: scope.run_id,
        ...changes,
      }),
    ).toString("base64url");
    const data = header + "." + payload;
    return (
      data +
      "." +
      sign(null, Buffer.from(data), keys.privateKey).toString("base64url")
    );
  }
  const accepted = await verifier.verify(proof(), scope);
  expect(accepted.permission).toBe("rent.tenant");
  expect(accepted.subject).not.toContain("verified-opaque-user");
  for (const changes of [
    { exp: 500 },
    { iat: 501 },
    { exp: 551 },
    { verified_at: 439 },
    { verified_at: 501 },
    { channel: "whatsapp" },
    { admission: "self-asserted" },
    { sub: "243123456789012345" },
    { aud: "another-service" },
    { aud: ["servinexa.rent.tenant", "another-service"] },
    { iss: "https://unapproved.invalid" },
    { run_id: "c".repeat(32) },
    { tenant_id: "other-tenant" },
    { application_id: "d".repeat(32) },
    { actor_id: "other-actor" },
    { rent_landlord_reference: undefined },
    { rent_landlord_reference: "another-landlord" },
    { rent_tenant_issuer: undefined },
    { rent_tenant_issuer: "another-tenant-issuer" },
  ])
    await expect(verifier.verify(proof(changes), scope)).rejects.toThrow(
      "VERIFIED_TENANT_ADMISSION_REQUIRED",
    );
  await expect(
    verifier.verify({ subject: "verified-opaque-user-identifier" }, scope),
  ).rejects.toThrow();
  const secondRun = "c".repeat(32);
  const rotated = new VerifiedOperationAdmissions(
    {
      ...connection,
      revision: app + ".r2",
      credential_environment: "ROTATED_CREDENTIAL",
    },
    () => 500,
    environment,
  );
  expect(
    (
      await rotated.verify(proof({ run_id: secondRun }), {
        ...scope,
        run_id: secondRun,
      })
    ).subject,
  ).toBe(accepted.subject);
  expect(
    (
      await verifier.verify(
        proof({ sub: "another-verified-opaque-user" }),
        scope,
      )
    ).subject,
  ).not.toBe(accepted.subject);
  const otherApp = "d".repeat(32);
  const isolated = new VerifiedOperationAdmissions(
    { ...connection, application_id: otherApp, revision: otherApp + ".r1" },
    () => 500,
    environment,
  );
  expect(
    (
      await isolated.verify(proof({ application_id: otherApp }), {
        ...scope,
        application_id: otherApp,
      })
    ).subject,
  ).not.toBe(accepted.subject);
  for (const namespace of [
    { landlord_reference: "another-landlord" },
    { tenant_issuer: "another-tenant-issuer" },
  ]) {
    const verifier = new VerifiedOperationAdmissions(
      { ...connection, ...namespace },
      () => 500,
      environment,
    );
    await expect(verifier.verify(proof(), scope)).rejects.toThrow(
      "VERIFIED_TENANT_ADMISSION_REQUIRED",
    );
  }
  const revoked = new VerifiedOperationAdmissions(
    connection,
    () => 601,
    environment,
  );
  await expect(revoked.verify(proof(), scope)).rejects.toThrow(
    "VERIFIED_TENANT_ADMISSION_REQUIRED",
  );
});
