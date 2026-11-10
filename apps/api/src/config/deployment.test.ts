import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { simulationAdapters } from "../simulation/adapters.js";
import { deploymentConfig, deploymentEnvironment } from "./deployment.js";

function syntheticDemoEnv(): NodeJS.ProcessEnv {
  const key = () => randomBytes(32).toString("hex");
  return {
    NODE_ENV: "development",
    SERVINEXA_MODE: "private_demo",
    DEPLOY_ID: "servinexa-demo-fixture",
    POSTGRES_HOST: "database",
    POSTGRES_PORT: "5432",
    POSTGRES_DB: "servinexa_demo",
    POSTGRES_USER: "servinexa_demo",
    POSTGRES_PASSWORD: "demo-database-" + key(),
    DEMO_ADMIN_TOKEN: "demo-admin-" + key(),
    DEMO_OPERATOR_TOKEN: "demo-operator-" + key(),
    DEMO_CHAT_TOKEN: "demo-chat-" + key(),
    DEMO_CARRIER_TOKEN: "demo-carrier-" + key(),
    DEMO_EXECUTION_KEY: key(),
    DEMO_WHATSAPP_KEY: key(),
  };
}

describe("explicit synthetic deployment configuration", () => {
  it("does not allow neutral bootstrap composition to trust simulation identities in production", () => {
    const config = deploymentConfig(syntheticDemoEnv());
    vi.stubEnv("NODE_ENV", "production");
    try {
      expect(() => simulationAdapters(config)).toThrow(
        "Development identity is forbidden in production",
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it.each([
    { NODE_ENV: "production" },
    { SERVINEXA_MODE: "production" },
    { POSTGRES_HOST: "existing-live-database" },
    { POSTGRES_DB: "customers" },
    { POSTGRES_USER: "postgres" },
    { DEPLOY_ID: "existing-honestytech" },
    { OPENAI_API_KEY: "not-a-demo-provider" },
    { GOOGLE_APPLICATION_CREDENTIALS: "external-key.json" },
    { DEMO_ADMIN_TOKEN: "fixture-studio-admin-" + "a".repeat(40) },
  ])("rejects unsafe composition before database access: %j", (override) => {
    expect(() =>
      deploymentConfig({ ...syntheticDemoEnv(), ...override }),
    ).toThrow();
  });
  it("rejects reused signing keys without exposing their value", () => {
    const env = syntheticDemoEnv();
    env.DEMO_WHATSAPP_KEY = env.DEMO_EXECUTION_KEY;
    expect(() => deploymentConfig(env)).toThrow(
      "Independent demo credentials required",
    );
  });
  it.each([
    ["SERVINEXA_HOST", "DEMO_HOST", "servinexa.test"],
    ["API_PORT", "DEMO_API_PORT", "8120"],
    ["STUDIO_PORT", "DEMO_STUDIO_PORT", "3120"],
    ["OPERATOR_PORT", "DEMO_OPERATOR_PORT", "3122"],
    ["TARGET_PLATFORM", "DEMO_PLATFORM", "linux/amd64"],
  ])(
    "resolves %s without allowing conflicting legacy configuration",
    (name, legacy, value) => {
      expect(deploymentEnvironment({ [legacy]: value })[name]).toBe(value);
      expect(deploymentEnvironment({ [name]: value })[name]).toBe(value);
      expect(
        deploymentEnvironment({ [name]: value, [legacy]: value })[name],
      ).toBe(value);
      expect(() =>
        deploymentConfig({
          ...syntheticDemoEnv(),
          [name]: "",
          [legacy]: value,
        }),
      ).toThrow("Contradictory");
      expect(() =>
        deploymentConfig({
          ...syntheticDemoEnv(),
          [name]: "different",
          [legacy]: value,
        }),
      ).toThrow("Contradictory");
    },
  );
});
