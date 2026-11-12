import { createHash, createPublicKey } from "node:crypto";
import { constants, closeSync, fstatSync, openSync, readSync } from "node:fs";
import { isAbsolute } from "node:path";
import { parseJson } from "@servinexa/contracts";
import {
  hybridSettlementConfiguration,
  type HybridSettlementConfiguration,
} from "./hybrid-settlement.js";
import {
  exactHybridUsageObject as exact,
  hybridUsageIdentifier as identifier,
  validateHybridUsageScope,
  type HybridUsagePin,
} from "../application/hybrid-usage.js";

export type HybridUsageConfiguration = {
  deployment: string;
  acknowledgementKey: { path: string; keyId: string };
  pins: HybridUsagePin[];
  settlement?: HybridSettlementConfiguration;
};
function invalid(): never {
  throw new Error("Protected approved hybrid telemetry configuration required");
}
export function protectedHybridUsageFile(
  path: string,
  maximum: number,
): Buffer {
  if (!isAbsolute(path)) invalid();
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = fstatSync(fd);
    if (
      !stat.isFile() ||
      stat.size > maximum ||
      (stat.mode & 0o077) !== 0 ||
      ![0, process.geteuid?.()].includes(stat.uid)
    )
      invalid();
    const bytes = Buffer.alloc(maximum + 1);
    const size = readSync(fd, bytes, 0, bytes.length, 0);
    if (size > maximum) invalid();
    return bytes.subarray(0, size);
  } finally {
    closeSync(fd);
  }
}
export function parseHybridUsageConfiguration(
  source: string,
  deployment: string,
): HybridUsageConfiguration {
  if (Buffer.byteLength(source) > 65536) invalid();
  const raw: unknown = parseJson(source);
  exact(raw, "schemaVersion,deployment,acknowledgementKey,pins");
  if (
    raw.schemaVersion !== 1 ||
    raw.deployment !== deployment ||
    !identifier(deployment) ||
    !Array.isArray(raw.pins) ||
    raw.pins.length < 1 ||
    raw.pins.length > 32
  )
    invalid();
  exact(raw.acknowledgementKey, "path,keyId");
  const key = raw.acknowledgementKey;
  if (
    typeof key.path !== "string" ||
    !isAbsolute(key.path) ||
    key.path.length > 4096 ||
    typeof key.keyId !== "string" ||
    !/^[a-f0-9]{64}$(?![\s\S])/.test(key.keyId)
  )
    invalid();
  const scopes = new Set<string>();
  const pins = raw.pins.map((entry): HybridUsagePin => {
    exact(
      entry,
      "scope,enrollmentId,bindingId,keyId,publicKey,releaseIds,collectors,approval",
    );
    validateHybridUsageScope(entry.scope);
    const scope = entry.scope as HybridUsagePin["scope"];
    const scopeId = JSON.stringify([
      scope.tenantId,
      scope.applicationId,
      scope.runtimeId,
      entry.enrollmentId,
    ]);
    if (scopes.has(scopeId)) invalid();
    scopes.add(scopeId);
    if (
      ![entry.enrollmentId, entry.bindingId].every(identifier) ||
      typeof entry.keyId !== "string" ||
      !/^[a-f0-9]{64}$(?![\s\S])/.test(entry.keyId) ||
      entry.keyId === key.keyId ||
      typeof entry.publicKey !== "string" ||
      entry.publicKey.length > 8192 ||
      !Array.isArray(entry.releaseIds) ||
      entry.releaseIds.length < 1 ||
      entry.releaseIds.length > 256 ||
      !entry.releaseIds.every(identifier) ||
      new Set(entry.releaseIds).size !== entry.releaseIds.length ||
      !Array.isArray(entry.collectors) ||
      entry.collectors.length < 1 ||
      entry.collectors.length > 16
    )
      invalid();
    const publicKey = createPublicKey(entry.publicKey);
    if (
      publicKey.asymmetricKeyType !== "ed25519" ||
      createHash("sha256")
        .update(publicKey.export({ type: "spki", format: "der" }))
        .digest("hex") !== entry.keyId
    )
      invalid();
    const collectors = entry.collectors.map((collector) => {
      exact(collector, "actorId,role");
      if (
        !identifier(collector.actorId) ||
        !["admin", "operator"].includes(String(collector.role))
      )
        invalid();
      return {
        actorId: collector.actorId,
        role: collector.role as "admin" | "operator",
      };
    });
    exact(entry.approval, "reference,approvedBy,approvedAt,expiresAt");
    const approval = entry.approval;
    if (
      !identifier(approval.reference) ||
      !identifier(approval.approvedBy) ||
      typeof approval.approvedAt !== "number" ||
      !Number.isSafeInteger(approval.approvedAt) ||
      approval.approvedAt < 0 ||
      typeof approval.expiresAt !== "number" ||
      !Number.isSafeInteger(approval.expiresAt) ||
      approval.expiresAt <= approval.approvedAt ||
      approval.expiresAt - approval.approvedAt > 30 * 86400
    )
      invalid();
    return {
      scope,
      enrollmentId: entry.enrollmentId as string,
      bindingId: entry.bindingId as string,
      keyId: entry.keyId,
      publicKey: entry.publicKey,
      releaseIds: entry.releaseIds as string[],
      collectors,
      approval: {
        reference: approval.reference,
        approvedBy: approval.approvedBy,
        approvedAt: approval.approvedAt,
        expiresAt: approval.expiresAt,
      },
    };
  });
  return {
    deployment,
    acknowledgementKey: { path: key.path, keyId: key.keyId },
    pins,
  };
}
export function hybridUsageConfiguration(
  env: NodeJS.ProcessEnv,
): HybridUsageConfiguration | undefined {
  const mode = env.SERVINEXA_HYBRID_USAGE ?? "disabled";
  if (mode === "disabled") {
    if ((env.SERVINEXA_HYBRID_SETTLEMENT ?? "disabled") !== "disabled")
      throw new Error(
        "Hybrid collector must be independently approved before settlement",
      );
    return undefined;
  }
  if (
    mode !== "nonbillable-telemetry" ||
    !env.DEPLOY_ID ||
    env.SERVINEXA_HYBRID_USAGE_APPROVED !== env.DEPLOY_ID ||
    !env.SERVINEXA_HYBRID_USAGE_CONFIG_FILE
  )
    invalid();
  const config = parseHybridUsageConfiguration(
    protectedHybridUsageFile(
      env.SERVINEXA_HYBRID_USAGE_CONFIG_FILE,
      65536,
    ).toString("utf8"),
    env.DEPLOY_ID,
  );
  const settlement = hybridSettlementConfiguration(env, env.DEPLOY_ID);
  return { ...config, ...(settlement ? { settlement } : {}) };
}
