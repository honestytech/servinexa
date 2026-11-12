import {
  canonicalJson,
  digest,
  parseJson,
  type CommercialMarketScope,
} from "@servinexa/contracts";
import {
  hybridPayloadFromDocument,
  hybridHttpPayloadFromDocument,
  type HybridBusinessApproval,
} from "@servinexa/runtime";
import type { HybridEnrollmentRecord } from "./hybrid-delivery.js";
import type { ChannelPublication } from "./channels.js";
import type { ProductionRecord } from "./production.js";
import type { CommercialMarketPolicyCatalog } from "./commercial-market-catalog.js";
import { ControlRejected } from "./control-policy.js";

export type HybridBusinessPin = {
  scope: HybridBusinessApproval["scope"];
  bindingId: string;
  versionId: string;
  fingerprint: string;
  definitionDigest: string;
  capabilitiesDigest: string;
  enrollmentId: string;
  releaseId: string;
  runtimeDigest: string;
  machineKeyId: string;
  approvalRef: string;
  approvedAt: number;
  expiresAt: number;
  marketProfileId: string;
  eligibility: CommercialMarketScope;
  actionPolicyDigest?: string;
};
export interface HybridBusinessPolicy {
  approve(
    enrollment: HybridEnrollmentRecord,
    publication: ChannelPublication,
    production: ProductionRecord,
    approvalRef: string,
  ): HybridBusinessApproval;
}

export class ConfiguredHybridBusinessPolicy implements HybridBusinessPolicy {
  readonly #pins: HybridBusinessPin[];
  constructor(
    pins: readonly HybridBusinessPin[],
    private readonly markets: CommercialMarketPolicyCatalog,
    private readonly clock: () => number,
  ) {
    this.#pins = structuredClone([...pins]);
  }
  approve(
    enrollment: HybridEnrollmentRecord,
    publication: ChannelPublication,
    production: ProductionRecord,
    approvalRef: string,
  ): HybridBusinessApproval {
    const now = Math.floor(this.clock());
    const pin = this.#pins.find((entry) => entry.approvalRef === approvalRef);
    const http = publication.binding.runtime_placement === "hybrid" && pin?.actionPolicyDigest !== undefined;
    if (publication.binding.channel !== "web_chat" ||
      (!http && canonicalJson(parseJson(publication.version.capabilities)) !== "[]"))
      throw new ControlRejected(403, "HYBRID_BUSINESS_ACTIONS_UNSUPPORTED");
    const payload = http ? hybridHttpPayloadFromDocument(publication.version) : hybridPayloadFromDocument(publication.version);
    if (
      !pin ||
      !Number.isSafeInteger(now) ||
      now < pin.approvedAt ||
      now >= pin.expiresAt ||
      canonicalJson(pin.scope) !== canonicalJson(enrollment.scope) ||
      pin.scope.environment !== "production" ||
      publication.tenant_id !== pin.scope.tenantId ||
      publication.application_id !== pin.scope.applicationId ||
      pin.bindingId !== publication.binding.id ||
      pin.bindingId !== enrollment.bindingId ||
      pin.versionId !== publication.version.id ||
      pin.fingerprint !==
        digest({
          binding: publication.binding,
          version: publication.version,
        }) ||
      pin.definitionDigest !== digest(payload.experience) ||
      pin.definitionDigest !== publication.version.fingerprint ||
      pin.capabilitiesDigest !== digest(payload.capabilities) ||
      pin.enrollmentId !== enrollment.enrollment.payload.enrollmentId ||
      pin.runtimeDigest !== enrollment.enrollment.payload.runtimeDigest ||
      pin.machineKeyId !== enrollment.runtimeKeyId ||
      enrollment.revoked ||
      publication.binding.channel !== "web_chat" ||
      (!http && payload.capabilities.length !== 0) ||
      pin.eligibility.channel !== publication.binding.channel ||
      pin.eligibility.provider !== "none" ||
      pin.eligibility.runtime_placement !== "hybrid" ||
      !production.workspace_approval ||
      !production.activation
    )
      throw new ControlRejected(403, "HYBRID_BUSINESS_NOT_APPROVED");
    const market = this.markets.assertEligible(
      {
        tenant_id: pin.scope.tenantId,
        application_id: pin.scope.applicationId,
        environment: "production",
      },
      pin.marketProfileId,
      pin.eligibility,
      now,
    );
    const expiresAt = Math.floor(
      Math.min(
        pin.expiresAt,
        market.expires_at,
        production.workspace_approval.expires_at,
        production.activation.expires_at,
        enrollment.enrollment.payload.expiresAt,
      ),
    );
    if (expiresAt <= now)
      throw new ControlRejected(403, "HYBRID_BUSINESS_NOT_APPROVED");
    return {
      kind: "servinexa.business-publication/1",
      scope: pin.scope,
      bindingId: pin.bindingId,
      publicationId: pin.versionId,
      fingerprint: pin.fingerprint,
      definitionDigest: pin.definitionDigest,
      capabilitiesDigest: pin.capabilitiesDigest,
      enrollmentId: pin.enrollmentId,
      releaseId: pin.releaseId,
      runtimeDigest: pin.runtimeDigest,
      machineKeyId: pin.machineKeyId,
      approvalRef: pin.approvalRef,
      approvedAt: pin.approvedAt,
      expiresAt,
      marketProfileId: pin.marketProfileId,
      marketApprovalRef: market.approval_ref,
      marketScopeDigest: digest(pin.eligibility),
      workspaceApprovalRevision: production.workspace_approval.revision,
      activationRevision: production.activation.revision,
      authority: "managed-business-publication",
      phonePolicy: http ? "twilio-verify-per-action" : "no-end-user-authority",
      ...(http ? { actionPolicyDigest: pin.actionPolicyDigest! } : {}),
    };
  }
}
