import type { Pool } from "pg";
import type { RuntimeRetentionCatalog } from "../application/runtime-retention.js";
import { PostgresRuntimeRetention } from "../infrastructure/runtime-retention.js";
import { verifyRuntimeRetentionSchema } from "./runtime-retention-schema.js";

/** Call from onReady before scheduling maintenance. No DDL or destructive startup pass. */
export async function createRuntimeRetention(
  pool: Pool,
  catalog: RuntimeRetentionCatalog | undefined,
  clock: () => number,
  key?: Uint8Array,
) {
  if (!catalog) return undefined;
  await verifyRuntimeRetentionSchema(pool);
  return new PostgresRuntimeRetention(pool, catalog, clock, key);
}
