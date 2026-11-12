import { Pool } from "pg";
import { productionConfig, productionKeyDigest } from "../config/production.js";
import { verifyDeploymentSchema } from "./schema.js";
import {
  provisionRuntimeRetentionSchema,
  verifyRuntimeRetentionSchema,
} from "./runtime-retention-schema.js";

let pool: Pool | undefined;
try {
  const config = productionConfig(process.env);
  if (process.env.SERVINEXA_RUNTIME_RETENTION_SCHEMA_APPROVED !== config.deployment)
    throw new Error("Explicit Runtime retention schema approval required");
  pool = new Pool({
    ...config.database,
    max: 1,
    connectionTimeoutMillis: 3000,
  });
  await verifyDeploymentSchema(pool, config.deployment, productionKeyDigest(config));
  await provisionRuntimeRetentionSchema(pool);
  await verifyRuntimeRetentionSchema(pool);
  console.log(JSON.stringify({ event: "servinexa.runtime_retention_schema_verified" }));
} catch {
  console.error(JSON.stringify({ event: "servinexa.runtime_retention_schema_rejected" }));
  process.exitCode = 1;
} finally {
  await pool?.end();
}
