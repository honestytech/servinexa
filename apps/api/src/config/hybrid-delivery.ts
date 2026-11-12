import { isAbsolute } from "node:path";
import { hybridBusinessPins } from "./hybrid-business.js";
import type { HybridBusinessPin } from "../application/hybrid-business.js";

export type HybridKeyFile = { path: string; keyId: string };
export type HybridDeliveryConfiguration = {
  business?: HybridBusinessPin[];
  host: string;
  port: number;
  storeDirectory: string;
  root: HybridKeyFile;
  release: HybridKeyFile;
  retainedRoots: HybridKeyFile[];
  retainedReleases: HybridKeyFile[];
  tls: { keyPath: string; certificatePath: string };
  maxConcurrentRequests: number;
};

function path(value: unknown): string {
  if (typeof value !== "string" || !isAbsolute(value) || value.length > 4096)
    throw new Error("Absolute operator-owned hybrid path required");
  return value;
}
function key(value: unknown): HybridKeyFile {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).sort().join(",") !== "keyId,path" ||
    !/^[a-f0-9]{64}$/.test((value as HybridKeyFile).keyId)
  )
    throw new Error("Pinned hybrid key configuration required");
  return {
    path: path((value as HybridKeyFile).path),
    keyId: (value as HybridKeyFile).keyId,
  };
}
function retained(value: string | undefined) {
  const parsed: unknown = JSON.parse(value ?? "[]");
  if (!Array.isArray(parsed) || parsed.length > 4)
    throw new Error("Bounded retained hybrid keys required");
  return parsed.map(key);
}
export function hybridDeliveryConfiguration(
  env: NodeJS.ProcessEnv,
): HybridDeliveryConfiguration | undefined {
  const mode = env.SERVINEXA_HYBRID ?? "disabled";
  if (mode === "disabled") return undefined;
  if (
    mode !== "delivery" ||
    !env.DEPLOY_ID ||
    env.SERVINEXA_HYBRID_APPROVED !== env.DEPLOY_ID
  )
    throw new Error("Explicit hybrid delivery configuration approval required");
  const host = env.SERVINEXA_HYBRID_HOST ?? "127.0.0.1";
  const port = Number(env.SERVINEXA_HYBRID_PORT ?? "8443");
  const maxConcurrentRequests = Number(
    env.SERVINEXA_HYBRID_CONCURRENCY ?? "16",
  );
  if (
    !["127.0.0.1", "0.0.0.0", "::1", "::"].includes(host) ||
    !Number.isInteger(port) ||
    port < 1024 ||
    port > 65535 ||
    !Number.isInteger(maxConcurrentRequests) ||
    maxConcurrentRequests < 1 ||
    maxConcurrentRequests > 64
  )
    throw new Error("Bounded hybrid listener configuration required");
  const root = key({
    path: env.SERVINEXA_HYBRID_ROOT_KEY_FILE,
    keyId: env.SERVINEXA_HYBRID_ROOT_KEY_ID,
  });
  const release = key({
    path: env.SERVINEXA_HYBRID_RELEASE_KEY_FILE,
    keyId: env.SERVINEXA_HYBRID_RELEASE_KEY_ID,
  });
  const retainedRoots = retained(env.SERVINEXA_HYBRID_RETAINED_ROOT_KEYS);
  const retainedReleases = retained(env.SERVINEXA_HYBRID_RETAINED_RELEASE_KEYS);
  const keys = [root, release, ...retainedRoots, ...retainedReleases];
  if (new Set(keys.map((entry) => entry.keyId)).size !== keys.length)
    throw new Error("Separate unique hybrid signing keys required");
  const business = hybridBusinessPins(env);
  return {
    host,
    ...(business ? { business } : {}),
    port,
    maxConcurrentRequests,
    root,
    release,
    retainedRoots,
    retainedReleases,
    storeDirectory: path(env.SERVINEXA_HYBRID_STORE_DIRECTORY),
    tls: {
      keyPath: path(env.SERVINEXA_HYBRID_TLS_KEY_FILE),
      certificatePath: path(env.SERVINEXA_HYBRID_TLS_CERTIFICATE_FILE),
    },
  };
}
