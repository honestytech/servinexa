import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApiError, type JsonApi } from "@servinexa/api-client";
import type {
  BillingStatus,
  CommercialPlan,
  SandboxUsage,
} from "@servinexa/contracts";
import BillingUsageView from "../components/billing-usage";
import SandboxUsageView from "../components/sandbox-usage";
import LanguageSwitcher from "../components/language-switcher";
import { commercialAmount } from "../lib/commercial-format";
import {
  WorkspaceControlClient,
  sandboxUsageChanged,
} from "../lib/sandbox-usage-events";
import { OperatorApi } from "../../admin-web/lib/operator-api";
import { render } from "./render";

const plan: CommercialPlan = {
  id: "accepted-plan-v1",
  version: "v1",
  currency: "CDF",
  minor_unit_exponent: 2,
  subscription_minor: "900719925474099312345",
  included_usage_quantity: "1000",
  usage_unit_minor: "4",
  overage_enabled: false,
  overage_spend_cap_minor: "0",
  unit_divisor: "1000",
  rounding_policy: "period_half_up",
  provider_fee_policy: "customer_direct",
  usage_metric: "conversation",
  subscription_owner: "customer",
  usage_owner: "sponsor",
  terms: "Synthetic accepted terms",
  tax_terms: "Tax treatment pending jurisdiction review",
};
const period = {
  id: "period-1",
  plan_id: plan.id,
  starts_at: 1700000000,
  ends_at: 4102444800,
};
const invoice = {
  id: "draft-1",
  created_at: 1700000000,
  data: {
    plan,
    period,
    total_minor: "900719925474099312345",
    usage: {
      quantity: "1002",
      included_quantity: "1000",
      overage_quantity: "2",
    },
  },
};
function commercialTransport({
  configured = true,
  count = 1,
  status = {},
}: {
  configured?: boolean;
  count?: number;
  status?: Partial<BillingStatus>;
} = {}) {
  const request = vi.fn(async (path: string) => {
    if (path === "/billing/config")
      return { configured, collection_enabled: false };
    if (path.includes("/records/plan/")) return { data: plan };
    if (path.includes("/records/"))
      return {
        items: path.includes("offset=10")
          ? []
          : Array.from({ length: count }, (_, index) => ({
              ...invoice,
              id: `draft-${index}`,
            })),
        offset: 0,
        limit: 10,
      };
    return {
      entitlement: { state: "active", period },
      production_allowed: true,
      blocker: null,
      ...status,
    };
  });
  return { request, api: { request } as JsonApi };
}
const usage: SandboxUsage = {
  limits: {
    applications: 3,
    preview_starts_per_day: 100,
    preview_requests_per_minute: 60,
    drafts_per_application: 20,
    storage_bytes: 20971520,
  },
  applications: 3,
  preview_starts: 100,
  preview_requests: 60,
  storage_bytes: 20971520,
  day_resets_at: 1700000000,
  minute_resets_at: 1700000060,
};

describe("workspace commercial read-only view", () => {
  it("loads current invoice and payment balances without treating historical reconciliation as current settlement", async () => {
    const request = vi.fn(async (path: string) => {
      if (path === "/billing/config")
        return { configured: true, collection_enabled: false };
      if (path.endsWith("/invoice-issues/issued/balance"))
        return {
          issue_id: "issued",
          currency: "JPY",
          minor_unit_exponent: 0,
          invoice_minor: "2",
          credits_minor: "1",
          allocated_minor: "2",
          due_minor: "1",
          outstanding_minor: "0",
          overpayment_minor: "1",
          status: "credit_balance",
          overdue: false,
        };
      if (path.endsWith("/payments/received/balance"))
        return {
          payment_id: "received",
          currency: "JPY",
          minor_unit_exponent: 0,
          amount_minor: "2",
          allocated_minor: "1",
          refunded_minor: "1",
          available_minor: "0",
        };
      if (path.includes("/records/invoice_issue?"))
        return {
          items: [
            {
              kind: "invoice_issue",
              id: "issued",
              created_at: 150,
              data: {
                legal_number: "SYNTHETIC-ISSUED",
                due_at: 200,
                approval_ref: "synthetic-approval",
                snapshot: {
                  data: {
                    currency: "JPY",
                    minor_unit_exponent: 0,
                    total_minor: "2",
                  },
                },
              },
            },
          ],
        };
      if (path.includes("/records/payment?"))
        return {
          items: [
            {
              kind: "payment",
              id: "received",
              created_at: 150,
              data: {
                reference: "synthetic-received",
                amount_minor: "2",
                currency: "JPY",
                minor_unit_exponent: 0,
                received_at: 150,
              },
            },
          ],
        };
      if (path.includes("/records/billing_reconciliation?"))
        return {
          items: [
            {
              kind: "billing_reconciliation",
              id: "review",
              created_at: 150,
              data: { status: "matched", evidence_ref: "synthetic-history" },
            },
          ],
        };
      if (path.includes("/records/")) return { items: [] };
      return {
        entitlement: null,
        production_allowed: false,
        blocker: "BILLING_ENTITLEMENT_REQUIRED",
      };
    });
    render(
      <BillingUsageView api={{ request } as JsonApi} tenant="workspace" />,
    );
    fireEvent.change(await screen.findByLabelText("Commercial record type"), {
      target: { value: "invoice_issue" },
    });
    expect(
      await screen.findByText("Overpayment / credit balance"),
    ).toBeVisible();
    expect(screen.getByText("Issued invoice: SYNTHETIC-ISSUED")).toBeVisible();
    fireEvent.change(screen.getByLabelText("Commercial record type"), {
      target: { value: "payment" },
    });
    expect(
      await screen.findByText("Unallocated funds available"),
    ).toBeVisible();
    expect(
      screen.getByText("Recorded refunds", { selector: "dt" }),
    ).toBeVisible();
    fireEvent.change(screen.getByLabelText("Commercial record type"), {
      target: { value: "billing_reconciliation" },
    });
    expect(
      await screen.findByText(/This is a historical review/),
    ).toBeVisible();
    expect(
      screen.queryByText("Current outstanding balance"),
    ).not.toBeInTheDocument();
    expect(
      request.mock.calls.some(([path]) => path.includes("/operators/")),
    ).toBe(false);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });
  it("shows authoritative period totals and budget without deriving them from a page of invoices", async () => {
    const { api } = commercialTransport({
      status: {
        metering_enabled: true,
        production_allowed: false,
        blocker: "BILLING_ALLOWANCE_EXHAUSTED",
        allowance: {
          quantity: "1000",
          managed_quantity: "999",
          positive_adjustments_minor: "0",
          included_remaining: "0",
          overage_quantity: "0",
          estimated_overage_minor: "0",
          remaining_spend_minor: "0",
          blocker: "BILLING_ALLOWANCE_EXHAUSTED",
        },
      },
    });
    render(
      <>
        <LanguageSwitcher />
        <BillingUsageView api={api} tenant="tenant-alpha" />
      </>,
    );
    const region = await screen.findByRole("region", {
      name: "Current period Runtime usage",
    });
    expect(region).toHaveTextContent("Recorded conversations this period1,000");
    expect(region).toHaveTextContent("Automatically metered conversations999");
    expect(region).toHaveTextContent("Included conversations remaining0");
    expect(region).toHaveTextContent("Included conversations exhausted.");
    fireEvent.click(screen.getByRole("button", { name: /^Français/ }));
    expect(
      await screen.findByRole("region", {
        name: "Consommation du Runtime pour la période",
      }),
    ).toHaveTextContent("Conversations incluses épuisées.");
  });
  it("uses accepted currency/scale losslessly and never offers payment or purchasing", async () => {
    const { api, request } = commercialTransport();
    render(<BillingUsageView api={api} tenant="tenant-alpha" />);
    expect(
      await screen.findAllByText("9,007,199,254,740,993,123.45 CDF"),
    ).toHaveLength(2);
    expect(screen.getByText("Contracted sponsor")).toBeVisible();
    expect(screen.getByText("0.04 CDF per 1,000 conversations")).toBeVisible();
    expect(
      screen.getByText("Customer’s direct provider agreement"),
    ).toBeVisible();
    expect(screen.getByText("Draft · not collected")).toBeVisible();
    expect(
      screen.getByText(
        "Tax not calculated. Not a legal invoice or proof of payment.",
      ),
    ).toBeVisible();
    expect(
      screen.getByText(/Individual AI credits are separate/),
    ).toBeVisible();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /pay|purchase|subscribe/i }),
    ).not.toBeInTheDocument();
    expect(request.mock.calls.every((args) => args.length === 1)).toBe(true);
    expect(request).toHaveBeenCalledWith(
      "/billing/tenants/tenant-alpha/records/plan/accepted-plan-v1",
    );
  });

  it("does not fetch private commercial records when billing is disabled", async () => {
    const { api, request } = commercialTransport({ configured: false });
    render(<BillingUsageView api={api} tenant="tenant-alpha" />);
    expect(
      await screen.findByText(/Commercial billing is not configured/),
    ).toBeVisible();
    expect(request).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Current subscription")).not.toBeInTheDocument();
  });

  it("clears prior-tenant data immediately and ignores late prior-tenant responses", async () => {
    const resolveOld: ((value: unknown) => void)[] = [];
    const request = vi.fn((path: string): Promise<unknown> => {
      if (path === "/billing/config")
        return Promise.resolve({ configured: true });
      if (path.includes("tenant-alpha"))
        return new Promise((resolve) => {
          resolveOld.push(resolve);
        });
      return Promise.resolve(
        path.includes("/records/")
          ? { items: [] }
          : { entitlement: null, production_allowed: false },
      );
    });
    const api = { request } as JsonApi;
    const { rerender } = render(
      <BillingUsageView api={api} tenant="tenant-alpha" />,
    );
    await waitFor(() => expect(resolveOld).toHaveLength(2));
    rerender(<BillingUsageView api={api} tenant="tenant-beta" />);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Loading billing records",
    );
    await screen.findByText(
      "No workspace entitlement has been recorded. No plan or price is assumed.",
    );
    await act(async () => {
      resolveOld[0]!({ entitlement: null, production_allowed: false });
      resolveOld[1]!({ items: [invoice] });
    });
    expect(screen.queryByText(/9,007,199/)).not.toBeInTheDocument();
  });

  it("hides already loaded commercial data on transport changes and retries errors", async () => {
    const { api } = commercialTransport();
    const { rerender } = render(
      <BillingUsageView api={api} tenant="tenant-alpha" />,
    );
    await screen.findAllByText(/9,007,199/);
    const failing = {
      request: vi.fn().mockRejectedValue(new ApiError(403, "FORBIDDEN")),
    } as JsonApi;
    rerender(<BillingUsageView api={failing} tenant="tenant-alpha" />);
    expect(screen.queryByText(/9,007,199/)).not.toBeInTheDocument();
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Refresh billing" }));
    await waitFor(() => expect(failing.request).toHaveBeenCalledTimes(2));
  });

  it("paginates bounded records and localizes the read-only view in French", async () => {
    const { api, request } = commercialTransport({ count: 10 });
    render(
      <>
        <LanguageSwitcher />
        <BillingUsageView api={api} tenant="tenant-alpha" />
      </>,
    );
    await screen.findByText("Current subscription");
    expect(
      screen.getByRole("button", { name: "Previous page" }),
    ).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    await screen.findByText("No commercial records on this page.");
    expect(request).toHaveBeenCalledWith(
      "/billing/tenants/tenant-alpha/records/invoice?offset=10&limit=10",
    );
    fireEvent.click(screen.getByRole("button", { name: /^Français/ }));
    expect(
      screen.getByRole("heading", { name: "Facturation et consommation" }),
    ).toBeVisible();
    expect(
      screen.getByText(/9\s007\s199\s254\s740\s993\s123,45 CDF/),
    ).toBeVisible();
    expect(
      screen.getByText(/Les crédits IA individuels sont distincts/),
    ).toBeVisible();
  });

  it("supports configured whole-unit and three-place currencies without inventing a tariff", () => {
    expect(commercialAmount("9007199254740993", "JPY", 0, "en")).toBe(
      "9,007,199,254,740,993 JPY",
    );
    expect(commercialAmount("-1234", "TND", 3, "fr")).toBe("−1,234 TND");
  });
});

describe("Sandbox authoritative quota UX", () => {
  it("shows all configured counters, accurate storage scope and reset/cleanup guidance", async () => {
    const client = { sandboxUsage: vi.fn().mockResolvedValue(usage) };
    render(<SandboxUsageView client={client} />);
    await screen.findByText("Sandbox apps, including archived");
    expect(screen.getByText("3 / 3")).toBeVisible();
    expect(screen.getByText("100 / 100")).toBeVisible();
    expect(screen.getByText("60 / 60")).toBeVisible();
    expect(screen.getByText("20,971,520 / 20,971,520")).toBeVisible();
    expect(screen.getByText("Daily preview allowance resets")).toBeVisible();
    expect(screen.getByText("Preview request allowance resets")).toBeVisible();
    expect(
      screen.getByText(
        new Date(usage.day_resets_at * 1000).toLocaleString("en-US"),
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        new Date(usage.minute_resets_at * 1000).toLocaleString("en-US"),
      ),
    ).toBeVisible();
    expect(
      screen.getByText(/Archiving an app does not free an app slot/),
    ).toBeVisible();
    expect(screen.getByText(/Admitted previews can continue/)).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "Refresh Sandbox usage" }),
    );
    await waitFor(() => expect(client.sandboxUsage).toHaveBeenCalledTimes(2));
  });

  it.each([null, { ...usage, limits: null }])(
    "does not fabricate usage when limits are absent (%s)",
    async (value) => {
      render(
        <SandboxUsageView
          client={{ sandboxUsage: vi.fn().mockResolvedValue(value) }}
        />,
      );
      expect(
        await screen.findByText(/No Sandbox limits are configured/),
      ).toBeVisible();
      expect(screen.queryByText("100 / 100")).not.toBeInTheDocument();
    },
  );

  it("clears stale counters on tenant/client changes, shows failures and refreshes on quota signals", async () => {
    const old = { sandboxUsage: vi.fn().mockResolvedValue(usage) };
    const next = {
      sandboxUsage: vi.fn().mockRejectedValue(new Error("offline")),
    };
    const { rerender } = render(<SandboxUsageView client={old} />);
    await screen.findByText("3 / 3");
    rerender(<SandboxUsageView client={next} />);
    expect(screen.queryByText("3 / 3")).not.toBeInTheDocument();
    await screen.findByRole("alert");
    next.sandboxUsage.mockResolvedValue(usage);
    act(() =>
      window.dispatchEvent(
        new CustomEvent(sandboxUsageChanged, { detail: next }),
      ),
    );
    await screen.findByText("3 / 3");
    expect(next.sandboxUsage).toHaveBeenCalledTimes(2);
  });

  it.each([
    "SANDBOX_APPLICATION_LIMIT",
    "SANDBOX_PREVIEW_LIMIT",
    "SANDBOX_RATE_LIMIT",
    "SANDBOX_DRAFT_LIMIT",
    "SANDBOX_STORAGE_LIMIT",
  ])(
    "refreshes usage after %s without retrying the rejected mutation",
    async (code) => {
      const fetcher = vi.fn(
        async (url: string) =>
          new Response(
            JSON.stringify(
              url.endsWith("sandbox-usage") ? usage : { error: code },
            ),
            { status: url.endsWith("sandbox-usage") ? 200 : 429 },
          ),
      );
      vi.stubGlobal("fetch", fetcher);
      const client = new WorkspaceControlClient("synthetic", "/fixture");
      await expect(
        client.request("/studio/apps", { name: "Synthetic" }),
      ).rejects.toThrow(code);
      await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
      expect(fetcher.mock.calls[1]![0]).toBe(
        "/fixture/api/v1/control/studio/sandbox-usage",
      );
    },
  );
});

describe("operator commercial transport", () => {
  it("requires verified operator identity, preserves server authority and rejects arbitrary billing writes", async () => {
    const fetcher = vi.fn(
      async (url: string) =>
        new Response(
          JSON.stringify(
            url.endsWith("/platform/me")
              ? { role: "operator" }
              : { configured: false },
          ),
        ),
    );
    vi.stubGlobal("fetch", fetcher);
    const api = new OperatorApi("synthetic-operator", "/fixture");
    await expect(api.request("/billing/config")).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
    await api.request("/operator/me");
    await api.request("/billing/config");
    await api.request(
      "/billing/tenants/tenant-alpha/records/invoice?offset=0&limit=10",
    );
    expect(fetcher.mock.calls.at(-1)![0]).toBe(
      "/fixture/api/v1/control/billing/tenants/tenant-alpha/records/invoice?offset=0&limit=10",
    );
    await expect(
      api.request("/billing/tenants/tenant-alpha/plans", {}),
    ).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(3);
    api.invalidate();
    await expect(api.request("/billing/config")).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
});
