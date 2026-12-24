import {
  ApiError,
  ControlClient,
  controlMessage,
  type DocumentApi,
} from "@servinexa/api-client";
import {
  emptyProfile,
  type BusinessProfile,
  type VerificationCase,
} from "../../web/lib/onboarding";

export type OperatorCase = Omit<VerificationCase, "documents" | "events"> & {
  documents: {
    id?: string;
    category: string;
    content_type?: string;
    expires_at: number | null;
    retention_until?: number;
  }[];
  events?: VerificationCase["events"];
};
interface Snapshot {
  events?: VerificationCase["events"];
  approval_mode?: "external";
  workspace_approval?: import("@servinexa/contracts").WorkspaceApproval | null;
  workspace_approval_current?: boolean;
  profile: Partial<BusinessProfile>;
  status: VerificationCase["status"];
  revision: number;
  production_allowed: boolean;
  documents_configured?: boolean;
  review_due_at: number | null;
  requirements: string[];
  documents: {
    id?: string;
    content_type?: string;
    category: string;
    expires_at: number | null;
    retention_until: number;
  }[];
  members: VerificationCase["members"];
}
export const operatorApiBase = () =>
  (process.env.NEXT_PUBLIC_SERVINEXA_OPERATOR_BASE_PATH ?? "") +
  "/servinexa-api";
export const unavailableOperation =
  "This operation is unavailable in the canonical operator API.";
const tenantPath = (id: string) => {
  if (!/^[A-Za-z0-9_.-]{1,64}$/.test(id) || id === "." || id === "..")
    throw new ApiError(422, "INVALID_TENANT");
  return `/tenants/${encodeURIComponent(id)}`;
};

/** Only explicit canonical equivalents are allowed; never fall through to Python. */
export class OperatorApi implements DocumentApi {
  private verified = false;
  private active = true;
  invalidate() {
    this.active = false;
  }
  constructor(
    private readonly token: string,
    private readonly base = operatorApiBase(),
  ) {}
  async signOut() {
    if (/^svx_session_[A-Za-z0-9_-]{43}$/.test(this.token))
      await new ControlClient(this.token, this.base).request("/auth/logout", {
        portal: "operator",
      });
  }

  private async canonical<T>(
    path: string,
    body?: unknown,
    method = body === undefined ? "GET" : "POST",
  ): Promise<T> {
    if (!this.active) throw new ApiError(401, "AUTH_REQUIRED");
    let response: Response;
    try {
      response = await fetch(this.base + "/control/api/platform" + path, {
        method,
        headers: {
          Authorization: `Bearer ${this.token}`,
          "Content-Type": "application/json",
        },
        cache: "no-store",
        redirect: "error",
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      throw new ApiError(0, "The canonical operator API is unavailable.");
    }
    const result = await response.json();
    if (!this.active) throw new ApiError(401, "AUTH_REQUIRED");
    if (!response.ok)
      throw new ApiError(
        response.status,
        controlMessage(result.error ?? "CONTROL_PLANE_UNAVAILABLE"),
      );
    return result as T;
  }

  private snapshot(tenant: string, source: Snapshot): OperatorCase {
    if (typeof source.production_allowed !== "boolean")
      throw new ApiError(502, "Invalid canonical production gate.");
    return {
      approval_mode: source.approval_mode,
      workspace_approval: source.workspace_approval,
      workspace_approval_current: source.workspace_approval_current === true,
      customer_id: tenant,
      profile: { ...emptyProfile, ...source.profile },
      status: source.status,
      revision: source.revision,
      production_allowed: source.production_allowed,
      documents_configured: source.documents_configured === true,
      review_due_at: source.review_due_at,
      requirements: source.requirements.map((id) => ({
        id,
        label: id,
        required: true,
      })),
      documents: source.documents,
      members: source.members,
      ...(source.events ? { events: source.events } : {}),
    };
  }

  async request<T>(
    path: string,
    body?: unknown,
    method = body === undefined ? "GET" : "POST",
  ): Promise<T> {
    if (!this.active) throw new ApiError(401, "AUTH_REQUIRED");
    if (path === "/operator/me" && method === "GET") {
      this.verified = false;
      const identity = await this.canonical<{ role: string }>("/me");
      if (identity.role !== "operator")
        throw new ApiError(403, controlMessage("OPERATOR_REQUIRED"));
      this.verified = true;
      return identity as T;
    }
    if (!this.verified)
      throw new ApiError(403, controlMessage("OPERATOR_REQUIRED"));
    if (
      /^\/operator\/production-(?:market-profiles|standing-rule)(?:\?|$)/.test(
        path,
      ) ||
      /^\/operator\/workspaces\/[^/]+\/production-(?:market-qualification|suspension)$/.test(
        path,
      ) ||
      /^\/workspaces\/[^/]+\/(?:production-suspension|apps\/[^/]+\/production-grants(?:\/bindings\/[^/]+\/publications\/[^/]+(?:\/(?:approve|revoke))?)?)(?:\?|$)/.test(
        path,
      ) ||
      (method === "GET" &&
        body === undefined &&
        /^\/operator\/workspaces\/[^/?]+\/apps\/[^/?]+\/providers\/[^/?]+\/commerce\/binding(?:\/history)?(?:\?[^#]*)?$/.test(
          path,
        ))
    ) {
      const result = await new ControlClient(this.token, this.base).request<T>(
        path,
        body,
        method,
      );
      if (!this.active) throw new ApiError(401, "AUTH_REQUIRED");
      return result;
    }
    if (
      (path === "/operator/whatsapp-review" &&
        method === "GET" &&
        body === undefined) ||
      ((path === "/operator/whatsapp-review/confirmations" ||
        path === "/operator/whatsapp-review/send") &&
        method === "POST")
    ) {
      if (!this.active) throw new ApiError(401, "AUTH_REQUIRED");
      const result = await new ControlClient(this.token, this.base).request<T>(
        path,
        body,
        method,
      );
      if (!this.active) throw new ApiError(401, "AUTH_REQUIRED");
      return result;
    }
    if (
      (path === "/commercial/config" &&
        method === "GET" &&
        body === undefined) ||
      (/^\/commercial\/tenants\/[^/?]+(?:\?offset=\d+|\/offers\/[^/?]+)?$/.test(
        path,
      ) &&
        method === "GET" &&
        body === undefined) ||
      (/^\/commercial\/tenants\/[^/?]+\/(?:profile|offers|activations|activations\/[^/?]+\/reconcile)$/.test(
        path,
      ) &&
        method === "POST")
    ) {
      if (!this.active) throw new ApiError(401, "AUTH_REQUIRED");
      const result = await new ControlClient(this.token, this.base).request<T>(
        path,
        body,
        method,
      );
      if (!this.active) throw new ApiError(401, "AUTH_REQUIRED");
      return result;
    }
    if (
      method === "GET" &&
      body === undefined &&
      (path === "/billing/config" ||
        /^\/billing\/tenants\/[^/?]+(?:\/records\/(?:plan|usage|invoice|adjustment|invoice_identity|invoice_basis|invoice_snapshot|invoice_issue|payment|payment_allocation|allocation_reversal|credit_note|payment_refund|billing_reconciliation)(?:\/[^/?]+|\?offset=\d+&limit=10))?$/.test(
          path,
        ) ||
        /^\/billing\/tenants\/[^/?]+\/(?:invoice-issues|payments)\/[^/?]+\/balance$/.test(
          path,
        ) ||
        /^\/billing\/operators\/[^/?]+\/(?:records\/(?:tariff|period|usage|cost_snapshot|statement|reconciliation|payment)\?offset=\d+&limit=10|statements\/[^/?]+\/balance)$/.test(
          path,
        ))
    ) {
      if (!this.active) throw new ApiError(401, "AUTH_REQUIRED");
      const result = await new ControlClient(this.token, this.base).request<T>(
        path,
      );
      if (!this.active) throw new ApiError(401, "AUTH_REQUIRED");
      return result;
    }
    if (
      method === "POST" &&
      body !== undefined &&
      (/^\/billing\/tenants\/[^/?]+\/(?:invoice-bases|invoice-snapshots|invoice-issues|payments|payment-allocations|allocation-reversals|credit-notes|payment-refunds|reconciliations)$/.test(
        path,
      ) ||
        /^\/billing\/operators\/[^/?]+\/(?:tariffs|periods|usage|cost-snapshots|statements|reconciliations|payments)$/.test(
          path,
        ))
    ) {
      if (!this.active) throw new ApiError(401, "AUTH_REQUIRED");
      const result = await new ControlClient(this.token, this.base).request<T>(
        path,
        body,
        method,
      );
      if (!this.active) throw new ApiError(401, "AUTH_REQUIRED");
      return result;
    }
    if (/^\/customers\?limit=50&offset=\d+$/.test(path) && method === "GET") {
      const query = path.slice(path.indexOf("?"));
      const page = await this.canonical<{
        items: { id: string; name: string }[];
        total: number;
      }>("/tenants" + query);
      const items = await Promise.all(
        page.items.map(async (tenant) => {
          let record: OperatorCase;
          try {
            record = this.snapshot(
              tenant.id,
              await this.canonical<Snapshot>(
                tenantPath(tenant.id) + "/onboarding",
              ),
            );
          } catch (error) {
            if (
              error instanceof ApiError &&
              error.status === 404 &&
              error.message === controlMessage("ONBOARDING_NOT_FOUND")
            )
              return {
                customer_id: tenant.id,
                name: tenant.name,
                country: null,
                status: null,
                onboarding_missing: true,
              };
            throw error;
          }
          return {
            customer_id: tenant.id,
            name: tenant.name,
            country: record.profile.country,
            status: record.status,
          };
        }),
      );
      return { items, total: page.total } as T;
    }
    if (path === "/customers" && method === "POST") {
      const source = body as { name?: unknown };
      if (
        !source ||
        typeof source.name !== "string" ||
        Object.keys(source).some((key) => key !== "name")
      )
        throw new ApiError(
          422,
          "Only the tenant name can be created by an operator.",
        );
      const tenant = await this.canonical<{ id: string }>("/tenants", {
        name: source.name,
      });
      return {
        customer: this.snapshot(
          tenant.id,
          await this.canonical<Snapshot>(tenantPath(tenant.id) + "/onboarding"),
        ),
        invitation: null,
      } as T;
    }
    const match =
      /^\/customers\/([A-Za-z0-9_.-]{1,64})(?:\/(review|members|production|workspace-approval))?$/.exec(
        path,
      );
    if (match) {
      const tenant = match[1]!,
        action = match[2],
        root = tenantPath(tenant);
      if (action === "production" && (method === "GET" || method === "POST"))
        return this.canonical<T>(root + "/production", body, method);
      if (action === "workspace-approval" && method === "POST")
        return this.canonical<T>(root + "/workspace-approval", body, method);
      if (!action && method === "GET")
        return this.snapshot(
          tenant,
          await this.canonical<Snapshot>(root + "/onboarding"),
        ) as T;
      if (action === "members" && method === "GET")
        return this.canonical<T>(root + "/members");
      if (action === "review" && method === "POST") {
        const source = body as Record<string, unknown>;
        if (
          !source ||
          !Number.isSafeInteger(source.revision) ||
          Number(source.revision) < 1 ||
          Object.keys(source).some(
            (key) =>
              !["revision", "status", "reason", "review_due_at"].includes(key),
          )
        )
          throw new ApiError(422, "INVALID_REVISION");
        return this.snapshot(
          tenant,
          await this.canonical<Snapshot>(root + "/review", source),
        ) as T;
      }
      if (action === "members" && method === "POST") {
        const source = body as { email?: unknown; role?: unknown };
        if (
          !source ||
          typeof source.email !== "string" ||
          !["admin", "editor", "viewer"].includes(String(source.role)) ||
          Object.keys(source).some((key) => !["email", "role"].includes(key))
        )
          throw new ApiError(422, "INVALID_INVITATION");
        const result = await this.canonical<{
          id: string;
          email: string;
          role: string;
          invitation_delivery_enabled: false;
          production_allowed: false;
        }>(root + "/members", source);
        return { ...result, token: null } as T;
      }
    }
    throw new ApiError(501, unavailableOperation);
  }

  async upload<T>(_path: string, _file: File): Promise<T> {
    throw new ApiError(501, unavailableOperation);
  }
  async download(path: string, filename: string): Promise<void> {
    if (!this.active) throw new ApiError(401, "AUTH_REQUIRED");
    if (!this.verified)
      throw new ApiError(403, controlMessage("OPERATOR_REQUIRED"));
    const match =
      /^\/customers\/([A-Za-z0-9_.-]{1,64})\/documents\/([a-f0-9]{32})$/.exec(
        path,
      );
    if (!match) throw new ApiError(501, unavailableOperation);
    return new ControlClient(this.token, this.base).download(
      "/platform" + tenantPath(match[1]!) + "/documents/" + match[2],
      filename,
    );
  }
}
