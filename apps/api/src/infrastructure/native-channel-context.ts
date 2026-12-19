import { createHmac } from "node:crypto";
import { ExecutionRejected } from "../application/authorization.js";
import type { VerifiedChannelIdentity } from "../application/channel-execution.js";
import type { HttpExecutorOptions } from "./http-capabilities.js";

export function nativeChannelContext(
  source: {
    channel: "ussd" | "whatsapp";
    tenant_id: string;
    application_id: string;
    binding_id: string;
    expires_at: number;
    key: Uint8Array;
  },
  identity?: Readonly<VerifiedChannelIdentity>,
): NonNullable<HttpExecutorOptions["verifiedContext"]> {
  const verified = identity ? Object.freeze({ ...identity }) : undefined;
  return async (_request, tenant, conversation) => {
    if (
      tenant !== source.tenant_id ||
      (verified &&
        (conversation !==
          `native.${source.channel}.${verified.conversation_id}` ||
          typeof verified.phone !== "string" ||
          !/^\+[1-9][0-9]{1,14}$(?![\s\S])/.test(verified.phone)))
    )
      throw new ExecutionRejected("VERIFIED_CHANNEL_IDENTITY_REQUIRED");
    return {
      subject: createHmac("sha256", source.key)
        .update(
          JSON.stringify([
            "native.channel.context.v1",
            tenant,
            source.application_id,
            source.binding_id,
            conversation,
          ]),
        )
        .digest("base64url"),
      expires_at: source.expires_at,
      ...(verified ? { verified_phone: verified.phone } : {}),
    };
  };
}
