import { Pool } from "pg";
import { productionConfig, productionKeyDigest } from "../config/production.js";
import { verifyDeploymentSchema } from "./schema.js";
import {
  provisionHybridWebChatSchema,
  verifyHybridWebChatSchema,
} from "./hybrid-web-chat-schema.js";
let pool: Pool | undefined;
try {
  const config = productionConfig(process.env);
  if (
    process.env.SERVINEXA_HYBRID_WEB_CHAT_SCHEMA_APPROVED !== config.deployment
  )
    throw new Error("Explicit hybrid WebChat schema approval required");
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
  await provisionHybridWebChatSchema(pool);
  await verifyHybridWebChatSchema(pool);
  console.log(
    JSON.stringify({
      event: "servinexa.hybrid_web_chat_schema_verified",
      activated: false,
    }),
  );
} catch {
  console.error(
    JSON.stringify({ event: "servinexa.hybrid_web_chat_schema_rejected" }),
  );
  process.exitCode = 1;
} finally {
  await pool?.end();
}
