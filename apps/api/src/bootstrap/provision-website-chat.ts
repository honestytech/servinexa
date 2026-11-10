import { Pool } from "pg";
import { productionConfig, productionKeyDigest } from "../config/production.js";
import { verifyDeploymentSchema } from "./schema.js";
import { verifyGoogleSchema } from "./google-schema.js";
import { verifyProductionSchema } from "./production-schema.js";
import { verifyDocumentSchema } from "./document-schema.js";
import {
  provisionWebsiteSchema,
  verifyWebsiteSchema,
} from "./website-schema.js";

let pool: Pool | undefined;
try {
  const config = productionConfig(process.env);
  if (
    !config.websiteChat ||
    process.env.SERVINEXA_WEBSITE_SCHEMA_APPROVED !== config.deployment
  )
    throw new Error("Explicit website chat provisioning approval required");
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
  await verifyProductionSchema(pool);
  await verifyDocumentSchema(pool);
  await provisionWebsiteSchema(pool);
  await verifyWebsiteSchema(pool);
  console.log(
    JSON.stringify({
      event: "servinexa.website_chat_schema_verified",
      tenants_activated: false,
    }),
  );
} catch {
  console.error(
    JSON.stringify({ event: "servinexa.website_chat_schema_rejected" }),
  );
  process.exitCode = 1;
} finally {
  await pool?.end();
}
