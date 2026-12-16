import { Pool } from "pg";
import { productionConfig, productionKeyDigest } from "../config/production.js";
import { verifyDeploymentSchema } from "./schema.js";
import { verifyProviderSchema } from "./provider-schema.js";
import { verifyMetaWebhookSchema } from "../infrastructure/meta-webhook-ingress.js";
import {
  provisionMetaWorkflowSchema,
  verifyMetaWorkflowSchema,
} from "../infrastructure/meta-workflow-schema.js";

let pool: Pool | undefined;
try {
  const config = productionConfig(process.env);
  if (process.env.SERVINEXA_META_WORKFLOW_SCHEMA_APPROVED !== config.deployment)
    throw new Error("Explicit Meta workflow schema approval required");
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
  await verifyMetaWebhookSchema(pool, config.executionKey);
  await provisionMetaWorkflowSchema(
    pool,
    config.executionKey,
    "meta-studio-workflow-additive-v1",
  );
  await verifyMetaWorkflowSchema(pool, config.executionKey);
  console.log(
    JSON.stringify({ event: "servinexa.meta_workflow_schema_verified" }),
  );
} catch {
  console.error(
    JSON.stringify({ event: "servinexa.meta_workflow_schema_rejected" }),
  );
  process.exitCode = 1;
} finally {
  await pool?.end();
}
