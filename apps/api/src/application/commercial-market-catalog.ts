import {
  canonicalJson,
  type CommercialMarketScope,
  type InvoiceBasis,
  type InvoiceIdentity,
  type ProductionMarketProfile,
} from "@servinexa/contracts";
import {
  ConfiguredCommercialPolicy, ConfiguredInvoicePolicy,
  approvedCommercialMarketWindow,
  type ApprovedCommercialMarketWindow, type ApprovedCommercialPolicy, type ApprovedInvoicePolicy,
  type CommercialPolicy, type InvoicePolicy,
} from "./commercial-policy.js";
import { ControlRejected } from "./control-policy.js";

export interface CommercialMarketContext {
  tenant_id: string;
  // null explicitly denotes workspace scope, never all applications.
  application_id: string | null;
  environment: "sandbox" | "production";
}
export interface CommercialMarketDefaults {
  // The invoice-default group may be explicitly null while invoicing is disabled.
  seller: InvoiceIdentity | null;
  buyer_jurisdiction: string;
  currency: string;
  minor_unit_exponent: number;
  fx: InvoiceBasis["fx"] | null;
  tax: InvoiceBasis["tax"] | null;
  payment_terms: string;
  eligibility: CommercialMarketScope[];
  // Resolved and enforced by the operations retention boundary, not by billing.
  retention_profile_ref: string;
}
export interface CommercialMarketProfile {
  id: string;
  status: "unapproved" | "approved";
  approval_ref: string;
  approved_at: number;
  expires_at: number;
  defaults: CommercialMarketDefaults;
  invoice: ApprovedInvoicePolicy | null;
  commercial: ApprovedCommercialPolicy | null;
}
export interface CommercialMarketCatalogDocument {
  schema_version: 2;
  profiles: CommercialMarketProfile[];
  assignments: (CommercialMarketContext & { profile_id: string })[];
}
export interface SelectedCommercialMarket {
  profile_id: string;
  approval_ref: string;
  approved_at: number;
  expires_at: number;
  context: CommercialMarketContext;
  defaults: CommercialMarketDefaults;
  invoicePolicy?: InvoicePolicy;
  commercialPolicy?: CommercialPolicy;
}
export interface ApprovedCommercialMarket extends SelectedCommercialMarket {
  approval_identity: ApprovedCommercialMarketWindow["approval_identity"] & {
    profile: Pick<CommercialMarketProfile, "id" | "approval_ref" | "approved_at" | "expires_at">;
  };
}
export interface CommercialMarketPolicyCatalog {
  select(context: CommercialMarketContext, now: number): SelectedCommercialMarket;
  assertEligible(
    context: CommercialMarketContext, expectedProfileId: string,
    scope: CommercialMarketScope, now: number,
  ): ApprovedCommercialMarket;
  workspacePolicies(): { invoicePolicy: InvoicePolicy; commercialPolicy: CommercialPolicy };
  profiles?(now: number): ProductionMarketProfile[];
  forAssignment?(
    context: CommercialMarketContext,
    profileId: string,
  ): CommercialMarketPolicyCatalog;
}
const equal = (left: unknown, right: unknown) => canonicalJson(left) === canonicalJson(right);
const denied = (code: string): never => { throw new ControlRejected(409, code); };

export class CommercialMarketCatalog implements CommercialMarketPolicyCatalog {
  readonly #document: CommercialMarketCatalogDocument;
  constructor(document: CommercialMarketCatalogDocument) {
    this.#document = structuredClone(document);
  }
  profiles(now: number): ProductionMarketProfile[] {
    return this.#document.profiles.flatMap((profile) => {
      if (profile.status !== "approved" || !profile.approval_ref.trim() ||
        now < profile.approved_at || now >= profile.expires_at || !profile.commercial) return [];
      const scopes = profile.defaults.eligibility.filter((scope) => {
        try { approvedCommercialMarketWindow(profile.commercial!, scope, now); return true; }
        catch (error) { if (error instanceof ControlRejected) return false; throw error; }
      });
      return scopes.length ? [{
        id: profile.id, approval_ref: profile.approval_ref,
        approved_at: profile.approved_at, expires_at: profile.expires_at,
        scopes: structuredClone(scopes),
      }] : [];
    });
  }
  forAssignment(
    context: CommercialMarketContext,
    profileId: string,
  ): CommercialMarketPolicyCatalog {
    if (!this.#document.profiles.some((profile) => profile.id === profileId))
      return denied("COMMERCIAL_MARKET_PROFILE_REQUIRED");
    return new CommercialMarketCatalog({
      ...this.#document,
      assignments: [{ ...structuredClone(context), profile_id: profileId }],
    });
  }
  select(context: CommercialMarketContext, now: number): SelectedCommercialMarket {
    context = structuredClone(context);
    const assignments = this.#document.assignments.filter((entry) =>
      entry.tenant_id === context.tenant_id && entry.application_id === context.application_id &&
      entry.environment === context.environment,
    );
    if (assignments.length !== 1) denied("COMMERCIAL_MARKET_ASSIGNMENT_REQUIRED");
    const profiles = this.#document.profiles.filter((entry) => entry.id === assignments[0]!.profile_id);
    if (profiles.length !== 1) denied("COMMERCIAL_MARKET_PROFILE_REQUIRED");
    const profile = profiles[0]!;
    if (profile.status !== "approved" || !profile.approval_ref.trim() ||
      !Number.isFinite(now) || now < profile.approved_at || now >= profile.expires_at)
      denied("COMMERCIAL_MARKET_PROFILE_NOT_APPROVED");
    const defaults = profile.defaults;
    const assertCurrent = (tenant: string, at: number) => {
      if (tenant !== context.tenant_id) denied("COMMERCIAL_MARKET_SCOPE_MISMATCH");
      if (!Number.isFinite(at) || at < profile.approved_at || at >= profile.expires_at)
        denied("COMMERCIAL_MARKET_PROFILE_NOT_APPROVED");
    };
    const invoice = profile.invoice ? new ConfiguredInvoicePolicy(profile.invoice) : undefined;
    const commercial = profile.commercial ? new ConfiguredCommercialPolicy(profile.commercial) : undefined;
    return {
      profile_id: profile.id,
      approval_ref: profile.approval_ref,
      approved_at: profile.approved_at,
      expires_at: profile.expires_at,
      context: structuredClone(context),
      defaults: structuredClone(defaults),
      ...(invoice ? { invoicePolicy: {
        assertApproved: (tenant, basis, plan, at) => {
          assertCurrent(tenant, at);
          if (!defaults.seller || !defaults.fx || !defaults.tax)
            return denied("BILLING_POLICY_UNCONFIGURED");
          if (!equal(basis.seller, defaults.seller) || basis.buyer.jurisdiction !== defaults.buyer_jurisdiction ||
            basis.currency !== defaults.currency || basis.minor_unit_exponent !== defaults.minor_unit_exponent ||
            !equal(basis.fx, defaults.fx) || !equal(basis.tax, defaults.tax) ||
            basis.payment_terms !== defaults.payment_terms)
            denied("BILLING_MARKET_PROFILE_MISMATCH");
          const approval = invoice.assertApproved(tenant, basis, plan, at);
          return {
            ...approval,
            policy_version: canonicalJson([profile.id, approval.policy_version]),
            approved_at: Math.max(profile.approved_at, approval.approved_at),
            expires_at: Math.min(profile.expires_at, approval.expires_at),
          };
        },
      } satisfies InvoicePolicy } : {}),
      ...(commercial ? { commercialPolicy: {
        assertApproved: (tenant, terms, at) => {
          assertCurrent(tenant, at);
          if (terms.currency !== defaults.currency || terms.minor_unit_exponent !== defaults.minor_unit_exponent ||
            terms.jurisdiction !== defaults.buyer_jurisdiction ||
            (defaults.tax !== null && terms.tax_treatment !== defaults.tax.treatment) ||
            terms.payment_terms !== defaults.payment_terms)
            denied("COMMERCIAL_MARKET_PROFILE_MISMATCH");
          const approval = commercial.assertApproved(tenant, terms, at);
          if (!equal(approval.scope, defaults.eligibility) ||
            approval.requirements.retention_ref !== defaults.retention_profile_ref)
            denied("COMMERCIAL_MARKET_PROFILE_MISMATCH");
          return {
            ...approval,
            policy_version: canonicalJson([profile.id, approval.policy_version]),
            approved_at: Math.max(profile.approved_at, approval.approved_at),
            expires_at: Math.min(profile.expires_at, approval.expires_at),
          };
        },
      } satisfies CommercialPolicy } : {}),
    };
  }
  assertEligible(
    context: CommercialMarketContext,
    expectedProfileId: string,
    scope: CommercialMarketScope,
    now: number,
  ): ApprovedCommercialMarket {
    const selected = this.select(context, now);
    if (selected.profile_id !== expectedProfileId ||
      selected.defaults.eligibility.filter((entry) => equal(entry, scope)).length !== 1)
      return denied("COMMERCIAL_MARKET_PROFILE_MISMATCH");
    const policy = this.#document.profiles.find((entry) => entry.id === selected.profile_id)!.commercial;
    if (!policy) return denied("COMMERCIAL_POLICY_UNCONFIGURED");
    const window = approvedCommercialMarketWindow(policy, scope, now);
    return {
      ...selected,
      approved_at: Math.max(selected.approved_at, window.approved_at),
      expires_at: Math.min(selected.expires_at, window.expires_at),
      approval_identity: {
        ...window.approval_identity,
        profile: {
          id: selected.profile_id, approval_ref: selected.approval_ref,
          approved_at: selected.approved_at, expires_at: selected.expires_at,
        },
      },
    };
  }
  // Workspace commercial APIs carry no application authority. Never select an app assignment here.
  workspacePolicies(): { invoicePolicy: InvoicePolicy; commercialPolicy: CommercialPolicy } {
    const select = (tenant: string, now: number) => this.select({
      tenant_id: tenant, application_id: null, environment: "production",
    }, now);
    return {
      invoicePolicy: { assertApproved: (tenant, basis, plan, now) => {
        const policy = select(tenant, now).invoicePolicy;
        if (!policy) return denied("BILLING_POLICY_UNCONFIGURED");
        return policy.assertApproved(tenant, basis, plan, now);
      } },
      commercialPolicy: { assertApproved: (tenant, profile, now) => {
        const policy = select(tenant, now).commercialPolicy;
        if (!policy) return denied("COMMERCIAL_POLICY_UNCONFIGURED");
        return policy.assertApproved(tenant, profile, now);
      } },
    };
  }
}
