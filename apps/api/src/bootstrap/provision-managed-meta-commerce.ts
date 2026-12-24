import { Pool } from "pg";
import { productionConfig, productionKeyDigest } from "../config/production.js";
import { verifyDeploymentSchema } from "./schema.js";
import { verifyManagedMetaSchema } from "../infrastructure/managed-meta-registry.js";
import { provisionManagedMetaCommerceSchema, verifyManagedMetaCommerceSchema } from "../infrastructure/managed-meta-commerce.js";

let pool: Pool | undefined;
try {
  const config = productionConfig(process.env);
  if (!config.managedMeta || process.env.SERVINEXA_MANAGED_META_COMMERCE_SCHEMA_APPROVED !== config.deployment)
    throw new Error("Explicit managed Meta commerce schema approval required");
  pool = new Pool({...config.database, max: 1, connectionTimeoutMillis: 3000});
  await verifyDeploymentSchema(pool, config.deployment, productionKeyDigest(config));
  await verifyManagedMetaSchema(pool, config.executionKey);
  await provisionManagedMetaCommerceSchema(pool, config.executionKey, "managed-meta-commerce-additive-v1");
  await verifyManagedMetaCommerceSchema(pool, config.executionKey);
  console.log(JSON.stringify({event: "servinexa.managed_meta_commerce_schema_verified"}));
} catch {
  console.error(JSON.stringify({event: "servinexa.managed_meta_commerce_schema_rejected"}));
  process.exitCode = 1;
} finally { await pool?.end(); }
