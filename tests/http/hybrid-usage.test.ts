import { createHash, generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { canonicalJson } from "@servinexa/contracts";
import {
  hybridUsageConfiguration,
  parseHybridUsageConfiguration,
} from "../../apps/api/src/config/hybrid-usage.js";
import { HybridUsageService } from "../../apps/api/src/application/hybrid-usage.js";

const machine = generateKeyPairSync("ed25519").publicKey;
const keyId = createHash("sha256")
  .update(machine.export({ type: "spki", format: "der" }))
  .digest("hex");
const scope = {
  tenantId: "synthetic-tenant",
  applicationId: "synthetic-app",
  runtimeId: "synthetic-runtime",
  environment: "production" as const,
};
const configuration = () => ({
  schemaVersion: 1,
  deployment: "synthetic-deployment",
  acknowledgementKey: {
    path: "/synthetic-operator-owned/ack.pem",
    keyId: "a".repeat(64),
  },
  pins: [
    {
      scope,
      enrollmentId: "synthetic-enrollment",
      bindingId: "synthetic-binding",
      keyId,
      publicKey: machine.export({ type: "spki", format: "pem" }).toString(),
      releaseIds: ["synthetic-release"],
      collectors: [{ actorId: "synthetic-collector", role: "admin" }],
      approval: {
        reference: "synthetic-approval",
        approvedBy: "synthetic-operator",
        approvedAt: 100,
        expiresAt: 200,
      },
    },
  ],
});
describe("protected nonbillable hybrid telemetry policy", () => {
  it("stays disabled by default and requires exact deployment approval, public-key pins and unambiguous bounded policy", () => {
    expect(hybridUsageConfiguration({})).toBeUndefined();
    expect(() =>
      hybridUsageConfiguration({
        SERVINEXA_HYBRID_USAGE: "nonbillable-telemetry",
      }),
    ).toThrow();
    expect(() =>
      hybridUsageConfiguration({ SERVINEXA_HYBRID_USAGE: "billing" }),
    ).toThrow();
    expect(
      parseHybridUsageConfiguration(
        canonicalJson(configuration()),
        "synthetic-deployment",
      ).pins[0]!.keyId,
    ).toBe(keyId);
    for (const change of [
      { deployment: "another-deployment" },
      { acknowledgementKey: { ...configuration().acknowledgementKey, keyId } },
      { pins: [{ ...configuration().pins[0], keyId: "b".repeat(64) }] },
      { pins: [configuration().pins[0], configuration().pins[0]] },
      {
        pins: [
          {
            ...configuration().pins[0],
            collectors: [{ actorId: "synthetic-collector", role: "viewer" }],
          },
        ],
      },
      {
        pins: [
          {
            ...configuration().pins[0],
            approval: {
              ...configuration().pins[0]!.approval,
              expiresAt: 3000000,
            },
          },
        ],
      },
      { pins: [] },
    ])
      expect(() =>
        parseHybridUsageConfiguration(
          canonicalJson({ ...configuration(), ...change }),
          "synthetic-deployment",
        ),
      ).toThrow();
    const duplicate = canonicalJson(configuration()).replace(
      '"schemaVersion":1',
      '"schemaVersion":1,"schemaVersion":1',
    );
    expect(() =>
      parseHybridUsageConfiguration(duplicate, "synthetic-deployment"),
    ).toThrow();
  });
  it("rechecks approval after durable admission waits instead of accepting an export whose approval has expired", async () => {
    let now = 150;
    const policy = parseHybridUsageConfiguration(
      canonicalJson(configuration()),
      "synthetic-deployment",
    );
    const service = new HybridUsageService({
      pins: policy.pins,
      clock: () => now,
      newId: () => "synthetic-receipt",
      verify: () => true,
      sign: () => {
        throw new Error("Expired export must not be acknowledged");
      },
      repository: {
        accept: async (_actor, _pin, _report, acknowledge, authorize) => {
          now = 200;
          authorize();
          return acknowledge();
        },
      },
    });
    await expect(
      service.ingest(
        {
          actor_id: "synthetic-collector",
          tenant_id: scope.tenantId,
          role: "admin",
          development: false,
          production_allowed: false,
        },
        {
          keyId,
          signature: "a".repeat(86),
          payload: {
            kind: "servinexa.hybrid-usage/1",
            scope,
            enrollmentId: "synthetic-enrollment",
            metric: "conversation",
            purpose: "nonbillable-telemetry",
            events: [
              {
                eventId: "synthetic-event",
                executionId: "synthetic-execution",
                releaseId: "synthetic-release",
                startedAt: 150,
              },
            ],
          },
        },
      ),
    ).rejects.toMatchObject({ status: 403, code: "HYBRID_USAGE_REFUSED" });
  });
});
