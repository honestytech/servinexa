import { Pool } from "pg";
import { productionConfig, productionKeyDigest } from "../config/production.js";
import { verifyDeploymentSchema } from "./schema.js";
import {
  provisionNativeWhatsAppSchema,
  verifyNativeWhatsAppSchema,
} from "../infrastructure/native-whatsapp-store.js";

let pool: Pool | undefined;
try {
  const config = productionConfig(process.env);
  if (
    process.env.SERVINEXA_NATIVE_WHATSAPP_SCHEMA_APPROVED !== config.deployment
  )
    throw new Error("Explicit native WhatsApp schema approval required");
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
  await provisionNativeWhatsAppSchema(
    pool,
    "native-twilio-whatsapp-additive-v1",
  );
  await verifyNativeWhatsAppSchema(pool);
  console.log(
    JSON.stringify({ event: "servinexa.native_whatsapp_schema_verified" }),
  );
} catch {
  console.error(
    JSON.stringify({ event: "servinexa.native_whatsapp_schema_rejected" }),
  );
  process.exitCode = 1;
} finally {
  await pool?.end();
}
