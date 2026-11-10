import { Pool } from "pg";
import { productionConfig, productionKeyDigest } from "../config/production.js";
import { verifyDeploymentSchema } from "./schema.js";
import { verifyGoogleSchema } from "./google-schema.js";
import {
  provisionBillingSchema,
  verifyBillingSchema,
} from "./billing-schema.js";

let pool: Pool | undefined;
try {
  const config = productionConfig(process.env);
  if (process.env.SERVINEXA_BILLING_SCHEMA_APPROVED !== config.deployment)
    throw new Error("Explicit billing schema approval required");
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
  await provisionBillingSchema(pool);
  await verifyBillingSchema(pool);
  console.log(
    JSON.stringify({
      event: "servinexa.billing_schema_verified",
      collection_enabled: false,
    }),
  );
} catch {
  console.error(JSON.stringify({ event: "servinexa.billing_schema_rejected" }));
  process.exitCode = 1;
} finally {
  await pool?.end();
}
