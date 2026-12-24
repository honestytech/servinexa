import { Pool } from "pg";
import { productionConfig, productionKeyDigest } from "../config/production.js";
import { verifyDeploymentSchema } from "./schema.js";
import { verifyProviderSchema } from "./provider-schema.js";
import {
  metaNumberTransferRejectionReason, PostgresMetaNumberTransfers,
} from "../infrastructure/meta-number-transfer.js";
import { readMetaNumberTransferManifest, readMetaNumberTransferSourceIngress } from "./meta-number-transfer-manifest.js";

let pool: Pool | undefined;
try {
  const config = productionConfig(process.env);
  if (!config.metaNumberTransfers || !config.metaWebhookIngress)
    throw new Error("Approved Meta number transfer ingress required");
  const manifest = readMetaNumberTransferManifest(process.env, config.deployment);
  const sourceIngress = readMetaNumberTransferSourceIngress(process.env, config.deployment);
  pool = new Pool({ ...config.database, max: 1, connectionTimeoutMillis: 3000 });
  await verifyDeploymentSchema(pool, config.deployment, productionKeyDigest(config));
  await verifyProviderSchema(pool, config.executionKey);
  const result = await new PostgresMetaNumberTransfers(pool, config.executionKey, () => Date.now() / 1000)
    .transfer(manifest, {destinationIngress: config.metaWebhookIngress, sourceIngress});
  console.log(JSON.stringify({ event: "servinexa.meta_number_transferred", ...result }));
} catch (error) {
  console.error(JSON.stringify({
    event: "servinexa.meta_number_transfer_rejected", reason: metaNumberTransferRejectionReason(error),
  }));
  process.exitCode = 1;
} finally {
  await pool?.end();
}
