import { createHash, generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { digest, type ControlIdentity } from "@servinexa/contracts";
import { LocalRentTenantAdmissions } from "../../apps/api/src/integrations/rent-tenant/local-admission.js";
import { LocalRentTenantIntegration } from "../../apps/api/src/integrations/rent-tenant/local.js";
import type { ControlPlane } from "../../apps/api/src/application/control-plane.js";
import type { InvocationJournal } from "../../apps/api/src/application/journal.js";
import { rentTenantCapabilities } from "../../apps/api/src/integrations/rent-tenant/contracts.js";
import { contractNativeRentBindings } from "../control/contract-native-rent-provider.js";
import { createRentTenantOperationRuns } from "../../apps/api/src/integrations/rent-tenant/bootstrap.js";
import { rentTenantConfiguration } from "../../apps/api/src/integrations/rent-tenant/configuration.js";

const app = "a".repeat(32);
const run = "b".repeat(32);
const invitation = "isolated_invitation_".padEnd(43, "x");
const primary = randomBytes(32).toString("base64url");
const unlinked = randomBytes(32).toString("base64url");
const loaderDirectories: string[] = [];
const actor: ControlIdentity = {
  actor_id: "admin",
  tenant_id: "default",
  role: "admin",
  development: true,
  production_allowed: false,
};
const scope = {
  tenant_id: "default",
  application_id: app,
  actor_id: "admin",
  run_id: run,
  conversation_id:
    "operations." + digest(["default", app, "admin", run]).slice(0, 48),
};
const approval = () => ({
  schema_version: 1,
  approval_ref: "synthetic-operator-approval",
  approved_at: 490,
  expires_at: 600,
  tenant_id: "default",
  application_id: app,
  actor_id: "admin",
  landlord_reference: "synthetic-landlord",
  tenant_issuer: "synthetic-issuer",
  api_origin: "https://rent.servinexa.com",
  subject: "synthetic-approved-opaque-subject",
  unlinked_subject: "synthetic-approved-unlinked-subject",
  enrollment: {
    lease_id: "synthetic-lease",
    invitation_sha256: createHash("sha256").update(invitation).digest("hex"),
  },
});
function request(token = primary, bound = "127.0.0.1", remote = "127.0.0.1") {
  return {
    server: { server: { address: () => ({ address: bound }) } },
    raw: { socket: { localAddress: "127.0.0.1", remoteAddress: remote } },
    headers: {
      authorization: "Bearer " + token,
      "x-rent-tenant-subject": "caller-cannot-select-a-subject",
    },
  } as unknown as Parameters<LocalRentTenantAdmissions["issue"]>[0];
}
afterEach(() => {
  for (const directory of loaderDirectories.splice(0))
    rmSync(directory, {recursive: true, force: true});
  vi.unstubAllEnvs();
});

test("local admission uses only the approved opaque mapping and private operator login, never headers or simulator input", async () => {
  vi.stubEnv("NODE_ENV", "development");
  const service = new LocalRentTenantAdmissions(approval(), {
    clock: () => 500,
    accessToken: primary,
    unlinkedAccessToken: unlinked,
  });
  const proof = service.issue(request(), actor, app, run);
  expect((await service.verify(proof, scope)).subject).toBe(approval().subject);
  expect(JSON.stringify(proof)).toBe("{}");
  const second = service.issue(request(unlinked), actor, app, run);
  expect((await service.verify(second, scope)).subject).toBe(
    approval().unlinked_subject,
  );
  for (const forged of [
    {},
    approval().subject,
    {
      invocation_id: "synthetic-invocation",
      conversation_id: scope.conversation_id,
    },
    { subject: approval().subject },
    JSON.parse(JSON.stringify(proof)),
  ])
    await expect(service.verify(forged, scope)).rejects.toThrow(
      "APPROVED_LOCAL_TENANT_ADMISSION_REQUIRED",
    );
  for (const changed of [
    { run_id: "c".repeat(32) },
    { tenant_id: "other" },
    { actor_id: "other" },
    { application_id: "c".repeat(32) },
    { conversation_id: "caller" },
  ])
    await expect(
      service.verify(proof, { ...scope, ...changed }),
    ).rejects.toThrow();
});

test("local admission rejects non-loopback listeners, remote clients, expired evidence and unapproved actors", async () => {
  vi.stubEnv("NODE_ENV", "development");
  let now = 500;
  const service = new LocalRentTenantAdmissions(approval(), {
    clock: () => now,
    accessToken: primary,
    unlinkedAccessToken: unlinked,
  });
  for (const source of [
    request("not-the-key"),
    request(primary, "0.0.0.0"),
    request(primary, "::"),
    request(primary, "127.0.0.1", "10.0.0.1"),
  ])
    expect(() => service.issue(source, actor, app, run)).toThrow();
  for (const changed of [
    { actor_id: "other" },
    { tenant_id: "other" },
    { role: "viewer" as const },
  ])
    expect(() =>
      service.issue(request(), { ...actor, ...changed }, app, run),
    ).toThrow();
  const proof = service.issue(request(), actor, app, run);
  now = 560;
  await expect(service.verify(proof, scope)).rejects.toThrow();
  now = 600;
  expect(() => service.issue(request(), actor, app, run)).toThrow();
  vi.stubEnv("NODE_ENV", "production");
  expect(
    () =>
      new LocalRentTenantAdmissions(approval(), {
        clock: () => 500,
        accessToken: primary,
        unlinkedAccessToken: unlinked,
      }),
  ).toThrow();
});

describe("local protected handoff loading", () => {
  function localLoader(mode: "native_http" | "legacy_raw_api" = "legacy_raw_api", handoff = true, support_enabled = false) {
    vi.stubEnv("NODE_ENV", "development");
    const directory = resolve("test-results/local-rent-loader-" + randomUUID());
    mkdirSync(directory, {recursive: true, mode: 0o700});
    loaderDirectories.push(directory);
    const files = {
      configurationFile: join(directory, "connection.json"),
      admissionFile: join(directory, "admission.json"),
      secretsFile: join(directory, "secrets.json"),
    };
    const operationsFile = join(directory, "operations.json");
    const connection = {
      tenant_id: "default", application_id: app, revision: app + ".r1",
      egress: {origin: "https://rent.servinexa.com", addresses: ["93.184.216.34"]},
      credential_reference: "CONNECTOR_RENT_TENANT", credential_scope: "tenants:access",
      approval_ref: approval().approval_ref, approved_at: 490, expires_at: 600,
      landlord_reference: approval().landlord_reference, tenant_issuer: approval().tenant_issuer,
      access_mode: "enrollment", contract_mode: mode,
      credential_environment: "OWNED_RENT_PROVIDER", admission_public_key_environment: "OWNED_RENT_PUBLIC",
      subject_key_environment: "OWNED_RENT_MAPPING", admission_issuer: "https://owned-admission.invalid",
      admission_audience: "servinexa.rent.tenant", channels: ["ussd"],
      support_enabled,
    };
    const secrets: Record<string, string> = {
      OWNED_RENT_PROVIDER: randomBytes(32).toString("base64url"),
      OWNED_RENT_MAPPING: randomBytes(32).toString("hex"),
      OWNED_RENT_PUBLIC: generateKeyPairSync("ed25519").publicKey.export({type: "spki", format: "pem"}).toString(),
    };
    const references = [];
    if (mode === "native_http") {
      secrets.SERVINEXA_OPERATION_SECRET_RENT_SIGNER = generateKeyPairSync("ed25519").privateKey.export({type: "pkcs8", format: "pem"}).toString();
      references.push({
        tenant: connection.tenant_id, revision: connection.revision,
        reference: "CONNECTOR_RENT_SIGNER", environment: "SERVINEXA_OPERATION_SECRET_RENT_SIGNER",
      });
    }
    const write = (file: string, value: unknown) =>
      writeFileSync(file, JSON.stringify(value), {mode: 0o600});
    if (handoff) {
      write(files.configurationFile, {schema_version: 1, connections: [connection], secret_references: references});
      write(files.admissionFile, approval());
      write(files.secretsFile, secrets);
      if (mode === "native_http")
        write(operationsFile, contractNativeRentBindings({
          tenant: connection.tenant_id, revision: connection.revision, origin: connection.egress.origin,
          reference: connection.credential_reference, issuer: connection.tenant_issuer,
          clientId: "owned-client", keyId: "owned-signer", signingReference: "CONNECTOR_RENT_SIGNER",
          capabilities: rentTenantCapabilities({ support_enabled }),
        }).map((binding) => ({...binding, egress: connection.egress})));
    }
    const integration = new LocalRentTenantIntegration({
      control: {} as ControlPlane, journal: {} as InvocationJournal,
      key: randomBytes(32), clock: () => 500, applicationId: app,
      accessToken: primary, unlinkedAccessToken: unlinked, ...files,
    });
    return {integration, files, operationsFile, secrets};
  }

  test("loads eight local normalized bindings only with explicit support approval", () => {
    const enabled = localLoader("native_http", true, true);
    expect(enabled.integration.connectionConfiguration(
      "default", app, "rent.tenant.support", "1.1",
    )).toBeDefined();
    const baseline = localLoader("native_http");
    expect(baseline.integration.connectionConfiguration(
      "default", app, "rent.tenant.support", "1.1",
    )).toBeUndefined();
    const configuration = JSON.parse(readFileSync(enabled.files.configurationFile, "utf8"));
    configuration.connections[0].support_enabled = false;
    writeFileSync(enabled.files.configurationFile, JSON.stringify(configuration));
    expect(() => enabled.integration.connectionConfiguration(
      "default", app, "rent.tenant.support", "1.1",
    )).toThrow("PRIVATE_RENT_HANDOFF_REQUIRED");
    expect(() => createRentTenantOperationRuns({
      control: {} as ControlPlane,
      journal: {} as InvocationJournal,
      key: randomBytes(32),
      clock: () => 500,
      configuration: rentTenantConfiguration(configuration, 500),
      bindings: JSON.parse(readFileSync(enabled.operationsFile, "utf8")),
    })).toThrow("OPERATION_DESTINATION_SCOPE_REQUIRED");
  });

  test.each(["native_http", "legacy_raw_api"] as const)(
    "local %s handoffs screen unbound actions independently of lookup and preserve tenant/app isolation",
    (mode) => {
      const {integration, secrets} = localLoader(mode);
      expect(integration.connectionConfiguration("default", app, "owned.unbound", "1.0")).toBeUndefined();
      for (const value of [secrets.OWNED_RENT_PROVIDER!, secrets.OWNED_RENT_MAPPING!]) {
        expect(integration.isConnectionCredential("Public " + value, "default", app)).toBe(true);
        expect(integration.isConnectionCredential(value, "other", app)).toBe(false);
        expect(integration.isConnectionCredential(value, "default", "c".repeat(32))).toBe(false);
      }
      if (mode === "native_http")
        expect(integration.isConnectionCredential(
          "Public " + secrets.SERVINEXA_OPERATION_SECRET_RENT_SIGNER!, "default", app,
        )).toBe(true);
    },
  );

  test("local synthetic authoring stays usable without handoffs, including after an unavailable execution attempt", () => {
    const {integration} = localLoader("legacy_raw_api", false);
    expect(integration.connectionConfiguration("default", app, "owned.unbound", "1.0")).toBeUndefined();
    expect(integration.isConnectionCredential("ordinary public text", "default", app)).toBe(false);
    expect(() => integration.proof({} as Parameters<LocalRentTenantIntegration["proof"]>[0], actor, app, run))
      .toThrow("PRIVATE_RENT_HANDOFF_REQUIRED");
    expect(integration.isConnectionCredential("ordinary public text", "default", app)).toBe(false);
  });

  test.each(["configuration", "approval", "secrets", "permissions", "partial", "symlink"] as const)(
    "local managed authoring fails closed for %s handoff failures",
    (failure) => {
      const {integration, files} = localLoader("legacy_raw_api", failure !== "partial");
      if (failure === "configuration") writeFileSync(files.configurationFile, "{}");
      if (failure === "approval") writeFileSync(files.admissionFile, "{}");
      if (failure === "secrets") writeFileSync(files.secretsFile, "{");
      if (failure === "permissions") chmodSync(files.secretsFile, 0o644);
      if (failure === "partial") writeFileSync(files.admissionFile, JSON.stringify(approval()), {mode: 0o600});
      if (failure === "symlink") {
        rmSync(files.configurationFile);
        symlinkSync(files.configurationFile + ".missing", files.configurationFile);
      }
      expect(() => integration.connectionConfiguration("default", app, "owned.unbound", "1.0"))
        .toThrow("PRIVATE_RENT_HANDOFF_REQUIRED");
      expect(() => integration.isConnectionCredential("ordinary public text", "default", app))
        .toThrow("PRIVATE_RENT_HANDOFF_REQUIRED");
      expect(integration.isConnectionCredential("ordinary public text", "default", "c".repeat(32))).toBe(false);
    },
  );

  test.each([false, true])("local handoff removal fails closed after observation (previously loaded: %s)", (loaded) => {
    const {integration, files} = localLoader();
    if (loaded) expect(integration.isConnectionCredential(primary, "default", app)).toBe(true);
    for (const file of Object.values(files)) rmSync(file);
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(() => integration.connectionConfiguration("default", app, "owned.unbound", "1.0"))
        .toThrow("PRIVATE_RENT_HANDOFF_REQUIRED");
      expect(() => integration.isConnectionCredential("ordinary public text", "default", app))
        .toThrow("PRIVATE_RENT_HANDOFF_REQUIRED");
    }
  });
});

test("local enrollment is restricted to the approved invitation and primary subject", async () => {
  vi.stubEnv("NODE_ENV", "development");
  const service = new LocalRentTenantAdmissions(approval(), {
    clock: () => 500,
    accessToken: primary,
    unlinkedAccessToken: unlinked,
    reserveEnrollment: async () => undefined,
  });
  await expect(
    service.authorize(
      "rent.tenant.enroll",
      { invitation_code: invitation },
      approval().subject,
      {
        invocation_id: "synthetic-invocation",
        conversation_id: scope.conversation_id,
      },
    ),
  ).resolves.toBeUndefined();
  for (const [code, subject] of [
    [invitation, approval().unlinked_subject],
    ["not-approved", approval().subject],
  ])
    await expect(
      service.authorize(
        "rent.tenant.enroll",
        { invitation_code: code! },
        subject!,
      ),
    ).rejects.toThrow("APPROVED_TENANT_INVITATION_REQUIRED");
  for (const mutation of [
    { subject: "243123456789012345" },
    { approval_ref: "" },
    { expires_at: 5000 },
    { unlinked_subject: approval().subject },
    { enrollment: { lease_id: "wrong/path", invitation_sha256: "x" } },
    { caller_override: true },
  ])
    expect(
      () =>
        new LocalRentTenantAdmissions(
          { ...approval(), ...mutation },
          {
            clock: () => 500,
            accessToken: primary,
            unlinkedAccessToken: unlinked,
          },
        ),
    ).toThrow();
});
