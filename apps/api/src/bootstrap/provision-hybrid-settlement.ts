import { Pool } from "pg";
import { productionConfig, productionKeyDigest } from "../config/production.js";
import { verifyDeploymentSchema } from "./schema.js";
import { verifyBillingSchema } from "./billing-schema.js";
import {
  provisionHybridSettlementSchema,
  verifyHybridSettlementSchema,
} from "./hybrid-settlement-schema.js";

let pool: Pool | undefined;
try {
  const config = productionConfig(process.env);
  if (
    process.env.SERVINEXA_HYBRID_SETTLEMENT_SCHEMA_APPROVED !==
    config.deployment
  )
    throw new Error("Explicit hybrid settlement schema approval required");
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
  await verifyBillingSchema(pool);
  await provisionHybridSettlementSchema(pool);
  await verifyHybridSettlementSchema(pool);
  console.log(
    JSON.stringify({
      event: "servinexa.hybrid_settlement_schema_verified",
      billing_activated: false,
    }),
  );
} catch {
  console.error(
    JSON.stringify({ event: "servinexa.hybrid_settlement_schema_rejected" }),
  );
  process.exitCode = 1;
} finally {
  await pool?.end();
}
