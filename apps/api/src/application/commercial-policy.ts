import {
  canonicalJson,
  type CommercialEligibilityApproval,
  type CommercialMarketScope,
  type CommercialProfile,
  type InvoiceBasis,
  type InvoiceIdentity,
  type InvoicePolicyApproval,
  type CommercialPlan,
} from "@servinexa/contracts";
import { ControlRejected } from "./control-policy.js";

interface ApprovalWindow {
  status: "unapproved" | "approved";
  approval_ref: string;
  approved_at: number;
  expires_at: number;
}
function approved(value: ApprovalWindow, now: number): boolean {
  return value.status === "approved" && reference(value.approval_ref) &&
    Number.isFinite(now) && now >= 0 &&
    Number.isFinite(value.approved_at) && value.approved_at >= 0 &&
    Number.isFinite(value.expires_at) && value.expires_at <= 253402300799 &&
    value.approved_at <= now && now < value.expires_at;
}
function reference(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 2000;
}

export interface InvoicePolicy {
  assertApproved(tenant: string, basis: InvoiceBasis, plan: CommercialPlan, now: number): InvoicePolicyApproval;
}
export interface ApprovedInvoicePolicy extends ApprovalWindow {
  version: string;
  sellers: InvoiceIdentity[];
  buyer_jurisdictions: string[];
  currencies: { currency: string; minor_unit_exponent: number }[];
  fx_sources: string[];
  assessments: (ApprovalWindow & {
    tenant_id: string;
    // Exact approved identities, payer, period, FX and tax; not just a rate or a claimed decision ID.
    basis: InvoiceBasis;
  })[];
}

export class ConfiguredInvoicePolicy implements InvoicePolicy {
  readonly #configuration: ApprovedInvoicePolicy;
  constructor(configuration: ApprovedInvoicePolicy) {
    this.#configuration = structuredClone(configuration);
  }
  assertApproved(tenant: string, basis: InvoiceBasis, plan: CommercialPlan, now: number): InvoicePolicyApproval {
    const policy = this.#configuration;
    const currency = (code: string, exponent: number) => policy.currencies.some(
      (entry) => entry.currency === code && entry.minor_unit_exponent === exponent,
    );
    if (!approved(policy, now) || !reference(policy.version) ||
      !policy.sellers.some((seller) => canonicalJson(seller) === canonicalJson(basis.seller)) ||
      !policy.buyer_jurisdictions.includes(basis.buyer.jurisdiction) ||
      !currency(plan.currency, plan.minor_unit_exponent) ||
      !currency(basis.currency, basis.minor_unit_exponent) ||
      !policy.fx_sources.includes(basis.fx.source_ref))
      throw new ControlRejected(409, "BILLING_POLICY_NOT_APPROVED");
    const assessments = policy.assessments.filter((entry) =>
      entry.tenant_id === tenant && approved(entry, now) &&
      canonicalJson(entry.basis) === canonicalJson(basis),
    );
    if (assessments.length !== 1)
      throw new ControlRejected(409, "BILLING_TAX_ASSESSMENT_NOT_APPROVED");
    const assessment = assessments[0]!;
    return {
      policy_version: policy.version,
      assessment_ref: assessment.approval_ref,
      approved_at: Math.max(policy.approved_at, assessment.approved_at),
      expires_at: Math.min(policy.expires_at, assessment.expires_at),
    };
  }
}

export interface CommercialPolicy {
  assertApproved(tenant: string, profile: CommercialProfile, now: number): CommercialEligibilityApproval;
}
export interface CommercialQualification extends ApprovalWindow {
  tenant_id: string;
  // Qualification is bound to the exact immutable offer profile, not a mutable workspace name.
  profile: CommercialProfile;
  scope: CommercialMarketScope[];
  consent_ref: string;
  opt_out_ref: string;
  residency_ref: string;
  retention_ref: string;
  provider_asset_ownership: "customer" | "approved_platform" | "not_applicable";
  provider_asset_ref: string;
  export_ref: string;
  offboarding_ref: string;
}
export interface ApprovedCommercialPolicy extends ApprovalWindow {
  version: string;
  // Explicit "none" for a provider-free channel; no wildcard matches.
  markets: (CommercialMarketScope & ApprovalWindow)[];
  qualifications: CommercialQualification[];
}
export interface ApprovedCommercialMarketWindow {
  approved_at: number;
  expires_at: number;
  approval_identity: {
    policy: Pick<ApprovedCommercialPolicy, "version" | "approval_ref" | "approved_at" | "expires_at">;
    market: CommercialMarketScope & Pick<ApprovalWindow, "approval_ref" | "approved_at" | "expires_at">;
  };
}
export function approvedCommercialMarketWindow(
  policy: ApprovedCommercialPolicy,
  scope: CommercialMarketScope,
  now: number,
): ApprovedCommercialMarketWindow {
  if (!approved(policy, now) || !reference(policy.version))
    throw new ControlRejected(409, "COMMERCIAL_POLICY_NOT_APPROVED");
  const markets = policy.markets.filter((market) =>
    approved(market, now) && market.country === scope.country &&
    market.sector === scope.sector && market.channel === scope.channel &&
    market.provider === scope.provider && market.processing_region === scope.processing_region &&
    market.runtime_placement === scope.runtime_placement,
  );
  if (markets.length !== 1)
    throw new ControlRejected(409, "COMMERCIAL_MARKET_NOT_SUPPORTED");
  return {
    approved_at: Math.max(policy.approved_at, markets[0]!.approved_at),
    expires_at: Math.min(policy.expires_at, markets[0]!.expires_at),
    approval_identity: {
      policy: {
        version: policy.version, approval_ref: policy.approval_ref,
        approved_at: policy.approved_at, expires_at: policy.expires_at,
      },
      market: {
        ...structuredClone(scope), approval_ref: markets[0]!.approval_ref,
        approved_at: markets[0]!.approved_at, expires_at: markets[0]!.expires_at,
      },
    },
  };
}
export class ConfiguredCommercialPolicy implements CommercialPolicy {
  readonly #configuration: ApprovedCommercialPolicy;
  constructor(configuration: ApprovedCommercialPolicy) {
    this.#configuration = structuredClone(configuration);
  }
  assertApproved(tenant: string, profile: CommercialProfile, now: number): CommercialEligibilityApproval {
    const policy = this.#configuration;
    if (!approved(policy, now) || !reference(policy.version))
      throw new ControlRejected(409, "COMMERCIAL_POLICY_NOT_APPROVED");
    const qualifications = policy.qualifications.filter((entry) =>
      entry.tenant_id === tenant && approved(entry, now) &&
      canonicalJson(entry.profile) === canonicalJson(profile),
    );
    if (qualifications.length !== 1)
      throw new ControlRejected(409, "COMMERCIAL_QUALIFICATION_REQUIRED");
    const qualification = qualifications[0]!;
    if (![qualification.consent_ref, qualification.opt_out_ref, qualification.residency_ref,
      qualification.retention_ref, qualification.provider_asset_ref,
      qualification.export_ref, qualification.offboarding_ref].every(reference) ||
      !["customer", "approved_platform", "not_applicable"].includes(qualification.provider_asset_ownership) ||
      !qualification.scope.length || qualification.scope.length > 100)
      throw new ControlRejected(409, "COMMERCIAL_REQUIREMENTS_UNAPPROVED");
    const expiries = [policy.expires_at, qualification.expires_at];
    const approvals = [policy.approved_at, qualification.approved_at];
    for (const scope of qualification.scope) {
      if (!/^[A-Z]{2}$/.test(scope.country) ||
        ![scope.sector, scope.channel, scope.provider, scope.processing_region].every(reference) ||
        scope.runtime_placement !== profile.runtime_placement ||
        (scope.provider !== "none" && qualification.provider_asset_ownership === "not_applicable"))
        throw new ControlRejected(409, "COMMERCIAL_MARKET_NOT_SUPPORTED");
      const market = approvedCommercialMarketWindow(policy, scope, now);
      expiries.push(market.expires_at);
      approvals.push(market.approved_at);
    }
    return {
      policy_version: policy.version,
      qualification_ref: qualification.approval_ref,
      approved_at: Math.max(...approvals),
      expires_at: Math.min(...expiries),
      scope: structuredClone(qualification.scope),
      requirements: {
        consent_ref: qualification.consent_ref,
        opt_out_ref: qualification.opt_out_ref,
        residency_ref: qualification.residency_ref,
        retention_ref: qualification.retention_ref,
        provider_asset_ownership: qualification.provider_asset_ownership,
        provider_asset_ref: qualification.provider_asset_ref,
        export_ref: qualification.export_ref,
        offboarding_ref: qualification.offboarding_ref,
      },
    };
  }
}
