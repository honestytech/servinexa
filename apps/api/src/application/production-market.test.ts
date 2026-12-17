// eslint-disable-next-line no-restricted-imports -- Unit-test runner, not an application dependency.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ControlIdentity,
  ProductionMarketQualification,
  ProductionMarketQualificationChange,
} from "@servinexa/contracts";
import {
  ProductionMarketService,
  type ProductionMarketWorkspace,
} from "./production-market.js";
import { ControlRejected } from "./control-policy.js";

describe("workspace production market qualification policy", () => {
  const operator: ControlIdentity = {
    actor_id: "operator.fixture",
    tenant_id: null,
    role: "operator",
    development: false,
    production_allowed: false,
    session_expires_at: 2000,
  };
  const input: ProductionMarketQualificationChange = {
    expected_revision: 0,
    profile_id: "approved-market",
    sector: "generic",
    state: "approved",
    expires_at: 1500,
    reason: "  Synthetic evidence reviewed  ",
  };
  let current: ProductionMarketQualification | null;
  let workspace: ProductionMarketWorkspace;
  const authority = {};
  const save = vi.fn();
  const validateOperator = vi.fn();
  let service: ProductionMarketService;

  beforeEach(() => {
    current = null;
    workspace = {
      country: "CD",
      profile_digest: "profile-1",
      verification_revision: 3,
      verification_digest: "verification-3",
      verified: true,
      verification_expires_at: 1600,
    };
    save.mockReset().mockImplementation(async (value) => { current = value; });
    validateOperator.mockReset().mockResolvedValue(undefined);
    service = new ProductionMarketService({
      transaction: async (_tenant, _write, work) => work({
        authority,
        current: async () => current,
        save,
      }),
    }, {
      operator: validateOperator,
      workspace: async () => workspace,
    }, () => [{
      id: "approved-market",
      approval_ref: "synthetic-market-approval",
      approved_at: 900,
      expires_at: 1700,
      scopes: [{
        country: "CD", sector: "generic", channel: "whatsapp", provider: "meta_cloud",
        runtime_placement: "managed_gcp", processing_region: "owned-region",
      }],
    }], () => 1000, (value) => value === "fixture-credential");
  });

  it("binds approval to current workspace evidence, rejects stale CAS and permits revocation after evidence expires", async () => {
    expect(await service.change(operator, "default", input)).toMatchObject({
      qualification: {
        revision: 1, profile_digest: "profile-1", verification_revision: 3,
        verification_digest: "verification-3", approved_by: operator.actor_id,
        approved_at: 1000, reason: "Synthetic evidence reviewed",
      },
    });
    expect(validateOperator).toHaveBeenCalledWith(operator, authority);
    await expect(service.change(operator, "default", input)).rejects.toMatchObject({
      code: "MARKET_QUALIFICATION_CONFLICT",
    });
    workspace = {...workspace, verified: false, verification_expires_at: 1};
    await expect(service.change(operator, "default", {...input, expected_revision: 1})).rejects.toMatchObject({
      code: "MARKET_QUALIFICATION_PREREQUISITES_REQUIRED",
    });
    expect(await service.change(operator, "default", {
      ...input, expected_revision: 1, state: "revoked",
    })).toMatchObject({qualification: {revision: 2, state: "revoked", expires_at: 1000}});
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("requires a live independently revalidated Operator for reads and writes", async () => {
    for (const actor of [
      {...operator, role: "admin" as const, tenant_id: "default"},
      {...operator, development: true},
      {...operator, session_expires_at: 1000},
    ]) {
      await expect(service.listProfiles(actor)).rejects.toMatchObject({code: "OPERATOR_REQUIRED"});
      await expect(service.get(actor, "default")).rejects.toMatchObject({code: "OPERATOR_REQUIRED"});
      await expect(service.change(actor, "default", input)).rejects.toMatchObject({code: "OPERATOR_REQUIRED"});
    }
    validateOperator.mockRejectedValue(new ControlRejected(401, "AUTH_REQUIRED"));
    await expect(service.change(operator, "default", input)).rejects.toMatchObject({code: "AUTH_REQUIRED"});
    expect(save).not.toHaveBeenCalled();
  });

  it("rejects unqualified markets, approval windows, malformed revisions and credential-bearing reasons without saving", async () => {
    for (const change of [
      {profile_id: "missing"}, {sector: "unapproved"}, {expires_at: 1000}, {expires_at: 1601},
    ]) {
      await expect(service.change(operator, "default", {...input, ...change})).rejects.toMatchObject({
        code: "MARKET_QUALIFICATION_PREREQUISITES_REQUIRED",
      });
    }
    for (const change of [
      {expected_revision: -1}, {expected_revision: 0.5}, {expected_revision: 2147483647},
      {profile_id: "approved-market\n"}, {sector: "generic\n"}, {expires_at: NaN},
      {reason: " "}, {reason: "\ud800"}, {reason: "Bearer synthetic"},
      {reason: "fixture-credential"},
      {reason: "  fixture-credential  "},
      {reason: "-----BEGIN PRIVATE KEY-----\nsynthetic\n-----END PRIVATE KEY-----"},
    ]) {
      await expect(service.change(operator, "default", {...input, ...change})).rejects.toMatchObject({
        code: "INVALID_MARKET_QUALIFICATION",
      });
    }
    expect(save).not.toHaveBeenCalled();
  });
});
