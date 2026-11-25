import { constants, closeSync, fstatSync, openSync, readSync } from "node:fs";
import { parseJson } from "@servinexa/contracts";
import {
  PrivacyRejected,
  privacyReference,
  type PrivacyPolicy,
} from "../application/privacy.js";
import { parseRuntimeRetentionCatalog } from "./runtime-retention.js";

function invalid(): never {
  throw new PrivacyRejected("invalid_protected_privacy_policy");
}
function object(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  const record = value as Record<string, unknown>;
  if (
    Object.keys(record).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(record, key))
  )
    invalid();
  return record;
}
function integer(value: unknown, minimum: number, maximum: number): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < minimum ||
    value > maximum
  )
    invalid();
  return value;
}

export function parsePrivacyPolicy(
  source: string | undefined,
  now: number,
): PrivacyPolicy | undefined {
  if (source === undefined) return undefined;
  if (Buffer.byteLength(source) > 65536) invalid();
  const raw: unknown = parseJson(source);
  if (
    raw &&
    typeof raw === "object" &&
    (raw as Record<string, unknown>).enabled === false
  ) {
    object(raw, ["enabled"]);
    return undefined;
  }
  const root = object(raw, [
    "enabled",
    "deployment",
    "operators",
    "retention",
    "planSeconds",
    "exportLimit",
  ]);
  if (
    root.enabled !== true ||
    typeof root.deployment !== "string" ||
    !/^servinexa-demo-[a-z0-9-]{1,32}$/.test(root.deployment) ||
    !Array.isArray(root.operators) ||
    root.operators.length < 2 ||
    root.operators.length > 32
  )
    invalid();
  const uids = new Set<number>(),
    references = new Set<string>();
  const operators = root.operators.map((entry) => {
    const operator = object(entry, ["uid", "reference"]);
    const uid = integer(operator.uid, 0, 2147483647);
    if (
      !privacyReference(operator.reference) ||
      uids.has(uid) ||
      references.has(operator.reference)
    )
      invalid();
    uids.add(uid);
    references.add(operator.reference);
    return Object.freeze({ uid, reference: operator.reference });
  });
  const retention = parseRuntimeRetentionCatalog(
    JSON.stringify(root.retention),
    now,
  );
  if (!retention) invalid();
  return Object.freeze({
    enabled: true,
    deployment: root.deployment,
    operators: Object.freeze(operators),
    retention,
    planSeconds: integer(root.planSeconds, 1, 3600),
    exportLimit: integer(root.exportLimit, 1, 100000),
  });
}

/**
 * Root-managed policy, readable by a dedicated operator group if necessary.
 * Operators cannot grant themselves authority by editing their own policy file.
 */
export function loadPrivacyPolicy(
  environment: NodeJS.ProcessEnv,
  now: number,
): PrivacyPolicy | undefined {
  const path = environment.SERVINEXA_PRIVACY_POLICY_FILE;
  if (path === undefined) return undefined;
  if (!path.startsWith("/")) invalid();
  const fd = openSync(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = fstatSync(fd);
    if (
      !stat.isFile() ||
      stat.uid !== 0 ||
      (stat.mode & 0o137) !== 0 ||
      stat.size > 65536
    )
      invalid();
    const bytes = Buffer.alloc(65537);
    const length = readSync(fd, bytes, 0, bytes.length, 0);
    if (length > 65536) invalid();
    return parsePrivacyPolicy(bytes.subarray(0, length).toString("utf8"), now);
  } finally {
    closeSync(fd);
  }
}
