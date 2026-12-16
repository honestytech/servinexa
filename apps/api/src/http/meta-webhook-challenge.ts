import { createHmac, timingSafeEqual } from "node:crypto";
import { ControlRejected } from "../application/control-plane.js";

export function equalMetaToken(left: string, right: string): boolean {
  const hash = (value: string) =>
    createHmac("sha256", "servinexa.meta.verification").update(value).digest();
  return timingSafeEqual(hash(left), hash(right));
}

export function metaWebhookChallenge(
  query: unknown,
  verifyToken: string,
): string {
  const value = query as Record<string, unknown> | null;
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    value["hub.mode"] !== "subscribe" ||
    typeof value["hub.verify_token"] !== "string" ||
    value["hub.verify_token"].length > 4096 ||
    typeof value["hub.challenge"] !== "string" ||
    !/^[A-Za-z0-9_-]{1,512}$(?![\s\S])/.test(value["hub.challenge"]) ||
    !equalMetaToken(value["hub.verify_token"], verifyToken)
  )
    throw new ControlRejected(403, "META_VERIFICATION_DENIED");
  return value["hub.challenge"];
}
