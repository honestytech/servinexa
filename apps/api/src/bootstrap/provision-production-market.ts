import { Pool } from "pg";
import { productionConfig, productionKeyDigest } from "../config/production.js";
import { verifyDeploymentSchema } from "./schema.js";
import { verifyProductionSchema } from "./production-schema.js";
import { provisionProductionMarketSchema } from "../infrastructure/production-market-repository.js";

let pool: Pool | undefined;
try {
  const config = productionConfig(process.env);
  if (!config.scopedActivation || process.env.SERVINEXA_PRODUCTION_MARKET_SCHEMA_APPROVED !== config.deployment)
    throw new Error("Explicit workspace market qualification schema approval required");
  pool = new Pool({...config.database, max: 1, connectionTimeoutMillis: 3000});
  await verifyDeploymentSchema(pool, config.deployment, productionKeyDigest(config));
  await verifyProductionSchema(pool);
  await provisionProductionMarketSchema(pool, config.executionKey, "production-market-qualifications-additive-v1");
  console.log(JSON.stringify({event: "servinexa.production_market_schema_verified"}));
} catch {
  console.error(JSON.stringify({event: "servinexa.production_market_schema_rejected"}));
  process.exitCode = 1;
} finally { await pool?.end(); }
