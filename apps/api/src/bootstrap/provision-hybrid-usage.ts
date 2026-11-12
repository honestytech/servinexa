import { Pool } from "pg";
import { productionConfig, productionKeyDigest } from "../config/production.js";
import { verifyDeploymentSchema } from "./schema.js";
import {
  provisionHybridUsageSchema,
  verifyHybridUsageSchema,
} from "./hybrid-usage-schema.js";

let pool: Pool | undefined;
try {
  const config = productionConfig(process.env);
  if (process.env.SERVINEXA_HYBRID_USAGE_SCHEMA_APPROVED !== config.deployment)
    throw new Error("Explicit hybrid telemetry schema approval required");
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
  await provisionHybridUsageSchema(pool);
  await verifyHybridUsageSchema(pool);
  console.log(
    JSON.stringify({
      event: "servinexa.hybrid_usage_schema_verified",
      billing_enabled: false,
    }),
  );
} catch {
  console.error(
    JSON.stringify({ event: "servinexa.hybrid_usage_schema_rejected" }),
  );
  process.exitCode = 1;
} finally {
  await pool?.end();
}
