import { createHash, randomBytes } from "node:crypto";
import type { ServiceCredentialTokens } from "../application/service-access.js";

export const serviceTokenHash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export const serviceCredentialTokens: ServiceCredentialTokens = Object.freeze({
  mint: () => "svx_service_" + randomBytes(32).toString("base64url"),
  identifier: () => randomBytes(16).toString("hex"),
  hash: serviceTokenHash,
});
