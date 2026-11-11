import { describe, expect, it, vi } from "vitest";
import type { ControlIdentity } from "@servinexa/contracts";
import {
  ServiceAccess,
  serviceAudience,
  type ServiceAccessRepository,
} from "./application/service-access.js";
import {
  serviceCredentialTokens,
  serviceTokenHash,
} from "./infrastructure/service-identity.js";
import { serviceAccessEnabled } from "./config/service-access.js";

const actor: ControlIdentity = {
  actor_id: "member." + "a".repeat(32),
  tenant_id: "workspace",
  role: "admin",
  development: false,
  production_allowed: false,
};
function fixture(identity = actor) {
  const repository: ServiceAccessRepository = {
    issue: vi.fn(async (owner) => {
      await owners.revalidate(owner.actor);
    }),
    list: vi.fn(async () => []),
    revoke: vi.fn(async () => {}),
    read: vi.fn(async () => undefined),
  };
  const owners = {
    development: false,
    verify: vi.fn(async () => identity),
    revalidate: vi.fn<(actor: ControlIdentity) => Promise<void>>(async () => {}),
  };
  return {
    repository,
    owners,
    service: new ServiceAccess(
      repository,
      owners,
      () => 1000,
      serviceCredentialTokens,
    ),
  };
}
describe("bounded service access policy", () => {
  it("is explicit opt-in requiring Google, never a development fallback", () => {
    expect(serviceAccessEnabled({})).toBe(false);
    expect(serviceAccessEnabled({ SERVINEXA_SERVICE_ACCESS: "disabled" })).toBe(
      false,
    );
    expect(
      serviceAccessEnabled({
        SERVINEXA_SERVICE_ACCESS: "read_only_metadata",
        SERVINEXA_AUTH_MODE: "google",
      }),
    ).toBe(true);
    for (const selection of ["enabled", "", "read_only_metadata"]) {
      expect(() =>
        serviceAccessEnabled({ SERVINEXA_SERVICE_ACCESS: selection }),
      ).toThrow();
    }
    const { repository, owners } = fixture();
    expect(
      () =>
        new ServiceAccess(
          repository,
          { ...owners, development: true },
          () => 1,
          serviceCredentialTokens,
        ),
    ).toThrow();
  });
  it("issues only one explicit audience and hashes the one-time token before storage", async () => {
    const { service, repository, owners } = fixture();
    const result = await service.issue("human", "b".repeat(32), {
      environment: "sandbox",
      audience: serviceAudience,
      ttl_seconds: 300,
    });
    expect(result.token).toMatch(/^svx_service_[A-Za-z0-9_-]{43}$/);
    expect(result.credential.expires_at).toBe(1300);
    expect(repository.issue).toHaveBeenCalledWith(
      expect.objectContaining({
        member_id: "a".repeat(32),
        tenant_id: "workspace",
      }),
      result.credential,
      serviceTokenHash(result.token),
    );
    expect(
      JSON.stringify(vi.mocked(repository.issue).mock.calls),
    ).not.toContain(result.token);
    expect(owners.revalidate).toHaveBeenCalledWith(actor);
    expect("verify" in service).toBe(false);
  });
  it("retains editor/viewer/operator restrictions and rejects forged/development human kinds", async () => {
    for (const identity of [
      { ...actor, role: "editor" as const },
      { ...actor, role: "viewer" as const },
      { ...actor, role: "operator" as const, tenant_id: null },
      { ...actor, development: true },
      { ...actor, actor_id: "service." + "a".repeat(32) },
    ]) {
      const { service, repository } = fixture(identity);
      await expect(
        service.issue("human", "b".repeat(32), {
          environment: "sandbox",
          audience: serviceAudience,
          ttl_seconds: 300,
        }),
      ).rejects.toMatchObject({ status: 403 });
      expect(repository.issue).not.toHaveBeenCalled();
    }
  });
  it("rejects broad audiences, excessive TTL, invalid scope and malformed service proofs", async () => {
    const { service, repository } = fixture();
    const source = {
      environment: "sandbox" as const,
      audience: serviceAudience,
      ttl_seconds: 300,
    };
    for (const ttl_seconds of [0, 299, 86401, 300.5, NaN]) {
      await expect(
        service.issue("human", "b".repeat(32), {
          ...source,
          ttl_seconds,
        }),
      ).rejects.toMatchObject({ status: 422 });
    }
    await expect(
      service.issue("human", "b".repeat(32), {
        ...source,
        audience: "*" as typeof serviceAudience,
      }),
    ).rejects.toMatchObject({ status: 422 });
    await expect(
      service.issue("human", "../app", source),
    ).rejects.toMatchObject({ status: 422 });
    for (const token of [
      null,
      "svx_session_" + "a".repeat(43),
      "svx_service_short",
    ]) {
      await expect(
        service.metadata(token, "b".repeat(32), "sandbox"),
      ).rejects.toMatchObject({ status: 401 });
    }
    expect(repository.issue).not.toHaveBeenCalled();
    expect(repository.read).not.toHaveBeenCalled();
  });
});
