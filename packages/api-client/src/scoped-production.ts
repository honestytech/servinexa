import type {
  ControlIdentity,
  ProductionActivationRequest,
  ProductionGrantDecision,
  ProductionMarketScope,
  ProductionStandingRule,
  ProductionGlobalStandingRule,
  ProductionWorkspaceSuspension,
  ScopedProductionGrant,
  ScopedProductionGrantPage,
  ScopedProductionTarget,
} from "@servinexa/contracts";
import type { JsonApi } from "./api.js";

export interface ScopedActivationFeatures {
  scoped_production_configured?: true;
  meta_onboarding_configured?: true;
}
export type ScopedControlIdentity = ControlIdentity & ScopedActivationFeatures;
export interface ProductionMenuSelection {
  channel: "ussd" | "whatsapp";
  binding_id: string;
  publication_id: string;
  service_key?: string;
  provider_connection_id?: string;
}

const segment = (value: string) => encodeURIComponent(value);
export class ScopedProductionClient {
  constructor(private readonly api: JsonApi) {}
  private root(tenant: string, app: string) {
    return `/workspaces/${segment(tenant)}/apps/${segment(app)}/production-grants`;
  }
  get(target: ScopedProductionTarget) {
    return this.api.request<{
      grant: ScopedProductionGrant | null;
      admission: "absent" | "allowed" | "denied";
    }>(
      `${this.root(target.tenant_id, target.application_id)}/bindings/${segment(target.binding_id)}/publications/${segment(target.publication_id)}`,
    );
  }
  menuSelections(tenant: string, app: string) {
    return this.api.request<{items: ProductionMenuSelection[]}>(
      this.root(tenant, app) + "/menu-selections",
    );
  }
  list(
    tenant: string,
    app: string,
    cursor?: ScopedProductionGrantPage["next_cursor"],
  ) {
    const query = new URLSearchParams({ limit: "20" });
    if (cursor) {
      query.set("after_binding", cursor.binding_id);
      query.set("after_publication", cursor.publication_id);
    }
    return this.api.request<ScopedProductionGrantPage>(
      this.root(tenant, app) + "?" + query,
    );
  }
  change(
    target: ScopedProductionTarget,
    operation: "request" | "approve" | "revoke",
    request: ProductionActivationRequest,
  ) {
    return this.api.request<ProductionGrantDecision>(
      `${this.root(target.tenant_id, target.application_id)}/bindings/${segment(target.binding_id)}/publications/${segment(target.publication_id)}/${operation}`,
      request,
    );
  }
  private rulePath(tenant: string) {
    return `/operator/workspaces/${segment(tenant)}/production-standing-rule`;
  }
  rule(tenant: string, market: ProductionMarketScope) {
    return this.api.request<{ rule: ProductionStandingRule | null }>(
      this.rulePath(tenant) +
        "?" +
        new URLSearchParams({ ...market }).toString(),
    );
  }
  setRule(
    tenant: string,
    input: {
      market: ProductionMarketScope;
      expected_revision: number;
      state: ProductionStandingRule["state"];
      expires_at: number;
      max_grant_seconds: number;
      reason: string;
    },
  ) {
    return this.api.request<ProductionStandingRule>(
      this.rulePath(tenant),
      input,
      "PUT",
    );
  }
  globalRule(profile: string, market: ProductionMarketScope) {
    return this.api.request<{ rule: ProductionGlobalStandingRule | null }>(
      "/operator/production-standing-rule?" +
        new URLSearchParams({ market_profile_id: profile, ...market }),
    );
  }
  setGlobalRule(input: {
    market_profile_id: string;
    market: ProductionMarketScope;
    expected_revision: number;
    state: "approved" | "revoked";
    expires_at: number;
    max_grant_seconds: number;
    reason: string;
  }) {
    return this.api.request<ProductionGlobalStandingRule>(
      "/operator/production-standing-rule",
      input,
      "PUT",
    );
  }
  suspension(tenant: string) {
    return this.api.request<{
      suspension: ProductionWorkspaceSuspension | null;
    }>(`/workspaces/${segment(tenant)}/production-suspension`);
  }
  setSuspension(
    tenant: string,
    input: {
      expected_revision: number;
      state: "active" | "suspended";
      reason: string;
    },
  ) {
    return this.api.request<ProductionWorkspaceSuspension>(
      `/operator/workspaces/${segment(tenant)}/production-suspension`,
      input,
      "PUT",
    );
  }
}

export interface MetaSignupView {
  id: string;
  status:
    | "pending"
    | "recovery_required"
    | "ready_to_commit"
    | "connected"
    | "cancelled"
    | "expired";
  expiresAt: number;
  assets?: {
    metaAppId: string;
    wabaId: string;
    phoneNumberId: string;
    expiresAt: number;
  };
}
export interface MetaSignupLaunch extends MetaSignupView {
  state: string;
  appId: string;
  configurationId: string;
  graphVersion: string;
  embeddedSignupVersion: "v4";
}
export class MetaOnboardingClient {
  private readonly root: string;
  constructor(
    private readonly api: JsonApi,
    tenant: string,
    app: string,
  ) {
    this.root = `/tenants/${segment(tenant)}/applications/${segment(app)}/meta-onboarding`;
  }
  start() {
    return this.api.request<MetaSignupLaunch>(this.root, {
      idempotencyKey: crypto.randomUUID().replaceAll("-", ""),
      confirmProviderCalls: true,
    });
  }
  status(id: string) {
    return this.api.request<MetaSignupView>(`${this.root}/${segment(id)}`);
  }
  complete(id: string, state: string, code: string) {
    return this.api.request<MetaSignupView>(
      `${this.root}/${segment(id)}/complete`,
      { state, code, confirmProviderCalls: true },
    );
  }
  cancel(id: string) {
    return this.api.request<MetaSignupView>(
      `${this.root}/${segment(id)}/cancel`,
      {},
    );
  }
}
