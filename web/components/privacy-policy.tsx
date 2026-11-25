"use client";

import { FluentProvider } from "@fluentui/react-components";
import { useLocale } from "../lib/i18n";
import {
  privacyContact,
  privacyPolicy,
  privacyUpdated,
} from "../lib/privacy-policy";
import { publicDarkTheme, publicLightTheme } from "../lib/public-theme";
import usePublicTheme from "../lib/use-public-theme";
import PublicHeader from "./public-header";
import PublicFooter from "./public-footer";
import siteStyles from "./public-home.module.css";
import styles from "./privacy-policy.module.css";

export default function PrivacyPolicy() {
  const { language } = useLocale();
  const content = privacyPolicy[language];
  const { dark, changeTheme } = usePublicTheme();
  return (
    <FluentProvider
      theme={dark ? publicDarkTheme : publicLightTheme}
      className={`${siteStyles.page} ${dark ? siteStyles.dark : siteStyles.light}`}
    >
      <PublicHeader page="privacy" dark={dark} changeTheme={changeTheme} />
      <main id="main-content" tabIndex={-1} className={styles.main}>
        <h1>{content.title}</h1>
        <p>{content.introduction}</p>
        <p>
          <time dateTime={privacyUpdated}>{content.updatedLabel}</time>
        </p>
        <nav className={styles.contents} aria-label={content.contentsLabel}>
          {content.sections.map((section) => (
            <a key={section.id} href={`#${section.id}`}>
              {section.title}
            </a>
          ))}
        </nav>
        {content.sections.map((section) => (
          <section
            key={section.id}
            id={section.id}
            aria-labelledby={`${section.id}-title`}
          >
            <h2 id={`${section.id}-title`}>{section.title}</h2>
            {section.id === "data-deletion" && (
              <p>
                {content.contactLabel}:{" "}
                <a href={`mailto:${privacyContact}`}>{privacyContact}</a>
              </p>
            )}
            {section.paragraphs.map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
          </section>
        ))}
        <p>
          <a href="https://www.servinexa.com">{content.websiteLabel}</a>
        </p>
      </main>
      <PublicFooter />
    </FluentProvider>
  );
}
