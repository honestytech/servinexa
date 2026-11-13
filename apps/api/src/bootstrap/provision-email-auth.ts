import { Pool } from "pg";
import { productionConfig, productionKeyDigest } from "../config/production.js";
import { verifyDeploymentSchema } from "./schema.js";
import { verifyGoogleSchema } from "./google-schema.js";
import { provisionEmailSchema, verifyEmailSchema } from "./email-schema.js";

let pool: Pool | undefined;
try {
  const config = productionConfig(process.env);
  if (
    !config.emailAuth ||
    process.env.SERVINEXA_EMAIL_AUTH_SCHEMA_APPROVED !== config.deployment
  )
    throw new Error("Explicit email schema approval required");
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
  await provisionEmailSchema(pool);
  await verifyEmailSchema(pool);
  console.log(
    JSON.stringify({
      event: "servinexa.email_auth_schema_verified",
      activated: false,
    }),
  );
} catch {
  console.error(
    JSON.stringify({ event: "servinexa.email_auth_schema_rejected" }),
  );
  process.exitCode = 1;
} finally {
  await pool?.end();
}
