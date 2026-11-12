import { parseJson } from "@servinexa/contracts";
import {
  isHybridConversationAuthority,
  type HybridConversationAuthority,
} from "@servinexa/runtime";
import { exactHybridUsageObject as exact } from "../application/hybrid-usage.js";
import { protectedHybridUsageFile } from "./hybrid-usage.js";
export type OfflinePolicy = {
  authority: HybridConversationAuthority;
  marketProfileId: string;
  maxUnits: number;
  maxOfflineSeconds: number;
  maxReservedSpendMinor: string;
  reconcileUntil: number;
};
export type HybridOfflineConfiguration = {
  deployment: string;
  pins: OfflinePolicy[];
};
export function hybridOfflineConfiguration(
  env: NodeJS.ProcessEnv,
): HybridOfflineConfiguration | undefined {
  if ((env.SERVINEXA_HYBRID_OFFLINE ?? "disabled") === "disabled")
    return undefined;
  if (
    env.SERVINEXA_HYBRID_OFFLINE !== "reserved-capability-free-web-chat" ||
    !env.DEPLOY_ID ||
    env.SERVINEXA_HYBRID_OFFLINE_APPROVED !== env.DEPLOY_ID ||
    !env.SERVINEXA_HYBRID_OFFLINE_CONFIG_FILE
  )
    throw new Error("Explicit offline allowance approval required");
  const raw = parseJson(
    protectedHybridUsageFile(
      env.SERVINEXA_HYBRID_OFFLINE_CONFIG_FILE,
      65536,
    ).toString("utf8"),
  );
  exact(raw, "schemaVersion,deployment,pins");
  if (
    raw.schemaVersion !== 1 ||
    raw.deployment !== env.DEPLOY_ID ||
    !Array.isArray(raw.pins) ||
    !raw.pins.length ||
    raw.pins.length > 32
  )
    throw new Error("Invalid offline allowance policy");
  const seen = new Set<string>();
  const pins = raw.pins.map((p: unknown) => {
    exact(
      p,
      "authority,marketProfileId,maxUnits,maxOfflineSeconds,maxReservedSpendMinor,reconcileUntil",
    );
    if (
      !isHybridConversationAuthority(p.authority) ||
      p.authority.deployment !== raw.deployment ||
      typeof p.marketProfileId !== "string" ||
      !/^[A-Za-z0-9_.:-]{1,128}$/.test(p.marketProfileId) ||
      !Number.isSafeInteger(p.maxUnits) ||
      Number(p.maxUnits) < 1 ||
      Number(p.maxUnits) > 256 ||
      !Number.isSafeInteger(p.maxOfflineSeconds) ||
      Number(p.maxOfflineSeconds) < 1 ||
      Number(p.maxOfflineSeconds) > 3600 ||
      typeof p.maxReservedSpendMinor !== "string" ||
      !/^(0|[1-9][0-9]{0,17})$/.test(p.maxReservedSpendMinor) ||
      !Number.isSafeInteger(p.reconcileUntil) ||
      Number(p.reconcileUntil) < p.authority.expiresAt ||
      Number(p.reconcileUntil) > p.authority.expiresAt + 90 * 86400 ||
      seen.has(p.authority.reference)
    )
      throw new Error("Invalid exact offline allowance pin");
    seen.add(p.authority.reference);
    return p as unknown as OfflinePolicy;
  });
  return { deployment: env.DEPLOY_ID, pins };
}
