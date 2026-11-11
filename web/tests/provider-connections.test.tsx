import { act, fireEvent, screen, waitFor } from "@testing-library/react";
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
      if (path.endsWith("/readiness"))
        return {
          connection_id: connection.id,
          revision: connection.revision,
          environment: connection.environment,
          configuration_ready:
            connection.credential_slots.includes("gateway_secret"),
          missing_credentials: connection.credential_slots.includes(
            "gateway_secret",
          )
            ? []
            : ["gateway_secret"],
          issues: [],
          execution_enabled: false,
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
  return {
    connection,
    request,
    client: { request } as unknown as ControlClient,
  };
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
    await screen.findByText(
      "Configuration is incomplete or expired. Check provider approval and required credentials.",
    );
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
    await screen.findByText(
      "Configuration complete; qualification and activation remain separate.",
    );
    fireEvent.change(screen.getByLabelText("Credential slot"), {
      target: { value: "gateway_secret" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Revoke provider credential" }),
    );
    await waitFor(() =>
      expect(
        request.mock.calls.filter((call) => call[1] !== undefined).at(-1),
      ).toEqual([
        "/connect/apps/owned-app/providers/" + "a".repeat(32) + "/credential",
        { revision: 2, slot: "gateway_secret", value: null },
        "PUT",
      ]),
    );
  });
  it("ignores an old application's pending credential write after switching apps", async () => {
    const { request, client, connection } = fixture();
    const original = request.getMockImplementation()!;
    let finish: (value: ProviderConnection) => void = () => {};
    const pending = new Promise<ProviderConnection>((resolve) => {
      finish = resolve;
    });
    request.mockImplementation(async (path, data, method) => {
      if (method === "PUT") return pending;
      if (path === "/connect/apps/next-app/providers") return { items: [] };
      return original(path, data, method);
    });
    const { rerender } = render(
      <ProviderConnections client={client} application="owned-app" editable />,
    );
    fireEvent.change(await screen.findByLabelText("Provider connection"), {
      target: { value: connection.id },
    });
    fireEvent.change(screen.getByLabelText("Credential slot"), {
      target: { value: "gateway_secret" },
    });
    fireEvent.change(screen.getByLabelText("New provider credential"), {
      target: { value: "synthetic-old-app-credential" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Rotate provider credential" }),
    );
    await waitFor(() =>
      expect(request.mock.calls.some((call) => call[2] === "PUT")).toBe(true),
    );
    rerender(
      <ProviderConnections client={client} application="next-app" editable />,
    );
    await screen.findByLabelText("Provider connection");
    await act(async () => {
      finish({
        ...connection,
        revision: 2,
        credential_slots: ["gateway_secret"],
      });
      await pending;
    });
    expect(screen.getByLabelText("Provider connection")).toHaveValue("");
    expect(screen.queryByLabelText("New provider credential")).not.toBeInTheDocument();
    expect(
      screen.queryByText(
        "Provider configuration saved. No channel has been activated.",
      ),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("option", { name: "Owned carrier" }),
    ).not.toBeInTheDocument();
  });
  it("shows configuration readiness in French without claiming channel activation", async () => {
    localStorage.setItem(languagePreference, "fr");
    const { client } = fixture();
    render(
      <ProviderConnections client={client} application="owned-app" editable />,
    );
    fireEvent.change(await screen.findByLabelText("Connexion fournisseur"), {
      target: { value: "a".repeat(32) },
    });
    expect(await screen.findByText(/Configuration incomplète/)).toBeVisible();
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
