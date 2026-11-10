"use client";

import { useLocale } from "../lib/i18n";
import { Button } from "./ui";

export default function LanguageSwitcher() {
  const { language, setLanguage, t } = useLocale();
  return (
    <div
      className="language-control language-switcher"
      role="group"
      aria-label={t("Interface language")}
    >
      <Button
        iconOnly
        icon={
          <svg
            className="language-flag"
            viewBox="0 0 30 20"
            aria-hidden="true"
            focusable="false"
          >
            <rect width="30" height="20" fill="#fff" />
            {Array.from({ length: 7 }, (_, row) => (
              <rect
                key={row}
                width="30"
                height={20 / 13}
                y={(row * 40) / 13}
                fill="#b22234"
              />
            ))}
            <rect width="12" height={140 / 13} fill="#3c3b6e" />
            {Array.from({ length: 9 }, (_, row) =>
              Array.from({ length: row % 2 ? 5 : 6 }, (_, column) => (
                <path
                  key={`${row}-${column}`}
                  fill="#fff"
                  transform={`translate(${(row % 2 ? 2 : 1) + column * 2} ${((row + 1) * 14) / 13})`}
                  d="M0-.6.135-.186.571-.186.218.071.353.485 0 .229-.353.485-.218.071-.571-.186-.135-.186Z"
                />
              )),
            )}
          </svg>
        }
        type="button"
        lang="en"
        className={`language-option${language === "en" ? " selected" : ""}`}
        aria-label="English — Switch interface to English"
        aria-pressed={language === "en"}
        onClick={() => setLanguage("en")}
      />
      <Button
        iconOnly
        icon={
          <svg
            className="language-flag"
            viewBox="0 0 30 20"
            aria-hidden="true"
            focusable="false"
          >
            <rect width="10" height="20" fill="#002395" />
            <rect x="10" width="10" height="20" fill="#fff" />
            <rect x="20" width="10" height="20" fill="#ed2939" />
          </svg>
        }
        type="button"
        lang="fr"
        className={`language-option${language === "fr" ? " selected" : ""}`}
        aria-label="Français — Passer l’interface en français"
        aria-pressed={language === "fr"}
        onClick={() => setLanguage("fr")}
      />
    </div>
  );
}
