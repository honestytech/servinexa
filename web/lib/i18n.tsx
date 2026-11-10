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
import {
  languagePreference,
  legacyLanguagePreference,
  languageTag,
  translate,
  type Language,
} from "./locale";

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
const validLanguage = (value: unknown): value is Language =>
  value === "en" || value === "fr";
const preference = languagePreference;

export function LocaleProvider({
  children,
  portal,
}: {
  children: ReactNode;
  portal?: "customer" | "operator";
}) {
  const [language, updateLanguage] = useState<Language>("en");
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const cookie = (key: string) =>
      document.cookie
        .split("; ")
        .find((item) => item.startsWith(`${key}=`))
        ?.split("=")[1];
    let stored: string | null = null,
      legacyStored: string | null = null;
    try {
      stored = window.localStorage.getItem(preference);
      legacyStored = window.localStorage.getItem(legacyLanguagePreference);
    } catch {}
    const selected = [
      cookie(preference),
      stored,
      cookie(legacyLanguagePreference),
      legacyStored,
    ].find(validLanguage);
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
    const domain =
      process.env.NEXT_PUBLIC_SERVINEXA_SINGLE_HOST !== "true" &&
      window.location.hostname.endsWith(".honestytech.cd")
        ? "; Domain=honestytech.cd"
        : "";
    document.cookie = `${preference}=${language}; Path=/; Max-Age=31536000; SameSite=Lax${domain}${window.location.protocol === "https:" ? "; Secure" : ""}`;
    if (portal) {
      document.title =
        portal === "operator"
          ? translate("Servinexa · Administration", language)
          : "Servinexa";
      const description =
        process.env.NEXT_PUBLIC_SERVINEXA_SINGLE_HOST === "true"
          ? "Servinexa service workflows. Simulation mode; no real provider calls."
          : portal === "operator"
            ? "Restricted customer verification and AI credit administration."
            : "Live USSD configuration, visual menu design and reviewed AI proposals.";
      document
        .querySelector('meta[name="description"]')
        ?.setAttribute("content", translate(description, language));
    }
  }, [language, portal, ready]);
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
