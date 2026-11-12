import { spawnSync } from "node:child_process";
import { createOwnedRetentionCluster } from "./owned-retention-cluster.ts";

if (process.env.SERVINEXA_TEST_DATABASE_URL ||
  process.env.SERVINEXA_DEMO_TEST_DATABASE_URL ||
  process.env.SERVINEXA_RETENTION_SCHEMA_DATABASE_URL)
  throw new Error("External fixture URLs refused");
const fixture = await createOwnedRetentionCluster();
try {
  const test = spawnSync("pnpm", ["exec", "vitest", "run", "--config",
    "vitest.postgres.config.ts", "tests/postgres/runtime-retention.test.ts"], {
    stdio: "inherit",
    env: { ...process.env, NODE_ENV: "test",
      SERVINEXA_TEST_DATABASE_URL: fixture.databaseUrl,
      SERVINEXA_RETENTION_SCHEMA_DATABASE_URL: fixture.schemaDatabaseUrl,
    },
  });
  if (test.status !== 0) throw new Error("Owned retention integration failed");
} finally {
  fixture.close();
}
