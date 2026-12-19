import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApiError, BillingApi, type JsonApi } from "@servinexa/api-client";
import type {
  BillingRecord,
  CommercialPlan,
  InvoiceBasis,
  InvoiceSnapshot,
  InvoiceSnapshotRequest,
  WorkspaceInvoice,
} from "@servinexa/contracts";
import CommercialSetup from "../../admin-web/components/commercial-setup";
import InvoiceSnapshotSetup from "../../admin-web/components/invoice-snapshots";
import { OperatorApi } from "../../admin-web/lib/operator-api";
import BillingUsageView from "../components/billing-usage";
import LanguageSwitcher from "../components/language-switcher";
import { render } from "./render";

const plan: CommercialPlan = {
  id: "synthetic-plan",
  version: "1",
  currency: "USD",
  minor_unit_exponent: 2,
  subscription_minor: "9007199254740993",
  included_usage_quantity: "0",
  usage_unit_minor: "0",
  usage_metric: "conversation",
  overage_spend_cap_minor: "0",
  subscription_owner: "customer",
  usage_owner: "customer",
  terms: "Synthetic approved terms",
  tax_terms: "Unassessed source terms are not a tax decision",
};
const invoice: BillingRecord<WorkspaceInvoice> = {
  id: "source-draft",
  kind: "invoice",
  tenant_id: "workspace",
  actor_id: "synthetic-operator",
  created_at: 1700000000,
  request: {},
  data: {
    id: "source-draft",
    plan,
    period: {
      id: "period-1",
      plan_id: plan.id,
      starts_at: 1699999900,
      ends_at: 1700000100,
    },
    payer: "customer",
    lines: [],
    total_minor: "9007199254740993",
    usage: {
      quantity: "0",
      included_quantity: "0",
      overage_quantity: "0",
      overage_minor: "0",
    },
    status: "draft",
    legal_number: null,
    tax_calculation: "not_performed",
    rounding_policy: "period_half_up",
    collection: "not_enabled",
  },
};
const basis: InvoiceBasis = {
  id: "approved-basis",
  period_id: "period-1",
  payer: "customer",
  seller: {
    version_ref: "seller-v1",
    legal_name: "Synthetic Seller",
    billing_address: "Owned seller address",
    jurisdiction: "Synthetic seller jurisdiction",
    tax_identifiers: [],
  },
  buyer: {
    version_ref: "buyer-v1",
    legal_name: "Synthetic Buyer",
    billing_address: "Owned buyer address",
    jurisdiction: "Synthetic buyer jurisdiction",
    tax_identifiers: [],
  },
  approval_ref: "external-fixture-finance",
  payment_terms: "Synthetic invoice-first terms",
  currency: "JPY",
  minor_unit_exponent: 0,
  fx: {
    numerator: "3",
    denominator: "2",
    source_ref: "external-fixture-fx",
    effective_at: 1700000000,
  },
  tax: {
    status: "assessed",
    treatment: "External synthetic assessment, not a jurisdiction rule",
    decision_ref: "external-fixture-tax",
    assessed_at: 1700000000,
    numerator: "1",
    denominator: "10",
  },
  rounding_policy: "invoice_subtotal_then_tax_half_up",
};
function basisRecord(data = basis): BillingRecord<InvoiceBasis> {
  return {
    id: data.id,
    kind: "invoice_basis",
    tenant_id: "workspace",
    actor_id: "synthetic-operator",
    created_at: 1700000000,
    request: data,
    data,
  };
}
function snapshotRecord(
  request: InvoiceSnapshotRequest,
  approved = basisRecord(),
): BillingRecord<InvoiceSnapshot> {
  return {
    id: request.id,
    kind: "invoice_snapshot",
    tenant_id: "workspace",
    actor_id: "synthetic-operator",
    created_at: 1700000000,
    request,
    data: {
      id: request.id,
      invoice,
      basis: approved,
      adjustments_minor: "0",
      source_subtotal_minor: invoice.data.total_minor,
      currency: "JPY",
      minor_unit_exponent: 0,
      subtotal_minor: "135107988821115",
      tax_minor: "13510798882112",
      total_minor: "148618787703227",
      tax_calculation: "operator_assessed",
      rounding_policy: basis.rounding_policy,
      status: "draft",
      legal_number: null,
      collection: "not_enabled",
    },
  };
}
function transport({ loseBasis = false } = {}) {
  let approved: BillingRecord<InvoiceBasis> | undefined;
  const request = vi.fn(async (path: string, body?: unknown) => {
    if (path === "/commercial/config")
      return { configured: false, collection_enabled: false };
    if (path.startsWith("/commercial/tenants/"))
      return {
        revision: 0,
        profile: null,
        offers: [],
        pending_activation: null,
        current_activation: null,
        collection: "not_enabled",
      };
    if (path === "/billing/config")
      return { configured: true, collection_enabled: false };
    if (path.endsWith("/invoice-bases")) {
      approved = basisRecord(body as InvoiceBasis);
      if (loseBasis) {
        loseBasis = false;
        throw new ApiError(0, "Synthetic lost response");
      }
      return approved;
    }
    if (path.endsWith("/invoice-snapshots"))
      return snapshotRecord(body as InvoiceSnapshotRequest, approved);
    if (path.includes("/records/invoice_snapshot?"))
      return {
        items: [
          snapshotRecord({
            id: "snapshot-v1",
            invoice_id: invoice.id,
            basis_id: basis.id,
          }),
        ],
      };
    if (path.includes("/records/invoice_basis?"))
      return { items: approved ? [approved] : [] };
    if (path.includes("/records/invoice?")) return { items: [invoice] };
    return { entitlement: null, production_allowed: false };
  });
  return { request, api: { request } as JsonApi };
}
function fillBasis() {
  const form = within(
    screen.getByRole("region", {
      name: "Invoice identity and assessed drafts",
      hidden: true,
    }),
  );
  const fields: Record<string, string> = {
    "Seller identity version reference": "seller-v1",
    "Buyer identity version reference": "buyer-v1",
    "Seller legal name": "Synthetic Seller",
    "Buyer legal name": "Synthetic Buyer",
    "Seller billing address": "Owned seller address",
    "Buyer billing address": "Owned buyer address",
    "Seller jurisdiction": "Synthetic seller jurisdiction",
    "Buyer jurisdiction": "Synthetic buyer jurisdiction",
    "Finance approval reference": basis.approval_ref,
    "Payment terms": basis.payment_terms,
    "Invoice currency (ISO code)": "JPY",
    "Invoice minor-unit exponent": "0",
    "FX numerator": "3",
    "FX denominator": "2",
    "FX source reference": basis.fx.source_ref,
    "FX effective time (UTC)": "2023-11-14T22:13",
    "Recorded tax treatment": basis.tax.treatment,
    "Tax assessment reference": basis.tax.decision_ref,
    "Tax assessment time (UTC)": "2023-11-14T22:13",
    "Tax numerator": "1",
    "Tax denominator": "10",
  };
  for (const [label, value] of Object.entries(fields))
    fireEvent.change(form.getByLabelText(label, { exact: true }), {
      target: { value },
    });
}

describe("assessed draft snapshot presentation and explicit operator configuration", () => {
  it("keeps old unassessed drafts distinct and renders exact accepted snapshot currency, identities and French without repricing", async () => {
    const fixture = transport();
    render(
      <>
        <LanguageSwitcher />
        <BillingUsageView api={fixture.api} tenant="workspace" />
      </>,
    );
    expect(
      await screen.findByText(
        "Tax not calculated. Not a legal invoice or proof of payment.",
      ),
    ).toBeVisible();
    fireEvent.change(screen.getByLabelText("Commercial record type"), {
      target: { value: "invoice_snapshot" },
    });
    const snapshot = await screen.findByRole("region", {
      name: "Assessed draft snapshot",
    });
    expect(snapshot).toHaveTextContent(
      "Assessed draft · not issued · not collected",
    );
    expect(snapshot).toHaveTextContent("148,618,787,703,227 JPY");
    expect(snapshot).toHaveTextContent("90,071,992,547,409.93 USD");
    expect(snapshot).toHaveTextContent("Synthetic Seller");
    expect(snapshot).toHaveTextContent("external-fixture-tax");
    expect(snapshot).toHaveTextContent("3 / 2");
    expect(
      screen.queryByText(
        "Tax not calculated. Not a legal invoice or proof of payment.",
      ),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Français/ }));
    const french = screen.getByRole("region", {
      name: "Instantané du projet évalué",
    });
    expect(french).toHaveTextContent("Projet évalué · non émis · non encaissé");
    expect(french).toHaveTextContent(/148\s618\s787\s703\s227 JPY/);
    expect(french).toHaveTextContent("Rapport fiscal (hors taxes)");
    expect(french).toHaveTextContent("Synthetic Buyer");
    fireEvent.click(screen.getByText("Instantané immuable exact (JSON)"));
    expect(french.querySelector("pre")).toHaveTextContent(
      '"total_minor": "148618787703227"',
    );
    expect(fixture.request.mock.calls.every((args) => args.length === 1)).toBe(
      true,
    );
  });
  it("is reachable in the existing operator panel, requires explicit assessment, preserves edits across French and records then separately snapshots", async () => {
    const fixture = transport({ loseBasis: true });
    render(
      <>
        <LanguageSwitcher />
        <CommercialSetup api={fixture.api} tenant="workspace" role="operator" />
      </>,
    );
    fireEvent.click(
      await screen.findByText("Invoice identity and assessed drafts", {
        selector: "summary",
      }),
    );
    const draft = await screen.findByLabelText("Source unassessed draft");
    fireEvent.change(draft, { target: { value: invoice.id } });
    fireEvent.click(
      screen.getByText("Record a new externally approved basis", {
        selector: "summary",
      }),
    );
    expect(screen.getByLabelText("Invoice currency (ISO code)")).toHaveValue(
      "",
    );
    expect(screen.getByLabelText("FX numerator")).toHaveValue("");
    expect(screen.getByLabelText("Tax numerator")).toHaveValue("");
    fillBasis();
    const submit = screen.getByRole("button", {
      name: "Record externally approved basis",
    });
    expect(submit).toBeDisabled();
    fireEvent.submit(submit.closest("form")!);
    expect(
      fixture.request.mock.calls.some(([path]) =>
        path.endsWith("/invoice-bases"),
      ),
    ).toBe(false);
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: /I am recording an externally reviewed/,
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: /^Français/ }));
    expect(screen.getByLabelText("Raison sociale du vendeur")).toHaveValue(
      "Synthetic Seller",
    );
    expect(screen.getByLabelText("Numérateur du taux fiscal")).toHaveValue("1");
    fireEvent.click(
      screen.getByRole("button", {
        name: "Enregistrer la base approuvée à l’extérieur",
      }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "La configuration de facture a échoué",
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: "Enregistrer la base approuvée à l’extérieur",
      }),
    );
    expect(
      await screen.findByText(
        "Base d’approbation externe enregistrée. Aucune facture émise.",
      ),
    ).toBeVisible();
    const writes = fixture.request.mock.calls.filter(([path]) =>
      path.endsWith("/invoice-bases"),
    );
    expect(writes).toHaveLength(2);
    expect(writes[1]![1]).toEqual(writes[0]![1]);
    expect(writes[0]![1]).toMatchObject({
      id: expect.any(String),
      period_id: "period-1",
      payer: "customer",
      currency: "JPY",
      minor_unit_exponent: 0,
      seller: { version_ref: "seller-v1", tax_identifiers: [] },
      tax: {
        status: "assessed",
        numerator: "1",
        denominator: "10",
        assessed_at: 1699999980,
      },
      fx: { numerator: "3", denominator: "2", effective_at: 1699999980 },
    });
    expect(
      fixture.request.mock.calls.some(([path]) =>
        path.endsWith("/invoice-snapshots"),
      ),
    ).toBe(false);
    fireEvent.click(
      screen.getByRole("button", {
        name: "Créer l’instantané du projet évalué",
      }),
    );
    expect(
      await screen.findByRole("region", {
        name: "Instantané du projet évalué",
      }),
    ).toHaveTextContent("Projet évalué · non émis · non encaissé");
    expect(
      fixture.request.mock.calls.find(([path]) =>
        path.endsWith("/invoice-snapshots"),
      )?.[1],
    ).toMatchObject({
      invoice_id: invoice.id,
      basis_id: (writes[0]![1] as InvoiceBasis).id,
    });
  });
  it("does not expose operator configuration to customer roles or fetch records when disabled", async () => {
    const request = vi.fn(async () => ({
      configured: false,
      collection_enabled: false,
    }));
    const api = { request } as JsonApi;
    const { rerender } = render(
      <InvoiceSnapshotSetup api={api} tenant="workspace" role="admin" />,
    );
    expect(request).not.toHaveBeenCalled();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    rerender(
      <InvoiceSnapshotSetup api={api} tenant="workspace" role="operator" />,
    );
    expect(request).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByText("Invoice identity and assessed drafts", {
        selector: "summary",
      }),
    );
    await screen.findByText(/Commercial billing is not configured/);
    expect(request).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByRole("button", {
        name: "Record externally approved basis",
      }),
    ).not.toBeInTheDocument();
  });
  it("clears scoped identity data and ignores a late prior-tenant configuration response", async () => {
    const fixture = transport();
    const { rerender } = render(
      <InvoiceSnapshotSetup
        api={fixture.api}
        tenant="workspace"
        role="operator"
      />,
    );
    fireEvent.click(
      screen.getByText("Invoice identity and assessed drafts", {
        selector: "summary",
      }),
    );
    fireEvent.change(await screen.findByLabelText("Source unassessed draft"), {
      target: { value: invoice.id },
    });
    fireEvent.click(
      screen.getByText("Record a new externally approved basis", {
        selector: "summary",
      }),
    );
    fillBasis();
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: /I am recording an externally reviewed/,
      }),
    );
    let finish!: (value: BillingRecord<InvoiceBasis>) => void;
    fixture.request.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Record externally approved basis" }),
    );
    await waitFor(() => expect(finish).toBeDefined());
    const other = {
      request: vi.fn(async (path: string) =>
        path === "/billing/config"
          ? { configured: true, collection_enabled: false }
          : { items: [] },
      ),
    } as JsonApi;
    rerender(
      <InvoiceSnapshotSetup
        api={other}
        tenant="another-workspace"
        role="operator"
      />,
    );
    expect(
      screen.queryByDisplayValue("Synthetic Seller"),
    ).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByText("Invoice identity and assessed drafts", {
        selector: "summary",
      }),
    );
    await act(async () => finish(basisRecord()));
    await screen.findByLabelText("Source unassessed draft");
    expect(
      screen.queryByText(
        "External approval basis recorded. No invoice issued.",
      ),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Create assessed draft snapshot",
        hidden: true,
      }),
    ).toBeDisabled();
  });
  it("fails closed on a malformed refreshed billing configuration without losing editable assessment fields or fetching records", async () => {
    const fixture = transport();
    render(
      <InvoiceSnapshotSetup
        api={fixture.api}
        tenant="workspace"
        role="operator"
      />,
    );
    fireEvent.click(
      screen.getByText("Invoice identity and assessed drafts", {
        selector: "summary",
      }),
    );
    fireEvent.change(await screen.findByLabelText("Source unassessed draft"), {
      target: { value: invoice.id },
    });
    fireEvent.click(
      screen.getByText("Record a new externally approved basis", {
        selector: "summary",
      }),
    );
    fillBasis();
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: /I am recording an externally reviewed/,
      }),
    );
    expect(
      screen.getByRole("button", { name: "Record externally approved basis" }),
    ).toBeEnabled();
    const calls = fixture.request.mock.calls.length;
    fixture.request.mockImplementationOnce(
      async () => ({ configured: "true", collection_enabled: false }) as never,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Refresh invoice configuration" }),
    );
    await screen.findByRole("alert");
    expect(
      screen.getByRole("button", { name: "Record externally approved basis" }),
    ).toBeDisabled();
    expect(screen.getByLabelText("Seller legal name")).toHaveValue(
      "Synthetic Seller",
    );
    expect(fixture.request.mock.calls.slice(calls)).toEqual([
      ["/billing/config"],
    ]);
  });
  it("adds only the two explicit verified operator write adapters and typed client methods", async () => {
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      expect(init?.cache).toBe("no-store");
      return new Response(
        JSON.stringify(
          url.endsWith("/platform/me") ? { role: "operator" } : basisRecord(),
        ),
      );
    });
    vi.stubGlobal("fetch", fetcher);
    const api = new OperatorApi("synthetic-operator", "/fixture");
    const billing = new BillingApi(api);
    await expect(billing.invoiceBasis("workspace", basis)).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
    await api.request("/operator/me");
    await billing.invoiceBasis("workspace", basis);
    expect(fetcher.mock.calls.at(-1)?.[0]).toBe(
      "/fixture/api/v1/control/billing/tenants/workspace/invoice-bases",
    );
    expect(JSON.parse(fetcher.mock.calls.at(-1)?.[1]?.body as string)).toEqual(
      basis,
    );
    await billing.invoiceSnapshot("workspace", {
      id: "snapshot",
      invoice_id: invoice.id,
      basis_id: basis.id,
    });
    expect(fetcher.mock.calls.at(-1)?.[0]).toBe(
      "/fixture/api/v1/control/billing/tenants/workspace/invoice-snapshots",
    );
    await billing.list("workspace", "invoice_snapshot", 0, 10);
    await expect(
      api.request("/billing/tenants/workspace/invoices", {}),
    ).rejects.toThrow();
    api.invalidate();
    await expect(billing.invoiceBasis("workspace", basis)).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(4);
  });
});
