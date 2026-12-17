import { Pool } from "pg";
import { productionConfig, productionKeyDigest } from "../config/production.js";
import { verifyDeploymentSchema } from "./schema.js";
import { verifyProviderSchema } from "./provider-schema.js";
import {
  provisionMetaOnboardingSchema,
  verifyMetaOnboardingSchema,
} from "../infrastructure/meta-onboarding.js";

let pool: Pool | undefined;
try {
  const config = productionConfig(process.env);
  if (
    process.env.SERVINEXA_META_ONBOARDING_SCHEMA_APPROVED !== config.deployment
  )
    throw new Error("Explicit Meta onboarding schema approval required");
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
  await verifyProviderSchema(pool, config.executionKey);
  await provisionMetaOnboardingSchema(
    pool,
    config.executionKey,
    "meta-onboarding-additive-v2",
  );
  await verifyMetaOnboardingSchema(pool, config.executionKey);
  console.log(
    JSON.stringify({ event: "servinexa.meta_onboarding_schema_verified" }),
  );
} catch {
  console.error(
    JSON.stringify({ event: "servinexa.meta_onboarding_schema_rejected" }),
  );
  process.exitCode = 1;
} finally {
  await pool?.end();
}
