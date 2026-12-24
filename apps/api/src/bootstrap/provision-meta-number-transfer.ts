import { Pool } from "pg";
import { productionConfig, productionKeyDigest } from "../config/production.js";
import { verifyDeploymentSchema } from "./schema.js";
import { verifyProviderSchema } from "./provider-schema.js";
import {
  metaNumberTransferRejectionReason, provisionMetaNumberTransferSchema, verifyMetaNumberTransferSchema,
} from "../infrastructure/meta-number-transfer.js";
import { assertMetaNumberTransferDeploymentApproval } from "./meta-number-transfer-manifest.js";

let pool: Pool | undefined;
try {
  const config = productionConfig(process.env);
  assertMetaNumberTransferDeploymentApproval(process.env, config.deployment, "schema");
  pool = new Pool({ ...config.database, max: 1, connectionTimeoutMillis: 3000 });
  await verifyDeploymentSchema(pool, config.deployment, productionKeyDigest(config));
  await verifyProviderSchema(pool, config.executionKey);
  await provisionMetaNumberTransferSchema(pool, config.executionKey, "meta-number-transfer-additive-v1");
  await verifyMetaNumberTransferSchema(pool, config.executionKey);
  console.log(JSON.stringify({ event: "servinexa.meta_number_transfer_schema_verified" }));
} catch (error) {
  console.error(JSON.stringify({
    event: "servinexa.meta_number_transfer_schema_rejected", reason: metaNumberTransferRejectionReason(error),
  }));
  process.exitCode = 1;
} finally { await pool?.end(); }
