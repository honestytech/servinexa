import { Pool } from "pg";
import { productionConfig, productionKeyDigest } from "../config/production.js";
import { verifyDeploymentSchema } from "./schema.js";
import { provisionSandboxHttpSchema } from "./sandbox-http-schema.js";
import { verifyGoogleSchema } from "./google-schema.js";
import { verifyProductionSchema } from "./production-schema.js";
import { verifySandboxSchema } from "./sandbox-schema.js";

const config = productionConfig(process.env);
if (process.env.SERVINEXA_SANDBOX_HTTP_SCHEMA_APPROVED !== config.deployment)
  throw new Error("Explicit additive Sandbox HTTP schema approval required");
if (!config.sandboxHttp) throw new Error("Sandbox HTTP configuration required");
const pool = new Pool({
  ...config.database,
  max: 1,
  connectionTimeoutMillis: 3000,
});
try {
  await verifyDeploymentSchema(
    pool,
    config.deployment,
    productionKeyDigest(config),
  );
  await verifyGoogleSchema(pool);
  await verifyProductionSchema(pool);
  await verifySandboxSchema(pool);
  await provisionSandboxHttpSchema(pool, config.sandboxHttp.key);
  console.log(JSON.stringify({ event: "servinexa.sandbox_http.schema_ready" }));
} catch {
  console.error(
    JSON.stringify({ event: "servinexa.sandbox_http.schema_failed" }),
  );
  process.exitCode = 1;
} finally {
  await pool.end();
}
