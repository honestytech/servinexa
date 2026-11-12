import {
  canonicalJson,
  digest,
  requireCondition,
  type InvocationRequest,
} from "@servinexa/contracts";
import { isHybridEnvelope } from "./hybrid-settlement.js";
import type {
  HybridEnvelope,
  HybridPayload,
  HybridScope,
  HybridTrust,
} from "./hybrid.js";

export type HybridWebChatUsageReceipt = {
  kind: "servinexa.hybrid-online-conversation-receipt/1";
  usageId: string;
  periodId: string;
  metric: "conversation";
  quantity: "1";
  admittedAt: number;
  sourceDigest: string;
};

export type HybridWebChatPermission = {
  kind: "servinexa.hybrid-web-chat-permission/1";
  scope: HybridScope;
  enrollmentId: string;
  releaseId: string;
  runtimeDigest: string;
  machineKeyId: string;
  businessDigest: string;
  actionPolicyDigest: string;
  conversationId: string;
  invocationId: string;
  requestDigest: string;
  inputDigest: string;
  phoneDigest: string;
  verificationRevision: number;
  issuedAt: number;
  expiresAt: number;
};
export type HybridWebChatRequest = {
  kind: "servinexa.hybrid-web-chat-request/1";
  scope: HybridScope;
  enrollmentId: string;
  releaseId: string;
  runtimeDigest: string;
  conversationId: string;
  sessionSecret: string;
  sequence: number;
  issuedAt: number;
  expiresAt: number;
  operation:
    "open" | "confirm" | "phone" | "execute" | "status" | "recover" | "ack";
  input: unknown;
};
export function verifyHybridWebChatPermission(
  value: unknown,
  trust: HybridTrust,
  payload: HybridPayload,
  enrollmentId: string,
  releaseId: string,
  conversationId: string,
  request: InvocationRequest,
  now: number,
): asserts value is HybridEnvelope<HybridWebChatPermission> {
  requireCondition(
    isHybridEnvelope(value),
    "Signed WebChat execution permission required",
  );
  const envelope = value as HybridEnvelope<HybridWebChatPermission>,
    p = envelope.payload,
    b = payload.business;
  requireCondition(
    !!p &&
      typeof p === "object" &&
      Object.keys(p).sort().join(",") ===
        "actionPolicyDigest,businessDigest,conversationId,enrollmentId,expiresAt,inputDigest,invocationId,issuedAt,kind,machineKeyId,phoneDigest,releaseId,requestDigest,runtimeDigest,scope,verificationRevision" &&
      envelope.keyId === trust.rootKeyId &&
      trust.verify(trust.rootKeyId, canonicalJson(p), envelope.signature) &&
      p.kind === "servinexa.hybrid-web-chat-permission/1" &&
      b?.phonePolicy === "twilio-verify-per-action" &&
      canonicalJson(p.scope) === canonicalJson(trust.scope) &&
      p.enrollmentId === enrollmentId &&
      p.releaseId === releaseId &&
      p.runtimeDigest === trust.runtimeDigest &&
      p.machineKeyId === b.machineKeyId &&
      p.businessDigest === digest(b) &&
      p.actionPolicyDigest === b.actionPolicyDigest &&
      p.conversationId === conversationId &&
      p.invocationId === request.invocation_id &&
      p.requestDigest === digest(request) &&
      p.inputDigest === request.input_digest &&
      request.confirmed === true &&
      request.max_attempts === 1 &&
      typeof p.phoneDigest === "string" &&
      /^[a-f0-9]{64}$(?![\s\S])/.test(p.phoneDigest) &&
      Number.isSafeInteger(p.verificationRevision) &&
      p.verificationRevision > 0 &&
      Number.isSafeInteger(p.issuedAt) &&
      Number.isSafeInteger(p.expiresAt) &&
      p.issuedAt <= now &&
      now < p.expiresAt &&
      p.expiresAt - p.issuedAt <= 30 &&
      p.expiresAt <= b.expiresAt,
    "WebChat execution permission is stale or does not match the confirmed invocation",
  );
}
