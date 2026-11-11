import type { Pool } from "pg";
import { BoundedPostgresPool } from "../infrastructure/database-pool.js";
import { databaseCapacity } from "../config/database-capacity.js";
import { digest } from "@servinexa/contracts";
import { deploymentConfig, deploymentKeyDigest } from "../config/deployment.js";
import { protectedMetaConfiguration } from "../config/meta-pilot.js";
import {
  PostgresMetaStore,
  verifyMetaSchema,
} from "../infrastructure/meta-whatsapp-store.js";
import {
  FileMetaSecrets,
  MetaGraphClient,
} from "../infrastructure/meta-graph.js";
import { MetaWorker } from "../infrastructure/meta-whatsapp-worker.js";
import { epochClock } from "../infrastructure/development-auth.js";
import { registerNativeMeta } from "../http/meta-whatsapp.js";
import { createPlatform } from "./platform.js";
import { verifyDeploymentSchema } from "./schema.js";
import { verifyGoogleSchema } from "./google-schema.js";
import { verifyProviderSchema } from "./provider-schema.js";
import {
  PostgresProviderSecrets,
  ProviderMetaSecrets,
} from "../infrastructure/provider-secrets.js";

let pool: Pool | undefined;
let app: ReturnType<typeof createPlatform>["app"] | undefined;
let timer: ReturnType<typeof setInterval> | undefined;
try {
  const config = deploymentConfig(process.env);
  const meta = protectedMetaConfiguration(
    process.env.SERVINEXA_META_CONFIG_FILE,
  );
  if (!meta.enabled || process.env.SERVINEXA_META_PILOT_APPROVED !== meta.id)
    throw new Error("Explicit restricted pilot startup approval required");
  const capacity = databaseCapacity(process.env);
  pool = new BoundedPostgresPool(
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
  await verifyDeploymentSchema(
    pool,
    config.deployment,
    deploymentKeyDigest(config),
  );
  await verifyMetaSchema(pool);
  if (config.google) await verifyGoogleSchema(pool);
  const platform = createPlatform(pool, config);
  app = platform.app;
  const store = new PostgresMetaStore(pool, config.executionKey, epochClock);
  const installed = await store.connection(meta.id);
  if (digest(installed) !== digest(meta))
    throw new Error("Pilot configuration differs from approved record");
  await store.publication(installed);
  const providerRevision = process.env.SERVINEXA_META_PROVIDER_REVISION;
  if (
    providerRevision !== undefined &&
    (!/^[1-9][0-9]{0,9}$(?![\s\S])/.test(providerRevision) ||
      Number(providerRevision) >= 2147483647)
  )
    throw new Error("Explicit current provider revision required");
  if (providerRevision !== undefined)
    await verifyProviderSchema(pool, config.executionKey);
  const secrets =
    providerRevision === undefined
      ? new FileMetaSecrets(process.env.SERVINEXA_META_SECRET_DIRECTORY ?? "")
      : new ProviderMetaSecrets(
          new PostgresProviderSecrets(pool, config.executionKey, epochClock),
          meta.id,
          Number(providerRevision),
        );
  for (const reference of Object.values(meta.secrets))
    await secrets.resolve(meta, reference);
  registerNativeMeta(app, store, secrets);
  const worker = new MetaWorker(
    store,
    platform.local.channels,
    new MetaGraphClient(secrets),
  );
  let running: Promise<void> | undefined;
  timer = setInterval(() => {
    if (!running)
      running = worker
        .runOnce()
        .catch(() => {
          console.error(
            JSON.stringify({ event: "servinexa.meta.worker_unavailable" }),
          );
        })
        .finally(() => {
          running = undefined;
        });
  }, 250);
  app.server.requestTimeout = 15000;
  app.server.headersTimeout = 10000;
  app.get("/ready", async (_request, reply) => {
    try {
      await verifyDeploymentSchema(
        pool!,
        config.deployment,
        deploymentKeyDigest(config),
      );
      await verifyMetaSchema(pool!);
      if (providerRevision !== undefined) {
        await verifyProviderSchema(pool!, config.executionKey);
        for (const reference of Object.values(meta.secrets))
          await secrets.resolve(meta, reference);
      }
      if (config.google) await verifyGoogleSchema(pool!);
      await store.connection(meta.id);
      return {
        status: "ok",
        mode: "restricted_meta_pilot",
        business_capabilities_enabled: false,
      };
    } catch {
      return reply.code(503).send({ status: "unavailable" });
    }
  });
  app.addHook("onClose", async () => {
    clearInterval(timer);
    await running;
  });
  await app.listen({ host: "0.0.0.0", port: 8080 });
  console.log(
    JSON.stringify({
      event: "servinexa.meta.started",
      business_capabilities_enabled: false,
    }),
  );
  for (const signal of ["SIGTERM", "SIGINT"] as const)
    process.once(signal, () => {
      void app!
        .close()
        .then(() => pool!.end())
        .catch(() => {
          process.exitCode = 1;
        });
    });
} catch {
  clearInterval(timer);
  await app?.close();
  await pool?.end();
  console.error(JSON.stringify({ event: "servinexa.meta.start_rejected" }));
  process.exitCode = 1;
}
