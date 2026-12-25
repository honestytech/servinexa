import { fireEvent, screen, waitFor } from "@testing-library/react";
import { render } from "./render";
import { afterEach, describe, expect, it, vi } from "vitest";
import CustomerOnboarding from "../components/customer-onboarding";
import { Api } from "../lib/api";
import type { Identity } from "../lib/menu";
import type { VerificationCase } from "../lib/onboarding";
import { ControlWorkspace } from "../lib/control-workspace";

const identity: Identity = {
  role: "admin",
  can_edit: true,
  can_publish: false,
  ai_configured: false,
  production_allowed: false,
  customer: { id: "customer_fixture", name: "Example business" },
};
const record: VerificationCase = {
  customer_id: "customer_fixture",
  revision: 1,
  status: "draft",
  production_allowed: false,
  review_due_at: null,
  profile: {
    name: "Example business",
    country: "CD",
    registration_number: "EXAMPLE-1",
    business_address: "Example address",
    representative_name: "Example representative",
    representative_email: "representative@example.test",
    service_description: "Information service",
  },
  requirements: [
    { id: "registration", label: "Business registration", required: true },
  ],
  documents: [],
  events: [],
  members: [],
};
afterEach(() => vi.unstubAllGlobals());

describe("customer verification", () => {
  it("shows external approval and next steps through the canonical backend without a KYC form or uploads", async () => {
    const saved = {
      ...record,
      approval_mode: "external",
      workspace_approval: null,
      workspace_approval_current: false,
      documents_configured: false,
      requirements: ["business_registration", "representative_authorization"],
    };
    const fetcher = vi.fn(async (url: string, init: RequestInit) => {
      expect(init.method ?? "GET").toBe("GET");
      if (url.endsWith("/me"))
        return Response.json({ role: "admin", tenant_id: record.customer_id });
      if (url.endsWith("/commercial/config"))
        return Response.json({ configured: false });
      return Response.json(saved);
    });
    vi.stubGlobal("fetch", fetcher);
    render(
      <CustomerOnboarding
        api={new ControlWorkspace("synthetic-session")}
        identity={identity}
        onBack={vi.fn()}
      />,
    );
    await screen.findByText("Workspace approval required");
    expect(screen.queryByLabelText("Business name")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Document file")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Submit for review" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("Workspace commercial offers"),
    ).not.toBeInTheDocument();
    expect(
      fetcher.mock.calls.some(([url]) => url.includes("/commercial/")),
    ).toBe(false);
    expect(
      screen.getByText(
        /Build and test in Sandbox. Contact Servinexa when you are ready to go live/,
      ),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("button", {
        name: "Français — Passer l’interface en français",
      }),
    );
    expect(
      screen.getByText("Approbation de l’espace requise"),
    ).toBeInTheDocument();
    expect(
      fetcher.mock.calls.every(
        ([url]) => !url.includes("/admin/api") && !url.includes("/studio/apps"),
      ),
    ).toBe(true);
  });
  it("saves a profile with its revision and locks it after explicit submission", async () => {
    let saved = structuredClone(record);
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      if (init.method === "PUT") {
        const body = JSON.parse(String(init.body));
        expect(body.revision).toBe(1);
        saved = {
          ...saved,
          profile: { ...saved.profile, name: body.name },
          revision: 2,
        };
      } else if (init.method === "POST") {
        expect(JSON.parse(String(init.body)).revision).toBe(2);
        saved = { ...saved, status: "submitted", revision: 3 };
      }
      return new Response(JSON.stringify(saved), { status: 200 });
    });
    vi.stubGlobal("fetch", fetch);
    vi.stubGlobal("confirm", vi.fn().mockReturnValue(true));
    render(
      <CustomerOnboarding
        api={new Api("test-invited-user")}
        identity={identity}
        onBack={vi.fn()}
      />,
    );
    await screen.findByLabelText("Business name");
    fireEvent.change(screen.getByLabelText("Business name"), {
      target: { value: "Updated business" },
    });
    expect(
      screen.getByRole("button", { name: "Submit for review" }),
    ).toBeDisabled();
    fireEvent.click(
      screen.getByRole("button", { name: "Save business profile" }),
    );
    await screen.findByText(
      "Profile saved. Submit it for review after uploading documents.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Submit for review" }));
    await screen.findByText("Submitted for operator review.");
    expect(screen.getByLabelText("Business name")).toBeDisabled();
    expect(screen.getByLabelText("Document file")).toBeDisabled();
    expect(
      fetch.mock.calls.filter(([, init]) => init.method !== "GET"),
    ).toHaveLength(2);
  });

  it("guards the shell's Sign out with the unsaved-profile prompt and shows shell errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(record), { status: 200 })),
    );
    const confirm = vi.fn().mockReturnValue(false);
    vi.stubGlobal("confirm", confirm);
    const logout = vi.fn();
    const props = {
      api: new Api("test-invited-user"),
      identity,
      onBack: vi.fn(),
      topbar: (page: { busy: boolean; confirmLeave: () => boolean }) => (
        <button
          type="button"
          disabled={page.busy}
          onClick={() => {
            if (page.confirmLeave()) logout();
          }}
        >
          Sign out
        </button>
      ),
    };
    const view = render(<CustomerOnboarding {...props} />);
    await screen.findByLabelText("Business name");
    fireEvent.change(screen.getByLabelText("Business name"), {
      target: { value: "Edited business" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(confirm).toHaveBeenCalledWith(
      "Discard unsaved business profile changes?",
    );
    expect(logout).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Business name")).toHaveValue(
      "Edited business",
    );
    view.rerender(
      <CustomerOnboarding
        {...props}
        shellError="Sign out could not be confirmed. Retry before closing this page."
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Sign out could not be confirmed. Retry before closing this page.",
    );
  });

  it("keeps viewers read-only and reports backend rejection without losing profile edits", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async (_url: string, init: RequestInit) =>
          new Response(
            JSON.stringify(
              init.method === "PUT"
                ? { detail: "Onboarding changed. Refresh before continuing." }
                : record,
            ),
            { status: init.method === "PUT" ? 409 : 200 },
          ),
      ),
    );
    const rendered = render(
      <CustomerOnboarding
        api={new Api("test-viewer")}
        identity={{ ...identity, role: "viewer" }}
        onBack={vi.fn()}
      />,
    );
    await screen.findByLabelText("Business name");
    expect(screen.getByLabelText("Business name")).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Submit for review" }),
    ).toBeDisabled();
    rendered.unmount();
    render(
      <CustomerOnboarding
        api={new Api("test-admin")}
        identity={identity}
        onBack={vi.fn()}
      />,
    );
    await screen.findByLabelText("Business name");
    fireEvent.change(screen.getByLabelText("Business name"), {
      target: { value: "Unsaved business" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Save business profile" }),
    );
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Onboarding changed"),
    );
    expect(screen.getByLabelText("Business name")).toHaveValue(
      "Unsaved business",
    );
  });
});
