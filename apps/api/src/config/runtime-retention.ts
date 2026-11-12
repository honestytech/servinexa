import { constants, closeSync, fstatSync, openSync, readSync } from "node:fs";
import { parseJson } from "@servinexa/contracts";
import type {
  RuntimeRetentionCatalog,
  RuntimeRetentionMarket,
} from "../application/runtime-retention.js";

function invalid(): never {
  throw new Error("Invalid or unapproved Runtime retention catalog");
}
function object(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  const record = value as Record<string, unknown>;
  if (
    Object.keys(record).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(record, key))
  ) invalid();
  return record;
}
function integer(value: unknown, minimum: number, maximum: number): number {
  if (
    typeof value !== "number" || !Number.isSafeInteger(value) ||
    value < minimum || value > maximum
  ) invalid();
  return value;
}
function identifier(value: unknown, maximum: number): string {
  if (
    typeof value !== "string" || value.length > maximum ||
    !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$/.test(value)
  ) invalid();
  return value;
}
function flag(value: unknown): boolean {
  if (typeof value !== "boolean") invalid();
  return value;
}
function text(value: unknown, maximum: number): string {
  if (typeof value !== "string" || value.length < 1 || value.length > maximum ||
    value.trim() !== value || [...value].some((character) =>
      character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)) invalid();
  return value;
}
export function parseRuntimeRetentionCatalog(
  source: string | undefined,
  now: number,
): RuntimeRetentionCatalog | undefined {
  if (source === undefined) return undefined;
  if (Buffer.byteLength(source) > 65536 || !Number.isFinite(now)) invalid();
  const raw: unknown = parseJson(source);
  if (
    raw && typeof raw === "object" &&
    (raw as Record<string, unknown>).enabled === false
  ) {
    object(raw, ["enabled"]);
    return undefined;
  }
  const root = object(raw, [
    "enabled", "batchSize", "rowBudget", "tombstoneCapacity", "markets",
  ]);
  if (root.enabled !== true || !Array.isArray(root.markets) ||
    root.markets.length < 1 || root.markets.length > 64) invalid();
  const scopes = new Set<string>(), markets = new Set<string>();
  const entries = root.markets.map((entry): RuntimeRetentionMarket => {
    const market = object(entry, [
      "marketId", "retentionSeconds", "legalHold", "approval", "assignments",
    ]);
    const marketId = identifier(market.marketId, 64);
    if (markets.has(marketId)) invalid();
    markets.add(marketId);
    const approval = object(market.approval, [
      "reference", "approvedBy", "approvedAt", "expiresAt",
    ]);
    const approvedAt = integer(approval.approvedAt, 0, Number.MAX_SAFE_INTEGER);
    const expiresAt = integer(approval.expiresAt, 1, Number.MAX_SAFE_INTEGER);
    if (approvedAt > now || expiresAt <= now || expiresAt <= approvedAt) invalid();
    if (!Array.isArray(market.assignments) || market.assignments.length < 1)
      invalid();
    const assignments = market.assignments.map((entry) => {
      const assignment = object(entry, [
        "tenantId", "applicationId", "environment", "legalHold",
      ]);
      const tenantId = identifier(assignment.tenantId, 64);
      const applicationId = identifier(assignment.applicationId, 32);
      if (!["sandbox", "production"].includes(String(assignment.environment)))
        invalid();
      const environment = assignment.environment as "sandbox" | "production";
      const key = JSON.stringify([tenantId, applicationId, environment]);
      if (scopes.has(key) || scopes.size >= 256) invalid();
      scopes.add(key);
      return Object.freeze({
        tenantId, applicationId, environment, legalHold: flag(assignment.legalHold),
      });
    });
    return Object.freeze({
      marketId,
      retentionSeconds: integer(market.retentionSeconds, 1, Number.MAX_SAFE_INTEGER),
      legalHold: flag(market.legalHold),
      approval: Object.freeze({
        reference: text(approval.reference, 256),
        approvedBy: text(approval.approvedBy, 256),
        approvedAt, expiresAt,
      }),
      assignments: Object.freeze(assignments),
    });
  });
  return Object.freeze({
    enabled: true,
    batchSize: integer(root.batchSize, 1, 100),
    rowBudget: integer(root.rowBudget, 4, 10000),
    tombstoneCapacity: integer(root.tombstoneCapacity, 2, 10000000),
    markets: Object.freeze(entries),
  });
}

/** Operator-owned local file only; not a customer-controlled request setting. */
export function loadRuntimeRetentionCatalog(
  environment: NodeJS.ProcessEnv,
  now: number,
): RuntimeRetentionCatalog | undefined {
  const path = environment.SERVINEXA_RUNTIME_RETENTION_CATALOG_FILE;
  if (path === undefined) return undefined;
  if (!path.startsWith("/")) invalid();
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > 65536 ||
      (stat.mode & 0o077) !== 0 ||
      ![0, process.getuid?.()].includes(stat.uid)) invalid();
    const bytes = Buffer.alloc(65537);
    const count = readSync(fd, bytes, 0, bytes.length, 0);
    if (count > 65536) invalid();
    return parseRuntimeRetentionCatalog(bytes.subarray(0, count).toString("utf8"), now);
  } finally {
    closeSync(fd);
  }
}
