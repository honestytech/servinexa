import { createHmac } from "node:crypto";
import { createPayments } from "./payments.js";
import { verifyPaymentSchema } from "../infrastructure/payment-schema.js";
import {
  WhatsAppReview,
  ConfirmedReview,
} from "../application/whatsapp-review.js";
import { MetaReviewSender } from "../infrastructure/whatsapp-review-sender.js";
import {
  PostgresWhatsAppReviewStore,
  GuardedWhatsAppReviewStore,
} from "../infrastructure/whatsapp-review-store.js";
import {
  MetaReviewAuth,
  type ReviewPrincipal,
} from "../infrastructure/meta-review-auth.js";
import { verifyMetaReviewSchema } from "./meta-review-schema.js";
import { metaReviewSenderConfiguration } from "../config/meta-review.js";
import { verifyWhatsAppReviewSchema } from "./whatsapp-review-schema.js";
import { whatsAppReviewTarget } from "../config/whatsapp-review.js";
import { DEFAULT_SANDBOX_LIMITS } from "@servinexa/contracts";
import type { Pool } from "pg";
import { createApp, type LocalPlatformOptions } from "../app.js";
import type { InvocationJournal } from "../application/journal.js";
import { createConfiguredHttpOperations } from "./configured-http-operations.js";
import { deferredManagedHttpOperations } from "./managed-http-operations.js";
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
import { ChannelSandboxRuntime } from "../infrastructure/studio-runtime.js";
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
import { EmailAuth } from "../infrastructure/email-auth.js";
import { ResendEmailCodeDelivery } from "../infrastructure/email-delivery.js";
import { CustomerControlIdentity } from "../infrastructure/customer-control-identity.js";
import { verifyEmailSchema } from "./email-schema.js";
import { PostgresPrivateDocuments } from "../infrastructure/private-documents.js";
import { WebsiteChat } from "../application/website-chat.js";
import { PostgresWebsiteChatStore } from "../infrastructure/website-chat-store.js";
import { BillingService } from "../application/billing.js";
import { OperatorBillingService } from "../application/operator-billing.js";
import { PostgresOperatorBillingRepository } from "../infrastructure/operator-billing-repository.js";
import { PostgresBillingRepository } from "../infrastructure/billing-repository.js";
import { verifyBillingSchema } from "./billing-schema.js";
import { managedConversationMeter } from "../infrastructure/runtime-meter.js";
import { createCommercialOnboarding } from "../application/commercial-onboarding.js";
import { PostgresCommercialOnboardingRepository } from "../infrastructure/commercial-onboarding-repository.js";
import { verifyCommercialOnboardingSchema } from "../infrastructure/commercial-onboarding-schema.js";
import { SandboxHttp } from "../infrastructure/sandbox-http.js";
import { PostgresSandboxHttpStore } from "../infrastructure/sandbox-http-store.js";
import { verifySandboxHttpSchema } from "./sandbox-http-schema.js";
import { ProviderOnboarding } from "../infrastructure/provider-onboarding.js";
import { verifyProviderSchema } from "./provider-schema.js";
import { PhoneVerification } from "../application/phone-verification.js";
import { PhoneVerificationTests } from "../application/phone-verification-test.js";
import { PostgresPhoneVerificationStore } from "../infrastructure/phone-verification-store.js";
import { TwilioVerify } from "../infrastructure/twilio-verify.js";
import { verifyPhoneVerificationSchema } from "./phone-verification-schema.js";
import { createHybridDelivery } from "./hybrid-delivery.js";
import { ApplicationOffboarding } from "../infrastructure/application-offboarding.js";
import { createNativeUssd } from "../infrastructure/native-ussd.js";
import { createNativeWhatsApp } from "../infrastructure/native-whatsapp.js";
import { createRuntimeRetention } from "./runtime-retention.js";
import { createHybridUsage } from "./hybrid-usage.js";
import { verifyHybridSettlementSchema } from "./hybrid-settlement-schema.js";
import { HybridWebChatBroker } from "../infrastructure/hybrid-web-chat.js";
import { verifyHybridWebChatSchema } from "./hybrid-web-chat-schema.js";
import { verifyHybridUsageSchema } from "./hybrid-usage-schema.js";
import { customerExperienceTemplates } from "../application/experience-templates.js";
import {
  PostgresMetaWebhookIngress,
  verifyMetaWebhookSchema,
} from "../infrastructure/meta-webhook-ingress.js";
import { createMetaWorkflowRuntime } from "../infrastructure/meta-workflow-runtime.js";
import { MetaWorkflowWorker } from "../infrastructure/meta-workflow-worker.js";
import { MetaCommerce } from "../infrastructure/meta-commerce.js";
import { createScopedActivation } from "./scoped-activation.js";
import { verifyProductionActivationSchemas } from "./production-activation-schema.js";
import {
  PostgresMetaNumberTransfers,
  assertMetaNumberTransfersDisabled,
  verifyMetaNumberTransferSchema,
} from "../infrastructure/meta-number-transfer.js";

export interface ProductionExtensions {
  operations?: (context: {
    control: ControlPlane; journal: InvocationJournal; key: Uint8Array; clock: () => number;
  }) => Pick<LocalPlatformOptions, "operationRuns" | "operationAdmission">;
}
export function createProductionPlatform(pool: Pool, config: ProductionConfig, extensions: ProductionExtensions = {}) {
  if (config.metaNumberTransfers && !config.metaWebhookIngress)
    throw new Error("Meta number transfers require durable shared ingress");
  if (config.httpOperations && extensions.operations)
    throw new Error("Choose one protected operations configuration");
  if (
    config.whatsAppReview &&
    (config.google.operatorDomains.length !== 1 ||
      config.google.operatorDomains[0] !== "honestytech.cd" ||
      !config.google.operatorSubjects.length)
  )
    throw new Error(
      "WhatsApp review requires allowlisted honestytech.cd Google operators",
    );
  if (
    config.sandboxHttp &&
    [config.executionKey, config.whatsappKey].some((key) =>
      Buffer.from(key).equals(Buffer.from(config.sandboxHttp!.key)),
    )
  )
    throw new Error("Independent Sandbox-only key required");
  const clock = epochClock,
    newId = randomIdentifier;
  const metaNumberTransferStore = config.metaNumberTransfers
    ? new PostgresMetaNumberTransfers(pool, config.executionKey, clock)
    : undefined;
  const authStore = new PostgresGoogleAuthStore(pool);
  const googleIdentity = new GoogleControlIdentity(
    config.google,
    authStore,
    new GoogleOidcProvider(config.google),
    clock,
    config.customerSignup ?? false,
  );
  const emailAuth: EmailAuth | undefined = config.emailAuth
    ? new EmailAuth(
        pool,
        config.emailAuth,
        config.google,
        new ResendEmailCodeDelivery(config.emailAuth),
        clock,
        config.customerSignup ?? false,
        (actor, client) => identity.revalidate(actor, client),
      )
    : undefined;
  const identity = new CustomerControlIdentity(
    googleIdentity,
    authStore,
    emailAuth,
  );
  const billingRepository = new PostgresBillingRepository(
    pool,
    (actor, client) => identity.revalidate(actor, client),
  );
  const billing = config.billing
    ? new BillingService(
        billingRepository,
        clock,
        (actor) => identity.revalidate(actor),
        (value) => identity.isCredential(value),
        config.billing.meterManagedConversations ?? false,
        config.commercialPolicies?.invoicePolicy,
        new OperatorBillingService(
          new PostgresOperatorBillingRepository(pool, (actor, client) =>
            identity.revalidate(actor, client),
          ),
          clock,
          (actor) => identity.revalidate(actor),
          (value) => identity.isCredential(value),
        ),
      )
    : undefined;
  const meter = config.billing?.meterManagedConversations
    ? managedConversationMeter(billingRepository, clock)
    : undefined;
  const control = new ControlPlane({
    repository: new PostgresControlRepository(pool, {
      limits: config.sandboxLimits ?? DEFAULT_SANDBOX_LIMITS,
      clock,
    }),
    identity,
    templates: customerExperienceTemplates(),
    clock,
    newId,
    validationKey: config.executionKey,
    publicationValidator: validateChannelPresentation,
    productionEligibility: async (actor) => {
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
  const productionRepository = new PostgresProductionRepository(
      pool,
      clock,
      newId,
      !!config.documents,
      (actor, client) => identity.revalidate(actor, client),
      !!config.scopedActivation,
    );
  const activation = createScopedActivation({
    pool, config, legacy: productionRepository, clock,
    ...(metaNumberTransferStore ? {numberTransfers: metaNumberTransferStore} : {}),
    revalidate: (actor, client) => identity.revalidate(actor, client),
    isCredential: (value) => identity.isCredential(value),
  });
  const production = new ProductionService(
    productionRepository,
    clock,
    requirements,
    (actor, record) =>
      record?.revalidateActor
        ? record.revalidateActor(actor)
        : identity.revalidate(actor),
    config.billing?.enforceProductionAdmission
      ? (tenant, scoped) => billing!.assertEntitled(tenant, scoped)
      : undefined,
    (value) => identity.isCredential(value),
    activation?.admission,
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
  if (
    config.commercialOnboarding &&
    (!billing || !config.billing?.enforceProductionAdmission)
  )
    throw new Error(
      "Commercial onboarding requires enforced invoice-first billing",
    );
  const commercialOnboarding = config.commercialOnboarding
    ? createCommercialOnboarding({
        repository: new PostgresCommercialOnboardingRepository(pool),
        ...(config.commercialPolicies?.commercialPolicy
          ? { commercialPolicy: config.commercialPolicies.commercialPolicy }
          : {}),
        billing: billing!,
        clock,
        validateActor: (actor) => identity.revalidate(actor),
        isCredential: (value) => identity.isCredential(value),
        assertWorkspaceEligible: async (tenant) => {
          await production.assertWorkspaceVerified(tenant);
        },
      })
    : undefined;
  const platform = new PlatformService(
    new PostgresPlatformRepository(pool, clock, newId, !!documents),
    clock,
    requirements,
    newId,
    production,
    documents,
  );
  const phoneVerification = config.phoneVerification
    ? new PostgresPhoneVerificationStore(
        pool,
        config.executionKey,
        clock,
        (actor, client) => identity.revalidate(actor, client),
      )
    : undefined;
  const sandboxHttp = config.sandboxHttp
    ? new SandboxHttp({
        store: new PostgresSandboxHttpStore(
          pool,
          config.sandboxHttp.key,
          clock,
          (actor, client) => identity.revalidate(actor, client),
        ),
        journal: new PostgresInvocationJournal(pool),
        key: config.sandboxHttp.key,
        clock,
        origins: config.sandboxHttp.origins,
        ...(config.sandboxHttp.selfService ? { selfService: true } : {}),
      })
    : undefined;
  const nativeWhatsApp = config.nativeWhatsApp
    ? createNativeWhatsApp({
        pool,
        control,
        production,
        configuration: config.nativeWhatsApp,
        key: config.executionKey,
        clock,
        ...(config.commercialPolicies?.marketCatalog
          ? { marketCatalog: config.commercialPolicies.marketCatalog }
          : {}),
      })
    : undefined;
  const metaWorkflow = config.metaWorkflow
    ? createMetaWorkflowRuntime({
        pool,
        control,
        production,
        configuration: config.metaWorkflow,
        key: config.executionKey,
        clock,
        ...(activation?.managed ? {managed: activation.managed} : {}),
        ...(config.commercialPolicies?.marketCatalog
          ? { marketCatalog: config.commercialPolicies.marketCatalog }
          : {}),
      })
    : undefined;
  const channels = new CanonicalChannels({
    control,
    ...(sandboxHttp ? { sandboxHttp: sandboxHttp.channel } : {}),
    ...(phoneVerification
      ? {
          phoneVerification: new PhoneVerification(
            phoneVerification,
            new TwilioVerify(),
            clock,
          ),
        }
      : {}),
    store: new PostgresChannelStore(pool, "production", meter),
    clock,
    identify: (purpose, value) =>
      createHmac("sha256", config.executionKey)
        .update("production." + purpose + "\0" + value)
        .digest("hex")
        .slice(0, 32),
    isCredential: (value) =>
      identity.isCredential(value) ||
      !!nativeWhatsApp?.isCredential(value) ||
      !!metaWorkflow?.isCredential(value),
    accounts: new Map(),
    provider: {
      localOnly: true,
      send: async () => {
        throw new ControlRejected(403, "PRODUCTION_CHANNEL_UNSUPPORTED");
      },
    },
    production: {
      service: production,
      ...(metaWorkflow || nativeWhatsApp
        ? { nativeWhatsApp: (metaWorkflow ?? nativeWhatsApp)!.port }
        : {}),
      sandboxRuntime: new ChannelSandboxRuntime(
        new PostgresInvocationJournal(pool),
        config.executionKey,
        clock,
      ),
      runtime: new ProductionRuntime(
        new PostgresInvocationJournal(pool),
        config.executionKey,
        clock,
      ),
    },
  });
  const metaWorker = metaWorkflow
    ? new MetaWorkflowWorker({
        pool,
        key: config.executionKey,
        clock,
        ingress: config.metaWebhookIngress!,
        runtime: metaWorkflow,
        channels,
        ...(meter ? { meter } : {}),
        production,
        ...(activation?.managed ? {managed: activation.managed} : {}),
      })
    : undefined;
  const websiteStore = new PostgresWebsiteChatStore(
    pool,
    config.executionKey,
    meter,
  );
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
  const nativeUssd = config.nativeUssd
    ? createNativeUssd({
        pool,
        control,
        production,
        configuration: config.nativeUssd,
        key: config.executionKey,
        clock,
        ...(meter ? { meter } : {}),
        ...(config.commercialPolicies?.marketCatalog
          ? { marketCatalog: config.commercialPolicies.marketCatalog }
          : {}),
      })
    : undefined;
  const hybridDelivery = config.hybridDelivery
    ? createHybridDelivery(config.hybridDelivery, {
        ...(config.commercialPolicies?.marketCatalog
          ? { marketCatalog: config.commercialPolicies.marketCatalog }
          : {}),
        production,
        ...(billing ? { commercial: billing } : {}),
        control: control.options.repository,
        identity,
        clock,
        newId,
      })
    : undefined;
  if (
    config.hybridWebChat &&
    (!hybridDelivery || !billing || !phoneVerification)
  )
    throw new Error(
      "Hybrid WebChat requires actual governed delivery, commercial admission and customer-owned Verify",
    );
  const hybridWebChat = config.hybridWebChat
    ? new HybridWebChatBroker({
        pool,
        config: config.hybridWebChat,
        hybrid: hybridDelivery!.service,
        production,
        billing: billing!,
        billingRepository,
        phoneStore: phoneVerification!,
        key: config.executionKey,
        clock,
      })
    : undefined;
  const payments = config.makuta
    ? createPayments(pool, config.makuta, config.executionKey, clock, (actor, client) => identity.revalidate(actor, client))
    : undefined;
  const operationContext = { control, journal: new PostgresInvocationJournal(pool), key: config.executionKey, clock };
  const managedOperations = config.httpOperations?.managed_revisions?.length
    ? deferredManagedHttpOperations({ ...operationContext, configuration: config.httpOperations })
    : undefined;
  const operations = extensions.operations?.(operationContext) ??
    (managedOperations ? {operationRuns: managedOperations.operationRuns} :
    (config.httpOperations ? { operationRuns: createConfiguredHttpOperations({
      ...operationContext, configuration: config.httpOperations,
    }) } : undefined));
  const app = createApp(control, {
    ...operations,
    ...(payments ? { payments: payments.service } : {}),
    ...(payments?.callbacks ? { paymentCallbacks: payments.callbacks } : {}),
    ...(config.metaWorkflow || activation?.managed || activation?.onboarding ? {
      metaCommerce: new MetaCommerce(pool, config.metaWorkflow ?? {schema_version:1,connections:[]}, config.executionKey,
        (actor, client) => identity.revalidate(actor, client), clock,
        async (tenant, application, connection, after, validate) => {
          const scope = {tenantId: tenant, applicationId: application, connectionId: connection};
          const item = await activation?.managed?.connection(scope) ??
            (!await activation?.managed?.hasBinding(scope) ? config.metaWorkflow?.connections.find((item) =>
              item.tenant_id === tenant && item.application_id === application && item.provider_connection_id === connection) : undefined);
          if (!item || !metaWorkflow) throw new ControlRejected(403, "META_COMMERCE_DISABLED");
          return metaWorkflow.catalog(item, after, validate);
        }, {run: async ([tenant,application,connection],work,validate) => {
          const item=config.metaWorkflow?.connections.find((candidate)=>
            candidate.tenant_id===tenant && candidate.application_id===application && candidate.provider_connection_id===connection);
          if(!item || !metaWorkflow)throw new ControlRejected(403,"COMMERCE_CHECKOUT_DISABLED");
          return metaWorkflow.commerceOperation(item,work,validate);
        }}, {run: async ([tenant,application,connection],work,validate)=>{
          const item=config.metaWorkflow?.connections.find(candidate=>candidate.tenant_id===tenant &&
            candidate.application_id===application && candidate.provider_connection_id===connection);
          if(!item || !metaWorkflow)throw new ControlRejected(403,"META_STOCK_DISABLED");
          return metaWorkflow.inventoryOperation(item,work,validate);
        }}, {run: async ([tenant,application,connection],work,validate)=>{
          const item=config.metaWorkflow?.connections.find(candidate=>candidate.tenant_id===tenant &&
            candidate.application_id===application && candidate.provider_connection_id===connection);
          if(!item || !metaWorkflow)throw new ControlRejected(403,"META_SETTINGS_DISABLED");
          return metaWorkflow.settingsOperation(item,work,validate);
        }}, activation?.managed ? {registry: activation.managed,
          ...(activation.commerceBindings ? {bindings: activation.commerceBindings} : {})} : undefined),
    } : {}),
    ...(activation ? {scopedProduction: activation.grants, productionMarket: activation.markets} : {}),
    ...(activation?.onboarding ? {
      metaOnboarding: {origin: config.metaOnboarding!.studioOrigin, service: activation.onboarding},
    } : {}),
    ...(config.metaWorkflow ? { metaWorkflow: config.metaWorkflow } : {}),
    ...(config.metaWebhookVerification
      ? { metaWebhookVerification: config.metaWebhookVerification }
      : {}),
    ...(config.metaWebhookIngress
      ? {
          metaWebhookIngress: new PostgresMetaWebhookIngress(
            pool,
            config.metaWebhookIngress,
            config.executionKey,
            clock,
            metaWorker
              ? (client, source) => metaWorker.enqueue(client, source)
              : undefined,
            activation?.managed,
            metaWorker
              ? (client, source, payload) =>
                  metaWorker.protectIngress(client, source, payload)
              : undefined,
            metaNumberTransferStore,
          ),
        }
      : {}),
    ...(config.metaReview && config.whatsAppReview
      ? {
          metaReview: (() => {
            const auth = new MetaReviewAuth(pool);
            const reviewerSender = metaReviewSenderConfiguration(
              config.metaReview,
              config.whatsAppReview!,
            );
            return {
              origin: config.metaReview.origin,
              auth,
              review: new ConfirmedReview(
                whatsAppReviewTarget(reviewerSender),
                new GuardedWhatsAppReviewStore<ReviewPrincipal>(
                  pool,
                  (principal, client) => auth.guard(principal, client),
                  async (principal, client) => {
                    await auth.guard(principal, client);
                  },
                ),
                new MetaReviewSender(reviewerSender),
                (principal) => auth.validate(principal),
              ),
            };
          })(),
        }
      : {}),
    ...(config.whatsAppReview
      ? {
          whatsAppReview: new WhatsAppReview(
            whatsAppReviewTarget(config.whatsAppReview),
            new PostgresWhatsAppReviewStore(pool, (actor, client) =>
              identity.revalidate(actor, client),
            ),
            new MetaReviewSender(config.whatsAppReview),
            (actor) => googleIdentity.revalidate(actor),
          ),
        }
      : {}),
    ...(emailAuth ? { emailAuth } : {}),
    ...(config.hybridOffline
      ? {
          hybridOffline: (() => {
            if (
              !hybridDelivery ||
              !billing ||
              !config.hybridUsage ||
              !config.commercialPolicies?.marketCatalog
            )
              throw new Error(
                "Offline allowance requires governed delivery, collectors, billing and market approval",
              );
            return new HybridOfflineService({
              pool,
              config: config.hybridOffline,
              collectors: config.hybridUsage.pins,
              production,
              hybrid: hybridDelivery.service,
              billing,
              repository: billingRepository,
              marketCatalog: config.commercialPolicies.marketCatalog,
              clock,
              validateActor: (actor, client) =>
                identity.revalidate(actor, client),
            });
          })(),
        }
      : {}),
    ...(hybridWebChat ? { hybridWebChat } : {}),
    ...(nativeWhatsApp
      ? {
          nativeWhatsApp: {
            receive: (connection: string, signature: unknown, bytes: Buffer) =>
              nativeWhatsApp.receive(channels, connection, signature, bytes),
          },
        }
      : {}),
    ...(nativeUssd
      ? { ussd: nativeUssd.ussd, carrier: nativeUssd.carrier }
      : {}),
    applicationOffboarding: new ApplicationOffboarding(
      pool,
      control,
      clock,
      (actor) => identity.revalidate(actor),
    ),
    ...(config.httpAdmission ? { httpAdmission: config.httpAdmission } : {}),
    ...(phoneVerification
      ? {
          phoneVerification,
          phoneVerificationTests: new PhoneVerificationTests(
            phoneVerification,
            new PhoneVerification(phoneVerification, new TwilioVerify(), clock),
          ),
        }
      : {}),
    ...(config.providerOnboarding
      ? {
          providerOnboarding: new ProviderOnboarding(
            pool,
            config.executionKey,
            clock,
            (actor, client) => identity.revalidate(actor, client),
            (value) => identity.isCredential(value),
          ),
        }
      : {}),
    ...(sandboxHttp ? { sandboxHttp } : {}),
    platform,
    channels,
    chatIdentity: identity,
    ...(websiteChat ? { websiteChat } : {}),
    ...(billing ? { billing } : {}),
    ...(config.hybridUsage
      ? {
          hybridUsage: createHybridUsage(pool, config.hybridUsage, {
            clock,
            newId,
            production,
            ...(hybridDelivery ? { hybrid: hybridDelivery.service } : {}),
            ...(billing ? { billing } : {}),
            billingRepository,
            ...(config.commercialPolicies?.marketCatalog
              ? { marketCatalog: config.commercialPolicies.marketCatalog }
              : {}),
            validateActor: (actor, client) =>
              identity.revalidate(actor, client),
          }),
        }
      : {}),
    ...(commercialOnboarding ? { commercialOnboarding } : {}),
  });
  app.addHook("onReady", () => verifyProductionActivationSchemas(pool, config));
  if (activation) app.addHook("onReady", activation.qualifyCommerce);
  if (managedOperations) app.addHook("onReady", managedOperations.initialize);
  if (payments) {
    let timer: ReturnType<typeof setInterval> | undefined;
    let cycle: Promise<unknown> | undefined;
    app.addHook("onReady", async () => {
      await verifyPaymentSchema(pool, config.executionKey);
      await payments.verifyReceipts?.();
      timer = setInterval(() => {
        if (cycle) return;
        cycle = payments.worker
          .runOnce()
          .catch(() =>
            console.error("Payment worker failed; durable work retained"),
          )
          .finally(() => {
            cycle = undefined;
          });
      }, 2000);
      timer.unref();
    });
    app.addHook("onClose", async () => {
      if (timer) clearInterval(timer);
      await cycle;
    });
  }
  if (config.sandboxHttp)
    app.addHook("onReady", () =>
      verifySandboxHttpSchema(pool, config.sandboxHttp!.key),
    );
  if (config.whatsAppReview)
    app.addHook("onReady", () => verifyWhatsAppReviewSchema(pool));
  if (config.metaReview)
    app.addHook("onReady", () => verifyMetaReviewSchema(pool));
  if (config.metaWebhookIngress)
    app.addHook("onReady", () =>
      verifyMetaWebhookSchema(pool, config.executionKey),
    );
  app.addHook("onReady", async () => {
    if (metaNumberTransferStore) {
      await verifyMetaNumberTransferSchema(pool, config.executionKey);
      await metaNumberTransferStore.verifyConfiguration(config.metaWebhookIngress!);
    } else {
      await assertMetaNumberTransfersDisabled(pool);
    }
  });
  if (
    config.providerOnboarding ||
    nativeUssd ||
    nativeWhatsApp ||
    config.metaWebhookIngress
  )
    app.addHook("onReady", () =>
      verifyProviderSchema(pool, config.executionKey),
    );
  if (phoneVerification)
    app.addHook("onReady", () =>
      verifyPhoneVerificationSchema(pool, config.executionKey),
    );
  if (emailAuth) app.addHook("onReady", () => verifyEmailSchema(pool));
  if (billing) app.addHook("onReady", () => verifyBillingSchema(pool));
  if (config.hybridUsage)
    app.addHook("onReady", () => verifyHybridUsageSchema(pool));
  if (config.hybridUsage?.settlement)
    app.addHook("onReady", () => verifyHybridSettlementSchema(pool));
  if (hybridWebChat)
    app.addHook("onReady", () => verifyHybridWebChatSchema(pool));
  if (config.hybridOffline)
    app.addHook("onReady", () => verifyHybridOfflineSchema(pool));
  if (commercialOnboarding)
    app.addHook("onReady", () => verifyCommercialOnboardingSchema(pool));
  if (nativeUssd) app.addHook("onReady", () => nativeUssd.ready());
  if (nativeWhatsApp) app.addHook("onReady", () => nativeWhatsApp.ready());
  if (metaWorkflow && metaWorker) {
    let timer: ReturnType<typeof setInterval> | undefined;
    let cycle: Promise<unknown> | undefined;
    app.addHook("onReady", async () => {
      await metaWorkflow.schemaReady();
      if (!metaWorkflow.connections.length && !activation?.managed) return;
      timer = setInterval(() => {
        if (cycle) return;
        cycle = metaWorker
          .runOnce()
          .catch(() => {
            console.error(
              JSON.stringify({ event: "servinexa.meta_workflow_pending" }),
            );
          })
          .finally(() => {
            cycle = undefined;
          });
      }, 1000);
      timer.unref();
    });
    app.addHook("preClose", async () => {
      if (timer) clearInterval(timer);
      await cycle;
    });
  }
  {
    let timer: ReturnType<typeof setInterval> | undefined;
    let maintenance: Promise<unknown> | undefined;
    app.addHook("onReady", async () => {
      const retention = await createRuntimeRetention(
        pool,
        config.runtimeRetention,
        clock,
        config.executionKey,
      );
      const purgeRuntime = async () => {
        const result = await retention?.purge();
        if (result?.capacityReached)
          console.error(
            JSON.stringify({
              event: "servinexa.runtime_retention_capacity_reached",
            }),
          );
        return result;
      };
      const websiteProvisioned = !!(
        await pool.query(
          "SELECT to_regclass('servinexa_website_sessions') marker",
        )
      ).rows[0].marker;
      await documents?.purge();
      await phoneVerification?.purge();
      if (websiteProvisioned) await websiteStore.purge(clock());
      if (!documents && !websiteProvisioned && !phoneVerification && !retention)
        return;
      timer = setInterval(() => {
        if (maintenance) return;
        maintenance = Promise.all([
          documents?.purge(),
          phoneVerification?.purge(),
          purgeRuntime(),
          websiteProvisioned ? websiteStore.purge(clock()) : undefined,
        ])
          .catch(() => {
            console.error(
              JSON.stringify({
                event: "servinexa.private_retention_purge_failed",
              }),
            );
          })
          .finally(() => {
            maintenance = undefined;
          });
      }, 60000);
      timer.unref();
    });
    app.addHook("onClose", async () => {
      if (timer) clearInterval(timer);
      await maintenance;
    });
  }
  if (hybridDelivery) {
    app.addHook("onReady", async () => {
      await hybridDelivery.start();
    });
    app.addHook("preClose", async () => {
      await hybridDelivery.close();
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
    commercialOnboarding,
  };
}
import { HybridOfflineService } from "../infrastructure/hybrid-offline.js";
import { verifyHybridOfflineSchema } from "./hybrid-offline-schema.js";
