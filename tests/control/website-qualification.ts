import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { randomBytes } from "node:crypto";
import net from "node:net";
import path from "node:path";
import { Pool } from "pg";
import { websiteFixture } from "./website-fixture.ts";
import { installManagedConnectionReads } from "./managed-connection-schema.ts";

if (
  process.env.NODE_ENV === "production" ||
  process.env.SERVINEXA_TEST_DATABASE_URL
)
  throw new Error(
    "Owned standalone website qualification only; external databases refused",
  );
const directory = path.resolve(
  "test-results/website-fixture-" + randomBytes(8).toString("hex"),
);
mkdirSync(directory, { recursive: true, mode: 0o700 });
const data = path.join(directory, "data");
const reservation = net.createServer();
reservation.listen(0, "127.0.0.1");
await once(reservation, "listening");
const address = reservation.address();
if (!address || typeof address === "string")
  throw new Error("Owned PostgreSQL port unavailable");
const port = address.port;
await new Promise<void>((resolve) => reservation.close(() => resolve()));
let started = false;
let fixture: Awaited<ReturnType<typeof websiteFixture>> | undefined;
let pool: Pool | undefined;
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
  const administration = new Pool({
    connectionString: `postgresql://servinexa_fixture@127.0.0.1:${port}/postgres`,
  });
  try {
    await administration.query("CREATE DATABASE servinexa_phase2");
  } finally {
    await administration.end();
  }
  pool = new Pool({
    connectionString: `postgresql://servinexa_fixture@127.0.0.1:${port}/servinexa_phase2`,
  });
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
  fixture = await websiteFixture(pool, directory);
  console.log(
    "Owned HTTPS browser → actual production-composed API → isolated PostgreSQL. Synthetic server-issued sessions; no Google/provider/public-deployment proof.",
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
      "playwright.website.config.ts",
    ],
    {
      env: {
        ...process.env,
        SERVINEXA_WEBSITE_FIXTURE: JSON.stringify(fixture.browser),
      },
      stdio: "inherit",
    },
  );
  const [code] = await once(child, "exit");
  if (code !== 0) throw new Error("Owned website browser qualification failed");
  const sessions = await pool.query<{ payload: Buffer }>(
    "SELECT payload FROM servinexa_website_sessions",
  );
  if (
    !sessions.rows.length ||
    sessions.rows.some(({ payload }) =>
      payload.includes(Buffer.from("Synthetic visitor")),
    )
  )
    throw new Error("Anonymous session encryption evidence failed");
  console.log(
    `Encrypted anonymous sessions verified in PostgreSQL (${sessions.rows.length}); all owned resources cleaned on exit.`,
  );
} finally {
  await fixture?.close();
  await pool?.end();
  if (started)
    execFileSync("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"], {
      stdio: "pipe",
    });
  rmSync(directory, { recursive: true, force: true });
}
