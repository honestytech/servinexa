export interface HybridGatewayPolicy {
  kind: "servinexa.public-peer-gateway/1";
  approvalRef: string;
  approvedBy: string;
  approvedAt: number;
  expiresAt: number;
  origin: string;
  peerMode: "anonymous-verified-phone";
  maxSessions: number;
  maxStoredSessions: number;
  maxTombstones: number;
  sessionSeconds: number;
  requestsPerMinute: number;
  startsPerMinute: number;
  maxConcurrent: number;
}

export function validateHybridGatewayPolicy(
  source: unknown,
): HybridGatewayPolicy {
  const invalid = (): never => {
    throw new Error("An exact approved public-peer policy is required");
  };
  if (!source || typeof source !== "object" || Array.isArray(source)) invalid();
  const value = source as Record<string, unknown>;
  if (
    Object.keys(value).sort().join(",") !==
      "approvalRef,approvedAt,approvedBy,expiresAt,kind,maxConcurrent,maxSessions,maxStoredSessions,maxTombstones,origin,peerMode,requestsPerMinute,sessionSeconds,startsPerMinute" ||
    value.kind !== "servinexa.public-peer-gateway/1" ||
    value.peerMode !== "anonymous-verified-phone" ||
    ![value.approvalRef, value.approvedBy].every(
      (item) =>
        typeof item === "string" &&
        /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$(?![\s\S])/.test(item),
    ) ||
    !Number.isSafeInteger(value.approvedAt) ||
    Number(value.approvedAt) < 0 ||
    !Number.isSafeInteger(value.expiresAt) ||
    Number(value.expiresAt) <= Number(value.approvedAt) ||
    Number(value.expiresAt) - Number(value.approvedAt) > 30 * 86400 ||
    typeof value.origin !== "string"
  )
    invalid();
  const origin = new URL(String(value.origin));
  if (
    origin.protocol !== "https:" ||
    origin.origin !== value.origin ||
    origin.username ||
    origin.password
  )
    invalid();
  for (const [field, maximum] of Object.entries({
    maxSessions: 256,
    maxStoredSessions: 100000,
    maxTombstones: 1000000,
    sessionSeconds: 86400,
    requestsPerMinute: 600,
    startsPerMinute: 60,
    maxConcurrent: 16,
  }))
    if (
      !Number.isSafeInteger(value[field]) ||
      Number(value[field]) < 1 ||
      Number(value[field]) > maximum
    )
      invalid();
  if (Number(value.maxStoredSessions) < Number(value.maxSessions)) invalid();
  if (Number(value.maxTombstones) < Number(value.maxStoredSessions)) invalid();
  return structuredClone(value) as unknown as HybridGatewayPolicy;
}
