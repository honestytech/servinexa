import { BoundedPostgresPool } from "../infrastructure/database-pool.js";
import { databaseCapacity } from "../config/database-capacity.js";
import { deploymentConfig, deploymentKeyDigest } from "../config/deployment.js";
import { createPlatform } from "./platform.js";
import { verifyDeploymentSchema } from "./schema.js";
import { verifyGoogleSchema } from "./google-schema.js";
import { verifyEmailSchema } from "./email-schema.js";
import { productionConfig, productionKeyDigest } from "../config/production.js";
import { createProductionPlatform } from "./production.js";
import { verifyProductionSchema } from "./production-schema.js";
import { verifyDocumentSchema } from "./document-schema.js";
import { verifyWebsiteSchema } from "./website-schema.js";
import { verifyBillingSchema } from "./billing-schema.js";
import { verifySandboxSchema } from "./sandbox-schema.js";
import { verifyRuntimeIndexSchema } from "./runtime-index-schema.js";
import { verifyCommercialOnboardingSchema } from "../infrastructure/commercial-onboarding-schema.js";
import { verifySandboxHttpSchema } from "./sandbox-http-schema.js";
import { verifyProviderSchema } from "./provider-schema.js";
import { verifyMetaWebhookSchema } from "../infrastructure/meta-webhook-ingress.js";
import { verifyConfiguredMetaWorkflowSchemas } from "../infrastructure/meta-workflow-schema.js";
import { verifyProductionActivationSchemas } from "./production-activation-schema.js";
import { verifyPaymentSchema } from "../infrastructure/payment-schema.js";

async function main() {
  const selected =
    process.env.SERVINEXA_MODE === "production"
      ? { mode: "production" as const, config: productionConfig(process.env) }
      : {
          mode: "private_demo" as const,
          config: deploymentConfig(process.env),
        };
  const { config } = selected;
  const keyDigest =
    selected.mode === "production"
      ? productionKeyDigest(selected.config)
      : deploymentKeyDigest(selected.config);
  const capacity = databaseCapacity(process.env);
  const pool = new BoundedPostgresPool(
    {
      ...config.database,
      max: capacity.connections,
      connectionTimeoutMillis: 3000,
    },
    capacity.waiting,
  );
  pool.on("error", () =>
    console.error(
      JSON.stringify({ event: "servinexa.database_connection_error" }),
    ),
  );
  let app: ReturnType<typeof createPlatform>["app"] | undefined;
  try {
    await verifyDeploymentSchema(pool, config.deployment, keyDigest);
    if (config.google) await verifyGoogleSchema(pool);
    if (selected.mode === "production" && selected.config.emailAuth)
      await verifyEmailSchema(pool);
    if (selected.mode === "production") {
      await verifyProductionSchema(pool);
      await verifySandboxSchema(pool);
      await verifyRuntimeIndexSchema(pool);
    }
    if (selected.mode === "production" && selected.config.documents)
      await verifyDocumentSchema(pool);
    if (selected.mode === "production" && selected.config.websiteChat)
      await verifyWebsiteSchema(pool);
    if (selected.mode === "production" && selected.config.billing)
      await verifyBillingSchema(pool);
    if (selected.mode === "production" && selected.config.commercialOnboarding)
      await verifyCommercialOnboardingSchema(pool);
    if (selected.mode === "production" && selected.config.sandboxHttp)
      await verifySandboxHttpSchema(pool, selected.config.sandboxHttp.key);
    if (
      selected.mode === "production" &&
      (selected.config.providerOnboarding || selected.config.metaWebhookIngress)
    )
      await verifyProviderSchema(pool, selected.config.executionKey);
    if (selected.mode === "production" && selected.config.metaWebhookIngress)
      await verifyMetaWebhookSchema(pool, selected.config.executionKey);
    if (selected.mode === "production" && selected.config.metaWorkflow)
      await verifyConfiguredMetaWorkflowSchemas(pool, selected.config.executionKey, selected.config.metaWorkflow.connections);
    if (selected.mode === "production" && selected.config.makuta)
      await verifyPaymentSchema(pool, selected.config.executionKey);
    if (selected.mode === "production")
      await verifyProductionActivationSchemas(pool, selected.config);
    app =
      selected.mode === "production"
        ? createProductionPlatform(pool, selected.config).app
        : createPlatform(pool, selected.config).app;
    app.server.requestTimeout = 15000;
    app.server.headersTimeout = 10000;
    app.addHook("onResponse", (request, reply, done) => {
      console.log(
        JSON.stringify({
          event: "servinexa.http",
          method: request.method,
          route: request.routeOptions.url ?? "unmatched",
          status: reply.statusCode,
          elapsed_ms: Math.round(reply.elapsedTime),
          database_connections: pool.totalCount,
          database_waiting: pool.waitingCount,
        }),
      );
      done();
    });
    app.get("/ready", async (_request, reply) => {
      try {
        await verifyDeploymentSchema(pool, config.deployment, keyDigest);
        if (config.google) await verifyGoogleSchema(pool);
        if (selected.mode === "production" && selected.config.emailAuth)
          await verifyEmailSchema(pool);
        if (selected.mode === "production") {
          await verifyProductionSchema(pool);
          await verifySandboxSchema(pool);
          await verifyRuntimeIndexSchema(pool);
        }
        if (selected.mode === "production" && selected.config.documents)
          await verifyDocumentSchema(pool);
        if (selected.mode === "production" && selected.config.websiteChat)
          await verifyWebsiteSchema(pool);
        if (selected.mode === "production" && selected.config.billing)
          await verifyBillingSchema(pool);
        if (
          selected.mode === "production" &&
          selected.config.commercialOnboarding
        )
          await verifyCommercialOnboardingSchema(pool);
        if (selected.mode === "production" && selected.config.sandboxHttp)
          await verifySandboxHttpSchema(pool, selected.config.sandboxHttp.key);
        if (
          selected.mode === "production" &&
          (selected.config.providerOnboarding ||
            selected.config.metaWebhookIngress)
        )
          await verifyProviderSchema(pool, selected.config.executionKey);
        if (
          selected.mode === "production" &&
          selected.config.metaWebhookIngress
        )
          await verifyMetaWebhookSchema(pool, selected.config.executionKey);
        if (selected.mode === "production" && selected.config.metaWorkflow)
          await verifyConfiguredMetaWorkflowSchemas(pool, selected.config.executionKey, selected.config.metaWorkflow.connections);
        if (selected.mode === "production" && selected.config.makuta)
          await verifyPaymentSchema(pool, selected.config.executionKey);
        if (selected.mode === "production")
          await verifyProductionActivationSchemas(pool, selected.config);
        return {
          status: "ok",
          mode: selected.mode,
          production_enabled: selected.mode === "production",
          ...(selected.mode === "production"
            ? {
                production_scope: selected.config.managedMeta || selected.config.metaWorkflow?.connections.length
                  ? "native_meta_whatsapp"
                  : "web_chat_capability_free",
              }
            : {}),
          ...(selected.mode === "production" && selected.config.websiteChat
            ? { website_chat_enabled: true }
            : {}),
        };
      } catch {
        return reply.code(503).send({ status: "unavailable" });
      }
    });
    await app.listen({ host: "0.0.0.0", port: 8080 });
    console.log(
      JSON.stringify({
        event: "servinexa.started",
        mode: selected.mode,
        production_enabled: selected.mode === "production",
      }),
    );
    for (const signal of ["SIGTERM", "SIGINT"] as const)
      process.once(signal, () => {
        void app!
          .close()
          .then(() => pool.end())
          .catch(() => {
            process.exitCode = 1;
          });
      });
  } catch {
    await app?.close();
    await pool.end();
    console.error(JSON.stringify({ event: "servinexa.start_failed" }));
    process.exitCode = 1;
  }
}
await main();
