import {
  constants,
  openSync,
  fstatSync,
  readFileSync,
  closeSync,
} from "node:fs";

export type AuthPortal = "customer" | "operator";
export interface GoogleAuthConfiguration {
  clientId: string;
  clientSecret: string;
  redirects: Record<AuthPortal, string>;
  operatorSubjects: string[];
  operatorDomains: string[];
  sessionSeconds: number;
  tenantDomains?: Record<string, string[]>;
}

export function googleAuthConfiguration(
  value: unknown,
): GoogleAuthConfiguration {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid Google authentication configuration");
  const source = value as Record<string, unknown>;
  const fields = [
    "clientId",
    "clientSecret",
    "redirects",
    "operatorSubjects",
    "operatorDomains",
    "sessionSeconds",
    "tenantDomains",
  ];
  if (
    Object.keys(source).some((key) => !fields.includes(key)) ||
    typeof source.clientId !== "string" ||
    !/^[A-Za-z0-9._-]{10,240}\.apps\.googleusercontent\.com$/.test(
      source.clientId,
    ) ||
    typeof source.clientSecret !== "string" ||
    !/^[A-Za-z0-9_-]{16,256}$/.test(source.clientSecret) ||
    !Number.isInteger(source.sessionSeconds) ||
    Number(source.sessionSeconds) < 300 ||
    Number(source.sessionSeconds) > 28800
  )
    throw new Error("Invalid Google authentication configuration");
  const redirects = source.redirects as Record<string, unknown> | undefined;
  if (
    !redirects ||
    typeof redirects !== "object" ||
    Array.isArray(redirects) ||
    Object.keys(redirects).length !== 2
  )
    throw new Error("Explicit Google customer and operator callbacks required");
  const result = {} as Record<AuthPortal, string>;
  for (const portal of ["customer", "operator"] as const) {
    if (typeof redirects[portal] !== "string")
      throw new Error("Invalid Google callback");
    const url = new URL(redirects[portal]);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.port ||
      url.href !== redirects[portal] ||
      url.pathname !== (portal === "customer" ? "/studio" : "/admin")
    )
      throw new Error("Exact HTTPS Google callbacks required");
    result[portal] = url.href;
  }
  if (new URL(result.customer).origin !== new URL(result.operator).origin)
    throw new Error("Google callbacks must share the Servinexa origin");
  const subjects = source.operatorSubjects,
    domains = source.operatorDomains;
  if (
    !Array.isArray(subjects) ||
    subjects.length > 50 ||
    subjects.some(
      (item) =>
        typeof item !== "string" || !/^[A-Za-z0-9_-]{1,255}$/.test(item),
    ) ||
    new Set(subjects).size !== subjects.length ||
    !Array.isArray(domains) ||
    domains.length > 20 ||
    domains.some(
      (item) =>
        typeof item !== "string" ||
        !/^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?\.[a-z]{2,63}$/.test(item),
    ) ||
    (subjects.length > 0 && domains.length === 0)
  )
    throw new Error(
      "Explicit Google operator subjects and Workspace domains required",
    );
  const tenantDomains = source.tenantDomains;
  if (tenantDomains !== undefined) {
    if (
      !tenantDomains ||
      typeof tenantDomains !== "object" ||
      Array.isArray(tenantDomains) ||
      Object.keys(tenantDomains).length > 50
    )
      throw new Error("Invalid managed Workspace configuration");
    for (const [tenant, allowed] of Object.entries(tenantDomains)) {
      if (
        !/^[A-Za-z0-9_.-]{1,64}$/.test(tenant) ||
        !Array.isArray(allowed) ||
        allowed.length < 1 ||
        allowed.length > 10 ||
        new Set(allowed).size !== allowed.length ||
        allowed.some(
          (domain) =>
            typeof domain !== "string" ||
            !/^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?\.[a-z]{2,63}$/.test(
              domain,
            ),
        )
      )
        throw new Error("Invalid managed Workspace configuration");
    }
  }
  return {
    clientId: source.clientId,
    clientSecret: source.clientSecret,
    redirects: result,
    operatorSubjects: [...subjects],
    operatorDomains: [...domains],
    sessionSeconds: Number(source.sessionSeconds),
    ...(tenantDomains !== undefined
      ? {
          tenantDomains: Object.fromEntries(
            Object.entries(tenantDomains).map(([tenant, allowed]) => [
              tenant,
              [...(allowed as string[])],
            ]),
          ),
        }
      : {}),
  };
}

export function protectedGoogleConfiguration(path: string | undefined) {
  if (!path?.startsWith("/"))
    throw new Error("Absolute owner-only Google configuration required");
  let fd: number | undefined;
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    const stat = fstatSync(fd);
    if (
      !stat.isFile() ||
      stat.uid !== process.getuid?.() ||
      (stat.mode & 0o177) !== 0 ||
      stat.size > 32768
    )
      throw new Error("Owner-only Google configuration required");
    return googleAuthConfiguration(JSON.parse(readFileSync(fd, "utf8")));
  } catch {
    throw new Error("Invalid protected Google authentication configuration");
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export function googleAuthentication(env: NodeJS.ProcessEnv) {
  const mode = env.SERVINEXA_AUTH_MODE ?? "development";
  if (
    !["development", "google"].includes(mode) ||
    (mode !== "google" && env.SERVINEXA_GOOGLE_AUTH_CONFIG)
  )
    throw new Error("Choose an explicit Servinexa authentication mode");
  return mode === "google"
    ? protectedGoogleConfiguration(env.SERVINEXA_GOOGLE_AUTH_CONFIG)
    : undefined;
}

export function studioSignup(env: NodeJS.ProcessEnv) {
  const mode = env.SERVINEXA_STUDIO_SIGNUP ?? "disabled";
  if (
    !["disabled", "isolated"].includes(mode) ||
    (mode === "isolated" && env.SERVINEXA_AUTH_MODE !== "google")
  )
    throw new Error(
      "Explicit Google-authenticated isolated Studio signup required",
    );
  return mode === "isolated";
}
