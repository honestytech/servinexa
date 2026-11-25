import { Pool } from "pg";
import { productionConfig, productionKeyDigest } from "../config/production.js";
import { loadPrivacyPolicy } from "../config/privacy.js";
import { verifyDeploymentSchema } from "./schema.js";
import { verifyRuntimeRetentionSchema } from "./runtime-retention-schema.js";
import { provisionPrivacySchema } from "./privacy-schema.js";

let pool: Pool | undefined;
try {
  const policy = loadPrivacyPolicy(process.env, Date.now() / 1000);
  if (!policy) throw new Error("Privacy policy disabled");
  const config = productionConfig(process.env);
  if (
    process.env.SERVINEXA_PRIVACY_SCHEMA_APPROVED !== config.deployment ||
    policy.deployment !== config.deployment
  )
    throw new Error("Explicit scoped privacy schema approval required");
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
  await verifyRuntimeRetentionSchema(pool);
  await provisionPrivacySchema(pool);
  console.log(JSON.stringify({ event: "servinexa.privacy_schema_verified" }));
} catch {
  console.error(JSON.stringify({ event: "servinexa.privacy_schema_rejected" }));
  process.exitCode = 1;
} finally {
  await pool?.end();
}
