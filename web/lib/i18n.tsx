"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { usePathname } from "next/navigation";
import {
  languagePreference,
  legacyLanguagePreference,
  languageTag,
  translate,
  type Language,
} from "./locale";
import {
  languageCookieDomain,
  languagePreferenceCookies,
  readLanguagePreference,
  validLanguage,
} from "./locale-preference";
import { localizedPageMetadata } from "./site-metadata";

type Locale = {
  language: Language;
  setLanguage: (language: Language) => void;
  t: (source: string, values?: Record<string, unknown>) => string;
  number: (value: number, options?: Intl.NumberFormatOptions) => string;
  date: (timestamp: number | null, dateOnly?: boolean) => string;
};
const defaultLocale: Locale = {
  language: "en",
  setLanguage: () => {},
  t: (source, values) => translate(source, "en", values),
  number: (value, options) =>
    new Intl.NumberFormat("en-US", options).format(value),
  date: (value, dateOnly) =>
    value === null
      ? "Not specified"
      : dateOnly
        ? new Date(value * 1000).toLocaleDateString("en-US")
        : new Date(value * 1000).toLocaleString("en-US"),
};
const LocaleContext = createContext<Locale>(defaultLocale);
const preference = languagePreference;

export function LocaleProvider({
  children,
  portal,
}: {
  children: ReactNode;
  portal?: "customer" | "operator";
}) {
  const pathname = usePathname();
  const [language, updateLanguage] = useState<Language>("en");
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let stored: string | null = null,
      legacyStored: string | null = null;
    try {
      stored = window.localStorage.getItem(preference);
      legacyStored = window.localStorage.getItem(legacyLanguagePreference);
    } catch {}
    const selected = readLanguagePreference(
      document.cookie,
      stored,
      legacyStored,
      Boolean(
        languageCookieDomain(
          window.location.hostname,
          process.env.NEXT_PUBLIC_SERVINEXA_SINGLE_HOST === "true",
        ),
      ),
    );
    if (selected) updateLanguage(selected);
    setReady(true);
    const changed = (event: StorageEvent) => {
      if (event.key === preference && validLanguage(event.newValue))
        updateLanguage(event.newValue);
    };
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, []);
  useEffect(() => {
    document.documentElement.lang = language;
    if (!ready) return;
    try {
      window.localStorage.setItem(preference, language);
    } catch {}
    const domain = languageCookieDomain(
      window.location.hostname,
      process.env.NEXT_PUBLIC_SERVINEXA_SINGLE_HOST === "true",
    );
    for (const cookie of languagePreferenceCookies(
      language,
      domain,
      window.location.protocol === "https:",
    ))
      document.cookie = cookie;
  }, [language, ready]);
  useEffect(() => {
    if (!ready || !portal) return;
    if (portal === "operator") {
      document.title = translate("Servinexa · Administration", language);
      const description =
        "Restricted customer verification and AI credit administration.";
      document
        .querySelector('meta[name="description"]')
        ?.setAttribute("content", translate(description, language));
      return;
    }
    const metadata = localizedPageMetadata(
      pathname ?? window.location.pathname,
      language,
    );
    if (!metadata) return;
    document.title = metadata.title;
    for (const [selector, value] of [
      ['meta[name="description"]', metadata.description],
      ['meta[property="og:title"]', metadata.title],
      ['meta[property="og:description"]', metadata.description],
      ['meta[name="twitter:title"]', metadata.title],
      ['meta[name="twitter:description"]', metadata.description],
    ])
      document.querySelector(selector)?.setAttribute("content", value);
  }, [language, pathname, portal, ready]);
  const setLanguage = useCallback(
    (value: Language) => updateLanguage(value),
    [],
  );
  const locale = useMemo<Locale>(
    () => ({
      language,
      setLanguage,
      t: (source, values) => translate(source, language, values),
      number: (value, options) =>
        new Intl.NumberFormat(languageTag(language), options).format(value),
      date: (value, dateOnly) =>
        value === null
          ? translate("Not specified", language)
          : dateOnly
            ? new Date(value * 1000).toLocaleDateString(languageTag(language))
            : new Date(value * 1000).toLocaleString(languageTag(language)),
    }),
    [language, setLanguage],
  );
  return (
    <LocaleContext.Provider value={locale}>{children}</LocaleContext.Provider>
  );
}

export const useLocale = () => useContext(LocaleContext);
