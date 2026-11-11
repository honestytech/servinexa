import { Pool } from "pg";
import { productionConfig, productionKeyDigest } from "../config/production.js";
import { verifyDeploymentSchema } from "./schema.js";
import { verifyGoogleSchema } from "./google-schema.js";
import {
  provisionServiceAccessSchema,
  verifyServiceAccessSchema,
} from "./service-access-schema.js";

let pool: Pool | undefined;
try {
  const config = productionConfig(process.env);
  if (
    process.env.SERVINEXA_SERVICE_ACCESS_SCHEMA_APPROVED !== config.deployment
  )
    throw new Error(
      "Explicit additive service-access schema approval required",
    );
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
  await provisionServiceAccessSchema(pool);
  await verifyServiceAccessSchema(pool);
  console.log(
    JSON.stringify({ event: "servinexa.service_access_schema_verified" }),
  );
} catch {
  console.error(
    JSON.stringify({ event: "servinexa.service_access_schema_rejected" }),
  );
  process.exitCode = 1;
} finally {
  await pool?.end();
}
