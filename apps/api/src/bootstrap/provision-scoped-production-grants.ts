import { Pool } from "pg";
import { productionConfig, productionKeyDigest } from "../config/production.js";
import { verifyDeploymentSchema } from "./schema.js";
import {
  provisionScopedProductionGrantSchema,
  verifyScopedProductionGrantSchema,
} from "../infrastructure/scoped-production-grants.js";

let pool: Pool | undefined;
try {
  const config = productionConfig(process.env);
  if (
    process.env.SERVINEXA_SCOPED_PRODUCTION_SCHEMA_APPROVED !==
    config.deployment
  )
    throw new Error("Explicit scoped Production schema approval required");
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
  await provisionScopedProductionGrantSchema(
    pool,
    "scoped-production-grants-additive-v1",
  );
  await verifyScopedProductionGrantSchema(pool);
  console.log(
    JSON.stringify({ event: "servinexa.scoped_production_schema_verified" }),
  );
} catch {
  console.error(
    JSON.stringify({ event: "servinexa.scoped_production_schema_rejected" }),
  );
  process.exitCode = 1;
} finally {
  await pool?.end();
}
