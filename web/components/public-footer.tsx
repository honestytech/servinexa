"use client";

import { useLocale } from "../lib/i18n";
import { ServinexaLogo } from "./brand-mark";
import PublicWebsiteGuide from "./public-website-guide";
import styles from "./public-footer.module.css";

export default function PublicFooter() {
  const { t } = useLocale();
  return (
    <footer
      className={styles.footer}
      aria-label={t("Site footer")}
      onClick={(event) => {
        const anchor = (event.target as Element).closest("a");
        const target =
          anchor?.hash && document.getElementById(anchor.hash.slice(1));
        if (target instanceof HTMLDetailsElement) target.open = true;
      }}
    >
      <div className={styles.inner}>
        <div className={styles.columns}>
          <div className={styles.identity}>
            <a className="brand" href="/" aria-label={t("Servinexa homepage")}>
              <ServinexaLogo />
            </a>
            <p>
              {t(
                "The workflow platform for connected services. Build with clarity. Launch with control.",
              )}
            </p>
            <span>
              {t("One Developer account. From Sandbox to Production.")}
            </span>
          </div>
          <nav aria-labelledby="footer-platform">
            <h2 id="footer-platform">{t("Platform")}</h2>
            <a href="/platform">{t("Explore Servinexa")}</a>
            <a href="/channels">{t("Channels & providers")}</a>
            <a href="/platform#why-servinexa">{t("Why Servinexa")}</a>
            <a href="/platform#deployment">{t("Deployment options")}</a>
            <a href="/faq#data-and-access">{t("Data & access")}</a>
          </nav>
          <nav aria-labelledby="footer-start">
            <h2 id="footer-start">{t("Get started")}</h2>
            <a href="/use-cases">{t("Use cases & templates")}</a>
            <a href="/signup">{t("Create a Developer account")}</a>
            <a href="/login">{t("Log in")}</a>
            <a href="/platform#journey">{t("Sandbox to Production")}</a>
            <a href="/pricing">{t("Billing & usage")}</a>
          </nav>
          <nav aria-labelledby="footer-resources">
            <h2 id="footer-resources">{t("Planning & support")}</h2>
            <a href="/docs/menu-studio">{t("Studio guide")}</a>
            <a href="/faq">{t("Common questions")}</a>
            <a href="/faq#provider-accounts">{t("Provider requirements")}</a>
            <a href="/faq#support-and-rollout">{t("Support & rollout")}</a>
            <a href="/contact">{t("Discuss your project")}</a>
            <a href="/privacy">{t("Privacy Policy")}</a>
          </nav>
        </div>
        <div className={styles.bottom}>
          <small>{t("© {0} Servinexa", { 0: new Date().getFullYear() })}</small>
          <span>{t("Available in English and French")}</span>
          <small>
            <a href="/credits">{t("Credits")}</a>
          </small>
        </div>
      </div>
      <PublicWebsiteGuide />
    </footer>
  );
}
