import { Pool } from "pg";
import { productionConfig, productionKeyDigest } from "../config/production.js";
import { verifyDeploymentSchema } from "./schema.js";
import { provisionPaymentSchema } from "../infrastructure/payment-schema.js";
import { provisionPaymentReceiptSchema } from "../infrastructure/payment-receipt-schema.js";

let pool: Pool | undefined;
try {
  const config = productionConfig(process.env);
  if (
    !config.makuta ||
    process.env.SERVINEXA_MAKUTA_SCHEMA_APPROVED !== config.deployment ||
    process.env.SERVINEXA_MAKUTA_CALLBACK_SCHEMA_APPROVED !== config.deployment
  )
    throw new Error("Explicit payments UAT schema approval required");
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
  await provisionPaymentSchema(
    pool,
    config.executionKey,
    "payments-callback-contract-uat-v3",
  );
  if (
    config.makuta.connections.some((connection) => connection.receipt) ||
    process.env.SERVINEXA_MAKUTA_RECEIPTS_SCHEMA_APPROVED !== undefined
  ) {
    if (
      process.env.SERVINEXA_MAKUTA_RECEIPTS_SCHEMA_APPROVED !==
      config.deployment
    )
      throw new Error("Explicit owner receipt schema approval required");
    await provisionPaymentReceiptSchema(
      pool,
      config.executionKey,
      "payments-receipts-additive-uat-v1",
    );
  }
  console.log(JSON.stringify({ event: "servinexa.payments_schema_verified" }));
} catch {
  console.error(
    JSON.stringify({ event: "servinexa.payments_schema_rejected" }),
  );
  process.exitCode = 1;
} finally {
  await pool?.end();
}
