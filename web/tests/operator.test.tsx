import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "./render";
import OperatorPortal from "../../admin-web/app/page";
import CreditManagement from "../../admin-web/components/credit-management";
import { emptyProfile, type VerificationCase } from "../lib/onboarding";

vi.mock("@servinexa/api-client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@servinexa/api-client")>(),
  ssoConfiguration: async () => ({ configured: false, development: true }),
  completeSso: async () => null,
  beginSso: vi.fn(),
}));

const record: VerificationCase = {
  customer_id: "fixture-customer", profile: { ...emptyProfile, name: "Fixture business" },
  status: "approved", revision: 1, production_allowed: true, review_due_at: null,
  requirements: [], documents: [], events: [],
  members: [
    { id: "user1", email: "first@example.test", role: "admin" },
    { id: "user2", email: "second@example.test", role: "viewer" },
  ],
};
const run = async (operation: () => Promise<void>) => { await operation(); };
afterEach(() => vi.restoreAllMocks());

describe("operator usability safeguards", () => {
  it("uses a localized customer table, preserves authored names and returns from an empty later page", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { clipboard: { writeText } }));
    const fetchMock = vi.fn(async (url: string) => new Response(JSON.stringify({
      items: url.includes("offset=50") ? [] : Array.from({ length: 50 }, (_, index) => ({
        customer_id: `fixture-${index}`,
        name: index === 0 ? "Équipe {0}" : `Business ${index}`,
        country: null,
        status: index === 0 ? null : "draft",
        onboarding_missing: index === 0,
      })),
    }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<OperatorPortal />);
    expect(screen.getByText("servinexa")).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Operator navigation" })).toBeInTheDocument();
    fireEvent.change(await screen.findByLabelText("Development operator token"), { target: { value: "fixture-operator-token" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect operator portal" }));
    const table = await screen.findByRole("table", { name: "Customer verification queue" });
    expect(within(table).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["Customer", "Verification", "Business profile", "Actions"]);
    const row = within(table).getByRole("row", { name: /Équipe/ });
    expect(row).toHaveTextContent("Onboarding record unavailable");
    expect(row).toHaveTextContent("Business profile metadata is unavailable.");
    expect(row).not.toHaveTextContent("approved");
    const details = within(row).getByText("fixture-0").closest("details")!;
    expect(details).not.toHaveAttribute("open");
    fireEvent.click(within(row).getByText("Technical details"));
    fireEvent.click(within(row).getByRole("button", { name: "Copy Customer ID for Équipe {0}" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("fixture-0"));
    fireEvent.click(screen.getByRole("button", { name: "Français — Passer l’interface en français" }));
    expect(screen.getByRole("button", { name: "Examiner Équipe {0}" })).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "File de vérification des clients" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "English — Switch interface to English" }));
    fireEvent.click(screen.getByRole("button", { name: "Next customers" }));
    await screen.findByRole("heading", { name: "No customers on this page." });
    expect(screen.getByRole("button", { name: "Next customers" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Previous customers" }));
    await screen.findByRole("table", { name: "Customer verification queue" });
    expect(fetchMock.mock.calls.some(([url]) => url.includes("offset=50"))).toBe(true);
  });
  it("keeps unsaved registration on cancelled exits and returns to the queue on confirmed cancellation", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ items: [] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<OperatorPortal />);
    fireEvent.change(await screen.findByLabelText("Development operator token"), { target: { value: "fixture-operator-token" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect operator portal" }));
    await screen.findByRole("heading", { name: "Customer onboarding" });
    expect(screen.getByRole("heading", { name: "No customers to review yet" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "Customer pages" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Onboard new customer" }));
    fireEvent.change(screen.getByLabelText("Business name"), { target: { value: "Unsaved business" } });
    expect(screen.getByRole("button", { name: "Onboard new customer" })).toBeDisabled();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(screen.getByRole("button", { name: "Cancel onboarding" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(screen.getByLabelText("Business name")).toHaveValue("Unsaved business");
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Cancel onboarding" }));
    expect(screen.getByRole("heading", { name: "Customer onboarding" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Business name")).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.every(([, init]) => !init || (init as RequestInit).method === "GET")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Onboard new customer" }));
    fireEvent.change(screen.getByLabelText("Business name"), { target: { value: "Second unsaved business" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    fireEvent.change(screen.getByLabelText("Development operator token"), { target: { value: "fixture-operator-token" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect operator portal" }));
    await screen.findByRole("heading", { name: "Customer onboarding" });
    expect(screen.queryByLabelText("Business name")).not.toBeInTheDocument();
  });
  it("shows a selected user's balance and empty ledger, and clears both and the grant reason on user changes", async () => {
    const api = { request: vi.fn()
      .mockResolvedValueOnce({ balance: 42, items: [], pending: [] })
      .mockResolvedValueOnce({ balance: 8, items: [{ id: "entry", action: "credits.granted", delta: 8, reason: "Fixture allocation", created_at: 1700000000 }], pending: [] }) };
    render(<CreditManagement api={api} record={record} busy={false} run={run} onNotice={vi.fn()} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Customer user" }), { target: { value: "user1" } });
    fireEvent.click(screen.getByRole("button", { name: "View user credit ledger" }));
    expect(await screen.findByText("Available balance: 42 credits.")).toBeInTheDocument();
    expect(screen.getByText("No credit activity recorded for this user.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Payment reference or promotional reason"), { target: { value: "First user allocation" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Customer user" }), { target: { value: "user2" } });
    expect(screen.queryByText("Available balance: 42 credits.")).not.toBeInTheDocument();
    expect(screen.queryByText("No credit activity recorded for this user.")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Payment reference or promotional reason")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Grant audited AI credits" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "View user credit ledger" }));
    expect(await screen.findByText("Available balance: 8 credits.")).toBeInTheDocument();
    expect(screen.getByText("Fixture allocation")).toBeInTheDocument();
    expect(api.request.mock.lastCall![0]).toContain("member%3Auser2");
  });
  it("updates the inline balance after a grant without continuing to display an outdated ledger", async () => {
    const api = { request: vi.fn()
      .mockResolvedValueOnce({ balance: 5, items: [{ id: "entry", action: "credits.granted", delta: 5, reason: "Old allocation", created_at: 1700000000 }], pending: [] })
      .mockResolvedValueOnce({ balance: 105 }) };
    render(<CreditManagement api={api} record={record} busy={false} run={run} onNotice={vi.fn()} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Customer user" }), { target: { value: "user1" } });
    fireEvent.click(screen.getByRole("button", { name: "View user credit ledger" }));
    await screen.findByText("Old allocation");
    fireEvent.change(screen.getByLabelText("Payment reference or promotional reason"), { target: { value: "New allocation" } });
    fireEvent.submit(screen.getByRole("button", { name: "Grant audited AI credits" }).closest("form")!);
    await waitFor(() => expect(screen.getByText("Available balance: 105 credits.")).toBeInTheDocument());
    expect(screen.queryByText("Old allocation")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Payment reference or promotional reason")).toHaveValue("");
  });
  it("requires explicit reconciliation confirmation and refreshes the ledger after settlement", async () => {
    const api = { request: vi.fn()
      .mockResolvedValueOnce({ balance: 5, items: [], pending: [{ id: "request1", state: "reconciliation_required", reserved: 3, created_at: 1700000000 }] })
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ balance: 6, items: [], pending: [] }) };
    render(<CreditManagement api={api} record={record} busy={false} run={run} onNotice={vi.fn()} />);
    fireEvent.change(screen.getByRole("combobox", { name: "Customer user" }), { target: { value: "user1" } });
    fireEvent.click(screen.getByRole("button", { name: "View user credit ledger" }));
    await screen.findByRole("heading", { name: "Reserved credits awaiting reconciliation" });
    for (const [label, value] of [["Verified input tokens", "12"], ["Verified output tokens", "5"], ["Cached input tokens", "3"], ["Evidence reference and reason", "Fixture provider usage"]]) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    }
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const form = screen.getByRole("button", { name: "Reconcile reserved credits" }).closest("form")!;
    fireEvent.submit(form);
    expect(api.request).toHaveBeenCalledTimes(1);
    confirm.mockReturnValue(true);
    fireEvent.submit(form);
    await screen.findByText("Available balance: 6 credits.");
    expect(api.request).toHaveBeenNthCalledWith(2, "/customers/fixture-customer/credits/request1/reconcile", {
      input_tokens: 12, output_tokens: 5, cached_tokens: 3, reason: "Fixture provider usage",
    });
    expect(screen.queryByRole("heading", { name: "Reserved credits awaiting reconciliation" })).not.toBeInTheDocument();
  });
});
