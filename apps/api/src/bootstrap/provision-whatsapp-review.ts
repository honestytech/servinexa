import { Pool } from "pg";
import { productionConfig, productionKeyDigest } from "../config/production.js";
import { verifyDeploymentSchema } from "./schema.js";
import { provisionWhatsAppReviewSchema } from "./whatsapp-review-schema.js";

let pool: Pool | undefined;
try {
  const config = productionConfig(process.env);
  if (
    !config.whatsAppReview ||
    process.env.SERVINEXA_WHATSAPP_REVIEW_SCHEMA_APPROVED !== config.deployment
  )
    throw new Error("Explicit WhatsApp review schema approval required");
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
  await provisionWhatsAppReviewSchema(pool);
  console.log(
    JSON.stringify({ event: "servinexa.whatsapp_review_schema_verified" }),
  );
} catch {
  console.error(
    JSON.stringify({ event: "servinexa.whatsapp_review_schema_rejected" }),
  );
  process.exitCode = 1;
} finally {
  await pool?.end();
}
