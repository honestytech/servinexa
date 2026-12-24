import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LocaleProvider, useLocale } from "../lib/i18n";
import {
  languageCookieDomain,
  languagePreferenceCookies,
  readLanguagePreference,
  sharedLanguagePreference,
} from "../lib/locale-preference";
import { localizedPageMetadata } from "../lib/site-metadata";

const route = vi.hoisted(() => ({ pathname: "/pricing" }));
vi.mock("next/navigation", () => ({ usePathname: () => route.pathname }));

function Switcher() {
  const { setLanguage } = useLocale();
  return (
    <>
      <button onClick={() => setLanguage("fr")}>French</button>
      <button onClick={() => setLanguage("en")}>English</button>
    </>
  );
}

afterEach(() => {
  document.head
    .querySelectorAll("meta[data-locale-test]")
    .forEach((meta) => meta.remove());
});

describe("cross-origin language preference", () => {
  it.each([
    ["servinexa.com", false],
    ["www.servinexa.com", false],
    ["servinexa.com", true],
    ["www.servinexa.com", true],
  ] as const)(
    "shares the selected language on %s (single-host %s) and supersedes old host-only values",
    (host, singleHost) => {
      const domain = languageCookieDomain(host, singleHost);
      expect(domain).toBe("servinexa.com");
      for (const language of ["en", "fr"] as const) {
        const stale = language === "en" ? "fr" : "en";
        const writes = languagePreferenceCookies(language, domain, true);
        expect(writes[0]).toBe("servinexa-language=; Path=/; Max-Age=0");
        expect(
          writes
            .slice(1)
            .every(
              (cookie) =>
                cookie.includes(`=${language};`) &&
                cookie.includes("Domain=servinexa.com") &&
                cookie.endsWith("; Secure"),
            ),
        ).toBe(true);
        expect(
          readLanguagePreference(
            `servinexa-language=${stale}; signal-studio-language=${stale}; ${sharedLanguagePreference}=${language}`,
            stale,
            stale,
            Boolean(domain),
          ),
        ).toBe(language);
      }
    },
  );

  it("keeps local and legacy single-host cookies host-only and preserves legacy preference migration", () => {
    for (const host of [
      "localhost",
      "127.0.0.1",
      "servinexa.com.attacker.test",
      "notservinexa.com",
    ]) {
      expect(languageCookieDomain(host, false)).toBe("");
      expect(languageCookieDomain(host, true)).toBe("");
    }
    expect(languageCookieDomain("studio.honestytech.cd", true)).toBe("");
    expect(languagePreferenceCookies("en", "", false)).toEqual([
      "servinexa-language=en; Path=/; Max-Age=31536000; SameSite=Lax",
    ]);
    expect(languageCookieDomain("studio.honestytech.cd", false)).toBe(
      "honestytech.cd",
    );
    expect(
      readLanguagePreference("signal-studio-language=fr", null, null, false),
    ).toBe("fr");
    expect(
      readLanguagePreference("signal-studio-language=fr", "en", null, false),
    ).toBe("en");
    expect(
      readLanguagePreference(
        `${sharedLanguagePreference}=invalid`,
        null,
        "fr",
        true,
      ),
    ).toBe("fr");
  });
});

describe("page-specific localized metadata", () => {
  it("preserves route-specific descriptions through language changes and client navigation", async () => {
    for (const [attribute, name] of [
      ["name", "description"],
      ["property", "og:title"],
      ["property", "og:description"],
      ["name", "twitter:title"],
      ["name", "twitter:description"],
    ]) {
      const meta = document.createElement("meta");
      meta.setAttribute(attribute, name);
      meta.dataset.localeTest = "";
      document.head.append(meta);
    }
    route.pathname = "/pricing";
    const view = render(
      <LocaleProvider portal="customer">
        <Switcher />
      </LocaleProvider>,
    );
    const assertMetadata = (pathname: string, language: "en" | "fr") => {
      const metadata = localizedPageMetadata(pathname, language)!;
      expect(document.title).toBe(metadata.title);
      expect(
        document.querySelector('meta[name="description"]'),
      ).toHaveAttribute("content", metadata.description);
      expect(
        document.querySelector('meta[property="og:description"]'),
      ).toHaveAttribute("content", metadata.description);
      expect(
        document.querySelector('meta[name="twitter:title"]'),
      ).toHaveAttribute("content", metadata.title);
    };
    await waitFor(() => assertMetadata("/pricing", "en"));
    fireEvent.click(screen.getByText("French"));
    await waitFor(() => assertMetadata("/pricing", "fr"));
    route.pathname = "/docs/menu-studio";
    view.rerender(
      <LocaleProvider portal="customer">
        <Switcher />
      </LocaleProvider>,
    );
    await waitFor(() => assertMetadata("/docs/menu-studio", "fr"));
    fireEvent.click(screen.getByText("English"));
    await waitFor(() => assertMetadata("/docs/menu-studio", "en"));
    expect(localizedPageMetadata("/studio", "fr")).toBeNull();
  });
});
