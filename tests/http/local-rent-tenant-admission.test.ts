import { createHash, randomBytes } from "node:crypto";
import { afterEach, expect, test, vi } from "vitest";
import { digest, type ControlIdentity } from "@servinexa/contracts";
import { LocalRentTenantAdmissions } from "../../apps/api/src/integrations/rent-tenant/local-admission.js";

const app = "a".repeat(32);
const run = "b".repeat(32);
const invitation = "isolated_invitation_".padEnd(43, "x");
const primary = randomBytes(32).toString("base64url");
const unlinked = randomBytes(32).toString("base64url");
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
afterEach(() => vi.unstubAllEnvs());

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
