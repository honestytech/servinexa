import { Pool } from "pg";
import { productionConfig, productionKeyDigest } from "../config/production.js";
import { verifyDeploymentSchema } from "./schema.js";
import { verifyGoogleSchema } from "./google-schema.js";
import { verifyProductionSchema } from "./production-schema.js";
import {
  provisionDocumentSchema,
  verifyDocumentSchema,
} from "./document-schema.js";

let pool: Pool | undefined;
try {
  const config = productionConfig(process.env);
  if (
    !config.documents ||
    process.env.SERVINEXA_DOCUMENT_SCHEMA_APPROVED !== config.deployment
  )
    throw new Error("Explicit private document provisioning approval required");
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
  await provisionDocumentSchema(pool);
  await verifyDocumentSchema(pool);
  console.log(
    JSON.stringify({
      event: "servinexa.private_document_schema_verified",
      tenants_activated: false,
    }),
  );
} catch {
  console.error(
    JSON.stringify({ event: "servinexa.private_document_schema_rejected" }),
  );
  process.exitCode = 1;
} finally {
  await pool?.end();
}
