import type { Pool } from "pg";
import { provisionManagedConnectionReads } from "../../apps/api/src/infrastructure/managed-connection-read-schema.ts";

export async function installManagedConnectionReads(pool: Pool) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await provisionManagedConnectionReads(client);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
