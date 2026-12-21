import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Pool } from "pg";

export async function installManagedConnectionReads(pool: Pick<Pool, "query">) {
  const source = readFileSync(
    "apps/api/migrations/scoped-production/0012_managed_connection_reads.sql",
    "utf8",
  );
  await pool.query(source);
  await pool.query(
    "INSERT INTO servinexa_managed_connection_reads_metadata VALUES(true,$1)",
    [createHash("sha256").update(source).digest("hex")],
  );
}
