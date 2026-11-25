import {
  constants,
  openSync,
  fstatSync,
  readFileSync,
  closeSync,
} from "node:fs";
import {
  validateWhatsAppReviewConfiguration,
  type WhatsAppReviewConfiguration,
} from "./whatsapp-review.js";

export interface MetaReviewConfiguration {
  purpose: "meta-app-review-password-sandbox";
  origin: "https://servinexa.com";
  syntheticDataConfirmed: true;
  templateBodyParameters: string[];
}
export function metaReviewSenderConfiguration(
  config: MetaReviewConfiguration,
  sender: WhatsAppReviewConfiguration,
): WhatsAppReviewConfiguration {
  const isolated = structuredClone(sender);
  delete isolated.templateBodyParameters;
  if (config.templateBodyParameters.length)
    isolated.templateBodyParameters = [...config.templateBodyParameters];
  return validateWhatsAppReviewConfiguration(isolated);
}
export function metaReviewConfiguration(
  env: NodeJS.ProcessEnv,
  senderEnabled: boolean,
): MetaReviewConfiguration | undefined {
  const mode = env.SERVINEXA_META_REVIEW ?? "disabled";
  if (mode === "disabled") {
    if (env.SERVINEXA_META_REVIEW_CONFIG_FILE)
      throw new Error("Meta review configuration supplied while disabled");
    return undefined;
  }
  let fd: number | undefined;
  try {
    if (
      mode !== "password_sandbox" ||
      !senderEnabled ||
      !env.SERVINEXA_META_REVIEW_CONFIG_FILE?.startsWith("/")
    )
      throw new Error();
    fd = openSync(
      env.SERVINEXA_META_REVIEW_CONFIG_FILE,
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
    const value = JSON.parse(readFileSync(fd, "utf8")) as Record<
      string,
      unknown
    >;
    if (
      !value ||
      Object.keys(value).sort().join(",") !==
        "origin,purpose,syntheticDataConfirmed,templateBodyParameters" ||
      value.purpose !== "meta-app-review-password-sandbox" ||
      value.origin !== "https://servinexa.com" ||
      value.syntheticDataConfirmed !== true ||
      !Array.isArray(value.templateBodyParameters) ||
      value.templateBodyParameters.length > 10 ||
      Array.from(value.templateBodyParameters).some(
        (parameter) =>
          typeof parameter !== "string" ||
          !parameter.trim() ||
          parameter.length > 1024 ||
          !parameter.isWellFormed(),
      )
    )
      throw new Error();
    return {
      purpose: value.purpose,
      origin: value.origin,
      syntheticDataConfirmed: true,
      templateBodyParameters: [...value.templateBodyParameters] as string[],
    };
  } catch {
    throw new Error(
      "Owner-only Meta review configuration and existing review sender required",
    );
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
