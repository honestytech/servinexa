import { fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "./render";
import OperatorPortal from "../../admin-web/app/page";
import PlatformPage from "../../admin-web/app/platform/page";
import {
  OperatorApi,
  unavailableOperation,
} from "../../admin-web/lib/operator-api";
import { completeOperatorSso } from "../../admin-web/lib/operator-auth";
import { emptyProfile } from "../lib/onboarding";

const profile = {
  ...emptyProfile,
  name: "Reviewed business",
  country: "CD",
  representative_email: "representative@example.test",
};
const snapshot = {
  profile,
  status: "approved",
  revision: 7,
  production_allowed: false,
  review_due_at: 4102444800,
  requirements: ["registration"],
  documents: [
    { category: "registration", expires_at: null, retention_until: 4102444800 },
  ],
  members: [
    {
      id: "0123456789abcdef0123456789abcdef",
      email: "admin@example.test",
      role: "admin",
    },
  ],
};
const reply = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status });
function transport(missingOnboarding = false) {
  const fetcher = vi.fn(
    async (url: string, init?: RequestInit): Promise<Response> => {
      if (new URL(url, "http://localhost").pathname.endsWith("/auth/config"))
        return reply({
          configured: false,
          development: true,
          production_allowed: false,
        });
      if (url.endsWith("/platform/me"))
        return reply({ role: "operator", actor_id: "operator-fixture" });
      if (url.includes("/platform/tenants?"))
        return reply({
          items: [
            { id: "tenant.alpha-1", name: "Reviewed business" },
            ...(missingOnboarding
              ? [{ id: "tenant.unsubmitted", name: "Directory-only business" }]
              : []),
          ],
          total: 51,
        });
      if (url.endsWith("/platform/tenants") && init?.method === "POST")
        return reply(
          {
            id: "tenant.created",
            name: "New tenant",
            production_allowed: false,
          },
          201,
        );
      if (url.endsWith("/members") && init?.method === "POST")
        return reply({
          id: "abcdef0123456789abcdef0123456789",
          email: "viewer@example.test",
          role: "viewer",
          invitation_delivery_enabled: false,
          production_allowed: false,
        });
      if (url.endsWith("/members")) return reply({ items: snapshot.members });
      if (url.endsWith("/production"))
        return reply({
          configured: false,
          production_allowed: false,
          state: "inactive",
          revision: 0,
          expires_at: null,
          blockers: ["PRODUCTION_NOT_CONFIGURED"],
          grants: [],
          candidates: [],
        });
      if (url.includes("/tenant.unsubmitted/"))
        return reply({ error: "ONBOARDING_NOT_FOUND" }, 404);
      if (url.endsWith("/review"))
        return reply({ ...snapshot, revision: 8, status: "needs_information" });
      if (url.includes("/tenant.created/onboarding"))
        return reply({
          ...snapshot,
          profile: { name: "New tenant", country: "" },
          status: "draft",
          revision: 1,
          documents: [],
          members: [],
        });
      if (url.endsWith("/onboarding")) return reply(snapshot);
      throw new Error("Unexpected operator request: " + url);
    },
  );
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}
async function connected() {
  const client = new OperatorApi("operator-fixture", "/admin/servinexa-api");
  await client.request("/operator/me");
  return client;
}
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
});

describe("canonical operator compatibility transport", () => {
  it("keeps every real tenant in a mixed directory when one onboarding record is missing, without inventing verification data", async () => {
    transport(true);
    const client = await connected();
    const page = await client.request<{ items: unknown[]; total: number }>(
      "/customers?limit=50&offset=0",
    );
    expect(page).toEqual({
      items: [
        {
          customer_id: "tenant.alpha-1",
          name: "Reviewed business",
          country: "CD",
          status: "approved",
        },
        {
          customer_id: "tenant.unsubmitted",
          name: "Directory-only business",
          country: null,
          status: null,
          onboarding_missing: true,
        },
      ],
      total: 51,
    });
    await expect(
      client.request("/customers/tenant.unsubmitted"),
    ).rejects.toMatchObject({ status: 404, message: "ONBOARDING_NOT_FOUND" });
    await expect(
      client.request("/customers/tenant.unsubmitted/review", {
        revision: 1,
        status: "under_review",
        reason: "Review requested",
      }),
    ).rejects.toMatchObject({ status: 404, message: "ONBOARDING_NOT_FOUND" });
  });

  it("does not suppress authorization failures or unrelated missing-endpoint errors during directory hydration", async () => {
    const fetcher = transport(),
      client = await connected();
    const directory = {
      items: [{ id: "tenant.alpha-1", name: "Reviewed business" }],
      total: 1,
    };
    for (const [status, error] of [
      [403, "FORBIDDEN"],
      [404, "NOT_FOUND"],
    ] as const) {
      fetcher
        .mockResolvedValueOnce(reply(directory))
        .mockResolvedValueOnce(reply({ error }, status));
      await expect(
        client.request("/customers?limit=50&offset=0"),
      ).rejects.toMatchObject({ status });
    }
  });

  it("verifies the operator role before allowing tenant access", async () => {
    const fetcher = transport();
    const client = new OperatorApi("viewer-fixture");
    await expect(client.request("/customers/tenant.alpha-1")).rejects.toThrow(
      "Operator permission",
    );
    expect(fetcher).not.toHaveBeenCalled();
    fetcher.mockResolvedValueOnce(
      reply({ role: "admin", tenant_id: "tenant.alpha-1" }),
    );
    await expect(client.request("/operator/me")).rejects.toThrow(
      "Operator permission",
    );
    await expect(
      client.request("/customers?limit=50&offset=0"),
    ).rejects.toThrow("Operator permission");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("preserves tenant IDs, pagination and real status/profile data without inventing history or document IDs", async () => {
    const fetcher = transport(),
      client = await connected();
    const page = await client.request<{ items: unknown[]; total: number }>(
      "/customers?limit=50&offset=50",
    );
    expect(page).toEqual({
      items: [
        {
          customer_id: "tenant.alpha-1",
          name: "Reviewed business",
          country: "CD",
          status: "approved",
        },
      ],
      total: 51,
    });
    expect(fetcher).toHaveBeenCalledWith(
      "/admin/servinexa-api/control/api/platform/tenants?limit=50&offset=50",
      expect.objectContaining({
        method: "GET",
        headers: expect.objectContaining({
          Authorization: "Bearer operator-fixture",
        }),
      }),
    );
    const record = await client.request<Record<string, unknown>>(
      "/customers/tenant.alpha-1",
    );
    expect(record).toMatchObject({
      customer_id: "tenant.alpha-1",
      profile,
      revision: 7,
      production_allowed: false,
      documents: snapshot.documents,
      members: snapshot.members,
    });
    expect(record).not.toHaveProperty("events");
    expect((record.documents as object[])[0]).not.toHaveProperty("id");
    expect(
      fetcher.mock.calls.every(([url]) =>
        url.startsWith("/admin/servinexa-api/control/api/platform/"),
      ),
    ).toBe(true);
  });

  it("creates only a tenant name and returns the actual customer-managed profile with no invitation", async () => {
    const fetcher = transport(),
      client = await connected();
    await expect(client.request("/customers", profile)).rejects.toThrow(
      "Only the tenant name",
    );
    const result = await client.request<{
      customer: { profile: typeof profile; status: string };
      invitation: null;
    }>("/customers", { name: "New tenant" });
    expect(result.invitation).toBeNull();
    expect(result.customer.status).toBe("draft");
    expect(result.customer.profile).toEqual({
      ...emptyProfile,
      name: "New tenant",
    });
    expect(fetcher).toHaveBeenCalledWith(
      "/admin/servinexa-api/control/api/platform/tenants",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ name: "New tenant" }),
      }),
    );
  });

  it("forwards the selected revision and decision to the exact tenant and surfaces conflicts", async () => {
    const fetcher = transport(),
      client = await connected();
    const decision = {
      revision: 7,
      status: "needs_information",
      reason: "Confirm registration",
    };
    const result = await client.request<{ revision: number }>(
      "/customers/tenant.alpha-1/review",
      decision,
    );
    expect(result.revision).toBe(8);
    expect(fetcher).toHaveBeenLastCalledWith(
      "/admin/servinexa-api/control/api/platform/tenants/tenant.alpha-1/review",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify(decision),
      }),
    );
    const count = fetcher.mock.calls.length;
    await expect(
      client.request("/customers/tenant.alpha-1/review", {
        ...decision,
        revision: 0,
      }),
    ).rejects.toThrow("INVALID_REVISION");
    expect(fetcher).toHaveBeenCalledTimes(count);
    fetcher.mockResolvedValueOnce(reply({ error: "ONBOARDING_CONFLICT" }, 409));
    await expect(
      client.request("/customers/tenant.alpha-1/review", decision),
    ).rejects.toMatchObject({
      status: 409,
      message: "Verification changed. Refresh before continuing.",
    });
  });

  it("routes member reads/invitations by tenant, preserves roles and never mints credentials", async () => {
    const fetcher = transport(),
      client = await connected();
    expect(await client.request("/customers/tenant.alpha-1/members")).toEqual({
      items: snapshot.members,
    });
    await expect(
      client.request("/customers/tenant.alpha-1/members", {
        email: "viewer@example.test",
        role: "operator",
      }),
    ).rejects.toThrow("INVALID_INVITATION");
    expect(
      await client.request("/customers/tenant.alpha-1/members", {
        email: "viewer@example.test",
        role: "viewer",
      }),
    ).toMatchObject({
      role: "viewer",
      token: null,
      production_allowed: false,
      invitation_delivery_enabled: false,
    });
    expect(fetcher).toHaveBeenLastCalledWith(
      "/admin/servinexa-api/control/api/platform/tenants/tenant.alpha-1/members",
      expect.objectContaining({
        body: JSON.stringify({ email: "viewer@example.test", role: "viewer" }),
      }),
    );
  });

  it("fails closed for unsupported credits, credentials, document operations and cross-tenant path injection", async () => {
    const fetcher = transport(),
      client = await connected();
    for (const [path, body, method] of [
      ["/customers/tenant.alpha-1/credits", undefined, "GET"],
      ["/customers/tenant.alpha-1/credits", { credits: 100 }, "POST"],
      ["/customers/tenant.alpha-1/credentials", {}, "POST"],
      ["/customers/tenant.alpha-1/documents/file", undefined, "GET"],
      ["/customers/tenant.alpha-1/members/member-id", { role: "admin" }, "PUT"],
      ["/customers/tenant.alpha-1/../other", undefined, "GET"],
      ["/customers/tenant%2Fother", undefined, "GET"],
    ] as const)
      await expect(client.request(path, body, method)).rejects.toThrow(
        unavailableOperation,
      );
    await expect(
      client.upload(
        "/customers/tenant.alpha-1/documents",
        new File(["fixture"], "fixture.pdf"),
      ),
    ).rejects.toThrow(unavailableOperation);
    await expect(
      client.download("/customers/tenant.alpha-1/documents/file", "file.pdf"),
    ).rejects.toThrow(unavailableOperation);
    await expect(client.request("/customers/..")).rejects.toThrow(
      "INVALID_TENANT",
    );
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("accepts canonical production booleans but rejects malformed gate values", async () => {
    const fetcher = transport(),
      client = await connected();
    fetcher.mockResolvedValueOnce(
      reply({ ...snapshot, production_allowed: true }),
    );
    await expect(
      client.request("/customers/tenant.alpha-1"),
    ).resolves.toMatchObject({ production_allowed: true });
    fetcher.mockResolvedValueOnce(
      reply({ ...snapshot, production_allowed: "true" }),
    );
    await expect(client.request("/customers/tenant.alpha-1")).rejects.toThrow(
      "Invalid canonical production gate.",
    );
  });
});

describe("canonical operator uses the legacy screen", () => {
  it("keeps guarded registration and confirmed sign-out through the shared review navigation", async () => {
    vi.stubEnv("NEXT_PUBLIC_SERVINEXA_SINGLE_HOST", "true");
    vi.stubGlobal("ResizeObserver", class {
      observe() {}
      unobserve() {}
      disconnect() {}
    });
    const fetcher = transport();
    const original = fetcher.getMockImplementation()!;
    fetcher.mockImplementation(async (url, init) => {
      if (url.endsWith("/platform/me")) return reply({
        role: "operator",
        session_expires_at: Date.now() / 1000 + 300,
      });
      if (url.endsWith("/operator/whatsapp-review")) return reply({ configured: false });
      return original(url, init);
    });
    const signOut = vi.spyOn(OperatorApi.prototype, "signOut")
      .mockRejectedValueOnce(new Error("Fixture logout failure"))
      .mockResolvedValueOnce(undefined);
    render(<OperatorPortal />);
    fireEvent.change(await screen.findByLabelText("Development operator token"), {
      target: { value: "operator-fixture" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Connect operator portal" }));
    await screen.findByRole("heading", { name: "Customer onboarding" });
    fireEvent.click(screen.getByRole("button", { name: "Onboard new customer" }));
    fireEvent.change(screen.getByLabelText("Business name"), { target: { value: "Unsaved customer" } });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(screen.getByRole("button", { name: "Workspaces" }));
    fireEvent.click(screen.getByRole("button", { name: "WhatsApp review" }));
    expect(screen.getByLabelText("Business name")).toHaveValue("Unsaved customer");
    expect(fetcher.mock.calls.some(([url]) => url.endsWith("/operator/whatsapp-review"))).toBe(false);
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "WhatsApp review" }));
    await screen.findByText("Disabled. Protected server configuration and separate operational approval are required.");
    expect(screen.getByText("servinexa")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Français — Passer l’interface en français" }));
    expect(screen.getByRole("button", { name: "Espaces de travail" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "English — Switch interface to English" }));
    expect(screen.getByRole("button", { name: "WhatsApp review" })).toHaveAttribute("aria-current", "page");
    fireEvent.click(screen.getByRole("button", { name: "Workspaces" }));
    expect(screen.getByLabelText("Business name")).toHaveValue("Unsaved customer");
    fireEvent.click(screen.getByRole("button", { name: "WhatsApp review" }));
    await screen.findByText("Disabled. Protected server configuration and separate operational approval are required.");
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Sign out could not be confirmed.");
    expect(screen.getByRole("navigation", { name: "Administration sections" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await screen.findByLabelText("Development operator token");
    expect(signOut).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("navigation", { name: "Administration sections" })).not.toBeInTheDocument();
  });

  it("signs in and shows both directory tenants when one business profile does not exist", async () => {
    vi.stubEnv("NEXT_PUBLIC_SERVINEXA_SINGLE_HOST", "true");
    transport(true);
    render(<OperatorPortal />);
    fireEvent.change(
      await screen.findByLabelText("Development operator token"),
      { target: { value: "operator-fixture" } },
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Connect operator portal" }),
    );
    await screen.findByRole("heading", { name: "Customer onboarding" });
    expect(
      screen.getByRole("row", { name: /Reviewed business/ }),
    ).toBeInTheDocument();
    const unavailable = screen
      .getByRole("row", { name: /Directory-only business/ });
    expect(unavailable).toHaveTextContent("Onboarding record unavailable");
    expect(unavailable).toHaveTextContent(
      "Business profile metadata is unavailable.",
    );
    expect(unavailable).not.toHaveTextContent("approved");
    fireEvent.click(
      screen.getByRole("button", { name: "Review Directory-only business" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "ONBOARDING_NOT_FOUND",
    );
    expect(
      screen.getByRole("heading", { name: "Customer onboarding" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Submitted business details" }),
    ).not.toBeInTheDocument();
  });

  it("keeps the directory but replaces canonical KYC and team forms with workspace approval and historical evidence", async () => {
    vi.stubEnv("NEXT_PUBLIC_SERVINEXA_SINGLE_HOST", "true");
    vi.stubEnv("NEXT_PUBLIC_SERVINEXA_OPERATOR_BASE_PATH", "/admin");
    const fetcher = transport();
    render(<OperatorPortal />);
    fireEvent.change(
      await screen.findByLabelText("Development operator token"),
      { target: { value: "operator-fixture" } },
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Connect operator portal" }),
    );
    await screen.findByRole("heading", { name: "Customer onboarding" });
    expect(
      screen
        .getByRole("row", { name: /Reviewed business/ })
        .closest("table"),
    ).toHaveAccessibleName("Customer verification queue");
    fireEvent.click(
      screen.getByRole("button", { name: "Review Reviewed business" }),
    );
    await screen.findByText("Historical verification details");
    expect(
      screen.getByRole("button", {
        name: "Download verification document",
      }),
    ).toBeDisabled();
    expect(
      screen
        .getByRole("button", { name: "Grant audited AI credits" })
        .closest("fieldset"),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "View user credit ledger" }),
    ).toBeDisabled();
    expect(
      screen.getByText("admin@example.test · Developer", { selector: "p" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Production blocked")).toBeInTheDocument();
    expect(screen.getByText("Production blocked").closest(".catalogue-note")).not.toHaveAttribute("role", "status");
    expect(screen.getByText("tenant.alpha-1").closest("details")).not.toHaveAttribute("open");
    expect(
      screen.queryByText("No verification activity recorded."),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/Available balance:/)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Record user invitation" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Decision")).not.toBeInTheDocument();
    expect(
      await screen.findByRole("button", { name: "Approve workspace" }),
    ).toBeDisabled();
    expect(
      fetcher.mock.calls.every(([url]) =>
        url.startsWith("/admin/servinexa-api/control/api/") ||
        url.startsWith("/admin/servinexa-api/api/v1/control/"),
      ),
    ).toBe(true);
  });

  it("uses the same legacy workspace at /platform and creates no pretend profile/invitation", async () => {
    vi.stubEnv("NEXT_PUBLIC_SERVINEXA_SINGLE_HOST", "true");
    const fetcher = transport();
    render(<PlatformPage />);
    fireEvent.change(
      await screen.findByLabelText("Development operator token"),
      { target: { value: "operator-fixture" } },
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Connect operator portal" }),
    );
    await screen.findByRole("heading", { name: "Customer onboarding" });
    fireEvent.click(
      screen.getByRole("button", { name: "Onboard new customer" }),
    );
    expect(
      screen.queryByLabelText("Representative email"),
    ).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Business name"), {
      target: { value: "New tenant" },
    });
    fireEvent.submit(
      screen.getByRole("button", { name: "Create tenant" }).closest("form")!,
    );
    await screen.findByText(
      "Tenant created without Developer credentials. Production requires separate operator approval.",
    );
    expect(
      screen.queryByRole("heading", { name: "Invitation recorded" }),
    ).not.toBeInTheDocument();
    expect(
      fetcher.mock.calls.filter(([, init]) => init?.method === "POST"),
    ).toHaveLength(1);
  });
});

describe("canonical operator SSO callback", () => {
  it("exchanges only a matching callback through canonical auth without using legacy endpoints", async () => {
    vi.stubEnv("NEXT_PUBLIC_SERVINEXA_OPERATOR_BASE_PATH", "/admin");
    window.history.replaceState(
      null,
      "",
      "/admin?code=test-code&state=state-fixture",
    );
    sessionStorage.setItem(
      "servinexa-operator-sso",
      JSON.stringify({
        verifier: "v".repeat(43),
        nonce: "n".repeat(32),
        state: "state-fixture",
        created: Date.now(),
      }),
    );
    const fetcher = vi.fn(async () => reply({ token: "operator-fixture" }));
    vi.stubGlobal("fetch", fetcher);
    expect(await completeOperatorSso()).toBe("operator-fixture");
    expect(fetcher).toHaveBeenCalledWith(
      "/admin/servinexa-api/control/api/auth/exchange",
      expect.objectContaining({ redirect: "error", method: "POST" }),
    );
    expect(sessionStorage.getItem("servinexa-operator-sso")).toBeNull();
    expect(window.location.search).toBe("");
  });

  it("rejects mismatched callback state without sending an exchange", async () => {
    window.history.replaceState(null, "", "/admin?code=test-code&state=wrong");
    sessionStorage.setItem(
      "servinexa-operator-sso",
      JSON.stringify({
        verifier: "v".repeat(43),
        nonce: "n".repeat(32),
        state: "expected",
        created: Date.now(),
      }),
    );
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    await expect(completeOperatorSso()).rejects.toThrow(
      "SSO state expired or did not match.",
    );
    expect(fetcher).not.toHaveBeenCalled();
  });
});
