import { Pool } from "pg";
import { productionConfig, productionKeyDigest } from "../config/production.js";
import { verifyDeploymentSchema } from "./schema.js";
import { verifyProviderSchema } from "./provider-schema.js";
import { verifyMetaWebhookSchema } from "../infrastructure/meta-webhook-ingress.js";
import { verifyMetaWorkflowSchema } from "../infrastructure/meta-workflow-schema.js";
import { provisionManagedMetaSchema, verifyManagedMetaSchema } from "../infrastructure/managed-meta-registry.js";

let pool: Pool | undefined;
try {
  const config = productionConfig(process.env);
  if (!config.managedMeta || process.env.SERVINEXA_MANAGED_META_SCHEMA_APPROVED !== config.deployment)
    throw new Error("Explicit managed Meta schema approval required");
  pool = new Pool({...config.database, max: 1, connectionTimeoutMillis: 3000});
  await verifyDeploymentSchema(pool, config.deployment, productionKeyDigest(config));
  await verifyProviderSchema(pool, config.executionKey);
  await verifyMetaWebhookSchema(pool, config.executionKey);
  await verifyMetaWorkflowSchema(pool, config.executionKey);
  await provisionManagedMetaSchema(pool, config.executionKey, "managed-meta-registry-additive-v1");
  await verifyManagedMetaSchema(pool, config.executionKey);
  console.log(JSON.stringify({event: "servinexa.managed_meta_schema_verified"}));
} catch {
  console.error(JSON.stringify({event: "servinexa.managed_meta_schema_rejected"}));
  process.exitCode = 1;
} finally { await pool?.end(); }
