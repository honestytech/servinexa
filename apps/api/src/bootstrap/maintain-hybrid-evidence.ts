import { Pool } from "pg";
import { parseJson } from "@servinexa/contracts";
import { productionConfig, productionKeyDigest } from "../config/production.js";
import { loadRuntimeRetentionCatalog } from "../config/runtime-retention.js";
import { verifyDeploymentSchema } from "./schema.js";
import { verifyHybridWebChatSchema } from "./hybrid-web-chat-schema.js";
import {
  maintainHybridBrokerEvidence,
  type HybridRetentionCursor,
} from "../infrastructure/hybrid-evidence-retention.js";
let pool: Pool | undefined;
try {
  const config = productionConfig(process.env);
  if (
    process.env.SERVINEXA_HYBRID_EVIDENCE_MAINTENANCE_APPROVED !==
    config.deployment
  )
    throw new Error(
      "Explicit deployment-approved hybrid evidence maintenance required",
    );
  const catalog = loadRuntimeRetentionCatalog(process.env, Date.now() / 1000);
  if (!catalog) throw new Error("Approved market retention catalog required");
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
  await verifyHybridWebChatSchema(pool);
  const cursor = process.argv[2]
    ? (parseJson(process.argv[2]) as unknown as HybridRetentionCursor)
    : undefined;
  console.log(
    JSON.stringify(
      await maintainHybridBrokerEvidence({
        pool,
        key: config.executionKey,
        catalog,
        clock: () => Date.now() / 1000,
        ...(cursor ? { cursor } : {}),
      }),
    ),
  );
} catch {
  console.error(
    JSON.stringify({ event: "servinexa.hybrid_evidence_maintenance_rejected" }),
  );
  process.exitCode = 1;
} finally {
  await pool?.end();
}
