import { afterEach, describe, expect, it, vi } from "vitest";
import type { ControlIdentity } from "@servinexa/contracts";
import { createApp } from "../../apps/api/src/app.js";
import { ControlRejected } from "../../apps/api/src/application/control-policy.js";
import { registerProviderOnboarding } from "../../apps/api/src/http/provider-onboarding.js";
import type { ProviderOnboarding } from "../../apps/api/src/infrastructure/provider-onboarding.js";

const actor: ControlIdentity = {
  actor_id: "synthetic-developer",
  tenant_id: "synthetic-workspace",
  role: "admin",
  development: false,
  production_allowed: false,
};
const application = "a".repeat(32);
const connection = "b".repeat(32);
const apps: ReturnType<typeof createApp>[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

describe.each(["", "/api/v1"])("provider readiness route (%s)", (prefix) => {
  function fixture(enabled = true, authenticated = true) {
    const app = createApp();
    apps.push(app);
    const result = {
      connection_id: connection,
      revision: 1,
      environment: "production",
      configuration_ready: false,
      missing_credentials: ["access_token"],
      issues: ["credentials_required"],
      execution_enabled: false,
    };
    const readiness = vi.fn(async () => result);
    app.register(
      async (scope) => {
        registerProviderOnboarding(
          scope,
          () => {
            if (!authenticated) throw new ControlRejected(401, "AUTH_REQUIRED");
            return actor;
          },
          enabled
            ? ({ readiness } as unknown as ProviderOnboarding)
            : undefined,
        );
      },
      { prefix },
    );
    return {
      app,
      readiness,
      result,
      url: `${prefix}/control/api/connect/apps/${application}/providers/${connection}/readiness`,
    };
  }

  it("serves readiness before any configuration write", async () => {
    const { app, readiness, result, url } = fixture();
    const response = await app.inject(url);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(result);
    expect(readiness).toHaveBeenCalledExactlyOnceWith(
      actor,
      application,
      connection,
    );
  });

  it("requires authentication before reading provider readiness", async () => {
    const { app, readiness, url } = fixture(true, false);
    const response = await app.inject(url);
    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ error: "AUTH_REQUIRED" });
    expect(readiness).not.toHaveBeenCalled();
  });

  it("keeps the readiness route explicitly disabled with provider onboarding", async () => {
    const { app, readiness, url } = fixture(false);
    const response = await app.inject(url);
    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ error: "PROVIDER_ONBOARDING_DISABLED" });
    expect(readiness).not.toHaveBeenCalled();
  });
});
