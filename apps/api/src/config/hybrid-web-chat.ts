import { canonicalJson, parseJson } from "@servinexa/contracts";
import type { HybridScope } from "@servinexa/runtime";
import {
  validateHybridGatewayPolicy,
  type HybridGatewayPolicy,
} from "@servinexa/runtime";
import type { CapabilityGrant } from "../application/authorization.js";
import {
  exactHybridUsageObject as exact,
  hybridUsageIdentifier as identifier,
} from "../application/hybrid-usage.js";
import { validateHybridScope } from "../application/hybrid-delivery.js";
import { protectedHybridUsageFile } from "./hybrid-usage.js";
import {
  ApprovedCustomerNetwork,
  type CustomerNetworkConfiguration,
} from "../infrastructure/http-egress.js";

export type HybridWebChatPolicy = {
  gateway?: HybridGatewayPolicy;
  network?: CustomerNetworkConfiguration;
  brokerOrigin: string;
  registrationDigest: string;
  grants: CapabilityGrant[];
  phone: { revision: number; account_sid: string; service_sid: string };
  commercial: {
    entitlementDigest: string;
    periodId: string;
    planId: string;
    planDigest: string;
  };
  usage: {
    kind: "servinexa.hybrid-online-conversation-usage/1";
    approvalRef: string;
    approvedBy: string;
    approvedAt: number;
    expiresAt: number;
  };
};
export type HybridWebChatPin = {
  scope: HybridScope;
  bindingId: string;
  enrollmentId: string;
  releaseId: string;
  runtimeDigest: string;
  machineKeyId: string;
  businessApprovalRef: string;
  approvedAt: number;
  expiresAt: number;
  policy: HybridWebChatPolicy;
};
export type HybridWebChatConfiguration = {
  deployment: string;
  pins: HybridWebChatPin[];
};
export function parseHybridWebChatConfiguration(
  source: string,
  deployment: string,
): HybridWebChatConfiguration {
  const invalid = (): never => {
    throw new Error("Protected approved hybrid WebChat action policy required");
  };
  if (Buffer.byteLength(source) > 65536) invalid();
  const root: unknown = parseJson(source);
  exact(root, "schemaVersion,deployment,pins");
  if (
    root.schemaVersion !== 1 ||
    root.deployment !== deployment ||
    !Array.isArray(root.pins) ||
    !root.pins.length ||
    root.pins.length > 16
  )
    invalid();
  const seen = new Set<string>();
  const pins = (root.pins as unknown[]).map((raw) => {
    exact(
      raw,
      "scope,bindingId,enrollmentId,releaseId,runtimeDigest,machineKeyId,businessApprovalRef,approvedAt,expiresAt,policy",
    );
    validateHybridScope(raw.scope);
    if (
      ![
        raw.bindingId,
        raw.enrollmentId,
        raw.releaseId,
        raw.businessApprovalRef,
      ].every(identifier) ||
      ![raw.runtimeDigest, raw.machineKeyId].every(
        (v) => typeof v === "string" && /^[a-f0-9]{64}$(?![\s\S])/.test(v),
      ) ||
      typeof raw.approvedAt !== "number" ||
      !Number.isSafeInteger(raw.approvedAt) ||
      raw.approvedAt < 0 ||
      typeof raw.expiresAt !== "number" ||
      !Number.isSafeInteger(raw.expiresAt) ||
      raw.expiresAt <= raw.approvedAt ||
      raw.expiresAt - raw.approvedAt > 30 * 86400
    )
      invalid();
    const key = canonicalJson(raw.scope);
    if (seen.has(key)) invalid();
    seen.add(key);
    exact(
      raw.policy,
      "brokerOrigin,registrationDigest,grants,phone,commercial,usage" +
        (raw.policy && typeof raw.policy === "object" && "network" in raw.policy
          ? ",network"
          : "") +
        (raw.policy && typeof raw.policy === "object" && "gateway" in raw.policy
          ? ",gateway"
          : ""),
    );
    if (typeof raw.policy.brokerOrigin !== "string") invalid();
    const origin = new URL(String(raw.policy.brokerOrigin));
    if (
      origin.protocol !== "https:" ||
      origin.origin !== raw.policy.brokerOrigin ||
      origin.username ||
      origin.password
    )
      invalid();
    if (
      typeof raw.policy.registrationDigest !== "string" ||
      !/^[a-f0-9]{64}$(?![\s\S])/.test(raw.policy.registrationDigest)
    )
      invalid();
    if (raw.policy.network !== undefined) {
      const network = raw.policy.network;
      if (!network || typeof network !== "object" || Array.isArray(network))
        invalid();
      const { certificateDigest, ...configuration } = network as Record<
        string,
        unknown
      >;
      if (
        certificateDigest !== undefined &&
        (typeof certificateDigest !== "string" ||
          !/^[a-f0-9]{64}$/.test(certificateDigest))
      )
        invalid();
      new ApprovedCustomerNetwork(
        configuration as unknown as CustomerNetworkConfiguration,
        undefined,
        () => Number(configuration.approvedAt),
      );
      if (
        Number(configuration.approvedAt) < Number(raw.approvedAt) ||
        Number(configuration.expiresAt) > Number(raw.expiresAt)
      )
        invalid();
    }
    if (raw.policy.gateway !== undefined) {
      const gateway = validateHybridGatewayPolicy(raw.policy.gateway);
      if (
        gateway.approvedAt < Number(raw.approvedAt) ||
        gateway.expiresAt > Number(raw.expiresAt)
      )
        invalid();
    }
    for (const list of [raw.policy.grants])
      if (!Array.isArray(list) || list.length > 16) invalid();
    exact(raw.policy.phone, "revision,account_sid,service_sid");
    if (
      !Number.isSafeInteger(raw.policy.phone.revision) ||
      Number(raw.policy.phone.revision) < 1 ||
      typeof raw.policy.phone.account_sid !== "string" ||
      !/^AC[a-fA-F0-9]{32}$(?![\s\S])/.test(raw.policy.phone.account_sid) ||
      typeof raw.policy.phone.service_sid !== "string" ||
      !/^VA[a-fA-F0-9]{32}$(?![\s\S])/.test(raw.policy.phone.service_sid)
    )
      invalid();
    exact(
      raw.policy.commercial,
      "entitlementDigest,periodId,planId,planDigest",
    );
    if (
      ![raw.policy.commercial.periodId, raw.policy.commercial.planId].every(
        identifier,
      ) ||
      ![
        raw.policy.commercial.planDigest,
        raw.policy.commercial.entitlementDigest,
      ].every(
        (v) => typeof v === "string" && /^[a-f0-9]{64}$(?![\s\S])/.test(v),
      )
    )
      invalid();
    exact(raw.policy.usage, "kind,approvalRef,approvedBy,approvedAt,expiresAt");
    if (
      raw.policy.usage.kind !==
        "servinexa.hybrid-online-conversation-usage/1" ||
      ![raw.policy.usage.approvalRef, raw.policy.usage.approvedBy].every(
        identifier,
      ) ||
      !Number.isSafeInteger(raw.policy.usage.approvedAt) ||
      !Number.isSafeInteger(raw.policy.usage.expiresAt) ||
      Number(raw.policy.usage.approvedAt) < Number(raw.approvedAt) ||
      Number(raw.policy.usage.expiresAt) > Number(raw.expiresAt) ||
      Number(raw.policy.usage.expiresAt) <= Number(raw.policy.usage.approvedAt)
    )
      invalid();
    for (const grant of raw.policy.grants as Record<string, unknown>[]) {
      if (
        !grant ||
        typeof grant !== "object" ||
        Array.isArray(grant) ||
        Object.keys(grant).some(
          (k) =>
            ![
              "capability_id",
              "version",
              "permission",
              "risks",
              "resource_field",
              "resource_ids",
            ].includes(k),
        ) ||
        ![grant.capability_id, grant.version, grant.permission].every(
          identifier,
        ) ||
        !Array.isArray(grant.risks) ||
        !grant.risks.length ||
        grant.risks.some(
          (risk) => !["R0", "R1", "R2", "R3"].includes(String(risk)),
        ) ||
        (grant.resource_field !== undefined &&
          !identifier(grant.resource_field)) ||
        (grant.resource_ids !== undefined &&
          (!Array.isArray(grant.resource_ids) ||
            grant.resource_ids.length > 128 ||
            !grant.resource_ids.every(identifier)))
      )
        invalid();
    }
    return structuredClone(raw) as unknown as HybridWebChatPin;
  });
  return { deployment, pins };
}
export function hybridWebChatConfiguration(
  env: NodeJS.ProcessEnv,
): HybridWebChatConfiguration | undefined {
  if ((env.SERVINEXA_HYBRID_WEB_CHAT ?? "disabled") === "disabled")
    return undefined;
  if (
    env.SERVINEXA_HYBRID_WEB_CHAT !== "twilio-verify-broker" ||
    !env.DEPLOY_ID ||
    env.SERVINEXA_HYBRID_WEB_CHAT_APPROVED !== env.DEPLOY_ID ||
    !env.SERVINEXA_HYBRID_WEB_CHAT_CONFIG_FILE
  )
    throw new Error(
      "Explicit deployment-approved hybrid WebChat broker required",
    );
  return parseHybridWebChatConfiguration(
    protectedHybridUsageFile(
      env.SERVINEXA_HYBRID_WEB_CHAT_CONFIG_FILE,
      65536,
    ).toString("utf8"),
    env.DEPLOY_ID,
  );
}
