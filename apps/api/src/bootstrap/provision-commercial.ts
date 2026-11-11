import { Pool } from "pg";
import { productionConfig, productionKeyDigest } from "../config/production.js";
import { provisionCommercialOnboardingSchema, verifyCommercialOnboardingSchema } from "../infrastructure/commercial-onboarding-schema.js";
import { verifyDeploymentSchema } from "./schema.js";
import { verifyBillingSchema } from "./billing-schema.js";
import { verifyGoogleSchema } from "./google-schema.js";

let pool: Pool | undefined;
try {
  const config = productionConfig(process.env);
  if (process.env.SERVINEXA_COMMERCIAL_SCHEMA_APPROVED !== config.deployment)
    throw new Error("Explicit commercial schema approval required");
  pool = new Pool({ ...config.database, max: 1, connectionTimeoutMillis: 3000 });
  await verifyDeploymentSchema(pool, config.deployment, productionKeyDigest(config));
  await verifyGoogleSchema(pool);
  await verifyBillingSchema(pool);
  await provisionCommercialOnboardingSchema(pool);
  await verifyCommercialOnboardingSchema(pool);
  console.log(JSON.stringify({ event: "servinexa.commercial_schema_verified", collection_enabled: false }));
} catch {
  console.error(JSON.stringify({ event: "servinexa.commercial_schema_rejected" }));
  process.exitCode = 1;
} finally { await pool?.end(); }
