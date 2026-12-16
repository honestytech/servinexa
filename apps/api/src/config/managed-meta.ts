import { constants, openSync, fstatSync, readSync, closeSync, realpathSync } from "node:fs";
import { isAbsolute } from "node:path";
import { parseJson } from "@servinexa/contracts";
import { EgressPolicy } from "../infrastructure/http-egress.js";

export interface ManagedMetaConfiguration {
  schema_version: 1;
  app_slot: string;
  app_id: string;
  graph_version: "v25.0" | "v27.0";
  graph_addresses: string[];
  processing_region: string;
}

export function managedMetaConfiguration(value: unknown): ManagedMetaConfiguration {
  const invalid = () => new Error("Invalid protected managed Meta configuration");
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid();
  const source = value as Record<string, unknown>;
  if (Object.keys(source).sort().join(",") !== "app_id,app_slot,graph_addresses,graph_version,processing_region,schema_version" ||
    source.schema_version !== 1 || typeof source.app_slot !== "string" ||
    !/^[a-z][a-z0-9-]{0,63}$(?![\s\S])/.test(source.app_slot) || typeof source.app_id !== "string" ||
    !/^[1-9][0-9]{0,31}$(?![\s\S])/.test(source.app_id) || !["v25.0", "v27.0"].includes(String(source.graph_version)) ||
    !Array.isArray(source.graph_addresses) || source.graph_addresses.length > 16 ||
    new Set(source.graph_addresses).size !== source.graph_addresses.length ||
    typeof source.processing_region !== "string" ||
    !/^[a-z][a-z0-9-]{0,79}$(?![\s\S])/.test(source.processing_region))
    throw invalid();
  new EgressPolicy({origin: "https://graph.facebook.com", addresses: source.graph_addresses as string[]});
  return structuredClone(source) as unknown as ManagedMetaConfiguration;
}

export function managedMeta(env: NodeJS.ProcessEnv): ManagedMetaConfiguration | undefined {
  const mode = env.SERVINEXA_MANAGED_META ?? "disabled";
  const path = env.SERVINEXA_MANAGED_META_CONFIG_FILE;
  if (mode === "disabled") {
    if (path || env.SERVINEXA_MANAGED_META_APPROVED)
      throw new Error("Managed Meta configuration supplied while disabled");
    return undefined;
  }
  if (mode !== "approved" || !env.DEPLOY_ID || env.SERVINEXA_MANAGED_META_APPROVED !== env.DEPLOY_ID ||
    !path || !isAbsolute(path) || realpathSync(path) !== path)
    throw new Error("Explicit managed Meta deployment approval required");
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.uid !== process.getuid?.() || stat.nlink !== 1 ||
      (stat.mode & 0o177) !== 0 || !(stat.mode & 0o400) || stat.size < 1 || stat.size > 8192)
      throw new Error("Owner-only managed Meta configuration required");
    const bytes = Buffer.alloc(stat.size + 1);
    const length = readSync(fd, bytes, 0, bytes.length, 0);
    const after = fstatSync(fd);
    if (length !== stat.size || after.size !== stat.size ||
      after.mtimeMs !== stat.mtimeMs || after.ctimeMs !== stat.ctimeMs)
      throw new Error("Managed Meta configuration changed while reading");
    const text = new TextDecoder("utf-8", {fatal: true}).decode(bytes.subarray(0, length));
    parseJson(text);
    return managedMetaConfiguration(JSON.parse(text));
  } finally { closeSync(fd); }
}

export function scopedActivation(env: NodeJS.ProcessEnv): true | undefined {
  const mode = env.SERVINEXA_SCOPED_ACTIVATION ?? "disabled";
  if (mode === "disabled") {
    if (env.SERVINEXA_SCOPED_ACTIVATION_APPROVED)
      throw new Error("Scoped activation approval supplied while disabled");
    return undefined;
  }
  if (mode !== "policy" || !env.DEPLOY_ID || env.SERVINEXA_SCOPED_ACTIVATION_APPROVED !== env.DEPLOY_ID)
    throw new Error("Explicit policy-governed activation deployment approval required");
  return true;
}
