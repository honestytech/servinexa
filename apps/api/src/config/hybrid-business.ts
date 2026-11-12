import { constants, closeSync, fstatSync, openSync, readSync } from "node:fs";
import { isAbsolute } from "node:path";
import { parseJson } from "@servinexa/contracts";
import type { HybridBusinessPin } from "../application/hybrid-business.js";
import { validateHybridScope } from "../application/hybrid-delivery.js";
import { commercialMarketScope } from "./commercial-policy.js";

function invalid(): never {
  throw new Error(
    "Protected approved hybrid business publication pins required",
  );
}
function exact(
  value: unknown,
  fields: string,
): asserts value is Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).sort().join(",") !== fields.split(",").sort().join(",")
  )
    invalid();
}
const identifier = (value: unknown) =>
  typeof value === "string" && /^[A-Za-z0-9_.:-]{1,128}$(?![\s\S])/.test(value);
const hash = (value: unknown) =>
  typeof value === "string" && /^[a-f0-9]{64}$(?![\s\S])/.test(value);
export function parseHybridBusinessPins(
  source: string,
  deployment: string,
): HybridBusinessPin[] {
  if (Buffer.byteLength(source) > 65536) invalid();
  const root: unknown = parseJson(source);
  exact(root, "schemaVersion,deployment,pins");
  if (
    root.schemaVersion !== 1 ||
    root.deployment !== deployment ||
    !identifier(deployment) ||
    !Array.isArray(root.pins) ||
    root.pins.length < 1 ||
    root.pins.length > 32
  )
    invalid();
  const approvals = new Set<string>(),
    releases = new Set<string>();
  return root.pins.map((raw) => {
    exact(
      raw,
      "scope,bindingId,versionId,fingerprint,definitionDigest,capabilitiesDigest,enrollmentId,releaseId,runtimeDigest,machineKeyId,approvalRef,approvedAt,expiresAt,marketProfileId,eligibility" +
      ((raw as Record<string, unknown> | null)?.actionPolicyDigest === undefined ? "" : ",actionPolicyDigest"),
    );
    validateHybridScope(raw.scope);
    if (
      ![raw.scope.tenantId, raw.scope.applicationId, raw.scope.runtimeId].every(
        identifier,
      )
    )
      invalid();
    if (raw.actionPolicyDigest !== undefined && !hash(raw.actionPolicyDigest)) invalid();
    if (
      ![
        raw.bindingId,
        raw.versionId,
        raw.enrollmentId,
        raw.releaseId,
        raw.approvalRef,
        raw.marketProfileId,
      ].every(identifier) ||
      ![
        raw.fingerprint,
        raw.definitionDigest,
        raw.capabilitiesDigest,
        raw.runtimeDigest,
        raw.machineKeyId,
      ].every(hash) ||
      typeof raw.approvedAt !== "number" ||
      !Number.isSafeInteger(raw.approvedAt) ||
      raw.approvedAt < 0 ||
      typeof raw.expiresAt !== "number" ||
      !Number.isSafeInteger(raw.expiresAt) ||
      raw.expiresAt <= raw.approvedAt ||
      raw.expiresAt - raw.approvedAt > 30 * 86400 ||
      approvals.has(raw.approvalRef as string) ||
      releases.has(raw.releaseId as string)
    )
      invalid();
    const eligibility = commercialMarketScope(raw.eligibility);
    if (
      eligibility.runtime_placement !== "hybrid" ||
      eligibility.channel !== "web_chat" ||
      eligibility.provider !== "none"
    )
      invalid();
    approvals.add(raw.approvalRef as string);
    releases.add(raw.releaseId as string);
    return structuredClone({ ...raw, eligibility }) as HybridBusinessPin;
  });
}
export function hybridBusinessPins(
  env: NodeJS.ProcessEnv,
): HybridBusinessPin[] | undefined {
  const path = env.SERVINEXA_HYBRID_BUSINESS_CONFIG_FILE;
  if (path === undefined) return undefined;
  if (
    !isAbsolute(path) ||
    !env.DEPLOY_ID ||
    env.SERVINEXA_HYBRID_BUSINESS_APPROVED !== env.DEPLOY_ID
  )
    invalid();
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = fstatSync(fd);
    if (
      !stat.isFile() ||
      stat.size > 65536 ||
      (stat.mode & 0o077) !== 0 ||
      ![0, process.geteuid?.()].includes(stat.uid)
    )
      invalid();
    const bytes = Buffer.alloc(65537);
    const size = readSync(fd, bytes, 0, bytes.length, 0);
    if (size > 65536) invalid();
    return parseHybridBusinessPins(
      bytes.subarray(0, size).toString("utf8"),
      env.DEPLOY_ID,
    );
  } finally {
    closeSync(fd);
  }
}
