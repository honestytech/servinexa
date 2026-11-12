import { describe, expect, it } from "vitest";
import { canonicalJson, digest } from "@servinexa/contracts";
import {
  hybridBusinessPins,
  parseHybridBusinessPins,
} from "../../apps/api/src/config/hybrid-business.js";
import {
  hybridSettlementConfiguration,
  parseHybridSettlementConfiguration,
} from "../../apps/api/src/config/hybrid-settlement.js";
import { hybridUsageConfiguration } from "../../apps/api/src/config/hybrid-usage.js";
import {
  hybridWebChatConfiguration,
  parseHybridWebChatConfiguration,
} from "../../apps/api/src/config/hybrid-web-chat.js";

const pin = {
  scope: {
    tenantId: "synthetic",
    applicationId: "synthetic-app",
    runtimeId: "synthetic-runtime",
    environment: "production",
  },
  bindingId: "synthetic-binding",
  versionId: "synthetic-version",
  fingerprint: "a".repeat(64),
  definitionDigest: "b".repeat(64),
  capabilitiesDigest: digest([]),
  enrollmentId: "synthetic-enrollment",
  releaseId: "synthetic-release",
  runtimeDigest: "c".repeat(64),
  machineKeyId: "d".repeat(64),
  approvalRef: "synthetic-approval",
  approvedAt: 100,
  expiresAt: 200,
  marketProfileId: "synthetic-profile",
  eligibility: {
    country: "GB",
    sector: "synthetic",
    channel: "web_chat",
    provider: "none",
    runtime_placement: "hybrid",
    processing_region: "synthetic",
  },
};
describe("protected governed hybrid business configuration", () => {
  it("independently gates exact customer-owned Verify broker policy and rejects ambiguous configuration", () => {
    expect(hybridWebChatConfiguration({})).toBeUndefined();
    expect(() =>
      hybridWebChatConfiguration({
        SERVINEXA_HYBRID_WEB_CHAT: "twilio-verify-broker",
      }),
    ).toThrow();
    const action = {
      scope: pin.scope,
      bindingId: pin.bindingId,
      enrollmentId: pin.enrollmentId,
      releaseId: pin.releaseId,
      runtimeDigest: pin.runtimeDigest,
      machineKeyId: pin.machineKeyId,
      businessApprovalRef: pin.approvalRef,
      approvedAt: 100,
      expiresAt: 200,
      policy: {
        brokerOrigin: "https://broker.example.test",
        registrationDigest: "c".repeat(64),
        grants: [],
        phone: {
          revision: 1,
          account_sid: "AC" + "1".repeat(32),
          service_sid: "VA" + "2".repeat(32),
        },
        commercial: {
          entitlementDigest: "a".repeat(64),
          periodId: "period",
          planId: "plan",
          planDigest: "b".repeat(64),
        },
        usage: {
          kind: "servinexa.hybrid-online-conversation-usage/1",
          approvalRef: "approved-online-usage",
          approvedBy: "commercial-approver",
          approvedAt: 100,
          expiresAt: 200,
        },
      },
    };
    const document = {
      schemaVersion: 1,
      deployment: "synthetic-deployment",
      pins: [action],
    };
    expect(
      parseHybridWebChatConfiguration(
        canonicalJson(document),
        document.deployment,
      ).pins,
    ).toEqual([action]);
    for (const change of [
      { scope: { ...pin.scope, environment: "sandbox" } },
      { expiresAt: 4000000 },
      { machineKeyId: pin.machineKeyId + "\n" },
      {
        policy: {
          ...action.policy,
          brokerOrigin: "http://broker.example.test",
        },
      },
      {
        policy: {
          ...action.policy,
          phone: {
            ...action.policy.phone,
            account_sid: action.policy.phone.account_sid + "\n",
          },
        },
      },
      {
        policy: {
          ...action.policy,
          phone: { ...action.policy.phone, mock: true },
        },
      },
      {
        policy: {
          ...action.policy,
          commercial: { ...action.policy.commercial, planDigest: null },
        },
      },
      { policy: { ...action.policy, usage: null } },
      {
        policy: {
          ...action.policy,
          usage: { ...action.policy.usage, kind: "servinexa.hybrid-usage/2" },
        },
      },
      {
        policy: {
          ...action.policy,
          usage: { ...action.policy.usage, expiresAt: 201 },
        },
      },
      {
        policy: {
          ...action.policy,
          usage: { ...action.policy.usage, approvedBy: "*" },
        },
      },
    ])
      expect(() =>
        parseHybridWebChatConfiguration(
          canonicalJson({ ...document, pins: [{ ...action, ...change }] }),
          document.deployment,
        ),
      ).toThrow();
    expect(() =>
      parseHybridWebChatConfiguration(
        canonicalJson({ ...document, pins: [action, action] }),
        document.deployment,
      ),
    ).toThrow();
    expect(() =>
      parseHybridWebChatConfiguration(
        canonicalJson(document),
        "different-deployment",
      ),
    ).toThrow();
    expect(() =>
      parseHybridWebChatConfiguration(
        canonicalJson(document).replace(
          '"schemaVersion":1',
          '"schemaVersion":1,"schemaVersion":1',
        ),
        document.deployment,
      ),
    ).toThrow();
  });
  it("keeps billable settlement independently disabled and refuses ambiguous, unscoped or unapproved commercial authority", () => {
    expect(
      hybridSettlementConfiguration({}, "synthetic-deployment"),
    ).toBeUndefined();
    expect(() =>
      hybridSettlementConfiguration(
        { SERVINEXA_HYBRID_SETTLEMENT: "managed-web-chat" },
        "synthetic-deployment",
      ),
    ).toThrow();
    expect(() =>
      hybridUsageConfiguration({
        SERVINEXA_HYBRID_SETTLEMENT: "managed-web-chat",
      }),
    ).toThrow();
    const authority = {
      kind: "servinexa.hybrid-conversation-authority/1",
      purpose: "billable-managed-conversation",
      reference: "synthetic-settlement",
      approvedBy: "synthetic-commercial-approver",
      deployment: "synthetic-deployment",
      scope: pin.scope,
      bindingId: pin.bindingId,
      enrollmentId: pin.enrollmentId,
      releaseId: pin.releaseId,
      runtimeDigest: pin.runtimeDigest,
      businessDigest: "e".repeat(64),
      machineKeyId: pin.machineKeyId,
      businessApprovalRef: pin.approvalRef,
      entitlementDigest: "f".repeat(64),
      periodId: "synthetic-period",
      planId: "synthetic-plan",
      planDigest: "a".repeat(64),
      approvedAt: 100,
      expiresAt: 200,
    };
    const document = {
      schemaVersion: 1,
      deployment: "synthetic-deployment",
      pins: [authority],
    };
    expect(
      parseHybridSettlementConfiguration(
        canonicalJson(document),
        "synthetic-deployment",
      ).pins[0],
    ).toEqual(authority);
    for (const change of [
      { scope: { ...authority.scope, environment: "sandbox" } },
      { scope: { ...authority.scope, tenantId: "*" } },
      { purpose: "nonbillable-telemetry" },
      { planDigest: null },
      { expiresAt: 4000000 },
      { phoneAuthority: true },
    ])
      expect(() =>
        parseHybridSettlementConfiguration(
          canonicalJson({ ...document, pins: [{ ...authority, ...change }] }),
          document.deployment,
        ),
      ).toThrow();
    expect(() =>
      parseHybridSettlementConfiguration(
        canonicalJson({ ...document, pins: [authority, authority] }),
        document.deployment,
      ),
    ).toThrow();
    expect(() =>
      parseHybridSettlementConfiguration(
        JSON.stringify({
          ...document,
          pins: [
            authority,
            {
              ...authority,
              reference: "another-approval",
              scope: Object.fromEntries(
                Object.entries(authority.scope).reverse(),
              ),
            },
          ],
        }),
        document.deployment,
      ),
    ).toThrow();
    expect(() =>
      parseHybridSettlementConfiguration(
        canonicalJson(document),
        "another-deployment",
      ),
    ).toThrow();
    expect(() =>
      parseHybridSettlementConfiguration(
        canonicalJson(document).replace(
          '"schemaVersion":1',
          '"schemaVersion":1,"schemaVersion":1',
        ),
        document.deployment,
      ),
    ).toThrow();
  });
  it("is opt-in and rejects deployment confusion, duplicate JSON/pins, imprecise scope and invented channel authority", () => {
    expect(hybridBusinessPins({})).toBeUndefined();
    expect(() =>
      hybridBusinessPins({
        SERVINEXA_HYBRID_BUSINESS_CONFIG_FILE: "/operator-owned/config.json",
      }),
    ).toThrow();
    const document = {
      schemaVersion: 1,
      deployment: "synthetic-deployment",
      pins: [pin],
    };
    expect(
      parseHybridBusinessPins(
        canonicalJson(document),
        "synthetic-deployment",
      )[0]!.releaseId,
    ).toBe(pin.releaseId);
    for (const changes of [
      { scope: { ...pin.scope, environment: "sandbox" } },
      { scope: { ...pin.scope, tenantId: "*" } },
      { machineKeyId: "arbitrary-supplied-key" },
      { expiresAt: 4000000 },
      { eligibility: { ...pin.eligibility, runtime_placement: "managed_gcp" } },
      { eligibility: { ...pin.eligibility, provider: "twilio" } },
      { phoneAuthority: true },
    ])
      expect(() =>
        parseHybridBusinessPins(
          canonicalJson({ ...document, pins: [{ ...pin, ...changes }] }),
          "synthetic-deployment",
        ),
      ).toThrow();
    expect(() =>
      parseHybridBusinessPins(canonicalJson(document), "another-deployment"),
    ).toThrow();
    expect(() =>
      parseHybridBusinessPins(
        canonicalJson({ ...document, pins: [pin, pin] }),
        "synthetic-deployment",
      ),
    ).toThrow();
    expect(() =>
      parseHybridBusinessPins(
        canonicalJson(document).replace(
          '"schemaVersion":1',
          '"schemaVersion":1,"schemaVersion":1',
        ),
        "synthetic-deployment",
      ),
    ).toThrow();
  });
});
