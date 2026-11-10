import { Pool } from "pg";
import { deploymentConfig, deploymentKeyDigest } from "../config/deployment.js";
import { provisionDeploymentSchema } from "./schema.js";
import { createPlatform } from "./platform.js";
import { seedLegacy4308 } from "../infrastructure/legacy-studio.js";

let pool: Pool | undefined;
try {
  const config = deploymentConfig(process.env);
  if (process.env.DEMO_SCHEMA_APPROVED !== config.deployment)
    throw new Error("Explicit demo schema approval required");
  pool = new Pool({
    ...config.database,
    max: 1,
    connectionTimeoutMillis: 3000,
  });
  await provisionDeploymentSchema(
    pool,
    config.deployment,
    deploymentKeyDigest(config),
  );
  const platform = createPlatform(pool, config);
  try {
    await seedLegacy4308(
      platform.control,
      await platform.control.options.identity.verify(config.adminToken),
    );
  } finally {
    await platform.app.close();
  }
  console.log(
    JSON.stringify({
      event: "servinexa.schema_verified",
      production_enabled: false,
    }),
  );
} catch {
  console.error(JSON.stringify({ event: "servinexa.schema_rejected" }));
  process.exitCode = 1;
} finally {
  await pool?.end();
}
