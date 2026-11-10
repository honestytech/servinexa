import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ControlClient } from "@servinexa/api-client";
import {
  deploymentConfig,
  deploymentKeyDigest,
} from "../../apps/api/src/config/deployment.js";
import { createPlatform } from "../../apps/api/src/bootstrap/platform.js";
import { SIMULATION_WHATSAPP_ACCOUNT } from "../../apps/api/src/simulation/adapters.js";
import {
  provisionDeploymentSchema,
  verifyDeploymentSchema,
} from "../../apps/api/src/bootstrap/schema.js";
import { verifyOmnichannel } from "../../scripts/verify-omnichannel.ts";
import { provisionMetaSchema, verifyMetaSchema } from "../../apps/api/src/infrastructure/meta-whatsapp-store.js";
import { provisionGoogleSchema, verifyGoogleSchema } from "../../apps/api/src/bootstrap/google-schema.js";
import { provisionProductionSchema, verifyProductionSchema } from "../../apps/api/src/bootstrap/production-schema.js";

describe("private demo on an owned disposable database", () => {
  let pool: Pool;
  const key = () => randomBytes(32).toString("hex");
  const config = deploymentConfig({
    NODE_ENV: "development",
    SERVINEXA_MODE: "private_demo",
    DEPLOY_ID: "servinexa-demo-fixture",
    POSTGRES_HOST: "database",
    POSTGRES_PORT: "5432",
    POSTGRES_DB: "servinexa_demo",
    POSTGRES_USER: "servinexa_demo",
    POSTGRES_PASSWORD: "demo-database-" + key(),
    DEMO_ADMIN_TOKEN: "demo-admin-" + key(),
    DEMO_OPERATOR_TOKEN: "demo-operator-" + key(),
    DEMO_CHAT_TOKEN: "demo-chat-" + key(),
    DEMO_CARRIER_TOKEN: "demo-carrier-" + key(),
    DEMO_EXECUTION_KEY: key(),
    DEMO_WHATSAPP_KEY: key(),
  });
  let system: ReturnType<typeof createPlatform>;
  let address: string;
  beforeAll(async () => {
    const url = new URL(process.env.SERVINEXA_DEMO_TEST_DATABASE_URL ?? "");
    const parent = new URL(process.env.SERVINEXA_TEST_DATABASE_URL ?? "");
    if (
      url.hostname !== "127.0.0.1" ||
      url.port !== parent.port ||
      url.username !== "servinexa_demo" ||
      url.pathname !== "/servinexa_demo" ||
      url.password ||
      url.search
    )
      throw new Error("Owned demo fixture required");
    pool = new Pool({ connectionString: url.toString(), ssl: false });
    await provisionDeploymentSchema(
      pool,
      config.deployment,
      deploymentKeyDigest(config),
    );
    system = createPlatform(pool, config);
    address = await system.app.listen({ host: "127.0.0.1", port: 0 });
  });
  afterAll(async () => {
    await system?.app.close();
    await pool?.end();
  });
  it("keeps baseline metadata and ordinary startup unchanged after the isolated Meta extension", async () => {
    const before = (await pool.query("SELECT * FROM servinexa_demo_metadata")).rows;
    await provisionMetaSchema(pool, "meta-pilot-additive-v1");
    await provisionGoogleSchema(pool);
    await provisionGoogleSchema(pool);
    await verifyGoogleSchema(pool);
    await verifyMetaSchema(pool);
    await verifyDeploymentSchema(pool, config.deployment, deploymentKeyDigest(config));
    expect((await pool.query("SELECT * FROM servinexa_demo_metadata")).rows).toEqual(before);
    expect((await system.app.inject({ url: "/webhooks/meta/whatsapp/honestytech-test" })).statusCode).toBe(404);
  });
  it("refuses unrelated databases, foreign ownership and signing-key drift", async () => {
    const wrong = new Pool({
      connectionString: process.env.SERVINEXA_TEST_DATABASE_URL!,
      ssl: false,
    });
    try {
      await expect(
        provisionDeploymentSchema(
          wrong,
          config.deployment,
          deploymentKeyDigest(config),
        ),
      ).rejects.toThrow("Isolated demo database");
    } finally {
      await wrong.end();
    }
    await expect(
      provisionDeploymentSchema(
        pool,
        "servinexa-demo-another",
        deploymentKeyDigest(config),
      ),
    ).rejects.toThrow("ownership");
    await expect(
      verifyDeploymentSchema(
        pool,
        config.deployment,
        randomUUID().replaceAll("-", "").repeat(2),
      ),
    ).rejects.toThrow("Matching");
    await provisionDeploymentSchema(
      pool,
      config.deployment,
      deploymentKeyDigest(config),
    );
    expect(
      (await pool.query("SELECT count(*)::int AS count FROM customers")).rows[0]
        .count,
    ).toBe(1);
  });
  it("adds production activation idempotently without changing baseline, authentication or tenant activation", async () => {
    const baseline = (await pool.query("SELECT * FROM servinexa_demo_metadata")).rows;
    const auth = (await pool.query("SELECT * FROM servinexa_auth_metadata")).rows;
    await provisionProductionSchema(pool);
    await provisionProductionSchema(pool);
    await verifyProductionSchema(pool);
    await verifyDeploymentSchema(pool, config.deployment, deploymentKeyDigest(config));
    await verifyGoogleSchema(pool);
    expect((await pool.query("SELECT * FROM servinexa_demo_metadata")).rows).toEqual(baseline);
    expect((await pool.query("SELECT * FROM servinexa_auth_metadata")).rows).toEqual(auth);
    expect((await pool.query("SELECT count(*)::int AS count FROM servinexa_production_activations")).rows[0].count).toBe(0);
    const wrong = new Pool({ connectionString: process.env.SERVINEXA_TEST_DATABASE_URL!, ssl: false });
    try { await expect(provisionProductionSchema(wrong)).rejects.toThrow("Existing dedicated"); }
    finally { await wrong.end(); }
    await expect(pool.query("UPDATE servinexa_production_metadata SET digest='changed'")).rejects.toThrow("immutable");
  });
  it("protects Studio/operator/customer boundaries and rejects unsigned webhooks", async () => {
    expect(
      (await system.app.inject({ url: "/control/api/studio/apps" })).statusCode,
    ).toBe(401);
    expect(
      (
        await system.app.inject({
          url: "/control/api/studio/apps",
          headers: { authorization: "Bearer " + config.chatToken },
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (
        await system.app.inject({
          url: "/control/api/studio/apps",
          headers: { authorization: "Bearer " + config.operatorToken },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await system.app.inject({
          url: "/control/api/platform/tenants",
          headers: { authorization: "Bearer " + config.adminToken },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await system.app.inject({
          method: "POST",
          url: "/channels/whatsapp/" + SIMULATION_WHATSAPP_ACCOUNT + "/webhook",
          payload: {},
        })
      ).statusCode,
    ).toBe(401);
  });
  it("executes one publication through three channels and French chat, then restores without replaying writes", async () => {
    const result = await verifyOmnichannel(address, {
      admin: config.adminToken,
      account: SIMULATION_WHATSAPP_ACCOUNT,
      webhookKey: createHmac("sha256", config.whatsappKey)
        .update(SIMULATION_WHATSAPP_ACCOUNT)
        .digest(),
    });
    expect(result.whatsapp_delivery).toBe("read");
    const before = (
      await pool.query(
        "SELECT count(*)::int AS count,sum(attempts)::int AS attempts FROM runtime_invocations",
      )
    ).rows[0];
    expect(before).toEqual({ count: 4, attempts: 4 });
    await system.app.close();
    system = createPlatform(pool, config);
    address = await system.app.listen({ host: "127.0.0.1", port: 0 });
    const client = new ControlClient(config.adminToken, address);
    expect(
      (await client.chat(result.chat_conversation_id)).interaction.data
        ?.reference,
    ).toBe("mock-reference-001");
    expect(
      (await client.chat(result.french_conversation_id)).interaction.message,
    ).toBe("Référence simulée; aucune demande externe.");
    expect(
      (
        await client.whatsapp(
          result.application_id,
          result.whatsapp_conversation_id,
        )
      ).conversation.fingerprint,
    ).toBe(result.fingerprint);
    await client.chatInput(
      result.chat_conversation_id,
      result.chat_confirmation_message_id,
      3,
      { type: "confirmation", confirmed: true },
    );
    expect(
      (
        await pool.query(
          "SELECT count(*)::int AS count,sum(attempts)::int AS attempts FROM runtime_invocations",
        )
      ).rows[0],
    ).toEqual(before);
    await provisionDeploymentSchema(
      pool,
      config.deployment,
      deploymentKeyDigest(config),
    );
    expect((await client.versions(result.application_id)).items).toHaveLength(
      1,
    );
  });
});
