import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import path from "node:path";
import net from "node:net";
import { Pool } from "pg";
import {
  createOwnedRetentionCluster,
  type OwnedRetentionCluster,
} from "./owned-retention-cluster.ts";

if (process.env.SERVINEXA_RENT_LOCAL_DIRECTORY ||
    process.env.SERVINEXA_RENT_TENANT_CONFIG_FILE ||
    process.env.SERVINEXA_RENT_FRONTEND_LOGIN ||
    process.env.SERVINEXA_HTTP_OPERATIONS_CONFIG_FILE ||
    process.env.SERVINEXA_RENT_LOCAL_FRONTEND_LOGIN_FILE)
  throw new Error("Private rent handoffs require pnpm studio:rent-tenant, never disposable fixtures");

if (
  process.env.SERVINEXA_TEST_DATABASE_URL ||
  process.env.SERVINEXA_DEMO_TEST_DATABASE_URL ||
  process.env.SERVINEXA_RETENTION_SCHEMA_DATABASE_URL ||
  process.env.SERVINEXA_RENT_LOCAL_DIRECTORY ||
  process.env.SERVINEXA_HTTP_OPERATIONS_CONFIG_FILE ||
  process.env.SERVINEXA_RENT_LOCAL_FRONTEND_LOGIN_FILE
)
  throw new Error(
    "This runner always provisions its own disposable cluster; external URLs are refused",
  );
const scaleRun = process.argv.includes("--scale");
const sandboxHttpRun = process.argv.includes("--sandbox-http");
const rentTenantBrowserRun = process.argv.includes("--rent-tenant-browser");
const browserRun = process.argv.includes("--browser") || rentTenantBrowserRun;
if (scaleRun && process.argv.length !== 3)
  throw new Error(
    "Scale proof cannot be combined with other selectors or arguments",
  );
const storage = scaleRun
  ? path.resolve("test-results/postgres-scale")
  : sandboxHttpRun
    ? path.resolve("test-results/postgres-sandbox-http")
    : browserRun
      ? path.resolve("test-results/postgres-studio")
      : path.resolve("test-results/postgres-owned");
mkdirSync(storage, { recursive: true });
const directory = mkdtempSync(path.join(storage, "servinexa-phase2-"));
const data = path.join(directory, "data"),
  log = path.join(directory, "postgres.log");
const reservation = net.createServer();
await new Promise<void>((resolve, reject) => {
  reservation.once("error", reject);
  reservation.listen(0, "127.0.0.1", resolve);
});
const address = reservation.address();
if (!address || typeof address === "string")
  throw new Error("Unable to reserve fixture port");
const port = address.port;
await new Promise<void>((resolve, reject) =>
  reservation.close((error) => (error ? reject(error) : resolve())),
);
let started = false;
let retentionFixture: OwnedRetentionCluster | undefined;
try {
  execFileSync(
    "initdb",
    [
      "-D",
      data,
      "-U",
      "servinexa_fixture",
      "--auth-local=trust",
      "--auth-host=trust",
      "--no-locale",
      "--encoding=UTF8",
    ],
    { stdio: "pipe" },
  );
  execFileSync(
    "pg_ctl",
    [
      "-D",
      data,
      "-l",
      log,
      "-o",
      // Full-suite backups lock relations across retained fixture schemas.
      `-h 127.0.0.1 -p ${port} -k '' -c unix_socket_permissions=0700 -c max_locks_per_transaction=256`,
      "-w",
      "-t",
      "30",
      "start",
    ],
    { stdio: "pipe" },
  );
  started = true;
  const base = `postgresql://servinexa_fixture@127.0.0.1:${port}/`;
  const administration = new Pool({
    connectionString: base + "postgres",
    ssl: false,
  });
  try {
    await administration.query("CREATE DATABASE servinexa_phase2");
    await administration.query("CREATE ROLE servinexa_demo LOGIN");
    await administration.query(
      "CREATE DATABASE servinexa_demo OWNER servinexa_demo",
    );
  } finally {
    await administration.end();
  }
  const url = base + "servinexa_phase2";
  const env = {
    ...process.env,
    SERVINEXA_TEST_DATABASE_URL: url,
    SERVINEXA_DEMO_TEST_DATABASE_URL: `postgresql://servinexa_demo@127.0.0.1:${port}/servinexa_demo`,
    TEST_DATABASE_URL: url.replace("postgresql://", "postgresql+psycopg://"),
  };
  console.log(
    `Owned disposable PostgreSQL cluster on loopback port ${port}; no external database URL used.`,
  );
  if (process.argv.includes("--scale")) {
    const scale = spawnSync(
      process.execPath,
      ["tests/scale/runtime-scale.ts"],
      {
        env: { ...env, NODE_ENV: "development" },
        stdio: "inherit",
      },
    );
    if (scale.status !== 0) throw new Error("Owned Runtime scale proof failed");
  } else if (
    process.argv.includes("--studio") ||
    browserRun ||
    process.argv.includes("--omnichannel-demo")
  ) {
    const local = spawnSync(
      process.execPath,
      [
        "tests/control/local.ts",
        ...(browserRun ? ["--browser"] : []),
        ...(process.argv.includes("--omnichannel-demo")
          ? ["--omnichannel-demo"]
          : []),
      ],
      {
        env: {
          ...env,
          NODE_ENV: rentTenantBrowserRun ? "test" : "development",
          ...(rentTenantBrowserRun
            ? {
                SERVINEXA_LOCAL_RENT_TENANT: "true",
                SERVINEXA_STUDIO_GREP: "connected rent tenant",
              }
            : {}),
        },
        stdio: "inherit",
      },
    );
    if (local.status !== 0) throw new Error("Owned Studio fixture failed");
  } else {
    const selected = process.argv.includes("--privacy")
      ? [
          "tests/postgres/privacy.test.ts",
          "tests/postgres/runtime-retention.test.ts",
        ]
      : process.argv.includes("--whatsapp-review")
        ? ["tests/postgres/whatsapp-review.test.ts"]
        : process.argv.includes("--email-auth")
          ? [
              "tests/postgres/email-auth.test.ts",
              "tests/postgres/google-auth.test.ts",
            ]
          : process.argv.includes("--hybrid-business")
            ? ["tests/postgres/hybrid-business.test.ts"]
            : process.argv.includes("--hybrid-usage")
              ? ["tests/postgres/hybrid-usage.test.ts"]
              : process.argv.includes("--offboarding")
                ? [
                    "tests/postgres/offboarding.test.ts",
                    "tests/postgres/lifecycle.test.ts",
                    "tests/postgres/sandbox-limits.test.ts",
                  ]
                : process.argv.includes("--phone-verification")
                  ? [
                      "tests/postgres/phone-verification.test.ts",
                      "tests/postgres/channels.test.ts",
                      "tests/postgres/ussd.test.ts",
                    ]
                  : process.argv.includes("--providers")
                    ? ["tests/postgres/provider-onboarding.test.ts"]
                    : process.argv.includes("--storage")
                      ? [
                          "tests/postgres/database-capacity.test.ts",
                          "tests/postgres/runtime-indexes.test.ts",
                          "tests/postgres/billing.test.ts",
                          "tests/postgres/runtime-metering.test.ts",
                        ]
                      : process.argv.includes("--sandbox-http")
                        ? [
                            "tests/postgres/sandbox-http.test.ts",
                            ...(process.argv.includes("--http-regressions")
                              ? ["tests/postgres/http.test.ts"]
                              : []),
                          ]
                        : process.argv.includes("--sandbox")
                          ? ["tests/postgres/sandbox-limits.test.ts"]
                          : process.argv.includes("--billing")
                            ? [
                                "tests/postgres/billing.test.ts",
                                "tests/postgres/runtime-metering.test.ts",
                                "tests/postgres/commercial-onboarding.test.ts",
                              ]
                            : process.argv.includes("--production")
                              ? [
                                  "tests/postgres/production.test.ts",
                                  "tests/postgres/platform.test.ts",
                                  "tests/postgres/google-auth.test.ts",
                                  "tests/postgres/channels.test.ts",
                                  "tests/postgres/private-demo.test.ts",
                                ]
                              : process.argv.includes("--google")
                                ? [
                                    "tests/postgres/google-auth.test.ts",
                                    "tests/postgres/private-demo.test.ts",
                                  ]
                                : process.argv.includes("--private-demo")
                                  ? ["tests/postgres/private-demo.test.ts"]
                                  : process.argv.includes("--channels")
                                    ? [
                                        "tests/postgres/channels.test.ts",
                                        "tests/postgres/ussd.test.ts",
                                        "tests/postgres/meta-whatsapp.test.ts",
                                      ]
                                    : process.argv.includes("--platform")
                                      ? [
                                          "tests/postgres/control.test.ts",
                                          "tests/postgres/ussd.test.ts",
                                          "tests/postgres/platform.test.ts",
                                        ]
                                      : process.argv.includes("--control")
                                        ? [
                                            "tests/postgres/control.test.ts",
                                            "tests/postgres/lifecycle.test.ts",
                                            "tests/postgres/environments.test.ts",
                                            "tests/postgres/sandbox-limits.test.ts",
                                          ]
                                        : [];
    if (process.argv.includes("--meta-webhook"))
      selected.splice(
        0,
        selected.length,
        "tests/postgres/meta-webhook.test.ts",
      );
    if (process.argv.includes("--meta-number-transfer"))
      selected.splice(
        0,
        selected.length,
        "tests/postgres/meta-number-transfer.test.ts",
        "tests/postgres/meta-webhook.test.ts",
        "tests/postgres/production.test.ts",
        "tests/postgres/meta-whatsapp.test.ts",
        "tests/postgres/meta-commerce.test.ts",
        "tests/postgres/transient-native-inputs.test.ts",
      );
    if (process.argv.includes("--rent-tenant"))
      selected.splice(
        0,
        selected.length,
        "tests/postgres/rent-tenant.test.ts",
        "tests/postgres/rent-tenant-retention.test.ts",
        "tests/postgres/rent-tenant-privacy.test.ts",
      );
    if (process.argv.includes("--operations"))
      selected.splice(
        0,
        selected.length,
        "tests/postgres/configured-operations.test.ts",
        "tests/postgres/managed-connection-metadata.test.ts",
      );
    if (process.argv.includes("--payments"))
      selected.splice(0, selected.length,
        "tests/postgres/payments.test.ts",
        "tests/postgres/payment-callback-completion.test.ts");
    if (process.argv.includes("--meta-workflow"))
      selected.splice(
        0,
        selected.length,
        "tests/postgres/production.test.ts",
        "tests/postgres/meta-webhook.test.ts",
        "tests/postgres/meta-whatsapp.test.ts",
        "tests/postgres/meta-commerce.test.ts",
        "tests/postgres/transient-native-inputs.test.ts",
      );
    if (process.argv.includes("--scoped-activation"))
      selected.splice(
        0,
        selected.length,
        "tests/postgres/scoped-production-grants.test.ts",
        "tests/postgres/static-meta-authority.test.ts",
        "tests/postgres/meta-onboarding.test.ts",
        "tests/postgres/provider-onboarding.test.ts",
        "tests/postgres/managed-meta.test.ts",
        "tests/postgres/production-market.test.ts",
        "tests/postgres/production.test.ts",
        "tests/postgres/meta-webhook.test.ts",
        "tests/postgres/meta-whatsapp.test.ts",
      );
    if (!selected.length || process.argv.includes("--privacy"))
      retentionFixture = await createOwnedRetentionCluster();
    const tests = spawnSync(
      "pnpm",
      [
        "exec",
        "vitest",
        "run",
        "--config",
        "vitest.postgres.config.ts",
        ...selected,
      ],
      {
        env: {
          ...env,
          ...(retentionFixture
            ? {
                SERVINEXA_RETENTION_SCHEMA_DATABASE_URL:
                  retentionFixture.schemaDatabaseUrl,
              }
            : {}),
        },
        stdio: "inherit",
      },
    );
    if (tests.status !== 0)
      throw new Error("TypeScript PostgreSQL tests failed");
    if (
      !process.argv.includes("--private-demo") &&
      !process.argv.includes("--whatsapp-review") &&
      !process.argv.includes("--meta-webhook") &&
      !process.argv.includes("--meta-workflow") &&
      !process.argv.includes("--scoped-activation") &&
      !process.argv.includes("--payments") &&
      !process.argv.includes("--rent-tenant") &&
      !process.argv.includes("--operations") &&
      !process.argv.includes("--privacy")
    ) {
      const reference = spawnSync(
        ".venv/bin/python",
        [
          "-m",
          "pytest",
          "-q",
          ...(selected.length
            ? ["tests/test_api.py", "tests/test_apps.py"]
            : [
                "tests/test_durable_execution.py",
                "tests/test_invocation_migration.py",
                "tests/test_http_capabilities.py",
                "tests/test_actions.py",
              ]),
          ...(!selected.length || process.argv.includes("--platform")
            ? ["tests/test_sessions.py", "tests/test_onboarding.py"]
            : []),
        ],
        { env, stdio: "inherit" },
      );
      if (reference.status !== 0)
        throw new Error("Frozen Python PostgreSQL reference tests failed");
    }
  }
} finally {
  try {
    retentionFixture?.close();
  } finally {
    if (started || existsSync(path.join(data, "postmaster.pid")))
      execFileSync("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"], {
        stdio: "pipe",
      });
    rmSync(directory, { recursive: true, force: true });
    console.log(
      "Owned fixture cluster stopped and its named fixture directory removed.",
    );
  }
}
