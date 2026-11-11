import { Pool } from "pg";
import { productionConfig, productionKeyDigest } from "../config/production.js";
import {
  provisionProviderSchema,
  verifyProviderSchema,
} from "./provider-schema.js";
import { verifyDeploymentSchema } from "./schema.js";
import { verifyGoogleSchema } from "./google-schema.js";

let pool: Pool | undefined;
try {
  const config = productionConfig(process.env);
  if (process.env.SERVINEXA_PROVIDER_SCHEMA_APPROVED !== config.deployment)
    throw new Error("Explicit provider schema approval required");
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
  await verifyGoogleSchema(pool);
  await provisionProviderSchema(pool, config.executionKey);
  await verifyProviderSchema(pool, config.executionKey);
  console.log(
    JSON.stringify({
      event: "servinexa.provider_schema_verified",
      execution_enabled: false,
    }),
  );
} catch {
  console.error(
    JSON.stringify({ event: "servinexa.provider_schema_rejected" }),
  );
  process.exitCode = 1;
} finally {
  await pool?.end();
}
