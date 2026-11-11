import { Pool } from "pg";
import { productionConfig, productionKeyDigest } from "../config/production.js";
import { verifyDeploymentSchema } from "./schema.js";
import {
  provisionRuntimeIndexSchema,
  verifyRuntimeIndexSchema,
} from "./runtime-index-schema.js";

let pool: Pool | undefined;
try {
  const config = productionConfig(process.env);
  if (process.env.SERVINEXA_RUNTIME_INDEX_SCHEMA_APPROVED !== config.deployment)
    throw new Error("Explicit Runtime index schema approval required");
  pool = new Pool({
    ...config.database,
    max: 1,
    connectionTimeoutMillis: 3000,
  });
  await verifyDeploymentSchema(
    pool,
    config.deployment,
    productionKeyDigest(config),
  );
  await provisionRuntimeIndexSchema(pool);
  await verifyRuntimeIndexSchema(pool);
  console.log(
    JSON.stringify({ event: "servinexa.runtime_index_schema_verified" }),
  );
} catch {
  console.error(
    JSON.stringify({ event: "servinexa.runtime_index_schema_rejected" }),
  );
  process.exitCode = 1;
} finally {
  await pool?.end();
}
