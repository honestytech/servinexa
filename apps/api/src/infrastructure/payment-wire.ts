import { parseJson } from "@servinexa/contracts";

export function parsePaymentResponse(text: string): Record<string, unknown> {
  if (Buffer.byteLength(text) > 65536)
    throw new Error("Invalid payment response");
  parseJson(text);
  const value: unknown = JSON.parse(
    text,
    (_key: string, value: unknown, context?: { source?: string }) => {
      if (typeof value !== "number") return value;
      if (!context?.source) throw new Error("Lossless JSON parsing required");
      return context.source;
    },
  );
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid payment response");
  return value as Record<string, unknown>;
}

export function safePaymentUrl(
  value: unknown,
  origins: readonly string[],
): string | null {
  if (value === undefined || value === null) return null;
  if (
    typeof value !== "string" ||
    value.length > 2048 ||
    !value.isWellFormed() ||
    /[\s\\#]/u.test(value) ||
    Array.from(value).some(
      (char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127,
    ) ||
    /%(?:0[0-9a-f]|1[0-9a-f]|7f|5c)/i.test(value)
  )
    throw new Error("Invalid payment URL");
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Invalid payment URL");
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.hash ||
    !/^https:\/\/[^/?#@]+(?:[/?]|$)/u.test(value) ||
    !origins.includes(url.origin) ||
    !(
      value === url.origin ||
      value.startsWith(url.origin + "/") ||
      value.startsWith(url.origin + "?")
    )
  )
    throw new Error("Invalid payment URL");
  return value;
}
