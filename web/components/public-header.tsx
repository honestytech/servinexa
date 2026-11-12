"use client";

import { Button } from "@fluentui/react-components";
import { useRef, useState } from "react";
import { Menu, Moon, Sun, X } from "lucide-react";
import { useLocale } from "../lib/i18n";
import { ServinexaMark } from "./brand-mark";
import LanguageSwitcher from "./language-switcher";
import { Button as ActionButton } from "./ui";
import styles from "./public-home.module.css";

export type PublicPage =
  | "home"
  | "use-cases"
  | "platform"
  | "channels"
  | "pricing"
  | "faq"
  | "guide"
  | "credits";

export default function PublicHeader({
  page,
  dark,
  changeTheme,
}: {
  page: PublicPage;
  dark: boolean;
  changeTheme: () => void;
}) {
  const { t } = useLocale();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  return (
    <header
      className={styles.header}
      onKeyDown={(event) => {
        if (event.key === "Escape" && menuOpen) {
          setMenuOpen(false);
          menuButton.current?.focus();
        }
      }}
    >
      <div className={styles.headerInner}>
        <a
          className="brand"
          href="/"
          aria-label={t("Servinexa homepage")}
          aria-current={page === "home" ? "page" : undefined}
        >
          <span className="brand-icon">
            <ServinexaMark size={22} />
          </span>
          servinexa
        </a>
        <div
          id="public-navigation"
          className={`${styles.menuPanel} ${menuOpen ? styles.navigationOpen : ""}`}
          onClick={(event) => {
            if ((event.target as HTMLElement).closest("a")) setMenuOpen(false);
          }}
        >
          <nav
            className={styles.navigation}
            aria-label={t("Platform navigation")}
          >
            {[
              ["use-cases", "/use-cases", "Use cases"],
              ["platform", "/platform", "Platform"],
              ["channels", "/channels", "Channels"],
              ["pricing", "/pricing", "Pricing"],
              ["guide", "/docs/menu-studio", "Studio guide"],
              ["faq", "/faq", "FAQs"],
            ].map(([key, href, label]) => (
              <a
                key={key}
                href={href}
                aria-current={page === key ? "page" : undefined}
              >
                {t(label!)}
              </a>
            ))}
          </nav>
          <div className={styles.utilities}>
            <div
              className={styles.preferences}
              role="group"
              aria-label={t("Display preferences")}
            >
              <LanguageSwitcher />
              <ActionButton
                type="button"
                className="icon-button"
                iconOnly
                title={t(
                  dark ? "Switch to light theme" : "Switch to dark theme",
                )}
                aria-label={t("Dark theme")}
                aria-pressed={dark}
                icon={
                  dark ? (
                    <Sun aria-hidden="true" />
                  ) : (
                    <Moon aria-hidden="true" />
                  )
                }
                onClick={changeTheme}
              />
            </div>
            <Button as="a" href="/login" appearance="subtle">
              {t("Log in")}
            </Button>
          </div>
        </div>
        <div className={styles.accountActions}>
          <Button as="a" href="/signup" appearance="primary">
            {t("Sign up")}
          </Button>
          <Button
            ref={menuButton}
            className={styles.menuToggle}
            appearance="subtle"
            aria-label={t(menuOpen ? "Close navigation" : "Open navigation")}
            aria-expanded={menuOpen}
            aria-controls="public-navigation"
            icon={
              menuOpen ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />
            }
            onClick={() => setMenuOpen(!menuOpen)}
          />
        </div>
      </div>
    </header>
  );
}
