"use client";

import {
  Button,
  DrawerBody,
  DrawerHeader,
  DrawerHeaderTitle,
  InlineDrawer,
} from "@fluentui/react-components";
import { ArrowLeft, MessageCircle, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useLocale } from "../lib/i18n";
import LanguageSwitcher from "./language-switcher";
import styles from "./public-website-guide.module.css";

const topics = [
  {
    id: "explore",
    title: "Explore Servinexa",
    body: "Design workflows, connect your business APIs and test in a free Sandbox. Prepare your Production launch with Servinexa.",
    links: [
      { href: "/platform", label: "Explore the platform" },
      { href: "/use-cases", label: "Use cases & templates" },
    ],
  },
  {
    id: "start",
    title: "Start free",
    body: "Start free with your Google account. Design your workflow and try the no-call simulator before discussing Production. No card or business documents are needed for Sandbox.",
    links: [
      { href: "/signup", label: "Create a Developer account" },
      { href: "/docs/menu-studio", label: "Studio guide" },
    ],
  },
  {
    id: "launch",
    title: "Plan a launch",
    body: "Agree the price, currency, included conversations and spending limit with Servinexa before activation. No automatic card collection.",
    note: "Channel-provider charges are separate.",
    links: [
      { href: "/pricing", label: "Billing & usage" },
      { href: "/channels", label: "Channels & providers" },
      { href: "/contact", label: "Discuss your project" },
    ],
  },
  {
    id: "sales",
    title: "Contact sales",
    body: "Share your service goal, intended channels, systems to connect and expected usage, if known. We will discuss the scope and next steps with you.",
    note: "Please keep credentials, identity documents and private customer data out of your initial email.",
    links: [
      { href: "/contact", label: "Discuss your project" },
      { href: "email", label: "Email sales" },
    ],
  },
] as const;
type Topic = (typeof topics)[number];

export default function PublicWebsiteGuide() {
  const { t } = useLocale();
  const [open, setOpen] = useState(false);
  const [topic, setTopic] = useState<Topic | null>(null);
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const firstTopic = useRef<HTMLButtonElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);

  function closeGuide() {
    setOpen(false);
    launcher.current?.focus({ preventScroll: true });
  }

  useEffect(() => {
    if (open) (topic ? heading.current : firstTopic.current)?.focus();
  }, [open, topic]);

  return (
    <div className={styles.space}>
      <Button
        ref={launcher}
        className={styles.launcher}
        appearance="primary"
        icon={<MessageCircle aria-hidden="true" />}
        aria-label={t("Servinexa guide")}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => (open ? closeGuide() : setOpen(true))}
      >
        {t("Guide")}
      </Button>
      {open && (
        <InlineDrawer
          id={id}
          className={styles.surface}
          role="dialog"
          aria-modal={false}
          aria-labelledby={`${id}-title`}
          aria-describedby={`${id}-description`}
          open
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              closeGuide();
            }
          }}
        >
          <DrawerHeader className={styles.header}>
            <DrawerHeaderTitle
              heading={{ id: `${id}-title`, className: styles.title }}
              action={
                <Button
                  className={styles.control}
                  appearance="subtle"
                  icon={<X aria-hidden="true" />}
                  aria-label={t("Close guide")}
                  onClick={closeGuide}
                >
                  {t("Close")}
                </Button>
              }
            >
              {t("Servinexa guide")}
            </DrawerHeaderTitle>
          </DrawerHeader>
          <DrawerBody className={styles.content}>
            <p id={`${id}-description`} className={styles.description}>
              {t("Guided answers from our website, not live support.")}
            </p>
            {topic ? (
              <section aria-labelledby={`${id}-topic`}>
                <h2
                  id={`${id}-topic`}
                  ref={heading}
                  tabIndex={-1}
                  className={styles.topicTitle}
                >
                  {t(topic.title)}
                </h2>
                <p>{t(topic.body)}</p>
                <div className={styles.actions}>
                  {topic.links.map((link, index) => (
                    <Button
                      key={link.href}
                      as="a"
                      href={
                        link.href === "email"
                          ? `mailto:sales@servinexa.com?subject=${encodeURIComponent(t("Planning a service with Servinexa"))}`
                          : link.href
                      }
                      appearance={index === 0 ? "primary" : "secondary"}
                      className={styles.control}
                    >
                      {t(link.label)}
                    </Button>
                  ))}
                </div>
                {"note" in topic && (
                  <p className={styles.description}>{t(topic.note)}</p>
                )}
                <Button
                  className={styles.control}
                  appearance="subtle"
                  icon={<ArrowLeft aria-hidden="true" />}
                  onClick={() => setTopic(null)}
                >
                  {t("Back to topics")}
                </Button>
              </section>
            ) : (
              <>
                <h2 className={styles.topicTitle}>
                  {t("What would you like to explore?")}
                </h2>
                <div
                  className={styles.actions}
                  role="group"
                  aria-label={t("Guide topics")}
                >
                  {topics.map((item, index) => (
                    <Button
                      key={item.id}
                      ref={index === 0 ? firstTopic : undefined}
                      className={styles.control}
                      appearance="secondary"
                      onClick={() => setTopic(item)}
                    >
                      {t(item.title)}
                    </Button>
                  ))}
                </div>
              </>
            )}
            <div className={styles.language}>
              <LanguageSwitcher />
            </div>
          </DrawerBody>
        </InlineDrawer>
      )}
    </div>
  );
}
