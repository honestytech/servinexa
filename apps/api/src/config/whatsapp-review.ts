import {
  constants,
  openSync,
  fstatSync,
  readFileSync,
  closeSync,
} from "node:fs";
import { createHash } from "node:crypto";
import type { WhatsAppReviewTarget } from "../application/whatsapp-review.js";
import { EgressPolicy } from "../infrastructure/http-egress.js";

export interface WhatsAppReviewConfiguration {
  purpose: "meta-app-review-test-sender";
  testSenderConfirmed: true;
  recipientVerified: true;
  phoneNumberId: string;
  recipient: string;
  template: string;
  language: string;
  graphVersion: "v25.0" | "v27.0";
  graphAddresses: string[];
  accessToken: string;
  templateBodyParameters?: string[];
}
export function whatsAppReviewTarget(
  config: WhatsAppReviewConfiguration,
): WhatsAppReviewTarget {
  return {
    template: config.template,
    language: config.language,
    masked_recipient: "••••••" + config.recipient.slice(-2),
    fingerprint: createHash("sha256")
      .update(JSON.stringify(config))
      .digest("hex"),
  };
}

export function validateWhatsAppReviewConfiguration(
  value: unknown,
): WhatsAppReviewConfiguration {
  const reject = (): never => {
    throw new Error("Invalid protected WhatsApp review configuration");
  };
  if (!value || typeof value !== "object" || Array.isArray(value))
    return reject();
  const source = value as Record<string, unknown>;
  if (
    Object.keys(source)
      .filter((key) => key !== "templateBodyParameters")
      .sort()
      .join(",") !==
      "accessToken,graphAddresses,graphVersion,language,phoneNumberId,purpose,recipient,recipientVerified,template,testSenderConfirmed" ||
    source.purpose !== "meta-app-review-test-sender" ||
    source.testSenderConfirmed !== true ||
    source.recipientVerified !== true ||
    typeof source.phoneNumberId !== "string" ||
    !/^[1-9][0-9]{5,24}$/.test(source.phoneNumberId) ||
    typeof source.recipient !== "string" ||
    !/^[1-9][0-9]{6,14}$/.test(source.recipient) ||
    typeof source.template !== "string" ||
    !/^[a-z][a-z0-9_]{0,119}$/.test(source.template) ||
    typeof source.language !== "string" ||
    !/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(source.language) ||
    (source.graphVersion !== "v25.0" && source.graphVersion !== "v27.0") ||
    typeof source.accessToken !== "string" ||
    !/^[A-Za-z0-9_-]{32,4096}$/.test(source.accessToken) ||
    !Array.isArray(source.graphAddresses) ||
    new Set(source.graphAddresses).size !== source.graphAddresses.length
  )
    return reject();
  if (Object.hasOwn(source, "templateBodyParameters")) {
    const parameters = source.templateBodyParameters;
    if (
      !Array.isArray(parameters) ||
      parameters.length < 1 ||
      parameters.length > 10 ||
      Array.from(parameters).some(
        (parameter) =>
          typeof parameter !== "string" ||
          !parameter.trim() ||
          parameter.length > 1024 ||
          !parameter.isWellFormed(),
      )
    )
      return reject();
  }
  try {
    new EgressPolicy({
      origin: "https://graph.facebook.com",
      addresses: source.graphAddresses as string[],
    });
  } catch {
    return reject();
  }
  if (Buffer.byteLength(JSON.stringify(source), "utf8") > 16384)
    return reject();
  return structuredClone(source) as unknown as WhatsAppReviewConfiguration;
}

export function whatsAppReviewConfiguration(
  env: NodeJS.ProcessEnv,
): WhatsAppReviewConfiguration | undefined {
  const mode = env.SERVINEXA_WHATSAPP_REVIEW ?? "disabled";
  if (mode === "disabled") {
    if (env.SERVINEXA_WHATSAPP_REVIEW_CONFIG_FILE)
      throw new Error("WhatsApp review configuration supplied while disabled");
    return undefined;
  }
  if (mode !== "meta_test_sender")
    throw new Error("Invalid WhatsApp review mode");
  let fd: number | undefined;
  try {
    const path = env.SERVINEXA_WHATSAPP_REVIEW_CONFIG_FILE;
    if (!path?.startsWith("/")) throw new Error();
    fd = openSync(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    const info = fstatSync(fd);
    if (
      !info.isFile() ||
      info.uid !== process.getuid?.() ||
      (info.mode & 0o177) !== 0 ||
      info.size < 2 ||
      info.size > 16384
    )
      throw new Error();
    return validateWhatsAppReviewConfiguration(
      JSON.parse(readFileSync(fd, "utf8")),
    );
  } catch {
    throw new Error("Owner-only WhatsApp review configuration required");
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
