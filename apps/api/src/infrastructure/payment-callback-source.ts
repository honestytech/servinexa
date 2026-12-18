import { isIP } from "node:net";

export function paymentCallbackSource(source: string): string {
  if (isIP(source) === 4) return source;
  if (isIP(source) !== 6) return "unknown";
  let host: string;
  try {
    host = new URL(`http://[${source}]/`).hostname.slice(1, -1);
  } catch {
    return "unknown";
  }
  const [left = "", right = ""] = host.split("::");
  const start = left.split(":").filter(Boolean);
  const end = right.split(":").filter(Boolean);
  const groups = [
    ...start,
    ...Array<string>(8 - start.length - end.length).fill("0"),
    ...end,
  ].map((part) => Number.parseInt(part, 16));
  if (groups.slice(0, 5).every((part) => part === 0) && groups[5] === 65535)
    return [
      groups[6]! >> 8,
      groups[6]! & 255,
      groups[7]! >> 8,
      groups[7]! & 255,
    ].join(".");
  return (
    groups
      .slice(0, 4)
      .map((part) => part.toString(16))
      .join(":") + "::/64"
  );
}
