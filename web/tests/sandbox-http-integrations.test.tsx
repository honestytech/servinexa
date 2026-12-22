import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ControlClient } from "@servinexa/api-client";
import SandboxHttpIntegrations from "../components/sandbox-http-integrations";
import { render } from "./render";
import { languagePreference } from "../lib/locale";

function fixture(environment = "sandbox") {
  const saved = {
    id: "a".repeat(32),
    mode: "http",
    name: "Owned provider test API",
  };
  const client = {
    request: vi.fn(async (path: string) =>
      path.includes("/integrations") ? { items: [saved] } : { environment },
    ),
    sandboxHttpPolicy: vi.fn(async () => ({
      enabled: true,
      origins: ["https://provider.test"],
      egress: [{ origin: "https://provider.test", addresses: ["8.8.8.8"] }],
      limits: { tests_per_day: 100, tests_per_minute: 10 },
    })),
    configureHttp: vi.fn(async () => saved),
    sandboxCredential: vi.fn(async () => ({ configured: true })),
    sandboxHttpTest: vi.fn(
      async (
        _app: string,
        _integration: string,
        request: { test_id: string },
      ) => ({
        test_id: request.test_id,
        environment: "sandbox",
        status: "succeeded",
        replay: false,
      }),
    ),
    sandboxHttpTestResult: vi.fn(
      async (_app: string, _integration: string, test: string) => ({
        test_id: test,
        environment: "sandbox",
        status: "succeeded",
        replay: true,
      }),
    ),
  };
  return { client, api: client as unknown as ControlClient };
}

describe("scoped Sandbox API test controls", () => {
  it.each(["application", "policy", "integrations"])(
    "shows a %s initialization failure and retries without dispatch",
    async (failure) => {
      const { client, api } = fixture();
      let failed = true;
      const originalRequest = client.request.getMockImplementation()!;
      const originalPolicy = client.sandboxHttpPolicy.getMockImplementation()!;
      client.request.mockImplementation(async (path) => {
        if (
          failed &&
          ((failure === "application" && path.includes("/studio/apps/")) ||
            (failure === "integrations" && path.includes("/integrations")))
        )
          throw new Error("Synthetic initialization failure");
        return originalRequest(path);
      });
      client.sandboxHttpPolicy.mockImplementation(async () => {
        if (failed && failure === "policy")
          throw new Error("Synthetic policy failure");
        return originalPolicy();
      });
      render(
        <SandboxHttpIntegrations
          client={api}
          application="owned-app"
          editable
        />,
      );
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "API integration settings could not be loaded",
      );
      expect(
        screen.queryByRole("button", { name: "Send real Sandbox test" }),
      ).not.toBeInTheDocument();
      failed = false;
      fireEvent.click(
        screen.getByRole("button", { name: "Retry loading integrations" }),
      );
      await screen.findByLabelText("Saved HTTP integration");
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      expect(client.sandboxHttpTest).not.toHaveBeenCalled();
      expect(client.sandboxCredential).not.toHaveBeenCalled();
    },
  );
  it("explains the live-API activation prerequisite without sending any request", async () => {
    const { client, api } = fixture();
    client.sandboxHttpPolicy.mockResolvedValue({
      enabled: false,
      origins: [],
      egress: [],
      limits: { tests_per_day: 100, tests_per_minute: 10 },
    });
    render(
      <SandboxHttpIntegrations client={api} application="owned-app" editable />,
    );
    await screen.findByText(
      /Use an HTTPS-enabled Sandbox/,
    );
    expect(
      screen.queryByRole("button", { name: "Send real Sandbox test" }),
    ).not.toBeInTheDocument();
    expect(client.sandboxHttpTest).not.toHaveBeenCalled();
    expect(client.sandboxCredential).not.toHaveBeenCalled();
  });
  it("requires explicit consent, keeps credentials write-only and uses a non-dispatching result check", async () => {
    const { client, api } = fixture();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    render(
      <SandboxHttpIntegrations client={api} application="owned-app" editable />,
    );
    fireEvent.change(await screen.findByLabelText("Saved HTTP integration"), {
      target: { value: "a".repeat(32) },
    });
    expect(client.request).toHaveBeenCalledWith(
      "/connect/apps/owned-app/integrations?mode=http",
    );
    const send = await screen.findByRole("button", {
      name: "Send real Sandbox test",
    });
    fireEvent.click(send);
    expect(client.sandboxHttpTest).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Test credential value"), {
      target: { value: "synthetic-provider-test-secret" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Store test credential" }),
    );
    await waitFor(() =>
      expect(client.sandboxCredential).toHaveBeenCalledWith(
        "owned-app",
        "a".repeat(32),
        "CONNECTOR_TEST_KEY",
        "synthetic-provider-test-secret",
      ),
    );
    await waitFor(() =>
      expect(screen.getByLabelText("Test credential value")).toHaveValue(""),
    );
    expect(client.configureHttp).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(send);
    await screen.findByText(
      "Test succeeded. Provider bodies and credentials are withheld.",
    );
    expect(client.sandboxHttpTest).toHaveBeenCalledTimes(1);
    const payload = client.sandboxHttpTest.mock.calls[0]![2];
    expect(payload).toMatchObject({ confirmed: true, inputs: "{}" });
    fireEvent.click(
      screen.getByRole("button", {
        name: "Check this test without sending again",
      }),
    );
    await waitFor(() =>
      expect(client.sandboxHttpTestResult).toHaveBeenCalledWith(
        "owned-app",
        "a".repeat(32),
        payload.test_id,
      ),
    );
    expect(client.sandboxHttpTest).toHaveBeenCalledTimes(1);
    expect(document.body).not.toHaveTextContent(
      "synthetic-provider-test-secret",
    );
    confirm.mockRestore();
  });

  it("keeps Production hidden and never loads credentials or runs requests on selection", async () => {
    const { client, api } = fixture("production");
    render(
      <SandboxHttpIntegrations
        client={api}
        application="production-app"
        editable
      />,
    );
    await waitFor(() => expect(client.sandboxHttpPolicy).toHaveBeenCalled());
    expect(
      screen.queryByText("Sandbox API integrations"),
    ).not.toBeInTheDocument();
    expect(client.sandboxCredential).not.toHaveBeenCalled();
    expect(client.sandboxHttpTest).not.toHaveBeenCalled();
  });

  it("preserves sample JSON text without rounding numeric provider inputs", async () => {
    const { client, api } = fixture();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    render(
      <SandboxHttpIntegrations client={api} application="owned-app" editable />,
    );
    fireEvent.change(await screen.findByLabelText("Saved HTTP integration"), {
      target: { value: "a".repeat(32) },
    });
    const raw = '{"identifier":9007199254740993,"epoch":1700000000.25}';
    fireEvent.change(screen.getByLabelText("Sample API inputs"), {
      target: { value: raw },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Send real Sandbox test" }),
    );
    await waitFor(() =>
      expect(client.sandboxHttpTest.mock.calls[0]?.[2]).toMatchObject({
        inputs: raw,
      }),
    );
    confirm.mockRestore();
  });

  it("localizes its dedicated feature in French without changing authored provider names", async () => {
    window.localStorage.setItem(languagePreference, "fr");
    const { api } = fixture();
    render(
      <SandboxHttpIntegrations
        client={api}
        application="owned-app"
        editable={false}
      />,
    );
    expect(
      await screen.findByText("Intégrations d’API en bac à sable"),
    ).toBeInTheDocument();
    const selection = screen.getByLabelText("Intégration HTTP enregistrée");
    fireEvent.change(selection, { target: { value: "a".repeat(32) } });
    expect(
      await screen.findByRole("button", {
        name: "Envoyer un essai réel en bac à sable",
      }),
    ).toBeDisabled();
    expect(
      screen.getByRole("option", { name: "Owned provider test API" }),
    ).toBeInTheDocument();
  });
});
