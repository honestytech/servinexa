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
  it("saves, uploads original bytes and submits through the canonical backend without selecting an app", async () => {
    let saved = {
      ...record,
      documents_configured: true,
      requirements: ["business_registration", "representative_authorization"],
    };
    vi.stubGlobal("confirm", vi.fn().mockReturnValue(true));
    const fetcher = vi.fn(async (url: string, init: RequestInit) => {
      expect(url.startsWith("/servinexa-api/control/api/platform/")).toBe(true);
      if (url.endsWith("/me"))
        return Response.json({ role: "admin", tenant_id: record.customer_id });
      if (init.method === "PUT") {
        const body = JSON.parse(String(init.body));
        expect(body).toEqual({
          revision: 1,
          profile: { ...record.profile, name: "Canonical business" },
        });
        saved = { ...saved, profile: body.profile, revision: 2 };
      } else if (url.includes("/onboarding/documents?")) {
        expect(init.body).toBeInstanceOf(File);
        expect(init.headers).toMatchObject({
          "Content-Type": "application/pdf",
        });
        expect(url).toContain("category=business_registration&revision=2");
        saved = {
          ...saved,
          revision: 3,
          documents: [
            {
              id: "a".repeat(32),
              category: "business_registration",
              content_type: "application/pdf",
              size: 20,
              created_at: 1700000000,
              expires_at: null,
            },
          ],
        };
      } else if (url.endsWith("/onboarding/submit")) {
        expect(JSON.parse(String(init.body))).toEqual({ revision: 3 });
        saved = { ...saved, status: "submitted", revision: 4 };
      }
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
    await screen.findByLabelText("Business name");
    fireEvent.change(screen.getByLabelText("Business name"), {
      target: { value: "Canonical business" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Save business profile" }),
    );
    await screen.findByText(
      "Profile saved. Submit it for review after uploading documents.",
    );
    fireEvent.change(screen.getByLabelText("Document file"), {
      target: {
        files: [
          new File(["%PDF-1.7\nsynthetic"], "original.pdf", {
            type: "application/pdf",
          }),
        ],
      },
    });
    fireEvent.submit(
      screen
        .getByRole("button", { name: "Upload private document" })
        .closest("form")!,
    );
    await screen.findByRole("listitem", { name: "Private document uploaded." });
    fireEvent.click(screen.getByRole("button", { name: "Submit for review" }));
    await screen.findByRole("listitem", {
      name: "Submitted for operator review.",
    });
    expect(screen.getByLabelText("Document file")).toBeDisabled();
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
