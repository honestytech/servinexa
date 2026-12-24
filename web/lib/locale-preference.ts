import {
  languagePreference,
  legacyLanguagePreference,
  type Language,
} from "./locale";

export const sharedLanguagePreference = "servinexa-shared-language";
export const validLanguage = (value: unknown): value is Language =>
  value === "en" || value === "fr";

export function languageCookieDomain(hostname: string, singleHost: boolean) {
  // Production single-host API routing still serves the website and Studio on distinct origins.
  if (hostname === "servinexa.com" || hostname.endsWith(".servinexa.com"))
    return "servinexa.com";
  if (singleHost) return "";
  return hostname === "honestytech.cd" || hostname.endsWith(".honestytech.cd")
    ? "honestytech.cd"
    : "";
}

export function readLanguagePreference(
  cookies: string,
  stored: string | null,
  legacyStored: string | null,
  shared: boolean,
) {
  const cookie = (key: string) =>
    cookies
      .split(/;\s*/)
      .find((item) => item.startsWith(`${key}=`))
      ?.slice(key.length + 1);
  return [
    shared ? cookie(sharedLanguagePreference) : undefined,
    cookie(languagePreference),
    stored,
    cookie(legacyLanguagePreference),
    legacyStored,
  ].find(validLanguage);
}

export function languagePreferenceCookies(
  language: Language,
  domain: string,
  secure: boolean,
) {
  const options = `; Path=/; Max-Age=31536000; SameSite=Lax${domain ? `; Domain=${domain}` : ""}${secure ? "; Secure" : ""}`;
  return domain
    ? [
        // Remove old host-only values so they cannot shadow the domain cookie.
        `${languagePreference}=; Path=/; Max-Age=0`,
        `${languagePreference}=${language}${options}`,
        `${sharedLanguagePreference}=${language}${options}`,
      ]
    : [`${languagePreference}=${language}${options}`];
}
