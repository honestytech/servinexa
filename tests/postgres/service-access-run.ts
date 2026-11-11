import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import net from "node:net";
import { Pool } from "pg";

if (
  process.env.SERVINEXA_TEST_DATABASE_URL ||
  process.env.SERVINEXA_DEMO_TEST_DATABASE_URL
)
  throw new Error("External database URLs refused");
const directory = path.resolve(
  "test-results/service-access/postgres-" + randomUUID(),
);
mkdirSync(directory, { recursive: true, mode: 0o700 });
const data = path.join(directory, "data");
const reservation = net.createServer();
await new Promise<void>((resolve, reject) => {
  reservation.once("error", reject);
  reservation.listen(0, "127.0.0.1", resolve);
});
const address = reservation.address();
if (!address || typeof address === "string")
  throw new Error("Fixture port required");
const port = address.port;
await new Promise<void>((resolve, reject) =>
  reservation.close((error) => (error ? reject(error) : resolve())),
);
let started = false;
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
    await administration.query("SELECT 1");
    await administration.query("CREATE DATABASE servinexa_phase2");
    await administration.query("CREATE ROLE servinexa_demo LOGIN");
    await administration.query(
      "CREATE DATABASE servinexa_demo OWNER servinexa_demo",
    );
  } finally {
    await administration.end();
  }
  const tests = spawnSync(
    "pnpm",
    [
      "exec",
      "vitest",
      "run",
      "--config",
      "vitest.postgres.config.ts",
      "tests/postgres/service-access.test.ts",
    ],
    {
      env: {
        ...process.env,
        SERVINEXA_TEST_DATABASE_URL: base + "servinexa_phase2",
        SERVINEXA_DEMO_TEST_DATABASE_URL: `postgresql://servinexa_demo@127.0.0.1:${port}/servinexa_demo`,
        TEST_DATABASE_URL: (base + "servinexa_phase2").replace(
          "postgresql://",
          "postgresql+psycopg://",
        ),
      },
      stdio: "inherit",
    },
  );
  if (tests.status !== 0)
    throw new Error("Service-access PostgreSQL tests failed");
} finally {
  if (started)
    execFileSync("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"], {
      stdio: "pipe",
    });
  rmSync(directory, { recursive: true, force: true });
  console.log("Owned service-access PostgreSQL fixture stopped and removed.");
}
