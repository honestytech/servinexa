import {
  EgressPolicy,
  type EgressConfiguration,
} from "../infrastructure/http-egress.js";

export interface SandboxHttpConfiguration {
  key: Uint8Array;
  origins: EgressConfiguration[];
}

export function sandboxHttpConfiguration(
  env: NodeJS.ProcessEnv,
): SandboxHttpConfiguration | undefined {
  const mode = env.SERVINEXA_SANDBOX_HTTP ?? "disabled";
  if (mode === "disabled") return undefined;
  if (
    mode !== "bounded_https" ||
    !/^[a-f0-9]{64}$/.test(env.SERVINEXA_SANDBOX_HTTP_KEY ?? "")
  )
    throw new Error("Explicit bounded Sandbox HTTPS configuration required");
  const key = Buffer.from(env.SERVINEXA_SANDBOX_HTTP_KEY!, "hex");
  for (const existing of [
    env.SERVINEXA_EXECUTION_KEY,
    env.SERVINEXA_WHATSAPP_KEY,
  ])
    if (existing === env.SERVINEXA_SANDBOX_HTTP_KEY)
      throw new Error("Independent Sandbox-only key required");
  let origins: EgressConfiguration[];
  try {
    const raw: unknown = JSON.parse(
      env.SERVINEXA_SANDBOX_HTTP_ORIGINS ?? "null",
    );
    if (!Array.isArray(raw) || !raw.length || raw.length > 32)
      throw new Error();
    origins = raw.map((source: EgressConfiguration) => {
      if (
        !source ||
        Object.keys(source).some(
          (key) => !["origin", "addresses"].includes(key),
        )
      )
        throw new Error();
      const policy = new EgressPolicy(source);
      if (policy.local_fixture || new URL(policy.origin).port)
        throw new Error();
      return { origin: policy.origin, addresses: [...policy.addresses] };
    });
    if (new Set(origins.map((source) => source.origin)).size !== origins.length)
      throw new Error();
  } catch {
    throw new Error(
      "Exact public HTTPS Sandbox test origins and IPv4 pins required",
    );
  }
  return { key, origins };
}
