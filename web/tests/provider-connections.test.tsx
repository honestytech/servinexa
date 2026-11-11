import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ControlClient } from "@servinexa/api-client";
import type { ProviderConnection } from "@servinexa/contracts";
import ProviderConnections from "../components/provider-connections";
import { render } from "./render";
import { languagePreference } from "../lib/locale";

function fixture(configured = true, canConfigure = true) {
  let connection: ProviderConnection = {
    id: "a".repeat(32),
    application_id: "owned-app",
    environment: "sandbox",
    revision: 1,
    name: "Owned carrier",
    provider: "ussd_xmlrpc",
    assets: { service_key: "123" },
    provider_reference: "synthetic-agreement",
    provider_approved: true,
    expires_at: 2000000000,
    credential_slots: [],
    changed_at: 1000,
    changed_by: "owned-developer",
    execution_enabled: false,
  };
  const request = vi.fn(
    async (path: string, data?: Record<string, unknown>, method?: string) => {
      if (path.endsWith("/config"))
        return {
          configured,
          can_configure: canConfigure,
          providers: { ussd_xmlrpc: ["gateway_secret"] },
        };
      if (path.endsWith("/credential")) {
        expect(method).toBe("PUT");
        connection = {
          ...connection,
          revision: connection.revision + 1,
          credential_slots: data!.value === null ? [] : ["gateway_secret"],
        };
        return connection;
      }
      return { items: [connection] };
    },
  );
  return { request, client: { request } as unknown as ControlClient };
}
describe("provider onboarding", () => {
  it("does not offer write access to restricted legacy memberships", async () => {
    const { request, client } = fixture(true, false);
    render(
      <ProviderConnections client={client} application="owned-app" editable />,
    );
    expect(
      await screen.findByText(
        "Provider changes require this workspace's Developer account.",
      ),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Save provider configuration" }),
    ).toBeDisabled();
    expect(
      request.mock.calls.filter((call) => call[1] !== undefined),
    ).toHaveLength(0);
  });
  it("loads scoped metadata without credentials or traffic, then rotates and revokes write-only values", async () => {
    const { request, client } = fixture();
    render(
      <ProviderConnections client={client} application="owned-app" editable />,
    );
    fireEvent.change(await screen.findByLabelText("Provider connection"), {
      target: { value: "a".repeat(32) },
    });
    expect(
      request.mock.calls.filter((call) => call[1] !== undefined),
    ).toHaveLength(0);
    fireEvent.change(screen.getByLabelText("Credential slot"), {
      target: { value: "gateway_secret" },
    });
    fireEvent.change(screen.getByLabelText("New provider credential"), {
      target: { value: "owned-synthetic-secret" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Rotate provider credential" }),
    );
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith(
        "/connect/apps/owned-app/providers/" + "a".repeat(32) + "/credential",
        {
          revision: 1,
          slot: "gateway_secret",
          value: "owned-synthetic-secret",
        },
        "PUT",
      ),
    );
    await waitFor(() =>
      expect(screen.getByLabelText("New provider credential")).toHaveValue(""),
    );
    expect(document.body).not.toHaveTextContent("owned-synthetic-secret");
    expect(
      screen.getByText(
        "Provider configuration saved. No channel has been activated.",
      ),
    ).toBeVisible();
    fireEvent.change(screen.getByLabelText("Credential slot"), {
      target: { value: "gateway_secret" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Revoke provider credential" }),
    );
    await waitFor(() =>
      expect(request).toHaveBeenLastCalledWith(
        "/connect/apps/owned-app/providers/" + "a".repeat(32) + "/credential",
        { revision: 2, slot: "gateway_secret", value: null },
        "PUT",
      ),
    );
  });
  it("keeps unavailable installation features disabled and explains the boundary in French", async () => {
    localStorage.setItem(languagePreference, "fr");
    const { request, client } = fixture(false);
    render(
      <ProviderConnections client={client} application="owned-app" editable />,
    );
    expect(
      await screen.findByText(
        "La configuration des fournisseurs est désactivée pour cette installation.",
      ),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", {
        name: "Enregistrer la configuration du fournisseur",
      }),
    ).not.toBeInTheDocument();
    expect(request).toHaveBeenCalledTimes(1);
  });
});
