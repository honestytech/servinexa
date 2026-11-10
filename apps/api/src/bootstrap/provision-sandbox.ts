import { Pool } from "pg";
import { productionConfig, productionKeyDigest } from "../config/production.js";
import { verifyDeploymentSchema } from "./schema.js";
import { verifyGoogleSchema } from "./google-schema.js";
import { verifyProductionSchema } from "./production-schema.js";
import {
  provisionSandboxSchema,
  verifySandboxSchema,
} from "./sandbox-schema.js";

let pool: Pool | undefined;
try {
  const config = productionConfig(process.env);
  if (process.env.SERVINEXA_SANDBOX_SCHEMA_APPROVED !== config.deployment)
    throw new Error("Explicit Sandbox usage provisioning approval required");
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
  await provisionSandboxSchema(pool);
  await verifySandboxSchema(pool);
  console.log(
    JSON.stringify({
      event: "servinexa.sandbox_schema_verified",
      tenants_activated: false,
    }),
  );
} catch {
  console.error(JSON.stringify({ event: "servinexa.sandbox_schema_rejected" }));
  process.exitCode = 1;
} finally {
  await pool?.end();
}
