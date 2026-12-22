import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { Pool } from "pg";
import { DEFAULT_SANDBOX_LIMITS } from "@servinexa/contracts";
import { installManagedConnectionReads } from "./managed-connection-schema.ts";
import {
  assertCommercialBrowserEvidence,
  provisionCommercialBrowser,
} from "./commercial-browser-fixture.ts";

if (
  process.env.NODE_ENV === "production" ||
  process.env.SERVINEXA_TEST_DATABASE_URL
)
  throw new Error(
    "Owned standalone browser fixture only; external databases refused",
  );
const preview =
  process.env.SERVINEXA_APPROVAL_PREVIEW ?? "http://127.0.0.1:58222";
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(preview))
  throw new Error("An explicit loopback read-only portal preview is required");
if (
  !(await fetch(preview + "/studio", { signal: AbortSignal.timeout(10000) }))
    .ok ||
  !(await fetch(preview + "/admin", { signal: AbortSignal.timeout(10000) })).ok
)
  throw new Error("Read-only customer/operator preview unavailable");
const selectors = process.argv.slice(2);
if (
  selectors.some(
    (name) =>
      ![
        "workspace-approval.spec.ts",
        "commercial-approval.spec.ts",
        "provider-onboarding.spec.ts",
        "studio-properties.spec.ts",
      ].includes(name),
  )
)
  throw new Error("Only owned approval browser selectors are accepted");
const id = randomBytes(8).toString("hex");
const directory = path.resolve("test-results/approval-fixture-" + id);
mkdirSync(directory, { recursive: true, mode: 0o700 });
const data = path.join(directory, "data");
const reservation = net.createServer();
reservation.listen(0, "127.0.0.1");
await once(reservation, "listening");
const address = reservation.address();
if (!address || typeof address === "string")
  throw new Error("Fixture port unavailable");
const port = address.port;
await new Promise<void>((resolve) => reservation.close(() => resolve()));
let started = false;
const pools: Pool[] = [];
const systems: { app: { close(): Promise<void> } }[] = [];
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
      path.join(directory, "postgres.log"),
      "-o",
      `-h 127.0.0.1 -p ${port} -k ''`,
      "-w",
      "start",
    ],
    { stdio: "pipe" },
  );
  started = true;
  const connectionString = `postgresql://servinexa_fixture@127.0.0.1:${port}/servinexa_phase2`;
  const administration = new Pool({
    connectionString: connectionString.replace(
      "/servinexa_phase2",
      "/postgres",
    ),
  });
  try {
    await administration.query("CREATE DATABASE servinexa_phase2");
  } finally {
    await administration.end();
  }
  const { createProductionPlatform } =
    await import("../../apps/api/dist/bootstrap/production.js");
  const { provisionNativeWhatsAppSchema } =
    await import("../../apps/api/dist/infrastructure/native-whatsapp-store.js");
  const { PostgresGoogleAuthStore, googleIssuer } =
    await import("../../apps/api/dist/infrastructure/google-auth-store.js");
  const persistence = spawnSync(
    "pnpm",
    [
      "exec",
      "vitest",
      "run",
      "--config",
      "vitest.postgres.config.ts",
      "tests/postgres/commercial-onboarding.test.ts",
    ],
    {
      env: {
        ...process.env,
        SERVINEXA_TEST_DATABASE_URL: connectionString,
        TEST_DATABASE_URL: connectionString.replace(
          "postgresql://",
          "postgresql+psycopg://",
        ),
        TMPDIR: directory,
      },
      stdio: "inherit",
    },
  );
  if (persistence.status !== 0)
    throw new Error("Owned commercial persistence qualification failed");
  const projects: Record<string, unknown> = {};
  for (const project of ["desktop", "mobile"]) {
    const schema = `test_approval_${project}_${id}`;
    const pool = new Pool({
      connectionString,
      options: "-csearch_path=" + schema,
    });
    pools.push(pool);
    await pool.query(`CREATE SCHEMA ${schema}`);
    for (const migration of [
      "tests/control/bootstrap.sql",
      "apps/api/migrations/0001_control_plane.sql",
      "apps/api/migrations/0002_canonical_ussd.sql",
      "apps/api/migrations/0003_omnichannel.sql",
      "apps/api/migrations/sandbox/0001_usage.sql",
      "apps/api/migrations/auth/0001_google_sessions.sql",
      "apps/api/migrations/production/0001_activation.sql",
      "apps/api/migrations/documents/0001_private_payloads.sql",
      "apps/api/migrations/website-chat/0001_anonymous_sessions.sql",
    ])
      await pool.query(readFileSync(migration, "utf8"));
    await installManagedConnectionReads(pool);
    await pool.query("UPDATE customers SET name=$1 WHERE id='default'", [
      "Approval browser " + project,
    ]);
    await pool.query(
      "UPDATE customer_onboarding SET profile=$1 WHERE customer_id='default'",
      [JSON.stringify({ name: "Approval browser " + project, country: "" })],
    );
    await pool.query(
      "INSERT INTO customer_onboarding(customer_id,profile,status,revision,updated_at) VALUES('other','{}','draft',1,0)",
    );
    const tokens = Object.fromEntries(
      ["customer", "operator", "editor", "viewer", "outsider"].map((actor) => [
        actor,
        "svx_session_" + randomBytes(32).toString("base64url"),
      ]),
    );
    const store = new PostgresGoogleAuthStore(pool);
    const now = Math.floor(Date.now() / 1000);
    for (const [index, actor] of [
      "customer",
      "editor",
      "viewer",
      "outsider",
    ].entries()) {
      const member = String(index + 1).repeat(32);
      const subject = String(91001 + index);
      await pool.query(
        "INSERT INTO customer_members(id,customer_id,email,role,identity,created_at) VALUES($1,$2,$3,$4,$5,$6)",
        [
          member,
          actor === "outsider" ? "other" : "default",
          actor + "@approval.example.test",
          actor === "editor" || actor === "viewer" ? actor : "admin",
          googleIssuer + "|" + subject,
          now,
        ],
      );
      await store.issue({
        token_hash: createHash("sha256").update(tokens[actor]!).digest("hex"),
        member_id: member,
        subject,
        operator_domain: null,
        created_at: now,
        expires_at: now + 3600,
      });
    }
    await store.issue({
      token_hash: createHash("sha256").update(tokens.operator!).digest("hex"),
      member_id: null,
      subject: "90001",
      operator_domain: "honestytech.cd",
      created_at: now,
      expires_at: now + 3600,
    });
    const commercial = await provisionCommercialBrowser(pool);
    const executionKey = randomBytes(32);
    const providerSource = readFileSync(
      "apps/api/migrations/providers/0001_onboarding.sql",
      "utf8",
    );
    await pool.query(providerSource);
    await pool.query(
      "CREATE TABLE servinexa_provider_metadata(singleton boolean PRIMARY KEY CHECK(singleton),digest text NOT NULL,key_digest text NOT NULL)",
    );
    await pool.query(
      "INSERT INTO servinexa_provider_metadata VALUES(true,$1,$2)",
      [
        createHash("sha256").update(providerSource).digest("hex"),
        createHash("sha256")
          .update("providers.v1\0")
          .update(executionKey)
          .digest("hex"),
      ],
    );
    await provisionNativeWhatsAppSchema(
      pool,
      "native-twilio-whatsapp-additive-v1",
    );
    const system = createProductionPlatform(pool, {
      ...commercial,
      // Independent journeys share one fixture tenant, not one Sandbox quota.
      sandboxLimits: { ...DEFAULT_SANDBOX_LIMITS, applications: 10 },
      providerOnboarding: true,
      nativeWhatsApp: { schema_version: 1, connections: [] },
      google: {
        clientId: "synthetic-approval.apps.googleusercontent.com",
        clientSecret: "synthetic-unused-secret",
        redirects: {
          customer: "https://approval.example.test/studio",
          operator: "https://approval.example.test/admin",
        },
        operatorSubjects: ["90001"],
        operatorDomains: ["honestytech.cd"],
        sessionSeconds: 300,
      },
      executionKey,
      whatsappKey: randomBytes(32),
      deployment: "synthetic-owned-approval",
      database: {
        host: "127.0.0.1",
        port: 1,
        database: "unused",
        user: "unused",
        password: "unused",
      },
    });
    systems.push(system);
    const api = await system.app.listen({ host: "127.0.0.1", port: 0 });
    if (!(await fetch(api + "/health")).ok)
      throw new Error("Owned API readiness failed");
    projects[project] = { api, tenant: "default", tokens };
  }
  console.log(
    "Read-only modern preview; business mutations use isolated production APIs/PostgreSQL. Auth-config UI bootstrap only is stubbed; synthetic server-issued sessions, no Google/provider/live proof.",
  );
  const child = spawn(
    "pnpm",
    [
      "--filter",
      "@servinexa/studio-web",
      "exec",
      "playwright",
      "test",
      "--config",
      "playwright.approval.config.ts",
      ...selectors,
    ],
    {
      env: {
        ...process.env,
        SERVINEXA_APPROVAL_FIXTURE: JSON.stringify({ preview, projects }),
      },
      stdio: "inherit",
    },
  );
  const [code] = await once(child, "exit");
  if (code !== 0)
    throw new Error(
      "Owned workspace/commercial approval browser qualification failed",
    );
  for (const pool of pools) {
    const documents = await pool.query(
      "SELECT count(*)::int count FROM customer_documents",
    );
    if (documents.rows[0].count !== 0)
      throw new Error(
        "Approval browser journey unexpectedly created documents",
      );
    if (
      !selectors.length ||
      selectors.some((selector) =>
        ["workspace-approval.spec.ts", "commercial-approval.spec.ts"].includes(
          selector,
        ),
      )
    )
      console.log(
        "Owned commercial persistence evidence:",
        JSON.stringify(await assertCommercialBrowserEvidence(pool)),
      );
  }
  console.log(
    "Owned browser evidence complete; no document uploads or external provider calls.",
  );
} finally {
  for (const system of systems.reverse()) await system.app.close();
  for (const pool of pools) await pool.end();
  if (started)
    execFileSync("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"], {
      stdio: "pipe",
    });
  rmSync(directory, { recursive: true, force: true });
}
