import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ControlClient, JsonApi } from "@servinexa/api-client";
import type {
  CommercialOffer,
  CommercialOnboardingStatus,
  CommercialProfile,
  StudioRole,
} from "@servinexa/contracts";
import { render } from "./render";
import CommercialReview from "../components/commercial-review";
import CommercialSetup from "../../admin-web/components/commercial-setup";
import WorkspaceCommercial from "../components/workspace-commercial";
import { languagePreference } from "../lib/locale";
import BillingSettlementSetup from "../../admin-web/components/billing-settlement";

vi.mock("@servinexa/api-client", async (original) => ({
  ...(await original<typeof import("@servinexa/api-client")>()),
  ...(await import("../../packages/api-client/src/commercial-onboarding")),
}));

describe("operator financial evidence workflows", () => {
  const configuration = {
    configured: true,
    collection_enabled: false,
    manual_settlement_enabled: true,
    operator_costs_configured: true,
  };
  it("keeps company expenses Operator-only and retries an uncertain incoming payment with the same ID", async () => {
    let failure = true;
    const request = vi.fn(async (path: string, body?: object) => {
      if (path === "/billing/config") return configuration;
      if (body) {
        if (failure) {
          failure = false;
          throw new Error("Synthetic lost response");
        }
        return { kind: "payment", id: (body as { id: string }).id, data: body };
      }
      return { items: [], offset: 0, limit: 10 };
    });
    const api = { request } as JsonApi;
    const view = render(
      <BillingSettlementSetup api={api} tenant="workspace" role="viewer" />,
    );
    expect(request).not.toHaveBeenCalled();
    view.rerender(
      <BillingSettlementSetup api={api} tenant="workspace" role="operator" />,
    );
    fireEvent.change(await screen.findByLabelText("Financial operation"), {
      target: { value: "1" },
    });
    await screen.findByLabelText("Received date (local time)");
    for (const [label, value] of [
      [
        "Approved ledger account reference (not bank details)",
        "synthetic-ledger-account",
      ],
      [
        "External transaction / statement reference",
        "synthetic-incoming-evidence",
      ],
      ["Currency (ISO code)", "JPY"],
      ["Amount (minor units)", "9007199254740993"],
      ["Received date (local time)", "2020-01-01T12:00"],
      ["Evidence reference (not a URL or credential)", "synthetic-evidence"],
    ])
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fireEvent.click(
      screen.getByRole("button", { name: "Record approved evidence" }),
    );
    await screen.findByRole("alert");
    fireEvent.click(
      screen.getByRole("button", { name: "Record approved evidence" }),
    );
    await screen.findByText(/Recorded ID/);
    const writes = request.mock.calls.filter(([, body]) => body !== undefined);
    expect(writes).toHaveLength(2);
    expect(writes[0]).toEqual(writes[1]);
    expect(writes[0]?.[1]).toMatchObject({
      currency: "JPY",
      minor_unit_exponent: 0,
      amount_minor: "9007199254740993",
      payer: "customer",
    });
    expect(
      request.mock.calls.some(([path]) => path.includes("/operators/")),
    ).toBe(false);
  });
  it("fences an old transport response and does not strand the new Operator session in a busy state", async () => {
    let resolve!: (value: unknown) => void;
    const old = {
      request: vi.fn(async (path: string, body?: object) =>
        path === "/billing/config"
          ? configuration
          : body
            ? new Promise((result) => {
                resolve = result;
              })
            : { items: [], offset: 0, limit: 10 },
      ),
    } as JsonApi;
    const next = {
      request: vi.fn(async (path: string) =>
        path === "/billing/config"
          ? configuration
          : { items: [], offset: 0, limit: 10 },
      ),
    } as JsonApi;
    const view = render(
      <BillingSettlementSetup api={old} tenant="workspace" role="operator" />,
    );
    await screen.findByLabelText("Financial operation");
    for (const [label, value] of [
      ["Assessed draft snapshot record ID", "synthetic-snapshot"],
      ["Approved issuer reference", "synthetic-issuer"],
      ["Externally approved legal document number", "SYNTHETIC-LEGAL-NUMBER"],
      ["Issue date (local time)", "2020-01-01T12:00"],
      ["Due date (local time)", "2020-01-02T12:00"],
      ["Approval reference", "synthetic-approval"],
    ])
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    fireEvent.click(
      screen.getByRole("button", { name: "Record approved evidence" }),
    );
    await waitFor(() => expect(resolve).toBeDefined());
    view.rerender(
      <BillingSettlementSetup api={next} tenant="workspace" role="operator" />,
    );
    expect(
      await screen.findByRole("button", { name: "Record approved evidence" }),
    ).toBeEnabled();
    await act(async () => {
      resolve({ kind: "invoice_issue", id: "stale-private-record", data: {} });
    });
    expect(screen.queryByText(/stale-private-record/)).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Record approved evidence" }),
    ).toBeEnabled();
  });
});

const profile: CommercialProfile = {
  revision: 1,
  legal_name: "Synthetic company",
  billing_address: "Synthetic billing address",
  jurisdiction: "Synthetic jurisdiction",
  currency: "EUR",
  minor_unit_exponent: 2,
  tax_treatment: "Synthetic agreed tax treatment",
  payment_terms: "Synthetic invoice terms",
  runtime_placement: "managed_gcp",
  contract_refs: ["synthetic-contract-v1"],
};
const offer: CommercialOffer = {
  id: "synthetic-offer-v1",
  created_at: 150,
  profile,
  plan: {
    id: "synthetic-plan-v1",
    version: "synthetic-v1",
    currency: "EUR",
    minor_unit_exponent: 2,
    subscription_minor: "9007199254740993",
    included_usage_quantity: "100",
    usage_unit_minor: "3",
    unit_divisor: "1000",
    usage_metric: "conversation",
    overage_spend_cap_minor: "0",
    subscription_owner: "customer",
    usage_owner: "customer",
    provider_fee_policy: "customer_direct",
    terms: "Exact synthetic accepted terms",
    tax_terms: profile.tax_treatment,
  },
};
const initial = (): CommercialOnboardingStatus => ({
  revision: 2,
  profile,
  offers: [{ offer, acceptance: null }],
  pending_activation: null,
  current_activation: null,
  collection: "not_enabled",
});
function transport(value = initial()) {
  let state = value;
  let configured = true;
  const request = vi.fn(async (path: string, body?: unknown) => {
    if (path === "/billing/config")
      return { configured: false, collection_enabled: false };
    if (path === "/commercial/config")
      return { configured, collection_enabled: false };
    if (path.endsWith("/acceptances")) {
      state = {
        ...state,
        revision: state.revision + 1,
        offers: state.offers.map((entry) => ({
          ...entry,
          acceptance: {
            offer_id: entry.offer.id,
            actor_id: "synthetic-admin",
            accepted_at: 160,
          },
        })),
      };
      return state.offers[0]!.acceptance;
    }
    if (path.endsWith("/profile")) {
      const {
        source_ref: _source,
        private_business_note: _note,
        ...fields
      } = body as Record<string, unknown>;
      const next = {
        ...fields,
        revision: state.revision + 1,
      } as unknown as CommercialProfile;
      state = { ...state, profile: next, revision: next.revision };
      return next;
    }
    if (path.endsWith("/activations"))
      throw new Error("Synthetic lost activation response");
    return structuredClone(state);
  });
  return {
    api: { request } as JsonApi,
    request,
    setConfigured: (value: boolean) => {
      configured = value;
    },
    update: (next: CommercialOnboardingStatus) => {
      state = next;
    },
  };
}
describe("commercial onboarding controls", () => {
  it("makes exact-version acceptance reachable from the workspace billing panel for the scoped Developer account", async () => {
    const f = transport();
    const client = {
      ...f.api,
      sandboxUsage: async () => ({ limits: null }),
    } as unknown as ControlClient;
    render(
      <WorkspaceCommercial
        client={client}
        tenant="workspace"
        actorTenant="workspace"
        role="admin"
        disclosure
      />,
    );
    fireEvent.click(
      screen.getByText("Billing & usage", { selector: "summary" }),
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Accept this exact offer version",
      }),
    );
    await screen.findByText(/Accepted —/);
    expect(f.request).toHaveBeenCalledWith(
      "/commercial/tenants/workspace/acceptances",
      {
        revision: 2,
        offer_id: offer.id,
      },
    );
  });
  it("keeps complete stable offer/plan references copyable for read-only accounts", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const { api } = transport();
    render(
      <CommercialReview
        api={api}
        tenant="workspace"
        actorTenant="workspace"
        role="viewer"
      />,
    );
    await screen.findByText("Exact synthetic accepted terms");
    fireEvent.click(screen.getByText("Exact version and contract references"));
    fireEvent.click(
      screen.getByRole("button", { name: `Copy offer ID: ${offer.id}` }),
    );
    await screen.findByText("ID copied.");
    expect(writeText).toHaveBeenLastCalledWith(offer.id);
    fireEvent.click(
      screen.getByRole("button", { name: `Copy plan ID: ${offer.plan.id}` }),
    );
    await waitFor(() =>
      expect(writeText).toHaveBeenLastCalledWith(offer.plan.id),
    );
    expect(
      screen.getByRole("button", { name: "Accept this exact offer version" }),
    ).toBeDisabled();
  });
  it.each([
    ["customer", "en"],
    ["customer", "fr"],
    ["operator", "en"],
    ["operator", "fr"],
  ] as const)(
    "shows read-only disabled %s configuration in %s without requesting workspace records",
    async (surface, language) => {
      window.localStorage.setItem(languagePreference, language);
      const request = vi.fn(async () => ({
        configured: false,
        collection_enabled: false,
      }));
      const api = { request } as JsonApi;
      render(
        surface === "operator" ? (
          <CommercialSetup api={api} tenant="workspace" role="operator" />
        ) : (
          <CommercialReview
            api={api}
            tenant="workspace"
            actorTenant="workspace"
            role="admin"
          />
        ),
      );
      await screen.findByText(
        language === "fr"
          ? /La configuration commerciale n’est pas activée/
          : /Commercial onboarding is not configured/,
      );
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(
        screen.queryByText(/Loading…|Chargement…/),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("textbox", { hidden: true }),
      ).not.toBeInTheDocument();
      expect(document.querySelector("form")).toBeNull();
      expect(request.mock.calls).toEqual([["/commercial/config"]]);
    },
  );
  it.each([
    undefined,
    null,
    [],
    {},
    { configured: "true", collection_enabled: false },
    { configured: true },
    { configured: true, collection_enabled: true },
    { configured: false, collection_enabled: false, unexpected: true },
  ])(
    "fails closed for malformed configuration %j without requesting private records",
    async (config) => {
      const request = vi.fn(async () => config);
      render(
        <CommercialSetup
          api={{ request } as JsonApi}
          tenant="workspace"
          role="operator"
        />,
      );
      await screen.findByRole("alert");
      expect(screen.queryByText("Loading…")).not.toBeInTheDocument();
      expect(document.querySelector("form")).toBeNull();
      expect(request.mock.calls).toEqual([["/commercial/config"]]);
    },
  );
  it("fails closed when the configuration endpoint is unavailable without reading workspace records", async () => {
    const request = vi.fn(async () => {
      throw new Error("Synthetic configuration unavailable");
    });
    render(
      <CommercialReview
        api={{ request } as JsonApi}
        tenant="workspace"
        actorTenant="workspace"
        role="admin"
      />,
    );
    await screen.findByRole("alert");
    expect(screen.queryByText("Loading…")).not.toBeInTheDocument();
    expect(request.mock.calls).toEqual([["/commercial/config"]]);
  });
  it("ignores an old session’s late enabled configuration before any private-record request", async () => {
    let resolve!: (value: unknown) => void;
    const pending = new Promise((done) => {
      resolve = done;
    });
    const previous = vi.fn(async () => pending);
    const next = vi.fn(async () => ({
      configured: false,
      collection_enabled: false,
    }));
    const view = render(
      <CommercialReview
        api={{ request: previous } as JsonApi}
        tenant="first"
        actorTenant="first"
        role="admin"
      />,
    );
    view.rerender(
      <CommercialReview
        api={{ request: next } as JsonApi}
        tenant="second"
        actorTenant="second"
        role="admin"
      />,
    );
    await screen.findByText(/Commercial onboarding is not configured/);
    await act(async () => {
      resolve({ configured: true, collection_enabled: false });
    });
    expect(previous.mock.calls).toEqual([["/commercial/config"]]);
    expect(next.mock.calls).toEqual([["/commercial/config"]]);
    expect(
      screen.queryByRole("button", { name: "Accept this exact offer version" }),
    ).not.toBeInTheDocument();
  });
  it("removes existing private records and active controls when refreshed configuration becomes disabled", async () => {
    const f = transport();
    const view = render(
      <CommercialReview
        api={f.api}
        tenant="workspace"
        actorTenant="workspace"
        role="admin"
      />,
    );
    await screen.findByText("Exact synthetic accepted terms");
    f.setConfigured(false);
    fireEvent.click(screen.getByRole("button", { name: "Refresh offers" }));
    await screen.findByText(/Commercial onboarding is not configured/);
    expect(view.container.querySelector("article")).toBeNull();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(f.request.mock.calls.at(-1)).toEqual(["/commercial/config"]);
  });
  it("shows exact lossless terms and accepts only the displayed version for an explicitly scoped customer administrator", async () => {
    const { api, request } = transport();
    render(
      <CommercialReview
        api={api}
        tenant="workspace"
        actorTenant="workspace"
        role="admin"
      />,
    );
    const button = await screen.findByRole("button", {
      name: "Accept this exact offer version",
    });
    expect(request.mock.calls.slice(0, 2)).toEqual([
      ["/commercial/config"],
      ["/commercial/tenants/workspace?offset=0"],
    ]);
    expect(screen.getByText("90,071,992,547,409.93 EUR")).toBeInTheDocument();
    expect(
      screen.getByText("Exact synthetic accepted terms"),
    ).toBeInTheDocument();
    expect(screen.getByText("Synthetic invoice terms")).toBeInTheDocument();
    fireEvent.click(button);
    await screen.findByText(/Accepted —/);
    expect(request).toHaveBeenCalledWith(
      "/commercial/tenants/workspace/acceptances",
      {
        revision: 2,
        offer_id: "synthetic-offer-v1",
      },
    );
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /pay now|card|purchase/i }),
    ).not.toBeInTheDocument();
  });
  it.each<StudioRole | undefined>([undefined, "viewer", "editor", "operator"])(
    "fails closed for acceptance with role %s",
    async (role) => {
      const { api, request } = transport();
      render(
        <CommercialReview
          api={api}
          tenant="workspace"
          actorTenant="workspace"
          role={role}
        />,
      );
      const button = await screen.findByRole("button", {
        name: "Accept this exact offer version",
      });
      expect(button).toBeDisabled();
      fireEvent.click(button);
      expect(request.mock.calls.some(([, body]) => body !== undefined)).toBe(
        false,
      );
    },
  );
  it("does not enable acceptance for an administrator of a different workspace", async () => {
    const { api } = transport();
    render(
      <CommercialReview
        api={api}
        tenant="workspace"
        actorTenant="other"
        role="admin"
      />,
    );
    expect(
      await screen.findByRole("button", {
        name: "Accept this exact offer version",
      }),
    ).toBeDisabled();
  });
  it("clears old workspace offers immediately and ignores a late previous-tenant response", async () => {
    let firstStatusRequested = false;
    let resolve!: (value: CommercialOnboardingStatus) => void;
    const delayed = new Promise<CommercialOnboardingStatus>((done) => {
      resolve = done;
    });
    const api: JsonApi = {
      request: async <T,>(path: string) => {
        if (path === "/commercial/config")
          return { configured: true, collection_enabled: false } as T;
        if (path.includes("/first?")) {
          firstStatusRequested = true;
          return (await delayed) as T;
        }
        const state = initial();
        return {
          ...state,
          offers: [
            {
              offer: {
                ...offer,
                id: "second-offer",
                plan: { ...offer.plan, terms: "Second workspace terms" },
              },
              acceptance: null,
            },
          ],
        } as T;
      },
    };
    const view = render(
      <CommercialReview
        api={api}
        tenant="first"
        actorTenant="first"
        role="admin"
      />,
    );
    await waitFor(() => expect(firstStatusRequested).toBe(true));
    view.rerender(
      <CommercialReview
        api={api}
        tenant="second"
        actorTenant="second"
        role="admin"
      />,
    );
    await screen.findByText("Second workspace terms");
    await act(async () => {
      resolve(initial());
    });
    expect(
      screen.queryByText("Exact synthetic accepted terms"),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Second workspace terms")).toBeInTheDocument();
  });
  it("localizes commercial controls into French without translating authored terms", async () => {
    window.localStorage.setItem(languagePreference, "fr");
    const { api } = transport();
    render(
      <CommercialReview
        api={api}
        tenant="workspace"
        actorTenant="workspace"
        role="admin"
      />,
    );
    expect(
      await screen.findByRole("button", {
        name: "Accepter cette version exacte de l’offre",
      }),
    ).toBeEnabled();
    expect(
      screen.getByText("Exact synthetic accepted terms"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Aucun paiement n’est encaissé/),
    ).toBeInTheDocument();
  });
  it("uses explicit workspace configuration and keeps source/private notes out of returned presentation", async () => {
    const { api, request } = transport({
      ...initial(),
      revision: 0,
      profile: null,
      offers: [],
    });
    render(<CommercialSetup api={api} tenant="workspace" role="operator" />);
    const button = await screen.findByRole("button", {
      name: "Save new configuration revision",
      hidden: true,
    });
    fireEvent.click(screen.getByText("Workspace billing identity and terms"));
    for (const [label, value] of [
      ["Legal billing name", "Synthetic company"],
      ["Billing address", "Synthetic address"],
      ["Billing jurisdiction", "Synthetic jurisdiction"],
      ["ISO currency code", "JPY"],
      [
        "Agreed tax treatment (no automatic tax calculation)",
        "Explicit synthetic treatment",
      ],
      ["Agreed invoice payment terms", "Explicit synthetic invoice terms"],
      [
        "Contract references, comma-separated (no URLs)",
        "synthetic-contract-v1",
      ],
      ["Private source reference (no URLs)", "synthetic-private-source"],
      [
        "Private business note (never credentials)",
        "Server-only synthetic note",
      ],
    ])
      fireEvent.change(screen.getByLabelText(label!), { target: { value } });
    fireEvent.change(screen.getByLabelText("Runtime placement"), {
      target: { value: "hybrid" },
    });
    fireEvent.submit(button.closest("form")!);
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        "/commercial/tenants/workspace/profile",
        {
          revision: 0,
          legal_name: "Synthetic company",
          billing_address: "Synthetic address",
          jurisdiction: "Synthetic jurisdiction",
          currency: "JPY",
          minor_unit_exponent: 0,
          tax_treatment: "Explicit synthetic treatment",
          payment_terms: "Explicit synthetic invoice terms",
          runtime_placement: "hybrid",
          contract_refs: ["synthetic-contract-v1"],
          source_ref: "synthetic-private-source",
          private_business_note: "Server-only synthetic note",
        },
      ),
    );
    await waitFor(() =>
      expect(
        screen.queryByDisplayValue("Server-only synthetic note"),
      ).not.toBeInTheDocument(),
    );
  });
  it("keeps all new operator writes disabled when explicit operator authority is absent", async () => {
    const { api, request } = transport();
    render(<CommercialSetup api={api} tenant="workspace" />);
    const button = await screen.findByRole("button", {
      name: "Save new configuration revision",
      hidden: true,
    });
    expect(button).toBeDisabled();
    fireEvent.submit(button.closest("form")!);
    expect(request.mock.calls.some(([, body]) => body !== undefined)).toBe(
      false,
    );
  });
  it("refreshes authoritative pending state after an uncertain activation response and exposes reconciliation instead of assumed success", async () => {
    const accepted = initial();
    accepted.offers[0]!.acceptance = {
      offer_id: offer.id,
      actor_id: "synthetic-admin",
      accepted_at: 160,
    };
    accepted.revision = 3;
    const f = transport(accepted);
    render(<CommercialSetup api={f.api} tenant="workspace" role="operator" />);
    const button = await screen.findByRole("button", {
      name: "Activate accepted commercial offer",
    });
    fireEvent.change(screen.getByLabelText("Period start"), {
      target: { value: "2026-01-01T00:00" },
    });
    fireEvent.change(screen.getByLabelText("Period end"), {
      target: { value: "2026-02-01T00:00" },
    });
    fireEvent.change(screen.getByLabelText("Activation / suspension reason"), {
      target: { value: "Synthetic approval" },
    });
    f.update({
      ...accepted,
      revision: 4,
      pending_activation: {
        id: "pending-activation",
        offer_id: offer.id,
        state: "active",
        period: {
          id: "pending-period",
          plan_id: offer.plan.id,
          starts_at: 100,
          ends_at: 200,
        },
        entitlement_id: "pending-entitlement",
        entitlement_revision: 0,
        reason: "Synthetic approval",
        requested_at: 150,
        requested_by: "synthetic-operator",
        phase: "pending",
      },
    });
    fireEvent.click(button);
    await screen.findByRole("button", { name: "Reconcile pending activation" });
    expect(screen.getByRole("alert")).toHaveTextContent(
      /pending, reconcile it/,
    );
    expect(
      screen.getByRole("button", {
        name: "Activate accepted commercial offer",
      }),
    ).toBeDisabled();
  });
});
