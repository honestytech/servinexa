import { randomBytes } from "node:crypto";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { productionConfig } from "../../apps/api/src/config/production.js";

describe("explicit production composition configuration", () => {
  const directory = mkdtempSync(join(tmpdir(), "servinexa-production-config-"));
  const path = join(directory, "synthetic-google.json");
  writeFileSync(
    path,
    JSON.stringify({
      clientId: "production-fixture.apps.googleusercontent.com",
      clientSecret: "synthetic-secret-not-a-google-credential",
      redirects: {
        customer: "https://servinexa.example.test/studio",
        operator: "https://servinexa.example.test/admin",
      },
      operatorSubjects: ["synthetic-operator"],
      operatorDomains: ["honestytech.cd"],
      sessionSeconds: 300,
    }),
    { mode: 0o600 },
  );
  const env = {
    SERVINEXA_MODE: "production",
    NODE_ENV: "production",
    SERVINEXA_AUTH_MODE: "google",
    SERVINEXA_GOOGLE_AUTH_CONFIG: path,
    DEPLOY_ID: "servinexa-demo-production-fixture",
    POSTGRES_HOST: "database",
    POSTGRES_PORT: "5432",
    POSTGRES_DB: "servinexa_demo",
    POSTGRES_USER: "servinexa_demo",
    POSTGRES_PASSWORD: "synthetic-password-" + randomBytes(32).toString("hex"),
    SERVINEXA_EXECUTION_KEY: randomBytes(32).toString("hex"),
    SERVINEXA_WHATSAPP_KEY: randomBytes(32).toString("hex"),
  };
  afterAll(() => rmSync(directory, { recursive: true, force: true }));
  it("retains the dedicated resource identities and explicitly provided durable keys", () => {
    const config = productionConfig(env);
    expect(config.deployment).toBe(env.DEPLOY_ID);
    expect(config.database.database).toBe("servinexa_demo");
    expect(Buffer.from(config.executionKey).toString("hex")).toBe(
      env.SERVINEXA_EXECUTION_KEY,
    );
    expect(config.google.operatorDomains).toEqual(["honestytech.cd"]);
  });
  it("enables only explicit isolated Studio signup without changing operator policy", () => {
    expect(productionConfig(env).customerSignup).toBe(false);
    expect(
      productionConfig({ ...env, SERVINEXA_STUDIO_SIGNUP: "isolated" })
        .customerSignup,
    ).toBe(true);
    for (const mode of ["true", "open", "existing-tenant"])
      expect(() =>
        productionConfig({ ...env, SERVINEXA_STUDIO_SIGNUP: mode }),
      ).toThrow("isolated Studio signup");
  });
  it("keeps historical private document storage optional and bounds its retention policy", () => {
    expect(productionConfig(env).documents).toBeUndefined();
    expect(
      productionConfig({
        ...env,
        SERVINEXA_DOCUMENTS: "private_postgres",
        DOCUMENT_RETENTION_DAYS: "90",
      }).documents,
    ).toEqual({ retentionDays: 90 });
    for (const change of [
      { SERVINEXA_DOCUMENTS: "public" },
      { DOCUMENT_RETENTION_DAYS: "0" },
      { DOCUMENT_RETENTION_DAYS: "1.5" },
      { DOCUMENT_RETENTION_DAYS: "3651" },
    ])
      expect(() => productionConfig({ ...env, ...change })).toThrow(
        "production feature configuration",
      );
  });
  it("opts into customer-owned Twilio Verify without changing Google sign-in or enabling customer-service APIs", () => {
    expect(productionConfig(env).phoneVerification).toBeUndefined();
    const selected = productionConfig({
      ...env,
      SERVINEXA_PHONE_VERIFICATION: "twilio_verify",
    });
    expect(selected.phoneVerification).toBe(true);
    expect(selected.google).toEqual(productionConfig(env).google);
    expect(selected.providerOnboarding).toBeUndefined();
    expect(selected.websiteChat).toBeUndefined();
    expect(() =>
      productionConfig({ ...env, SERVINEXA_PHONE_VERIFICATION: "true" }),
    ).toThrow("production feature configuration");
  });
  it("rejects demo/development selection, missing or unsafe Google configuration, foreign resources and implicit key fallback", () => {
    for (const change of [
      { SERVINEXA_MODE: "private_demo" },
      { NODE_ENV: "development" },
      { SERVINEXA_AUTH_MODE: "development" },
      { SERVINEXA_GOOGLE_AUTH_CONFIG: "" },
      { POSTGRES_DB: "jobalertPRODdb" },
      {
        SERVINEXA_EXECUTION_KEY: "",
        DEMO_EXECUTION_KEY: env.SERVINEXA_EXECUTION_KEY,
      },
      { SERVINEXA_WHATSAPP_KEY: env.SERVINEXA_EXECUTION_KEY },
    ])
      expect(() => productionConfig({ ...env, ...change })).toThrow();
    chmodSync(path, 0o644);
    try {
      expect(() => productionConfig(env)).toThrow("protected Google");
    } finally {
      chmodSync(path, 0o600);
    }
  });
  it("keeps anonymous chat opt-in without requiring historical private-document storage", () => {
    expect(productionConfig(env).websiteChat).toBeUndefined();
    expect(
      productionConfig({ ...env, SERVINEXA_WEBSITE_CHAT: "public" })
        .websiteChat,
    ).toBe(true);
    expect(() =>
      productionConfig({
        ...env,
        SERVINEXA_DOCUMENTS: "private_postgres",
        SERVINEXA_WEBSITE_CHAT: "true",
      }),
    ).toThrow();
    expect(
      productionConfig({
        ...env,
        SERVINEXA_DOCUMENTS: "private_postgres",
        SERVINEXA_WEBSITE_CHAT: "public",
      }).websiteChat,
    ).toBe(true);
  });
  it("enforces positive bounded Sandbox limits and requires explicit commercial admission configuration", () => {
    expect(productionConfig(env).sandboxLimits?.applications).toBe(3);
    expect(
      productionConfig({
        ...env,
        SERVINEXA_SANDBOX_APPLICATIONS: "7",
        SERVINEXA_SANDBOX_PREVIEWS_PER_DAY: "200",
      }).sandboxLimits,
    ).toMatchObject({ applications: 7, preview_starts_per_day: 200 });
    for (const value of ["0", "-1", "1.5", "10001", "invalid"])
      expect(() =>
        productionConfig({ ...env, SERVINEXA_SANDBOX_APPLICATIONS: value }),
      ).toThrow("Sandbox limits");
    expect(productionConfig(env).billing).toBeUndefined();
    expect(
      productionConfig({
        ...env,
        SERVINEXA_BILLING: "invoice_first",
        SERVINEXA_BILLING_ADMISSION: "enforced",
      }).billing,
    ).toEqual({ enforceProductionAdmission: true });
    for (const change of [
      { SERVINEXA_BILLING: "unknown" },
      { SERVINEXA_BILLING_ADMISSION: "enforced" },
      {
        SERVINEXA_BILLING: "invoice_first",
        SERVINEXA_BILLING_ADMISSION: "unknown",
      },
    ])
      expect(() => productionConfig({ ...env, ...change })).toThrow();
  });
  it("requires invoice-first enforced admission before trusted Runtime metering can be selected", () => {
    for (const change of [
      { SERVINEXA_BILLING_METERING: "managed" },
      {
        SERVINEXA_BILLING: "invoice_first",
        SERVINEXA_BILLING_METERING: "managed",
      },
      {
        SERVINEXA_BILLING: "invoice_first",
        SERVINEXA_BILLING_ADMISSION: "enforced",
        SERVINEXA_BILLING_METERING: "true",
      },
    ])
      expect(() => productionConfig({ ...env, ...change })).toThrow();
    expect(
      productionConfig({
        ...env,
        SERVINEXA_BILLING: "invoice_first",
        SERVINEXA_BILLING_ADMISSION: "enforced",
        SERVINEXA_BILLING_METERING: "managed",
      }).billing,
    ).toEqual({
      enforceProductionAdmission: true,
      meterManagedConversations: true,
    });
  });
  it("enables workspace commercial onboarding only with enforced invoice-first admission", () => {
    expect(productionConfig(env).commercialOnboarding).toBeUndefined();
    for (const change of [
      { SERVINEXA_COMMERCIAL_ONBOARDING: "workspace" },
      {
        SERVINEXA_BILLING: "invoice_first",
        SERVINEXA_COMMERCIAL_ONBOARDING: "workspace",
      },
      {
        SERVINEXA_BILLING: "invoice_first",
        SERVINEXA_BILLING_ADMISSION: "enforced",
        SERVINEXA_COMMERCIAL_ONBOARDING: "true",
      },
    ])
      expect(() => productionConfig({ ...env, ...change })).toThrow();
    expect(
      productionConfig({
        ...env,
        SERVINEXA_BILLING: "invoice_first",
        SERVINEXA_BILLING_ADMISSION: "enforced",
        SERVINEXA_COMMERCIAL_ONBOARDING: "workspace",
      }).commercialOnboarding,
    ).toBe(true);
  });
});
