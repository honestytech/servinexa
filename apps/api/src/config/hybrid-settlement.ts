import { canonicalJson, parseJson } from "@servinexa/contracts";
import {
  isHybridConversationAuthority,
  type HybridConversationAuthority,
} from "@servinexa/runtime";
import { exactHybridUsageObject } from "../application/hybrid-usage.js";
import { protectedHybridUsageFile } from "./hybrid-usage.js";

export type HybridSettlementConfiguration = {
  pins: HybridConversationAuthority[];
};
export function parseHybridSettlementConfiguration(
  source: string,
  deployment: string,
): HybridSettlementConfiguration {
  const invalid = () => {
    throw new Error(
      "Protected approved hybrid conversation settlement configuration required",
    );
  };
  if (Buffer.byteLength(source) > 65536) invalid();
  const raw: unknown = parseJson(source);
  exactHybridUsageObject(raw, "schemaVersion,deployment,pins");
  if (
    raw.schemaVersion !== 1 ||
    raw.deployment !== deployment ||
    !Array.isArray(raw.pins) ||
    raw.pins.length < 1 ||
    raw.pins.length > 32
  )
    return invalid();
  const references = new Set<string>(),
    scopes = new Set<string>();
  const pins = raw.pins.map((pin) => {
    if (!isHybridConversationAuthority(pin) || pin.deployment !== deployment)
      return invalid();
    const scope = canonicalJson([pin.scope, pin.enrollmentId]);
    if (references.has(pin.reference) || scopes.has(scope)) return invalid();
    references.add(pin.reference);
    scopes.add(scope);
    return pin;
  });
  return { pins };
}
export function hybridSettlementConfiguration(
  env: NodeJS.ProcessEnv,
  deployment: string,
): HybridSettlementConfiguration | undefined {
  const mode = env.SERVINEXA_HYBRID_SETTLEMENT ?? "disabled";
  if (mode === "disabled") return undefined;
  if (
    mode !== "managed-web-chat" ||
    env.SERVINEXA_HYBRID_SETTLEMENT_APPROVED !== deployment ||
    !env.SERVINEXA_HYBRID_SETTLEMENT_CONFIG_FILE
  )
    throw new Error(
      "Explicit deployment-approved hybrid conversation settlement required",
    );
  return parseHybridSettlementConfiguration(
    protectedHybridUsageFile(
      env.SERVINEXA_HYBRID_SETTLEMENT_CONFIG_FILE,
      65536,
    ).toString("utf8"),
    deployment,
  );
}
