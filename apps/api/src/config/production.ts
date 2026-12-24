import { createHash } from "node:crypto";
import { loadHttpOperationsConfiguration, type HttpOperationsConfiguration } from "./http-operations.js";
import {
  metaWebhookConfiguration,
  type MetaWebhookVerificationConfiguration,
  type MetaWebhookIngressConfiguration,
} from "./meta-webhook.js";
import {
  metaReviewConfiguration,
  metaReviewSenderConfiguration,
  type MetaReviewConfiguration,
} from "./meta-review.js";
import {
  whatsAppReviewConfiguration,
  type WhatsAppReviewConfiguration,
} from "./whatsapp-review.js";
import {
  emailAuthentication,
  type EmailAuthConfiguration,
} from "./email-auth.js";
import {
  DEFAULT_SANDBOX_LIMITS,
  type SandboxLimits,
} from "@servinexa/contracts";
import { validateSandboxLimits } from "../application/sandbox-limits.js";
import {
  sandboxHttpConfiguration,
  type SandboxHttpConfiguration,
} from "./sandbox-http.js";
import {
  httpAdmissionConfiguration,
  type HttpAdmissionLimits,
} from "./http-admission.js";
import {
  commercialPolicies,
  type CommercialPolicyConfiguration,
} from "./commercial-policy.js";
import {
  hybridDeliveryConfiguration,
  type HybridDeliveryConfiguration,
} from "./hybrid-delivery.js";
import { nativeUssd, type NativeUssdConfiguration } from "./native-ussd.js";
import {
  metaWorkflow,
  type MetaWorkflowConfiguration,
} from "./meta-workflow.js";
import {
  nativeWhatsApp,
  type NativeWhatsAppConfiguration,
} from "./native-whatsapp.js";
import { loadRuntimeRetentionCatalog } from "./runtime-retention.js";
import type { RuntimeRetentionCatalog } from "../application/runtime-retention.js";
import {
  hybridUsageConfiguration,
  type HybridUsageConfiguration,
} from "./hybrid-usage.js";
import {
  hybridWebChatConfiguration,
  type HybridWebChatConfiguration,
} from "./hybrid-web-chat.js";
import {
  hybridOfflineConfiguration,
  type HybridOfflineConfiguration,
} from "./hybrid-offline.js";
import {
  googleAuthentication,
  studioSignup,
  type GoogleAuthConfiguration,
} from "./google-auth.js";
import { managedMeta, scopedActivation, type ManagedMetaConfiguration } from "./managed-meta.js";
import { metaOnboardingConfiguration, type MetaOnboardingConfiguration } from "./meta-onboarding.js";
import { makuta, type MakutaConfiguration } from "./makuta.js";
import { metaNumberTransfers } from "./meta-number-transfer.js";

export interface ProductionConfig {
  httpOperations?: HttpOperationsConfiguration;
  makuta?: MakutaConfiguration;
  scopedActivation?: true;
  metaOnboarding?: MetaOnboardingConfiguration;
  managedMeta?: ManagedMetaConfiguration;
  metaWorkflow?: MetaWorkflowConfiguration;
  metaWebhookVerification?: MetaWebhookVerificationConfiguration;
  metaWebhookIngress?: MetaWebhookIngressConfiguration;
  metaNumberTransfers?: true;
  metaReview?: MetaReviewConfiguration;
  whatsAppReview?: WhatsAppReviewConfiguration;
  emailAuth?: EmailAuthConfiguration;
  hybridWebChat?: HybridWebChatConfiguration;
  hybridOffline?: HybridOfflineConfiguration;
  nativeWhatsApp?: NativeWhatsAppConfiguration;
  hybridUsage?: HybridUsageConfiguration;
  nativeUssd?: NativeUssdConfiguration;
  runtimeRetention?: RuntimeRetentionCatalog;
  httpAdmission?: HttpAdmissionLimits;
  commercialPolicies?: CommercialPolicyConfiguration;
  hybridDelivery?: HybridDeliveryConfiguration;
  phoneVerification?: boolean;
  providerOnboarding?: boolean;
  sandboxHttp?: SandboxHttpConfiguration;
  google: GoogleAuthConfiguration;
  customerSignup?: boolean;
  documents?: { retentionDays: number };
  websiteChat?: boolean;
  commercialOnboarding?: boolean;
  runtimeIndexesRequired?: true;
  billing?: {
    enforceProductionAdmission: boolean;
    meterManagedConversations?: boolean;
  };
  sandboxLimits?: SandboxLimits;
  executionKey: Uint8Array;
  whatsappKey: Uint8Array;
  deployment: string;
  database: {
    host: string;
    port: number;
    database: string;
    user: string;
    password: string;
  };
}
export function productionConfig(env: NodeJS.ProcessEnv): ProductionConfig {
  const httpOperations = loadHttpOperationsConfiguration(env);
  if (
    env.SERVINEXA_MODE !== "production" ||
    env.NODE_ENV !== "production" ||
    env.SERVINEXA_AUTH_MODE !== "google" ||
    !/^servinexa-demo-[a-z0-9-]{1,32}$/.test(env.DEPLOY_ID ?? "") ||
    env.POSTGRES_HOST !== "database" ||
    env.POSTGRES_PORT !== "5432" ||
    env.POSTGRES_DB !== "servinexa_demo" ||
    env.POSTGRES_USER !== "servinexa_demo" ||
    !env.POSTGRES_PASSWORD ||
    env.POSTGRES_PASSWORD.length < 24
  )
    throw new Error(
      "Explicit Google-authenticated production deployment required",
    );
  const google = googleAuthentication(env);
  if (!google) throw new Error("Google authentication required");
  const whatsAppReview = whatsAppReviewConfiguration(env);
  const managedMetaConfig = managedMeta(env);
  const webhook = metaWebhookConfiguration(env, !!managedMetaConfig);
  const metaWebhookVerification =
    webhook?.purpose === "meta-webhook-verification" ? webhook : undefined;
  const metaWebhookIngress =
    webhook?.purpose === "meta-webhook-ingress" ? webhook : undefined;
  const metaNumberTransferConfig = metaNumberTransfers(env, !!metaWebhookIngress);
  const metaReview = metaReviewConfiguration(env, !!whatsAppReview);
  if (metaReview && whatsAppReview)
    metaReviewSenderConfiguration(metaReview, whatsAppReview);
  if (
    whatsAppReview &&
    (google.operatorDomains.length !== 1 ||
      google.operatorDomains[0] !== "honestytech.cd" ||
      !google.operatorSubjects.length)
  )
    throw new Error(
      "WhatsApp review requires allowlisted honestytech.cd Google operators",
    );
  const emailAuth = emailAuthentication(env);
  if (
    emailAuth &&
    (emailAuth.codePepper === env.SERVINEXA_EXECUTION_KEY ||
      emailAuth.codePepper === env.SERVINEXA_WHATSAPP_KEY)
  )
    throw new Error("Independent email code pepper required");
  const sandboxHttp = sandboxHttpConfiguration(env);
  const httpAdmission = httpAdmissionConfiguration(env);
  const policies = commercialPolicies(env);
  const hybridDelivery = hybridDeliveryConfiguration(env);
  const hybridUsage = hybridUsageConfiguration(env);
  const hybridWebChat = hybridWebChatConfiguration(env);
  const hybridOffline = hybridOfflineConfiguration(env);
  const native = nativeUssd(env);
  const nativeWhatsAppConfig = nativeWhatsApp(env);
  const metaWorkflowConfig = metaWorkflow(env);
  const makutaConfig = makuta(env);
  const scopedActivationConfig = scopedActivation(env);
  const metaOnboardingConfig = metaOnboardingConfiguration(env);
  const runtimeRetention = loadRuntimeRetentionCatalog(
    env,
    Math.floor(Date.now() / 1000),
  );
  const keys = ["SERVINEXA_EXECUTION_KEY", "SERVINEXA_WHATSAPP_KEY"].map(
    (name) => {
      if (!/^[a-f0-9]{64}$/.test(env[name] ?? ""))
        throw new Error("Existing durable signing keys required");
      return Buffer.from(env[name]!, "hex");
    },
  );
  if (keys[0]!.equals(keys[1]!))
    throw new Error("Independent signing keys required");
  if (
    webhook &&
    [env.SERVINEXA_EXECUTION_KEY, env.SERVINEXA_WHATSAPP_KEY].includes(
      webhook.verifyToken,
    )
  )
    throw new Error("Independent Meta webhook verification token required");
  const documentMode = env.SERVINEXA_DOCUMENTS ?? "disabled";
  const websiteMode = env.SERVINEXA_WEBSITE_CHAT ?? "disabled";
  const billingMode = env.SERVINEXA_BILLING ?? "disabled";
  const billingAdmission = env.SERVINEXA_BILLING_ADMISSION ?? "disabled";
  const billingMetering = env.SERVINEXA_BILLING_METERING ?? "disabled";
  const commercialMode = env.SERVINEXA_COMMERCIAL_ONBOARDING ?? "disabled";
  const providerMode = env.SERVINEXA_PROVIDER_ONBOARDING ?? "disabled";
  const phoneVerificationMode = env.SERVINEXA_PHONE_VERIFICATION ?? "disabled";
  if (scopedActivationConfig && (!policies?.marketCatalog?.profiles || !policies.marketCatalog.forAssignment ||
    providerMode !== "workspace" || google.operatorDomains.length !== 1 ||
    google.operatorDomains[0] !== "honestytech.cd" || !google.operatorSubjects.length))
    throw new Error("Scoped activation requires approved market policies and independent allowlisted operators");
  if (managedMetaConfig && (!scopedActivationConfig || !metaWorkflowConfig || !metaWebhookIngress ||
    !policies?.marketCatalog?.forAssignment || managedMetaConfig.app_slot !== metaWebhookIngress.appSlot ||
    managedMetaConfig.app_id !== metaWebhookIngress.appId))
    throw new Error("Managed Meta requires governed grants, approved market profiles, workflow and shared app ingress");
  if (metaOnboardingConfig && (!managedMetaConfig || !metaWebhookIngress ||
    metaOnboardingConfig.appId !== managedMetaConfig.app_id ||
    metaOnboardingConfig.appSecret !== metaWebhookIngress.appSecret ||
    metaOnboardingConfig.graphVersion !== managedMetaConfig.graph_version ||
    metaOnboardingConfig.studioOrigin !== new URL(google.redirects.customer).origin))
    throw new Error("Customer Meta onboarding requires the same approved app, managed routing and Studio origin");
  if (metaWorkflowConfig) {
    if (!metaWebhookIngress || providerMode !== "workspace")
      throw new Error(
        "Meta workflow execution requires durable Meta ingress and provider onboarding",
      );
    if (nativeWhatsAppConfig)
      throw new Error(
        "Concurrent native Meta and Twilio WhatsApp workflow execution is not yet qualified",
      );
    for (const connection of metaWorkflowConfig.connections) {
      if (
        connection.app_id !== metaWebhookIngress.appId ||
        !metaWebhookIngress.accounts.some(
          (account) =>
            account.tenantId === connection.tenant_id &&
            account.applicationId === connection.application_id &&
            account.connectionId === connection.provider_connection_id &&
            account.revision === connection.provider_revision &&
            account.wabaId === connection.waba_id &&
            account.phoneNumberId === connection.phone_number_id,
        )
      )
        throw new Error(
          "Meta workflow requires an exact durable-ingress mapping",
        );
    }
  }
  const retentionDays = Number(env.DOCUMENT_RETENTION_DAYS ?? "365");
  const sandboxLimits = validateSandboxLimits({
    applications: Number(
      env.SERVINEXA_SANDBOX_APPLICATIONS ?? DEFAULT_SANDBOX_LIMITS.applications,
    ),
    preview_starts_per_day: Number(
      env.SERVINEXA_SANDBOX_PREVIEWS_PER_DAY ??
        DEFAULT_SANDBOX_LIMITS.preview_starts_per_day,
    ),
    preview_requests_per_minute: Number(
      env.SERVINEXA_SANDBOX_REQUESTS_PER_MINUTE ??
        DEFAULT_SANDBOX_LIMITS.preview_requests_per_minute,
    ),
    drafts_per_application: Number(
      env.SERVINEXA_SANDBOX_DRAFTS_PER_APP ??
        DEFAULT_SANDBOX_LIMITS.drafts_per_application,
    ),
    storage_bytes: Number(
      env.SERVINEXA_SANDBOX_STORAGE_BYTES ??
        DEFAULT_SANDBOX_LIMITS.storage_bytes,
    ),
  });
  if (
    !["disabled", "private_postgres"].includes(documentMode) ||
    !["disabled", "public"].includes(websiteMode) ||
    !["disabled", "invoice_first"].includes(billingMode) ||
    !["disabled", "enforced"].includes(billingAdmission) ||
    !["disabled", "managed"].includes(billingMetering) ||
    !["disabled", "workspace"].includes(commercialMode) ||
    !["disabled", "workspace"].includes(providerMode) ||
    !["disabled", "twilio_verify"].includes(phoneVerificationMode) ||
    (billingAdmission === "enforced" && billingMode !== "invoice_first") ||
    (billingMetering === "managed" && billingAdmission !== "enforced") ||
    (commercialMode === "workspace" && billingAdmission !== "enforced") ||
    !Number.isInteger(retentionDays) ||
    retentionDays < 1 ||
    retentionDays > 3650
  )
    throw new Error(
      "Invalid production feature configuration or document retention",
    );
  return {
    ...(httpOperations ? { httpOperations } : {}),
    google,
    ...(scopedActivationConfig ? { scopedActivation: scopedActivationConfig } : {}),
    ...(metaOnboardingConfig ? { metaOnboarding: metaOnboardingConfig } : {}),
    ...(managedMetaConfig ? { managedMeta: managedMetaConfig } : {}),
    ...(metaWebhookVerification ? { metaWebhookVerification } : {}),
    ...(metaWebhookIngress ? { metaWebhookIngress } : {}),
    ...(metaNumberTransferConfig ? { metaNumberTransfers: metaNumberTransferConfig } : {}),
    ...(metaReview ? { metaReview } : {}),
    ...(whatsAppReview ? { whatsAppReview } : {}),
    ...(emailAuth ? { emailAuth } : {}),
    ...(native ? { nativeUssd: native } : {}),
    ...(nativeWhatsAppConfig ? { nativeWhatsApp: nativeWhatsAppConfig } : {}),
    ...(metaWorkflowConfig ? { metaWorkflow: metaWorkflowConfig } : {}),
    ...(makutaConfig ? { makuta: makutaConfig } : {}),
    ...(runtimeRetention ? { runtimeRetention } : {}),
    ...(policies ? { commercialPolicies: policies } : {}),
    ...(hybridDelivery ? { hybridDelivery } : {}),
    ...(hybridUsage ? { hybridUsage } : {}),
    ...(hybridWebChat ? { hybridWebChat } : {}),
    ...(hybridOffline ? { hybridOffline } : {}),
    ...(httpAdmission ? { httpAdmission } : {}),
    ...(phoneVerificationMode === "twilio_verify"
      ? { phoneVerification: true }
      : {}),
    ...(providerMode === "workspace" ? { providerOnboarding: true } : {}),
    ...(sandboxHttp ? { sandboxHttp } : {}),
    customerSignup: studioSignup(env),
    sandboxLimits,
    runtimeIndexesRequired: true,
    ...(commercialMode === "workspace" ? { commercialOnboarding: true } : {}),
    ...(billingMode === "invoice_first"
      ? {
          billing: {
            enforceProductionAdmission: billingAdmission === "enforced",
            ...(billingMetering === "managed"
              ? { meterManagedConversations: true }
              : {}),
          },
        }
      : {}),
    ...(websiteMode === "public" ? { websiteChat: true } : {}),
    ...(documentMode === "private_postgres"
      ? { documents: { retentionDays } }
      : {}),
    executionKey: keys[0]!,
    whatsappKey: keys[1]!,
    deployment: env.DEPLOY_ID!,
    database: {
      host: "database",
      port: 5432,
      database: "servinexa_demo",
      user: "servinexa_demo",
      password: env.POSTGRES_PASSWORD,
    },
  };
}
export const productionKeyDigest = (config: ProductionConfig) =>
  createHash("sha256")
    .update(config.executionKey)
    .update(config.whatsappKey)
    .digest("hex");
