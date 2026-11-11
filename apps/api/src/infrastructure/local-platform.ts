import { createHmac } from "node:crypto";
import type { Pool } from "pg";
import { CanonicalUssd } from "../application/ussd.js";
import { PlatformService, type PrivateDocuments } from "../application/platform.js";
import type { ControlPlane } from "../application/control-plane.js";
import { PostgresUssdStore } from "./ussd-store.js";
import { PostgresPlatformRepository } from "./platform-repository.js";
import { DevelopmentCarrierIdentity } from "../http/ussd.js";
import { CanonicalChannels, validateChannelPresentation, type ChannelAccount, type WhatsAppProvider } from "../application/channels.js";
import { PostgresChannelStore } from "./channel-store.js";
import { LocalWhatsAppWebhookVerifier } from "../http/channels.js";
import { DevelopmentControlIdentity } from "./control-identity.js";
import type { ControlIdentity } from "@servinexa/contracts";
import { PhoneVerification } from "../application/phone-verification.js";
import { PhoneVerificationTests } from "../application/phone-verification-test.js";
import { PostgresPhoneVerificationStore } from "./phone-verification-store.js";
import { TwilioVerify } from "./twilio-verify.js";
import { ControlRejected } from "../application/control-policy.js";
import { ApplicationOffboarding } from "./application-offboarding.js";

export function localPlatform(
  control: ControlPlane,
  pool: Pool,
  key: Uint8Array,
  carriers: ReadonlyMap<string, string>,
  whatsappAccounts: ReadonlyMap<string, ChannelAccount> = new Map(),
  whatsappKeys: ReadonlyMap<string, Uint8Array> = new Map(),
  chatCredentials: ReadonlyMap<string, Omit<ControlIdentity, "development" | "production_allowed">> = new Map(),
  provider: WhatsAppProvider = {
    localOnly: true,
    send: async (_account, _message, key) => "fixture-" + key,
  },
  localDocuments?: {
    documents: PrivateDocuments;
    exists: (id: string) => Promise<boolean>;
  },
) {
  if (
    process.env.NODE_ENV === "production" ||
    !control.options.identity.development ||
    key.length < 32
  )
    throw new Error("Explicit local platform only");
  const { clock, newId } = control.options;
  control.options.publicationValidator = validateChannelPresentation;
  const identityKey = key.slice(),
    carrier = new DevelopmentCarrierIdentity(carriers, "test");
  const identify = (purpose: string, value: string) =>
    createHmac("sha256", identityKey).update(purpose + "\0" + value).digest("hex").slice(0, 32);
  const channelSecrets = [...whatsappKeys.values()].flatMap((key) =>
    [Buffer.from(key).toString("hex"), Buffer.from(key).toString("base64")]);
  const chatIdentity = new DevelopmentControlIdentity(chatCredentials, "test");
  const phoneVerification = process.env.SERVINEXA_LOCAL_PHONE_VERIFICATION === "true"
    ? new PostgresPhoneVerificationStore(pool, key, clock, async (actor) => {
        if (!actor.development || process.env.NODE_ENV === "production")
          throw new ControlRejected(403, "FORBIDDEN");
      })
    : undefined;
  const verification = phoneVerification
    ? new PhoneVerification(phoneVerification, new TwilioVerify(), clock)
    : undefined;
  return {
    applicationOffboarding: new ApplicationOffboarding(pool, control, clock, async (actor) => {
      if (!actor.development || process.env.NODE_ENV === "production")
        throw new ControlRejected(403, "FORBIDDEN");
    }),
    ...(phoneVerification && verification ? {
      phoneVerification,
      phoneVerificationTests: new PhoneVerificationTests(phoneVerification, verification),
    } : {}),
    ussd: new CanonicalUssd({
      control,
      runtime: control.options.runtime,
      store: new PostgresUssdStore(pool, clock),
      clock,
      ttlSeconds: 3600,
      maxTurns: 256,
      isCredential: (value) =>
        control.options.identity.isCredential(value) ||
        carrier.isCredential(value),
      identify,
    }),
    carrier,
    platform: new PlatformService(
      new PostgresPlatformRepository(pool, clock, newId, false, localDocuments?.exists),
      clock,
      { default: ["business_registration", "representative_authorization"] },
      newId,
      undefined,
      localDocuments?.documents,
    ),
    channels: new CanonicalChannels({
      control, store: new PostgresChannelStore(pool), clock, identify,
      ...(verification ? { phoneVerification: verification } : {}),
      isCredential: (value) => control.options.identity.isCredential(value) || carrier.isCredential(value) ||
        chatIdentity.isCredential(value) || channelSecrets.includes(value),
      accounts: new Map([...whatsappAccounts].map(([id, account]) => [id, structuredClone(account)])), provider,
    }),
    whatsapp: new LocalWhatsAppWebhookVerifier(whatsappKeys),
    chatIdentity,
  };
}
