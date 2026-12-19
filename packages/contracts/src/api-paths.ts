export const API_PATHS = {
  control: "/api/v1/control",
  runtime: "/api/v1/runtime",
  public: "/api/v1/public",
  service: "/api/v1/service",
  webhooks: "/api/v1/webhooks",
  ussd: "/api/v1/ussd",
} as const;

const legacyPrefixes = [
  ["/control/api", API_PATHS.control],
  ["/control/service-api", API_PATHS.service],
  ["/runtime/api", API_PATHS.runtime],
  ["/public/web-chat", API_PATHS.public + "/web-chat"],
  ["/webhooks", API_PATHS.webhooks],
] as const;

export function canonicalApiPath(path: string): string {
  if (path === "/api/v1/ussd/endpoint") return API_PATHS.ussd;
  if (path.startsWith("/channels/whatsapp/") && path.endsWith("/webhook"))
    return (
      API_PATHS.webhooks + path.slice("/channels".length, -"/webhook".length)
    );
  for (const [legacy, canonical] of legacyPrefixes)
    if (path === legacy || path.startsWith(legacy + "/"))
      return canonical + path.slice(legacy.length);
  return path;
}
