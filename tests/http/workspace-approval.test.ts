import { describe, expect, it, vi } from "vitest";
import type { ControlIdentity } from "@servinexa/contracts";
import {
  ProductionService,
  type ProductionRecord,
  type ProductionRepository,
} from "../../apps/api/src/application/production.js";
import { ControlRejected } from "../../apps/api/src/application/control-plane.js";

const operator: ControlIdentity = {
  actor_id: "trusted-operator",
  role: "operator",
  tenant_id: null,
  development: false,
  production_allowed: false,
};
function fixture() {
  const record: ProductionRecord = {
    onboarding: {
      profile: {},
      status: "draft",
      revision: 1,
      documents: [],
      members: [],
      review_due_at: null,
    } as unknown as ProductionRecord["onboarding"],
    bound_admin: true,
    publications: [],
  };
  const save = vi.fn(async () => {});
  const repository: ProductionRepository = {
    transaction: async (_tenant, work) =>
      work(
        record,
        async () => {},
        async (approval) => {
          await save();
          record.workspace_approval = approval;
        },
      ),
  };
  const validate = vi.fn(async (_actor: ControlIdentity) => {});
  const billing = vi.fn(async () => {
    throw new ControlRejected(403, "BILLING_ENTITLEMENT_REQUIRED");
  });
  const service = new ProductionService(
    repository,
    () => 100,
    { default: [] },
    validate,
    billing,
  );
  const source = {
    revision: 0,
    state: "approved" as const,
    reference: "external-case-1",
    reason: "Reviewed externally",
    expires_at: 200,
  };
  return { record, save, validate, billing, service, source };
}
describe("external operator workspace approval", () => {
  it("is independent of profile, documents, paid entitlement and technical release", async () => {
    const { service, source, billing, record } = fixture();
    const approved = await service.changeWorkspaceApproval(
      operator,
      "tenant",
      source,
    );
    expect(approved).toMatchObject({
      workspace_approval_current: true,
      production_allowed: false,
      revision: 0,
      grants: [],
      workspace_approval: {
        approved_by: operator.actor_id,
        approved_at: 100,
        revision: 1,
      },
    });
    expect(record.onboarding.status).toBe("draft");
    expect(billing).not.toHaveBeenCalled();
    await expect(
      service.assertWorkspaceVerified("tenant"),
    ).resolves.toBeUndefined();
    expect(billing).not.toHaveBeenCalled();
    await service.changeWorkspaceApproval(operator, "tenant", {
      revision: 1,
      state: "revoked",
      reason: "External approval withdrawn",
    });
    await expect(
      service.assertWorkspaceVerified("tenant"),
    ).rejects.toMatchObject({ code: "PRODUCTION_VERIFICATION_REQUIRED" });
    await expect(
      service.changeWorkspaceApproval(operator, "tenant", source),
    ).rejects.toMatchObject({ code: "WORKSPACE_APPROVAL_CONFLICT" });
  });
  it("revalidates the trusted operator inside the guarded transaction before persisting", async () => {
    const { service, source, validate, save } = fixture();
    validate.mockRejectedValue(new ControlRejected(401, "AUTH_REQUIRED"));
    await expect(
      service.changeWorkspaceApproval(operator, "tenant", source),
    ).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    expect(save).not.toHaveBeenCalled();
    for (const actor of [
      { ...operator, development: true },
      { ...operator, role: "admin" as const, tenant_id: "tenant" },
      { ...operator, role: "editor" as const, tenant_id: "tenant" },
      { ...operator, role: "viewer" as const, tenant_id: "tenant" },
    ]) {
      await expect(
        service.changeWorkspaceApproval(actor, "tenant", source),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(
        service.change(actor, "tenant", {
          revision: 0,
          state: "active",
          reason: "Customer cannot send a publication live",
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
  });
  it.each([
    { reference: "https://user:secret@example.test" },
    { reference: "case?token=secret" },
    { reference: "svx_session_" + "a".repeat(43) },
    { reference: "a".repeat(201) },
    { reason: "injected\nlog" },
    { expires_at: 100 },
    { expires_at: 100 + 366 * 86400 },
    { expires_at: Infinity },
  ])(
    "rejects unsafe references and unbounded decisions: %j",
    async (changes) => {
      const { service, source, save } = fixture();
      await expect(
        service.changeWorkspaceApproval(operator, "tenant", {
          ...source,
          ...changes,
        }),
      ).rejects.toMatchObject({ code: "INVALID_WORKSPACE_APPROVAL" });
      expect(save).not.toHaveBeenCalled();
    },
  );
});
