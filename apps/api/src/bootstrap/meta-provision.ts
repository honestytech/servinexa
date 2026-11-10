import { Pool } from "pg";
import { deploymentConfig, deploymentKeyDigest } from "../config/deployment.js";
import { protectedMetaConfiguration } from "../config/meta-pilot.js";
import {
  PostgresMetaStore,
  provisionMetaSchema,
  verifyMetaSchema,
} from "../infrastructure/meta-whatsapp-store.js";
import { verifyDeploymentSchema } from "./schema.js";
import { epochClock } from "../infrastructure/development-auth.js";

let pool: Pool | undefined;
try {
  const config = deploymentConfig(process.env);
  const meta = protectedMetaConfiguration(
    process.env.SERVINEXA_META_CONFIG_FILE,
  );
  pool = new Pool({
    ...config.database,
    max: 2,
    connectionTimeoutMillis: 3000,
  });
  await verifyDeploymentSchema(
    pool,
    config.deployment,
    deploymentKeyDigest(config),
  );
  const mode = process.argv[2];
  if (mode === "schema") {
    await provisionMetaSchema(
      pool,
      process.env.SERVINEXA_META_SCHEMA_APPROVED ?? "",
    );
  } else {
    await verifyMetaSchema(pool);
    const store = new PostgresMetaStore(pool, config.executionKey, epochClock);
    const approval = process.env.SERVINEXA_META_PILOT_APPROVED ?? "";
    if (mode === "install") await store.install(meta, approval);
    else if (mode === "activate" || mode === "disable")
      await store.enable(meta.id, mode === "activate", approval);
    else
      throw new Error(
        "Explicit schema, install, activate or disable command required",
      );
  }
  console.log(JSON.stringify({ event: "servinexa.meta.provisioned", mode }));
} catch {
  console.error(JSON.stringify({ event: "servinexa.meta.provision_rejected" }));
  process.exitCode = 1;
} finally {
  await pool?.end();
}
