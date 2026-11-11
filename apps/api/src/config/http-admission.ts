export interface HttpAdmissionLimits {
  concurrent: number;
  requestsPerMinute: number;
  perIpPerMinute: number;
  trackedIps: number;
}

export function httpAdmissionConfiguration(
  env: NodeJS.ProcessEnv,
): HttpAdmissionLimits | undefined {
  const mode = env.SERVINEXA_HTTP_ADMISSION ?? "disabled";
  if (!["disabled", "bounded"].includes(mode))
    throw new Error("Invalid HTTP admission mode");
  if (mode === "disabled") return;
  const limits: HttpAdmissionLimits = {
    concurrent: Number(env.SERVINEXA_HTTP_CONCURRENT ?? 64),
    requestsPerMinute: Number(env.SERVINEXA_HTTP_REQUESTS_PER_MINUTE ?? 6000),
    perIpPerMinute: Number(env.SERVINEXA_HTTP_IP_REQUESTS_PER_MINUTE ?? 600),
    trackedIps: Number(env.SERVINEXA_HTTP_TRACKED_IPS ?? 4096),
  };
  for (const [name, maximum] of Object.entries({
    concurrent: 512,
    requestsPerMinute: 60000,
    perIpPerMinute: 60000,
    trackedIps: 65536,
  })) {
    const value = limits[name as keyof HttpAdmissionLimits];
    if (!Number.isSafeInteger(value) || value < 1 || value > maximum)
      throw new Error("Invalid bounded HTTP admission limits");
  }
  if (limits.perIpPerMinute > limits.requestsPerMinute)
    throw new Error("Per-IP admission cannot exceed the instance budget");
  return limits;
}
