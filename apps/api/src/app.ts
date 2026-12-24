import Fastify from "fastify";
import type { MetaWorkflowConfiguration } from "./config/meta-workflow.js";
import type { MetaCommerce } from "./infrastructure/meta-commerce.js";
import type { PaymentService } from "./application/payment-service.js";
import { registerPaymentPublicRoutes, type PaymentCallbacks } from "./http/payments.js";
import type { ScopedProductionGrantService } from "./application/scoped-production-grants.js";
import type { ProductionMarketService } from "./application/production-market.js";
import type { MetaOnboardingService } from "./application/meta-onboarding.js";
import type { ControlIdentity } from "@servinexa/contracts";
import {
  registerMetaWebhook,
  type MetaWebhookIngress,
} from "./http/meta-webhook.js";
import type { MetaWebhookVerificationConfiguration } from "./config/meta-webhook.js";
import {
  registerMetaReview,
  type MetaReviewPortal,
} from "./http/meta-review.js";
import { ContractError } from "@servinexa/contracts";
import {
  ControlPlane,
  ControlRejected,
  type ControlVerifier,
} from "./application/control-plane.js";
import { ExecutionRejected } from "./application/authorization.js";
import { registerControlPlane } from "./http/control-plane.js";
import { registerUssd, type CarrierIdentity } from "./http/ussd.js";
import { UssdFault, type CanonicalUssd } from "./application/ussd.js";
import type { PlatformService } from "./application/platform.js";
import type { CanonicalChannels } from "./application/channels.js";
import {
  registerWhatsAppWebhook,
  type WhatsAppWebhookVerifier,
} from "./http/channels.js";
import { registerPublicWebsiteChat } from "./http/website-chat.js";
import type { WebsiteChat } from "./application/website-chat.js";
import type { BillingService } from "./application/billing.js";
import type { CommercialOnboardingService } from "./application/commercial-onboarding.js";
import type { SandboxHttp } from "./infrastructure/sandbox-http.js";
import type { OperationRuns } from "./infrastructure/operation-runs.js";
import type { OperationAdmission } from "./http/operation-runs.js";
import { registerApiPaths } from "./http/api-paths.js";
import type { ProviderOnboarding } from "./infrastructure/provider-onboarding.js";
import type { PostgresPhoneVerificationStore } from "./infrastructure/phone-verification-store.js";
import type { PhoneVerificationTests } from "./application/phone-verification-test.js";
import type { HttpAdmissionLimits } from "./config/http-admission.js";
import { registerHttpAdmission } from "./http/http-admission.js";
import type { ApplicationOffboarding } from "./infrastructure/application-offboarding.js";
import type { HybridUsageService } from "./application/hybrid-usage.js";
import type { HybridOfflineService } from "./infrastructure/hybrid-offline.js";
import type { HybridWebChatBroker } from "./infrastructure/hybrid-web-chat.js";
import { registerHybridWebChat } from "./http/hybrid-web-chat.js";
import {
  registerNativeWhatsApp,
  type NativeWhatsAppIngress,
} from "./http/native-whatsapp.js";

export interface LocalPlatformOptions {
  operationRuns?: Pick<OperationRuns, "run" | "policy" | "connectionConfiguration" | "isConnectionCredential">;
  operationAdmission?: OperationAdmission;
  payments?: PaymentService;
  paymentCallbacks?: PaymentCallbacks;
  metaCommerce?: MetaCommerce;
  scopedProduction?: ScopedProductionGrantService;
  productionMarket?: ProductionMarketService;
  metaOnboarding?: {origin: string; service: MetaOnboardingService<ControlIdentity>};
  metaWorkflow?: MetaWorkflowConfiguration;
  metaWebhookVerification?: MetaWebhookVerificationConfiguration;
  metaWebhookIngress?: MetaWebhookIngress;
  metaReview?: MetaReviewPortal;
  whatsAppReview?: import("./application/whatsapp-review.js").WhatsAppReview;
  emailAuth?: import("./infrastructure/email-auth.js").EmailAuth;
  hybridWebChat?: HybridWebChatBroker;
  nativeWhatsApp?: NativeWhatsAppIngress;
  hybridUsage?: HybridUsageService;
  hybridOffline?: HybridOfflineService;
  httpAdmission?: HttpAdmissionLimits;
  applicationOffboarding?: ApplicationOffboarding;
  phoneVerification?: PostgresPhoneVerificationStore;
  phoneVerificationTests?: PhoneVerificationTests;
  providerOnboarding?: ProviderOnboarding;
  sandboxHttp?: SandboxHttp;
  billing?: BillingService;
  commercialOnboarding?: CommercialOnboardingService;
  websiteChat?: WebsiteChat;
  ussd?: CanonicalUssd;
  carrier?: CarrierIdentity;
  platform?: PlatformService;
  channels?: CanonicalChannels;
  whatsapp?: WhatsAppWebhookVerifier;
  chatIdentity?: ControlVerifier;
}
export function createApp(
  control?: ControlPlane,
  local: LocalPlatformOptions = {},
) {
  const app = Fastify({
    logger: false,
    bodyLimit: 800 * 1024,
    ajv: {
      customOptions: {
        coerceTypes: false,
        removeAdditional: false,
        useDefaults: false,
      },
    },
  });
  registerApiPaths(app);
  const repository = control?.options?.repository;
  if (repository?.verifySchema) {
    const verify = () => repository.verifySchema!();
    app.addHook("onReady", verify);
    app.addHook("onRequest", async (request, reply) => {
      if (request.routeOptions.url !== "/ready") return;
      try {
        await verify();
      } catch {
        return reply.code(503).send({ status: "unavailable" });
      }
    });
  }
  if (local.httpAdmission) registerHttpAdmission(app, local.httpAdmission);
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof UssdFault)
      return reply
        .code(error.status === 200 ? error.code : error.status)
        .send({ error: "USSD_PROTOCOL_ERROR" });
    if (error instanceof ControlRejected) {
      const interval =
        error.code === "SANDBOX_PREVIEW_LIMIT"
          ? 86400
          : error.code === "SANDBOX_RATE_LIMIT"
            ? 60
            : 0;
      if (interval && control) {
        const now = control.options.clock();
        reply.header(
          "Retry-After",
          String(Math.max(1, Math.ceil(interval - (now % interval)))),
        );
      }
      return reply.code(error.status).send({ error: error.code });
    }
    if (error instanceof ExecutionRejected)
      return reply
        .code(
          ["AUTH_REQUIRED", "ACCESS_DENIED", "FORBIDDEN"].includes(
            error.message,
          )
            ? 403
            : 409,
        )
        .send({ error: error.message });
    if (error instanceof ContractError)
      return reply.code(422).send({ error: "INVALID_CONTRACT" });
    const failure = error as {
      validation?: unknown;
      statusCode?: number;
      code?: string;
    };
    if (failure.code === "DATABASE_BUSY")
      return reply
        .header("Retry-After", "1")
        .code(503)
        .send({ error: "DATABASE_BUSY" });
    if (failure.validation)
      return reply.code(422).send({ error: "INVALID_REQUEST" });
    if (
      failure.statusCode &&
      failure.statusCode >= 400 &&
      failure.statusCode < 500
    )
      return reply.code(failure.statusCode).send({ error: "INVALID_REQUEST" });
    return reply.code(503).send({ error: "CONTROL_PLANE_UNAVAILABLE" });
  });
  app.get("/health", async () => ({
    status: "ok",
    phase: "migration-foundation",
  }));
  registerMetaReview(app, local.metaReview);
  if (local.metaWebhookVerification && local.metaWebhookIngress)
    throw new Error("Choose exactly one Meta webhook mode");
  if (local.metaWebhookVerification)
    registerMetaWebhook(app, local.metaWebhookVerification);
  if (local.metaWebhookIngress)
    registerMetaWebhook(
      app,
      local.metaWebhookIngress,
      local.metaWebhookIngress,
    );
  if (local.payments) registerPaymentPublicRoutes(app, local.paymentCallbacks);
  if (control)
    void app.register(async (scoped) =>
      registerControlPlane(scoped, control, local),
    );
  if (local.ussd && local.carrier)
    void registerUssd(app, local.ussd, local.carrier);
  if (local.channels && local.whatsapp)
    void registerWhatsAppWebhook(app, local.channels, local.whatsapp);
  if (local.nativeWhatsApp)
    void registerNativeWhatsApp(app, local.nativeWhatsApp);
  if (local.hybridWebChat) void registerHybridWebChat(app, local.hybridWebChat);
  if (local.websiteChat) void registerPublicWebsiteChat(app, local.websiteChat);
  return app;
}
