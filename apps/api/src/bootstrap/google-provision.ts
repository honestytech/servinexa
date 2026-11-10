import { Pool } from "pg";
import { deploymentConfig, deploymentKeyDigest } from "../config/deployment.js";
import { verifyDeploymentSchema } from "./schema.js";
import { provisionGoogleSchema } from "./google-schema.js";

if (process.env.SERVINEXA_GOOGLE_SCHEMA_APPROVED !== "true")
  throw new Error("Explicit additive Google session schema approval required");
const config = deploymentConfig(process.env);
const pool = new Pool({
  ...config.database,
  max: 1,
  connectionTimeoutMillis: 3000,
});
try {
  await verifyDeploymentSchema(
    pool,
    config.deployment,
    deploymentKeyDigest(config),
  );
  await provisionGoogleSchema(pool);
  console.log(JSON.stringify({ event: "servinexa.google.schema_ready" }));
} catch {
  console.error(JSON.stringify({ event: "servinexa.google.schema_failed" }));
  process.exitCode = 1;
} finally {
  await pool.end();
}
