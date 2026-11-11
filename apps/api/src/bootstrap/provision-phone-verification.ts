import { Pool } from "pg";
import { productionConfig, productionKeyDigest } from "../config/production.js";
import { verifyDeploymentSchema } from "./schema.js";
import { verifyGoogleSchema } from "./google-schema.js";
import {
  provisionPhoneVerificationSchema,
  verifyPhoneVerificationSchema,
} from "./phone-verification-schema.js";

let pool: Pool | undefined;
try {
  const config = productionConfig(process.env);
  if (
    process.env.SERVINEXA_PHONE_VERIFICATION_SCHEMA_APPROVED !==
    config.deployment
  )
    throw new Error("Explicit phone verification schema approval required");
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
  await provisionPhoneVerificationSchema(pool, config.executionKey);
  await verifyPhoneVerificationSchema(pool, config.executionKey);
  console.log(
    JSON.stringify({ event: "servinexa.phone_verification_schema_verified" }),
  );
} catch {
  console.error(
    JSON.stringify({ event: "servinexa.phone_verification_schema_rejected" }),
  );
  process.exitCode = 1;
} finally {
  await pool?.end();
}
