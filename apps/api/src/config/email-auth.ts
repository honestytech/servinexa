import {
  constants,
  openSync,
  fstatSync,
  readFileSync,
  closeSync,
} from "node:fs";

export interface EmailAuthConfiguration {
  apiKey: string;
  from: string;
  codePepper: string;
  sessionSeconds: number;
}

export function emailAuthConfiguration(value: unknown): EmailAuthConfiguration {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid email authentication configuration");
  const source = value as Record<string, unknown>;
  if (
    Object.keys(source).sort().join(",") !==
      "apiKey,codePepper,from,sessionSeconds" ||
    typeof source.apiKey !== "string" ||
    !/^[A-Za-z0-9_-]{20,512}$/.test(source.apiKey) ||
    typeof source.from !== "string" ||
    !/^[^@\s<>]{1,128}@[^@\s<>]{1,200}\.[A-Za-z]{2,63}$/.test(source.from) ||
    typeof source.codePepper !== "string" ||
    !/^[a-f0-9]{64,128}$/.test(source.codePepper) ||
    source.codePepper.length % 2 !== 0 ||
    !Number.isInteger(source.sessionSeconds) ||
    Number(source.sessionSeconds) < 300 ||
    Number(source.sessionSeconds) > 86400
  )
    throw new Error("Invalid email authentication configuration");
  return source as unknown as EmailAuthConfiguration;
}

export function emailAuthentication(env: NodeJS.ProcessEnv) {
  const mode = env.SERVINEXA_EMAIL_AUTH ?? "disabled";
  if (mode === "disabled" && !env.SERVINEXA_EMAIL_AUTH_CONFIG) return undefined;
  if (
    mode !== "email_code" ||
    env.SERVINEXA_AUTH_MODE !== "google" ||
    !env.SERVINEXA_EMAIL_AUTH_CONFIG?.startsWith("/")
  )
    throw new Error(
      "Explicit Google and email authentication configuration required",
    );
  let fd: number | undefined;
  try {
    fd = openSync(
      env.SERVINEXA_EMAIL_AUTH_CONFIG,
      constants.O_RDONLY | constants.O_NOFOLLOW,
    );
    const stat = fstatSync(fd);
    if (
      !stat.isFile() ||
      stat.uid !== process.getuid?.() ||
      (stat.mode & 0o177) !== 0 ||
      stat.size > 8192
    )
      throw new Error("Owner-only configuration required");
    return emailAuthConfiguration(JSON.parse(readFileSync(fd, "utf8")));
  } catch {
    throw new Error("Invalid protected email authentication configuration");
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
