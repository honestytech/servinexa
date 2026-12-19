import { describe, expect, it } from "vitest";
import { canonicalJson, type CapabilityVersion } from "@servinexa/contracts";
import { productionPublication } from "../../apps/api/src/application/production.js";
import type { ChannelPublication } from "../../apps/api/src/application/channels.js";
import {
  contextCapability,
  contextExperience,
} from "../fixtures/channel-context.js";

function publication(
  channel: ChannelPublication["binding"]["channel"],
  capability: CapabilityVersion,
  confirmation: boolean,
  hybrid = false,
): ChannelPublication {
  const definition = structuredClone(contextExperience);
  const action = definition.nodes.call!;
  if (action.type !== "action") throw new Error("Missing fixture action");
  action.confirmation_required = confirmation;
  return {
    tenant_id: "fixture",
    application_id: "fixture-app",
    binding: {
      id: "fixture-binding",
      name: "Owned publication",
      channel,
      enabled: true,
      execution_mode: "production",
      version_id: "fixture-version",
      ...(hybrid ? { runtime_placement: "hybrid" as const } : {}),
    },
    version: {
      id: "fixture-version",
      draft_id: "fixture-draft",
      version: 1,
      fingerprint: "fixture",
      published_by: "fixture-admin",
      published_at: 1000,
      definition: canonicalJson(definition),
      capabilities: canonicalJson([capability]),
      canvas: { positions: {}, names: {} },
    },
  };
}

const generic: CapabilityVersion = {
  ...contextCapability,
  execution: {
    kind: "generic_operation",
    operation_id: "fixture.context",
    operation_version: "1.0",
  },
};

describe("native production publication rules", () => {
  it.each(["ussd", "whatsapp"] as const)(
    "admits an unconfirmed generic read on %s",
    (channel) => {
      expect(() =>
        productionPublication(publication(channel, generic, false)),
      ).not.toThrow();
    },
  );

  it.each([
    [false, false, false],
    [false, true, false],
    [true, false, false],
    [true, true, true],
  ])(
    "requires capability=%s and action=%s confirmation for a write",
    (capability, action, accepted) => {
      const write: CapabilityVersion = {
        ...generic,
        policy: {
          effect: "write",
          risk: "R1",
          confirmation_required: capability!,
        },
      };
      const check = () =>
        productionPublication(publication("whatsapp", write, action!));
      if (accepted) expect(check).not.toThrow();
      else expect(check).toThrow();
    },
  );

  it("preserves HTTP-native and hybrid restrictions without enabling plain web-chat actions", () => {
    expect(() =>
      productionPublication(publication("ussd", contextCapability, false)),
    ).toThrow();
    expect(() =>
      productionPublication(publication("ussd", contextCapability, true)),
    ).not.toThrow();
    expect(() =>
      productionPublication(
        publication("web_chat", contextCapability, false, true),
      ),
    ).toThrow();
    expect(() =>
      productionPublication(
        publication("web_chat", contextCapability, true, true),
      ),
    ).not.toThrow();
    expect(() =>
      productionPublication(publication("web_chat", generic, true, true)),
    ).toThrow();
    expect(() =>
      productionPublication(publication("web_chat", generic, true)),
    ).toThrow();
  });
});
