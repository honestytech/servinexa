import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

describe("explicit Google release selection", () => {
  const directory = mkdtempSync(join(tmpdir(), "servinexa-google-wrapper-"));
  const envFile = join(directory, "synthetic.env"),
    google = join(directory, "google.json");
  const key = () => randomBytes(32).toString("hex");
  const values = {
    DEPLOY_ENVIRONMENT: "development",
    DEPLOY_ID: "servinexa-demo-sso-fixture",
    DEPLOY_HOSTNAME: hostname(),
    GCP_PROJECT_ID: "synthetic-project",
    TARGET_PLATFORM: "linux/amd64",
    SERVINEXA_HOST: "servinexa.example.test",
    API_PORT: "8120",
    STUDIO_PORT: "3120",
    OPERATOR_PORT: "3122",
    NODE_ENV: "development",
    SERVINEXA_MODE: "private_demo",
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
  writeFileSync(
    envFile,
    Object.entries(values)
      .map(([name, value]) => name + "=" + value)
      .join("\n"),
    { mode: 0o600 },
  );
  writeFileSync(
    google,
    JSON.stringify({ clientSecret: "synthetic-secret-never-print" }),
    { mode: 0o600 },
  );
  writeFileSync(
    join(directory, "docker"),
    `#!/bin/sh
if [ "$1" = context ]; then printf 'unix:///synthetic-fixture.sock\\n'; exit 0; fi
if [ "$1" = compose ]; then exit 0; fi
exit 79
`,
    { mode: 0o700 },
  );
  afterAll(() => rmSync(directory, { recursive: true, force: true }));
  const invoke = (action: string, extra: string[] = []) =>
    execFileSync(
      "bash",
      [
        "scripts/deploy-gcp.sh",
        action,
        "--environment",
        "development",
        "--env-file",
        envFile,
        "--version",
        "synthetic-google-release",
        "--services",
        "api",
        "--google-config",
        google,
        "--dry-run",
        ...extra,
      ],
      {
        encoding: "utf8",
        env: { ...process.env, PATH: directory + ":" + process.env.PATH },
      },
    );
  it("uses the optional overlay and retained SSO-capable API image without touching database services", () => {
    const output = invoke("deploy", ["--no-build"]);
    expect(output).toContain("compose.gcp.google-auth.yml");
    expect(output).toContain("google-schema.js");
    expect(output).toContain("up -d --no-deps --no-build --pull never api");
    expect(output).not.toContain("migrate");
    expect(output).not.toContain("synthetic-secret-never-print");
    expect(output).not.toContain(values.DEMO_ADMIN_TOKEN);
    expect(() => invoke("deploy")).toThrow();
  });
  it("selects only the additive approved schema command, never the baseline database provisioner", () => {
    const output = invoke("migrate");
    expect(output).toContain("SERVINEXA_GOOGLE_SCHEMA_APPROVED=true");
    expect(output).toContain("api node dist/bootstrap/google-provision.js");
    expect(output).not.toContain("DEMO_SCHEMA_APPROVED");
    expect(output).not.toContain("up -d");
    chmodSync(google, 0o644);
    try {
      expect(() => invoke("status")).toThrow();
    } finally {
      chmodSync(google, 0o600);
    }
  });
  it("selects only production activation provisioning and validates production capability before replacement", () => {
    const migration = invoke("migrate", ["--production-web-chat"]);
    expect(migration).toContain("compose.gcp.production.yml");
    expect(migration).toContain("SERVINEXA_PRODUCTION_SCHEMA_APPROVED=servinexa-demo-sso-fixture");
    expect(migration).toContain("dist/bootstrap/provision-production.js");
    expect(migration).not.toContain("dist/bootstrap/google-provision.js");
    expect(migration).not.toContain("DEMO_SCHEMA_APPROVED");
    const deploy = invoke("deploy", ["--no-build", "--production-web-chat"]);
    expect(deploy).toContain("verifyProductionSchema");
    expect(deploy).toContain("up -d --no-deps --no-build --pull never api");
    expect(() => invoke("deploy", ["--production-web-chat"])).toThrow();
  });
});
