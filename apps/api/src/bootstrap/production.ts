import { createHmac } from "node:crypto";
import { DEFAULT_SANDBOX_LIMITS } from "@servinexa/contracts";
import type { Pool } from "pg";
import { createApp } from "../app.js";
import { ControlPlane, ControlRejected } from "../application/control-plane.js";
import { AuthorPreviewRuntime } from "../infrastructure/studio-runtime.js";
import {
  CanonicalChannels,
  validateChannelPresentation,
} from "../application/channels.js";
import { PlatformService } from "../application/platform.js";
import { ProductionService } from "../application/production.js";
import type { ProductionConfig } from "../config/production.js";
import { PostgresControlRepository } from "../infrastructure/control-repository.js";
import { PostgresPlatformRepository } from "../infrastructure/platform-repository.js";
import { PostgresProductionRepository } from "../infrastructure/production-repository.js";
import { PostgresInvocationJournal } from "../infrastructure/postgres-journal.js";
import { ProductionRuntime } from "../infrastructure/production-runtime.js";
import { PostgresChannelStore } from "../infrastructure/channel-store.js";
import { DisabledHttpConfiguration } from "../infrastructure/control-integrations.js";
import {
  epochClock,
  randomIdentifier,
} from "../infrastructure/development-auth.js";
import {
  GoogleControlIdentity,
  GoogleOidcProvider,
} from "../infrastructure/google-identity.js";
import { PostgresGoogleAuthStore } from "../infrastructure/google-auth-store.js";
import { PostgresPrivateDocuments } from "../infrastructure/private-documents.js";
import { WebsiteChat } from "../application/website-chat.js";
import { PostgresWebsiteChatStore } from "../infrastructure/website-chat-store.js";
import { BillingService } from "../application/billing.js";
import { PostgresBillingRepository } from "../infrastructure/billing-repository.js";
import { verifyBillingSchema } from "./billing-schema.js";

export function createProductionPlatform(pool: Pool, config: ProductionConfig) {
  const clock = epochClock,
    newId = randomIdentifier;
  const authStore = new PostgresGoogleAuthStore(pool);
  const identity = new GoogleControlIdentity(
    config.google,
    authStore,
    new GoogleOidcProvider(config.google),
    clock,
    config.customerSignup ?? false,
  );
  const billing = config.billing
    ? new BillingService(
        new PostgresBillingRepository(pool),
        clock,
        (actor) => identity.revalidate(actor),
        (value) => identity.isCredential(value),
      )
    : undefined;
  const control = new ControlPlane({
    repository: new PostgresControlRepository(pool, {
      limits: config.sandboxLimits ?? DEFAULT_SANDBOX_LIMITS,
      clock,
    }),
    identity,
    templates: [],
    clock,
    newId,
    validationKey: config.executionKey,
    publicationValidator: validateChannelPresentation,
    productionEligibility: async (actor) => {
      if (!config.documents)
        throw new ControlRejected(503, "PRODUCTION_DOCUMENTS_UNAVAILABLE");
      await production.assertVerified(actor);
    },
    integrations: new DisabledHttpConfiguration(config.executionKey),
    runtime: new AuthorPreviewRuntime(
      new PostgresInvocationJournal(pool),
      config.executionKey,
      clock,
      (actor) => identity.revalidate(actor),
    ),
  });
  const requirements = {
    default: ["business_registration", "representative_authorization"],
  };
  const production = new ProductionService(
    new PostgresProductionRepository(
      pool,
      clock,
      newId,
      !!config.documents,
      (actor, client) =>
        identity.revalidate(actor, {
          session: (hash, now) => authStore.session(hash, now, client),
        }),
    ),
    clock,
    requirements,
    (actor, record) =>
      record?.revalidateActor
        ? record.revalidateActor(actor)
        : identity.revalidate(actor),
    config.billing?.enforceProductionAdmission
      ? (tenant, scoped) => billing!.assertEntitled(tenant, scoped)
      : undefined,
  );
  const documents = config.documents
    ? new PostgresPrivateDocuments(
        pool,
        config.executionKey,
        clock,
        newId,
        config.documents.retentionDays,
        (actor) => identity.revalidate(actor),
      )
    : undefined;
  if (config.websiteChat && !documents)
    throw new Error(
      "Anonymous website chat requires private verification documents",
    );
  const platform = new PlatformService(
    new PostgresPlatformRepository(pool, clock, newId, !!documents),
    clock,
    requirements,
    newId,
    production,
    documents,
  );
  const channels = new CanonicalChannels({
    control,
    store: new PostgresChannelStore(pool, "production"),
    clock,
    identify: (purpose, value) =>
      createHmac("sha256", config.executionKey)
        .update("production." + purpose + "\0" + value)
        .digest("hex")
        .slice(0, 32),
    isCredential: (value) => identity.isCredential(value),
    accounts: new Map(),
    provider: {
      localOnly: true,
      send: async () => {
        throw new ControlRejected(403, "PRODUCTION_CHANNEL_UNSUPPORTED");
      },
    },
    production: {
      service: production,
      runtime: new ProductionRuntime(
        new PostgresInvocationJournal(pool),
        config.executionKey,
        clock,
      ),
    },
  });
  const websiteStore = new PostgresWebsiteChatStore(pool, config.executionKey);
  const websiteChat = config.websiteChat
    ? new WebsiteChat(
        control,
        new PostgresChannelStore(pool, "production"),
        websiteStore,
        production,
        clock,
        (actor) => identity.revalidate(actor),
      )
    : undefined;
  const app = createApp(control, {
    platform,
    channels,
    chatIdentity: identity,
    ...(websiteChat ? { websiteChat } : {}),
    ...(billing ? { billing } : {}),
  });
  if (billing) app.addHook("onReady", () => verifyBillingSchema(pool));
  {
    let timer: ReturnType<typeof setInterval> | undefined;
    app.addHook("onReady", async () => {
      const websiteProvisioned = !!(
        await pool.query(
          "SELECT to_regclass('servinexa_website_sessions') marker",
        )
      ).rows[0].marker;
      await documents?.purge();
      if (websiteProvisioned) await websiteStore.purge(clock());
      if (!documents && !websiteProvisioned) return;
      timer = setInterval(() => {
        void Promise.all([
          documents?.purge(),
          websiteProvisioned ? websiteStore.purge(clock()) : undefined,
        ]).catch(() => {
          console.error(
            JSON.stringify({
              event: "servinexa.private_retention_purge_failed",
            }),
          );
        });
      }, 60000);
      timer.unref();
    });
    app.addHook("onClose", async () => {
      if (timer) clearInterval(timer);
    });
  }
  return {
    app,
    control,
    platform,
    channels,
    production,
    websiteChat,
    billing,
  };
}
