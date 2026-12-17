import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { EgressPolicy } from "../infrastructure/http-egress.js";
import type { MetaOnboardingSettings } from "../application/meta-onboarding.js";

export interface MetaOnboardingConfiguration {
  appId: string;
  configurationId: string;
  appSecret: string;
  debugToken: string;
  graphVersion: string;
  graphAddresses: string[];
  studioOrigin: string;
  approvalReference: string;
}
const asset = (value: string | undefined): value is string =>
  typeof value === "string" && /^[1-9][0-9]{0,31}$(?![\s\S])/.test(value);
export function metaOnboardingConfiguration(
  env: NodeJS.ProcessEnv,
): MetaOnboardingConfiguration | undefined {
  if ((env.SERVINEXA_META_ONBOARDING ?? "disabled") === "disabled") {
    if (
      Object.entries(env).some(
        ([key, value]) =>
          key.startsWith("SERVINEXA_META_ONBOARDING_") &&
          key !== "SERVINEXA_META_ONBOARDING_SCHEMA_APPROVED" &&
          value !== undefined,
      )
    )
      throw new Error("Meta onboarding configuration supplied while disabled");
    return undefined;
  }
  try {
    const appId = env.SERVINEXA_META_ONBOARDING_APP_ID;
    const configurationId =
      env.SERVINEXA_META_ONBOARDING_LOGIN_CONFIGURATION_ID;
    const appSecret = env.SERVINEXA_META_ONBOARDING_APP_SECRET;
    const debugToken = env.SERVINEXA_META_ONBOARDING_DEBUG_TOKEN;
    const graphVersion = env.SERVINEXA_META_ONBOARDING_GRAPH_VERSION;
    const studioOrigin = env.SERVINEXA_META_ONBOARDING_STUDIO_ORIGIN;
    const approvalReference = env.SERVINEXA_META_ONBOARDING_APPROVAL_REFERENCE;
    if (
      env.SERVINEXA_META_ONBOARDING !== "enabled" ||
      !env.DEPLOY_ID ||
      env.SERVINEXA_META_ONBOARDING_APPROVED !== env.DEPLOY_ID ||
      !asset(appId) ||
      !asset(configurationId) ||
      !appSecret ||
      !/^[a-f0-9]{32}$(?![\s\S])/.test(appSecret) ||
      !debugToken ||
      !/^[A-Za-z0-9_-]{16,4096}$(?![\s\S])/.test(debugToken) ||
      !graphVersion ||
      !/^v[1-9][0-9]{1,2}\.0$(?![\s\S])/.test(graphVersion) ||
      !studioOrigin ||
      new URL(studioOrigin).origin !== studioOrigin ||
      new URL(studioOrigin).protocol !== "https:" ||
      isIP(new URL(studioOrigin).hostname.replace(/^\[|\]$/g, "")) !== 0 ||
      /(^|\.)(localhost|local)(\.|$)/i.test(new URL(studioOrigin).hostname) ||
      !approvalReference ||
      !/^[A-Za-z0-9_.:-]{1,128}$(?![\s\S])/.test(approvalReference)
    )
      throw new Error();
    const graphAddresses = (
      env.SERVINEXA_META_ONBOARDING_GRAPH_ADDRESSES ?? ""
    ).split(",");
    new EgressPolicy({
      origin: "https://graph.facebook.com",
      addresses: graphAddresses,
    });
    return {
      appId,
      configurationId,
      appSecret,
      debugToken,
      graphVersion,
      graphAddresses,
      studioOrigin,
      approvalReference,
    };
  } catch {
    throw new Error(
      "Approved Meta app, Login for Business configuration and public Graph pins required",
    );
  }
}
export function metaOnboardingConfigurationDigest(
  config: MetaOnboardingConfiguration,
): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        config.appId,
        config.configurationId,
        config.graphVersion,
        config.studioOrigin,
        config.approvalReference,
        createHash("sha256").update(config.appSecret).digest("hex"),
        createHash("sha256").update(config.debugToken).digest("hex"),
        config.graphAddresses,
      ]),
    )
    .digest("hex");
}
export function metaOnboardingSettings(
  config: MetaOnboardingConfiguration,
): MetaOnboardingSettings {
  return {
    appId: config.appId,
    configurationId: config.configurationId,
    graphVersion: config.graphVersion,
    configurationDigest: metaOnboardingConfigurationDigest(config),
  };
}
