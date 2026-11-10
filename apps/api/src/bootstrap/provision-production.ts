import { Pool } from "pg";
import { productionConfig, productionKeyDigest } from "../config/production.js";
import { verifyDeploymentSchema } from "./schema.js";
import { verifyGoogleSchema } from "./google-schema.js";
import {
  provisionProductionSchema,
  verifyProductionSchema,
} from "./production-schema.js";

let pool: Pool | undefined;
try {
  const config = productionConfig(process.env);
  if (process.env.SERVINEXA_PRODUCTION_SCHEMA_APPROVED !== config.deployment)
    throw new Error("Explicit production schema approval required");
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
  await provisionProductionSchema(pool);
  await verifyProductionSchema(pool);
  console.log(
    JSON.stringify({
      event: "servinexa.production_schema_verified",
      tenants_activated: false,
    }),
  );
} catch {
  console.error(
    JSON.stringify({ event: "servinexa.production_schema_rejected" }),
  );
  process.exitCode = 1;
} finally {
  await pool?.end();
}
