"use client";

import { Button, Card, FluentProvider } from "@fluentui/react-components";
import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  BadgePercent,
  BellRing,
  CalendarDays,
  Check,
  Cloud,
  Gauge,
  GitBranch,
  Headset,
  Layers,
  MessagesSquare,
  Pause,
  PackageSearch,
  Play,
  Plug,
  ReceiptText,
  ShieldCheck,
  Server,
} from "lucide-react";
import { useLocale } from "../lib/i18n";
import { publicDarkTheme, publicLightTheme } from "../lib/public-theme";
import { ServinexaMark } from "./brand-mark";
import PublicHeader, { type PublicPage } from "./public-header";
import usePublicTheme from "../lib/use-public-theme";
import PublicFooter from "./public-footer";
import PublicUssdDemo from "./public-ussd-demo";
import PublicChannelIcon from "./public-channel-icon";
import { rolloutChannels, channelRoadmap } from "../lib/public-channels";
import { Button as ActionButton } from "./ui";
import styles from "./public-home.module.css";

const pageIntroductions = {
  credits: [
    "Credits & licenses",
    "Acknowledgements for the open-source icons used on this website.",
  ],
  "use-cases": [
    "Start with a service your customers need.",
    "Help customers request support, check order status or plan appointments. Start with an editable English or French workflow and connect your systems.",
  ],
  platform: [
    "A clear path from idea to release.",
    "Explore the visual Studio, Sandbox testing, release controls and deployment options behind your service.",
  ],
  channels: [
    "Meet customers on the right channel.",
    "Recognizable channels. Clear responsibilities. Check what is available and what needs separate qualification before planning your launch.",
  ],
  pricing: [
    "Clear terms before you go live.",
    "Build and test for free in Sandbox. Agree your Production plan, usage limits and provider responsibilities before activation.",
  ],
  faq: [
    "Answers before your first launch.",
    "Understand accounts, APIs, provider requirements and the difference between publishing a version and activating a real service.",
  ],
  contact: [
    "Let's plan your connected service.",
    "Tell us what you want to build. We will discuss the connections, usage and commercial terms for your project.",
  ],
} as const;
const legacySections: Record<string, string> = {
  "#use-cases": "/use-cases",
  "#platform": "/platform",
  "#why-servinexa": "/platform",
  "#journey": "/platform",
  "#deployment": "/platform",
  "#channels": "/channels",
  "#billing": "/pricing",
  "#production-planning": "/pricing",
  "#questions": "/faq",
  "#channel-availability": "/faq",
  "#provider-accounts": "/faq",
  "#data-and-access": "/faq",
  "#support-and-rollout": "/faq",
};

function RolloutChannelCard({
  channel: { id, name, status, provider, description },
}: {
  channel: (typeof rolloutChannels)[number];
}) {
  const { t } = useLocale();
  return (
    <article className={styles.channelCard} aria-label={t(name)}>
      <span
        className={`${styles.iconTile} ${id === "whatsapp" ? styles.whatsapp : id === "messenger" ? styles.messenger : ""}`}
      >
        <PublicChannelIcon channel={id} size={25} />
      </span>
      <h3>{t(name)}</h3>
      <p className={styles.channelStatus}>{t(status)}</p>
      <p>{t(description)}</p>
      <dl>
        <dt>{t("Provider route")}</dt>
        <dd>{t(provider)}</dd>
      </dl>
    </article>
  );
}

export default function PublicHome({
  page = "home",
}: {
  page?: Exclude<PublicPage, "guide" | "privacy">;
}) {
  const { t } = useLocale();
  const [showBackToTop, setShowBackToTop] = useState(false);
  const workflowPreview = useRef<HTMLElement>(null);
  const [workflowStarted, setWorkflowStarted] = useState(false);
  const [workflowVisible, setWorkflowVisible] = useState(false);
  const [workflowPaused, setWorkflowPaused] = useState(false);
  const { dark, changeTheme } = usePublicTheme();
  useEffect(() => {
    const openAnchor = () => {
      const hash = window.location.hash;
      if (page === "home" && legacySections[hash]) {
        window.location.replace(legacySections[hash] + hash);
        return;
      }
      const target = document.getElementById(hash.slice(1));
      if (target instanceof HTMLDetailsElement) {
        target.open = true;
        target.scrollIntoView();
      }
    };
    openAnchor();
    window.addEventListener("hashchange", openAnchor);
    return () => window.removeEventListener("hashchange", openAnchor);
  }, [page]);
  useEffect(() => {
    let frame: number | undefined;
    const update = () => {
      frame = undefined;
      setShowBackToTop(window.scrollY > window.innerHeight);
    };
    const schedule = () => {
      if (frame === undefined) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    window.addEventListener("hashchange", schedule);
    return () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("hashchange", schedule);
    };
  }, []);
  useEffect(() => {
    const preview = workflowPreview.current;
    if (!preview) return;
    if (typeof IntersectionObserver === "undefined") {
      setWorkflowStarted(true);
      setWorkflowVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          setWorkflowStarted(true);
          setWorkflowVisible(true);
        } else setWorkflowVisible(false);
      },
      { threshold: 0.25 },
    );
    observer.observe(preview);
    return () => observer.disconnect();
  }, [page]);
  return (
    <FluentProvider
      theme={dark ? publicDarkTheme : publicLightTheme}
      className={`${styles.page} ${dark ? styles.dark : styles.light}`}
      data-servinexa-public-home=""
    >
      <PublicHeader page={page} dark={dark} changeTheme={changeTheme} />

      <main
        id="main-content"
        tabIndex={-1}
        className={styles.main}
        onClick={(event) => {
          const anchor = (event.target as Element).closest("a");
          const target =
            anchor?.hash && document.getElementById(anchor.hash.slice(1));
          if (target instanceof HTMLDetailsElement) target.open = true;
        }}
      >
        {page === "home" ? (
          <>
            <section className={styles.hero} aria-labelledby="home-title">
              <div className={styles.heroCopy}>
                <p className={`${styles.eyebrow} ${styles.heroEyebrow}`}>
                  {t("Your ideas. Connected.")}
                </p>
                <h1 id="home-title">
                  {t("Build connected customer services")}{" "}
                  <span>{t("— visually.")}</span>
                </h1>
                <p className={styles.lead}>
                  {t(
                    "Design workflows, connect your business APIs and test in a free Sandbox. Prepare your Production launch with Servinexa.",
                  )}
                </p>
                <div className={styles.actions}>
                  <Button
                    as="a"
                    href="/signup"
                    appearance="primary"
                    size="large"
                    icon={<ArrowRight aria-hidden="true" />}
                  >
                    {t("Start free")}
                  </Button>
                  <Button
                    as="a"
                    href="/contact"
                    appearance="secondary"
                    size="large"
                  >
                    {t("Discuss your project")}
                  </Button>
                </div>
                <p className={styles.note}>
                  <Check size={17} aria-hidden="true" />
                  {t("Free to start. No payment details required.")}
                </p>
                <a
                  className={styles.productionLink}
                  href="/pricing#production-planning"
                >
                  {t("Planning a Production launch?")}
                  <ArrowRight size={17} aria-hidden="true" />
                </a>
              </div>
              <figure
                ref={workflowPreview}
                className={styles.preview}
                aria-label={t("Illustrative workflow preview")}
              >
                <div className={styles.previewHeader}>
                  <span>
                    <GitBranch size={19} aria-hidden="true" />
                    {t("Your workflow")}
                  </span>
                  <div className={styles.previewHeaderActions}>
                    <span className={styles.sandbox}>{t("Sandbox")}</span>
                    <ActionButton
                      type="button"
                      iconOnly
                      className={`${styles.workflowPlayback} icon-button`}
                      title={t(
                        workflowPaused
                          ? "Resume workflow animation"
                          : "Pause workflow animation",
                      )}
                      icon={
                        workflowPaused ? (
                          <Play aria-hidden="true" size={18} />
                        ) : (
                          <Pause aria-hidden="true" size={18} />
                        )
                      }
                      onClick={() => setWorkflowPaused((paused) => !paused)}
                    />
                  </div>
                </div>
                <div
                  className={`${styles.canvas} ${workflowStarted ? styles.canvasAnimating : ""} ${workflowPaused || !workflowVisible ? styles.canvasPaused : ""}`}
                  aria-hidden="true"
                >
                  <div className={styles.flowNode}>
                    <Play size={19} />
                    <span>{t("Start a conversation")}</span>
                  </div>
                  <ArrowDown className={styles.flowArrow} size={26} />
                  <div className={`${styles.flowNode} ${styles.flowChoice}`}>
                    <GitBranch size={22} />
                    <span>
                      {t("Choose a service")}
                      <small>{t("Your logic. Your flow.")}</small>
                    </span>
                  </div>
                  <ArrowDown className={styles.flowArrow} size={26} />
                  <div className={styles.flowNode}>
                    <Check size={19} />
                    <span>{t("Deliver a response")}</span>
                  </div>
                </div>
                <div className={styles.previewChannelStrip}>
                  <span>{t("Explore channels")}</span>
                  <div className={styles.previewChannels}>
                    {(
                      [
                        ["web_chat", "Web Chat"],
                        ["ussd", "USSD"],
                        ["whatsapp", "WhatsApp"],
                        ["messenger", "Messenger"],
                        ["sms", "SMS"],
                        ["phone", "Phone"],
                      ] as const
                    ).map(([channel, label]) => (
                      <a
                        key={channel}
                        href="/channels"
                        aria-label={`${t(label)} · ${t("Check channel availability")}`}
                        title={t(label)}
                      >
                        <PublicChannelIcon channel={channel} size={24} />
                      </a>
                    ))}
                  </div>
                  <small>
                    {t(
                      "Channel availability varies. Check qualified connections.",
                    )}
                  </small>
                </div>
                <figcaption>
                  <div className={styles.demoCaption}>
                    <strong>{t("Phone demo")}</strong>
                    <span>{t("No real calls or payments.")}</span>
                  </div>
                  <PublicUssdDemo />
                </figcaption>
              </figure>
            </section>

            <section
              className={styles.capabilities}
              aria-label={t("Platform capabilities")}
            >
              <span>
                <Layers size={20} aria-hidden="true" />
                {t("Visual Studio")}
              </span>
              <span>
                <Play size={20} aria-hidden="true" />
                {t("No-call simulations")}
              </span>
              <span>
                <GitBranch size={20} aria-hidden="true" />
                {t("Versioned workflows")}
              </span>
              <span>
                <Cloud size={20} aria-hidden="true" />
                {t("Managed cloud")}
              </span>
            </section>

            <section
              className={styles.homeProduct}
              aria-labelledby="home-product-title"
            >
              <div className={styles.homeProductCopy}>
                <p className={styles.eyebrow}>{t("SEE IT TAKE SHAPE")}</p>
                <h2 id="home-product-title">
                  {t("Make your service visible.")}
                </h2>
                <p className={styles.sectionIntro}>
                  {t(
                    "Design the conversation. Follow every route. See what your customers will experience before a real connection is activated.",
                  )}
                </p>
                <ol className={styles.homeJourney}>
                  {[
                    [
                      Layers,
                      "Design with clarity",
                      "Arrange the steps, write your messages and connect each choice.",
                    ],
                    [
                      Play,
                      "Try it before it matters",
                      "Walk through the menu in a safe, no-call phone preview.",
                    ],
                    [
                      ShieldCheck,
                      "Launch with control",
                      "Save and publish a version, then qualify your Production launch separately.",
                    ],
                  ].map(([Icon, title, description]) => {
                    const StepIcon = Icon as typeof Layers;
                    return (
                      <li key={String(title)}>
                        <span className={styles.iconTile}>
                          <StepIcon size={22} aria-hidden="true" />
                        </span>
                        <div>
                          <h3>{t(String(title))}</h3>
                          <p>{t(String(description))}</p>
                        </div>
                      </li>
                    );
                  })}
                </ol>
                <a className={styles.productionLink} href="/platform">
                  {t("Explore the platform")}{" "}
                  <ArrowRight size={18} aria-hidden="true" />
                </a>
              </div>
              <figure className={styles.productPeek}>
                <div>
                  <span>{t("DESIGN")}</span>
                  <Image
                    src="/images/guide-studio-editor.png"
                    width={384}
                    height={682}
                    unoptimized
                    alt={t(
                      "Actual Studio step editor showing the currency menu and its choice routes.",
                    )}
                  />
                </div>
                <div>
                  <span>{t("PREVIEW")}</span>
                  <Image
                    src="/images/guide-studio-simulator.png"
                    width={352}
                    height={714}
                    unoptimized
                    alt={t(
                      "Actual Studio phone preview showing the same currency choices and keypad.",
                    )}
                  />
                </div>
                <figcaption>
                  {t(
                    "Actual Studio captures. Synthetic subscription template. No live transaction.",
                  )}
                </figcaption>
              </figure>
            </section>

            <section
              className={styles.templateSpotlight}
              aria-labelledby="template-spotlight-title"
            >
              <div className={styles.spotlightMark} aria-hidden="true">
                <BadgePercent size={24} />
                <Headset size={24} />
                <CalendarDays size={24} />
              </div>
              <div>
                <p className={styles.eyebrow}>
                  {t("A HEAD START, NOT A BLANK CANVAS")}
                </p>
                <h2 id="template-spotlight-title">
                  {t("Start with a real-world idea.")}
                </h2>
                <p>
                  {t(
                    "Subscriptions, support, appointments and more. Find your starting point among six editable templates in English and French.",
                  )}
                </p>
              </div>
              <Button
                as="a"
                href="/use-cases"
                appearance="primary"
                icon={<ArrowRight size={18} aria-hidden="true" />}
              >
                {t("Explore use cases")}
              </Button>
            </section>

            <nav
              className={styles.exploreGrid}
              aria-label={t("Explore Servinexa")}
            >
              {[
                {
                  href: "/platform",
                  Icon: Layers,
                  title: "Explore the platform",
                  description:
                    "See the Studio, release journey and deployment choices.",
                },
                {
                  href: "/channels",
                  Icon: MessagesSquare,
                  title: "Explore channels",
                  description:
                    "Check Web Chat, USSD and messaging availability.",
                },
                {
                  href: "/pricing",
                  Icon: Gauge,
                  title: "Understand pricing",
                  description:
                    "Separate workspace usage from provider and AI costs.",
                },
              ].map(({ href, Icon, title, description }) => (
                <a key={href} href={href}>
                  <Icon size={24} aria-hidden="true" />
                  <h2>{t(title)}</h2>
                  <p>{t(description)}</p>
                  <ArrowRight size={18} aria-hidden="true" />
                </a>
              ))}
            </nav>
          </>
        ) : (
          <section className={styles.subpageIntro}>
            <p className={styles.eyebrow}>
              {t(
                page === "use-cases"
                  ? "USE CASES & TEMPLATES"
                  : page === "platform"
                    ? "THE PLATFORM"
                    : page === "channels"
                      ? "CHANNELS & PROVIDERS"
                      : page === "pricing"
                        ? "PRICING & USAGE"
                        : page === "credits"
                          ? "CREDITS & LICENSES"
                          : "HELP & ANSWERS",
              )}
            </p>
            <h1>{t(pageIntroductions[page][0])}</h1>
            <p className={styles.sectionIntro}>
              {t(pageIntroductions[page][1])}
            </p>
          </section>
        )}

        {page === "use-cases" && (
          <section
            id="use-cases"
            className={styles.section}
            aria-labelledby="use-cases-title"
          >
            <p className={styles.eyebrow}>{t("BUILT AROUND EVERYDAY NEEDS")}</p>
            <h2 id="use-cases-title">{t("Start with a useful template.")}</h2>
            <p className={styles.sectionIntro}>
              {t(
                "Six editable starters, each in English and French. Create your own Sandbox draft, then adapt it to your service.",
              )}
            </p>
            <div className={styles.templateGrid}>
              {[
                {
                  icon: BellRing,
                  title: "Job alerts",
                  description:
                    "Build a subscription journey with currency, job domain and validity choices. Configure your own CDF and USD prices.",
                  steps: [
                    "Choose CDF or USD",
                    "Choose a domain and validity",
                    "Review the subscription summary",
                  ],
                },
                {
                  icon: Headset,
                  title: "Customer support",
                  description:
                    "Collect a support category and issue description, then let the customer review the request before you connect a ticketing API.",
                  steps: [
                    "Choose a support category",
                    "Describe the request",
                    "Review the details",
                  ],
                },
                {
                  icon: CalendarDays,
                  title: "Appointment requests",
                  description:
                    "Collect a service, preferred date and time, then confirm the request. Connect your booking API before accepting real appointments.",
                  steps: [
                    "Choose a service",
                    "Choose a preferred date and time",
                    "Review the appointment request",
                  ],
                },
                {
                  icon: PackageSearch,
                  title: "Order status lookup",
                  description:
                    "Start with a reference-number journey and status branches. Until your API is connected, the flow explains that status is unavailable.",
                  steps: [
                    "Enter a reference",
                    "Connect your order API",
                    "Route the returned status",
                  ],
                },
                {
                  icon: BadgePercent,
                  title: "Offers and subscriptions",
                  description:
                    "One editable list for your offers, bundles or services. Choose a currency, activate or deactivate, select a period and review payment.",
                  steps: [
                    "Activate or deactivate",
                    "Choose an item from your list",
                    "Review before payment",
                  ],
                },
                {
                  icon: ReceiptText,
                  title: "Utility bill payment",
                  description:
                    "Collect a billing reference, connect your bill lookup and route the result to payment review. Without an API, no bill or successful payment is invented.",
                  steps: [
                    "Enter a billing reference",
                    "Look up the bill with your API",
                    "Review the payment method",
                  ],
                },
              ].map(({ icon: Icon, title, description, steps }) => (
                <article
                  key={title}
                  className={styles.useCase}
                  aria-label={t(title)}
                >
                  <span className={styles.iconTile}>
                    <Icon size={22} aria-hidden="true" />
                  </span>
                  <h3>{t(title)}</h3>
                  <p>{t(description)}</p>
                  <ol className={styles.useCaseSteps}>
                    {steps.map((step) => (
                      <li key={step}>{t(step)}</li>
                    ))}
                  </ol>
                </article>
              ))}
            </div>
            <p className={styles.exampleNote}>
              {t(
                "Templates are editable starting points. Connect and test your own APIs for real alerts, payments, tickets, appointments or order results. Channel availability is confirmed before launch.",
              )}{" "}
              <a href="/faq#channel-availability">
                {t("Check channel availability")}
              </a>
            </p>
            <div className={styles.quickStart}>
              <h3>{t("Your first template, step by step")}</h3>
              <ol className={styles.useCaseSteps}>
                <li>
                  {t("In Studio, choose Create app > Experience template.")}
                </li>
                <li>
                  {t(
                    "Choose your language and starter, create the draft app, then Open workspace.",
                  )}
                </li>
                <li>
                  {t(
                    "In Menu Studio > Saved drafts, select your template draft. Customize the steps and variables, apply each edit, then Save draft.",
                  )}
                </li>
                <li>
                  {t(
                    "Open the phone simulator and walk through every branch with simulated data.",
                  )}
                </li>
              </ol>
              <p className={styles.exampleNote}>
                {t(
                  "For Job alerts, replace the CDF and USD price placeholders before testing the subscription summary. No payment is executed.",
                )}
              </p>
              <Button as="a" href="/signup" appearance="primary">
                {t("Start with a template")}
              </Button>
              <p>
                <a href="/docs/menu-studio">{t("Read the Studio guide")}</a>
              </p>
            </div>
          </section>
        )}

        {page === "platform" && (
          <section
            id="platform"
            className={styles.section}
            aria-labelledby="platform-title"
          >
            <p className={styles.eyebrow}>{t("SEE THE PRODUCT")}</p>
            <h2 id="platform-title">{t("Your workflow. Their next step.")}</h2>
            <p className={styles.sectionIntro}>
              {t(
                "Connect the steps on your canvas to the experience you want people to have. Build the journey around your service, not the other way around.",
              )}
            </p>
            <div className={styles.productShowcase}>
              <figure className={styles.productCanvas}>
                <div className={styles.productBar}>
                  <GitBranch size={20} aria-hidden="true" />
                  <h3>{t("Design in Studio")}</h3>
                </div>
                <Image
                  src="/images/studio-job-alerts.png"
                  width={1134}
                  height={710}
                  unoptimized
                  alt={t(
                    "Actual Servinexa Studio canvas showing the Job alerts template with readable currency, domain and validity steps.",
                  )}
                />
                <figcaption>
                  {t(
                    "Actual Studio capture. Job alerts starter, shown in English. No payment or provider request is executed.",
                  )}{" "}
                  <a href="/images/studio-job-alerts.png">
                    {t("View full-size capture")}
                  </a>
                </figcaption>
              </figure>
              <figure className={styles.productCanvas}>
                <div className={styles.productBar}>
                  <Layers size={20} aria-hidden="true" />
                  <h3>{t("Choose your starting point")}</h3>
                </div>
                <Image
                  src="/images/studio-template-picker.png"
                  width={600}
                  height={828}
                  unoptimized
                  alt={t(
                    "Actual Studio Create app dialog with the English Job alerts experience template selected.",
                  )}
                />
                <figcaption>
                  {t(
                    "Actual template picker, shown in English. Each template creates an independent editable draft.",
                  )}{" "}
                  <a href="/images/studio-template-picker.png">
                    {t("View full-size capture")}
                  </a>
                </figcaption>
              </figure>
            </div>
            <div className={styles.templateGrid}>
              <article className={styles.useCase}>
                <h3>{t("No-call simulation")}</h3>
                <p>
                  {t(
                    "Test menu choices, collected inputs and branches with simulated data. The phone simulator never calls your API.",
                  )}
                </p>
              </article>
              <article className={styles.useCase}>
                <h3>{t("Real API workflow testing")}</h3>
                <p>
                  {t(
                    "When Sandbox HTTPS testing is enabled, connect a public API you are authorized to use without manual hostname approval. Run a published workflow with isolated test credentials. Confirm each real action; mapped API outputs drive the following branches.",
                  )}
                </p>
                <p>
                  {t(
                    "Private-network APIs need a separately qualified connection. Sandbox API tests do not activate channels or Production.",
                  )}
                </p>
              </article>
            </div>
            <div className={styles.grid}>
              <Card className={styles.feature}>
                <span className={styles.iconTile}>
                  <Layers size={22} aria-hidden="true" />
                </span>
                <h3>{t("Design visually")}</h3>
                <p>
                  {t(
                    "Arrange menus, questions and branches on a visual canvas.",
                  )}
                </p>
              </Card>
              <Card className={styles.feature}>
                <span className={styles.iconTile}>
                  <Play size={22} aria-hidden="true" />
                </span>
                <h3>{t("Test before launch")}</h3>
                <p>
                  {t(
                    "Walk through your service in the no-call simulator before you share it.",
                  )}
                </p>
              </Card>
              <Card className={styles.feature}>
                <span className={styles.iconTile}>
                  <GitBranch size={22} aria-hidden="true" />
                </span>
                <h3>{t("Keep your releases clear")}</h3>
                <p>
                  {t(
                    "Save drafts and publish versions without changing an active Production service.",
                  )}
                </p>
              </Card>
            </div>
          </section>
        )}

        {page === "channels" && (
          <section
            id="channels"
            className={`${styles.section} ${styles.channelSection}`}
            aria-labelledby="channels-title"
          >
            <p className={styles.eyebrow}>{t("CHANNELS & PROVIDERS")}</p>
            <h2 id="channels-title">{t("Your service. The right channel.")}</h2>
            <p className={styles.sectionIntro}>
              {t(
                "The channel reaches your customer. Servinexa runs the workflow behind it.",
              )}
            </p>
            <figure className={styles.channelMap}>
              <div className={styles.workflowHub}>
                <GitBranch size={26} aria-hidden="true" />
                <strong>{t("One workflow. Qualified connections.")}</strong>
              </div>
              <div className={styles.channelLinks}>
                {(
                  [
                    ["web_chat", "Web Chat"],
                    ["ussd", "USSD"],
                    ["whatsapp", "WhatsApp"],
                    ["messenger", "Messenger"],
                    ["sms", "SMS"],
                    ["phone", "Phone"],
                  ] as const
                ).map(([channel, label]) => (
                  <div key={channel}>
                    <PublicChannelIcon channel={channel} size={32} />
                    <span>{t(label)}</span>
                  </div>
                ))}
              </div>
              <figcaption>
                {t(
                  "Illustrative channel map, not an activation status. Check each channel below.",
                )}
              </figcaption>
            </figure>
            <div className={styles.grid}>
              {rolloutChannels
                .filter(({ status }) => status !== "Not available")
                .map((channel) => (
                  <RolloutChannelCard key={channel.id} channel={channel} />
                ))}
            </div>
            <div className={styles.channelPlanning}>
              <p>
                {t(
                  "Bring your provider account and any required number or shortcode. We confirm supported connections before launch. Provider contracts and fees are separate unless your agreement states otherwise.",
                )}
              </p>
              <Button
                as="a"
                href="/contact"
                appearance="secondary"
                icon={<ArrowRight size={18} aria-hidden="true" />}
              >
                {t("Plan a provider connection")}
              </Button>
              <a className={styles.productionLink} href="#channel-roadmap">
                {t("See the integration roadmap")}
              </a>
            </div>
          </section>
        )}

        {page === "channels" && (
          <section
            className={styles.section}
            aria-labelledby="channel-roadmap-title"
          >
            <details id="channel-roadmap" className={styles.roadmapDisclosure}>
              <summary>
                <h2 id="channel-roadmap-title">
                  {t("Future channel integrations")}
                </h2>
              </summary>
              <div className={styles.grid}>
                {rolloutChannels
                  .filter(({ status }) => status === "Not available")
                  .map((channel) => (
                    <RolloutChannelCard key={channel.id} channel={channel} />
                  ))}
              </div>
              <p className={styles.sectionIntro}>
                {t(
                  "Our roadmap extends beyond the current rollout. Telegram is a planned adapter; the other channels below are integration candidates, not available services or guaranteed delivery commitments.",
                )}
              </p>
              <div className={styles.channelPlanning}>
                <p>
                  {t(
                    "No launch dates are committed. Every connection depends on provider access, permissions, technical feasibility and separate qualification. Channel-specific consent, session windows, identity rules and features still apply.",
                  )}
                </p>
              </div>
              {channelRoadmap.map(({ title, channels }, index) => (
                <section
                  key={title}
                  className={styles.roadmapGroup}
                  aria-labelledby={`roadmap-group-${index}`}
                >
                  <h3 id={`roadmap-group-${index}`}>{t(title)}</h3>
                  <div className={styles.grid}>
                    {channels.map(({ id, name, provider, description }) => (
                      <article
                        key={id}
                        className={styles.channelCard}
                        aria-label={t(name)}
                      >
                        <span className={styles.iconTile}>
                          <PublicChannelIcon channel={id} size={26} />
                        </span>
                        <h4>{t(name)}</h4>
                        <p className={styles.channelStatus}>
                          {t(
                            id === "telegram"
                              ? "Planned adapter"
                              : "Roadmap candidate",
                          )}
                        </p>
                        <p>{t(description)}</p>
                        <dl>
                          <dt>{t("Provider route")}</dt>
                          <dd>{t(provider)}</dd>
                        </dl>
                      </article>
                    ))}
                  </div>
                </section>
              ))}
            </details>
          </section>
        )}

        {page === "platform" && (
          <>
            <section
              id="why-servinexa"
              className={styles.assurance}
              aria-labelledby="assurance-title"
            >
              <div className={styles.assuranceIntro}>
                <p className={styles.eyebrow}>{t("BUILT FOR CONTROL")}</p>
                <h2 id="assurance-title">
                  {t("Move forward. Stay in control.")}
                </h2>
                <p>
                  {t(
                    "Build in your own workspace. Test before launch. Keep control of every release.",
                  )}
                </p>
              </div>
              <div className={styles.assuranceGrid}>
                <article>
                  <span className={styles.iconTile}>
                    <ShieldCheck aria-hidden="true" size={22} />
                  </span>
                  <h3>{t("Your workspace, isolated")}</h3>
                  <p>
                    {t(
                      "An isolated workspace for your apps, workflows and settings.",
                    )}
                  </p>
                </article>
                <article>
                  <span className={styles.iconTile}>
                    <GitBranch aria-hidden="true" size={22} />
                  </span>
                  <h3>{t("Every release is intentional")}</h3>
                  <p>
                    {t(
                      "Keep drafts separate from published versions, with Production activation handled by Servinexa.",
                    )}
                  </p>
                </article>
                <article>
                  <span className={styles.iconTile}>
                    <Gauge aria-hidden="true" size={22} />
                  </span>
                  <h3>{t("Usage with clear boundaries")}</h3>
                  <p>
                    {t(
                      "Agree usage limits, pricing and provider responsibilities before launch.",
                    )}
                  </p>
                </article>
              </div>
            </section>

            <section
              id="journey"
              className={`${styles.section} ${styles.journey}`}
              aria-labelledby="journey-title"
            >
              <div>
                <p className={styles.eyebrow}>{t("FROM SIGNUP TO GO-LIVE")}</p>
                <h2 id="journey-title">{t("A simple path to Production.")}</h2>
                <p className={styles.sectionIntro}>
                  {t(
                    "Start on your own. Bring Servinexa in when you are ready for real users.",
                  )}
                </p>
                <Button as="a" href="/signup" appearance="primary" size="large">
                  {t("Start building")}
                </Button>
              </div>
              <ol className={styles.steps}>
                <li>
                  <span className={styles.stepNumber}>1</span>
                  <div>
                    <h3>{t("Build your service")}</h3>
                    <p>
                      {t(
                        "Create your Developer account with Google, choose a template and design your workflow. No invitation or team setup is needed.",
                      )}
                    </p>
                  </div>
                </li>
                <li>
                  <span className={styles.stepNumber}>2</span>
                  <div>
                    <h3>{t("Test in Sandbox")}</h3>
                    <p>
                      {t(
                        "Save a version and try every route in the no-call simulator. Sandbox testing needs no business documents. Real API tests use separately configured connections and your explicit confirmation.",
                      )}
                    </p>
                  </div>
                </li>
                <li>
                  <span className={styles.stepNumber}>3</span>
                  <div>
                    <h3>{t("Connect your systems")}</h3>
                    <p>
                      {t(
                        "Prepare your APIs and supported channels. Your business owns its provider accounts and authorizes access directly with the provider. Workspace business verification is reused across your apps and channels, subject to applicable requirements.",
                      )}
                    </p>
                  </div>
                </li>
                <li>
                  <span className={styles.stepNumber}>4</span>
                  <div>
                    <h3>{t("Launch with Servinexa")}</h3>
                    <p>
                      {t(
                        "Agree your plan, usage and support before launch. Servinexa confirms the qualified connection and activates the agreed workflow version. A later publication needs its own release approval.",
                      )}
                    </p>
                  </div>
                </li>
              </ol>
            </section>

            <section
              id="deployment"
              className={styles.section}
              aria-labelledby="deployment-title"
            >
              <div className={styles.deploymentHeading}>
                <p className={styles.eyebrow}>
                  {t("BUILT FOR YOUR DEPLOYMENT STRATEGY")}
                </p>
                <h2 id="deployment-title">
                  {t("One Studio.")}{" "}
                  <span>{t("Built around your infrastructure.")}</span>
                </h2>
                <p className={styles.sectionIntro}>
                  {t(
                    "Design in Servinexa Studio and run qualified services on our managed cloud. We agree the connections, usage and support for your launch with you.",
                  )}
                </p>
              </div>
              <div className={styles.deploymentGrid}>
                <Card
                  className={`${styles.plan} ${styles.deploymentCard} ${styles.managedCloud}`}
                >
                  <div className={styles.deploymentCardTop}>
                    <span className={styles.planIcon}>
                      <Cloud aria-hidden="true" />
                    </span>
                    <span className={styles.deploymentStatus}>
                      {t("Available today")}
                    </span>
                  </div>
                  <h3>{t("Servinexa-managed cloud")}</h3>
                  <p className={styles.deploymentPitch}>
                    {t("Launch faster. Leave infrastructure to us.")}
                  </p>
                  <p>
                    {t(
                      "Bring your service to life on Servinexa-managed Google Cloud infrastructure. Start free in Sandbox, then launch qualified Production services on an agreed workspace plan.",
                    )}
                  </p>
                  <ul className={styles.deploymentBenefits}>
                    <li>
                      <Check size={18} aria-hidden="true" />
                      {t("No infrastructure for you to provision")}
                    </li>
                    <li>
                      <Check size={18} aria-hidden="true" />
                      {t("Managed operations by Servinexa")}
                    </li>
                    <li>
                      <Check size={18} aria-hidden="true" />
                      {t("One Studio, from design to release")}
                    </li>
                  </ul>
                  <div className={styles.deploymentAction}>
                    <Button
                      as="a"
                      href="/signup"
                      appearance="primary"
                      icon={<ArrowRight aria-hidden="true" size={18} />}
                    >
                      {t("Start in Sandbox")}
                    </Button>
                  </div>
                </Card>
                <Card className={`${styles.plan} ${styles.deploymentCard}`}>
                  <div className={styles.deploymentCardTop}>
                    <span className={styles.planIcon}>
                      <ShieldCheck aria-hidden="true" />
                    </span>
                  </div>
                  <h3>{t("Plan your launch with Servinexa")}</h3>
                  <p className={styles.deploymentPitch}>
                    {t("A plan built around your service.")}
                  </p>
                  <p>
                    {t(
                      "Discuss your workflow, provider accounts and expected usage with us. We confirm supported connections and agree your Production scope and terms before activation.",
                    )}
                  </p>
                  <ul className={styles.deploymentBenefits}>
                    <li>
                      <Check size={18} aria-hidden="true" />
                      {t("Your service scope and supported connections")}
                    </li>
                    <li>
                      <Check size={18} aria-hidden="true" />
                      {t("Agreed usage, support and commercial terms")}
                    </li>
                    <li>
                      <Check size={18} aria-hidden="true" />
                      {t("Workspace verification reused across apps")}
                    </li>
                  </ul>
                  <div className={styles.deploymentAction}>
                    <Button
                      as="a"
                      href="/contact"
                      appearance="secondary"
                      icon={<ArrowRight aria-hidden="true" size={18} />}
                    >
                      {t("Discuss your project")}
                    </Button>
                  </div>
                  <details className={styles.futureDeployment}>
                    <summary>{t("Future deployment options")}</summary>
                    <h3>
                      <Server aria-hidden="true" size={20} />{" "}
                      {t("On-premises Runtime")}
                    </h3>
                    <p>
                      {t(
                        "On-premises Runtime is a planned option, not an available installation. Studio remains on Servinexa-managed cloud; local Runtime delivery would require separate qualification of installation, security, upgrades and support.",
                      )}
                    </p>
                  </details>
                </Card>
              </div>
              <p className={styles.deploymentNote}>
                {t(
                  "We agree Production activation and commercial terms with you before launch. Channel-provider contracts and fees are separate unless your agreement states otherwise.",
                )}
              </p>
            </section>
          </>
        )}

        {page === "pricing" && (
          <section
            id="billing"
            className={styles.section}
            aria-labelledby="billing-title"
          >
            <p className={styles.eyebrow}>{t("CLEAR FROM THE START")}</p>
            <h2 id="billing-title">{t("Know what you pay for.")}</h2>
            <p className={styles.sectionIntro}>
              {t(
                "Explore for free. Agree your commercial terms before Production is activated.",
              )}
            </p>
            <div className={styles.billingGrid}>
              <Card className={`${styles.plan} ${styles.freePlan}`}>
                <span className={styles.planIcon}>
                  <Layers aria-hidden="true" />
                </span>
                <h3>{t("Sandbox")}</h3>
                <p className={styles.planTitle}>
                  {t("Free to build and test")}
                </p>
                <p>
                  {t(
                    "Create apps, save drafts and versions, and explore your service in the no-call simulator.",
                  )}
                </p>
                <p>
                  {t(
                    "No card required. Provider accounts and fees are separate.",
                  )}
                </p>
                <Button as="a" href="/signup" appearance="primary">
                  {t("Create your free Sandbox")}
                </Button>
              </Card>
              <Card
                id="production-planning"
                className={`${styles.plan} ${styles.productionPlan}`}
              >
                <span className={styles.planIcon}>
                  <ShieldCheck aria-hidden="true" />
                </span>
                <h3>{t("Production")}</h3>
                <p className={styles.planTitle}>
                  {t("Custom quote for your workspace")}
                </p>
                <p>
                  {t(
                    "Agree the price, currency, included conversations and spending limit with Servinexa before activation. No automatic card collection.",
                  )}
                </p>
                <dl className={styles.billingDetails}>
                  <dt>{t("Conversations, not clicks")}</dt>
                  <dd>
                    {t(
                      "Agree the definition of a billable Production conversation in your workspace plan. Turns and retries are not new conversations.",
                    )}
                  </dd>
                  <dt>{t("Stay in control of usage")}</dt>
                  <dd>
                    {t(
                      "Confirm your allowance, quota enforcement, spending controls and overage handling with Servinexa before activation.",
                    )}
                  </dd>
                  <dt>{t("Separate costs, clearly stated")}</dt>
                  <dd>
                    {t(
                      "Your workspace plan and Runtime usage are platform charges. Channel-provider charges are separate, and optional AI assistance uses separate AI credits. Confirm each charge and who bills it in your agreed terms.",
                    )}
                  </dd>
                </dl>
                <p>
                  {t(
                    "Tell us your service goal, intended channels, API connections and expected usage. Your written offer defines the scope, billing period, support, renewal and cancellation terms before you accept it.",
                  )}
                </p>
                <Button
                  as="a"
                  href="/contact"
                  appearance="secondary"
                  icon={<ArrowRight aria-hidden="true" size={18} />}
                >
                  {t("Plan your Production launch")}
                </Button>
              </Card>
            </div>
          </section>
        )}

        {page === "faq" && (
          <section
            id="questions"
            className={styles.section}
            aria-labelledby="questions-title"
          >
            <div className={styles.questionsHeading}>
              <p className={styles.eyebrow}>{t("COMMON QUESTIONS")}</p>
              <h2 id="questions-title">{t("Before you start")}</h2>
              <p className={styles.sectionIntro}>
                {t(
                  "A few essentials for your first Sandbox, your integrations and your launch.",
                )}
              </p>
            </div>
            <div className={styles.questions}>
              <div
                className={styles.questionGroup}
                role="group"
                aria-labelledby="questions-start"
              >
                <div className={styles.questionGroupHeading}>
                  <span className={styles.iconTile}>
                    <Play size={20} aria-hidden="true" />
                  </span>
                  <h3 id="questions-start">{t("Getting started")}</h3>
                </div>
                <details>
                  <summary>{t("Can anyone create a Sandbox?")}</summary>
                  <p>
                    {t(
                      "Yes. Use a verified Google account from any email domain to create your Developer account and an isolated workspace. A company email or Servinexa invitation is not required.",
                    )}
                  </p>
                </details>
                <details>
                  <summary>
                    {t("What happens when I reach a Sandbox limit?")}
                  </summary>
                  <p>
                    {t(
                      "Limits, reset periods and automated controls depend on the configuration enabled for your workspace. Agree additional capacity with Servinexa. Sandbox does not become paid Production automatically.",
                    )}
                  </p>
                </details>
                <details>
                  <summary>
                    {t("Do people using my service need Developer accounts?")}
                  </summary>
                  <p>
                    {t(
                      "No. The Developer account is for the person building and managing the workspace. People using your service interact through its configured channel, not through Studio.",
                    )}
                  </p>
                </details>
                <details>
                  <summary>{t("Is AI required, and is it included?")}</summary>
                  <p>
                    {t(
                      "You can build workflows manually. Where configured, AI assistance produces proposals for your review, not automatic publication. AI credits start at zero and require a grant; they are separate from your workspace plan, Runtime usage and provider fees.",
                    )}
                  </p>
                </details>
              </div>
              <div
                className={styles.questionGroup}
                role="group"
                aria-labelledby="questions-integrations"
              >
                <div className={styles.questionGroupHeading}>
                  <span className={styles.iconTile}>
                    <Plug size={20} aria-hidden="true" />
                  </span>
                  <h3 id="questions-integrations">
                    {t("Integrations & data")}
                  </h3>
                </div>
                <details id="channel-availability">
                  <summary>
                    {t("Which channels and APIs can I connect?")}
                  </summary>
                  <p>
                    {t(
                      "Managed Production supports approved Web Chat releases. WhatsApp connections use Meta Cloud API, with setup and Production availability confirmed during onboarding. USSD requires Production qualification; other channels follow their listed availability. We confirm your supported channel and API connections before launch.",
                    )}
                  </p>
                </details>
                <details>
                  <summary>
                    {t("Can I test real provider APIs in Sandbox?")}
                  </summary>
                  <p>
                    {t(
                      "Real HTTPS tests require a separately enabled, qualified Sandbox configuration with isolated credentials and bounded usage. Otherwise, use the no-call Studio simulator. Inbound webhooks and outbound channel adapters require separate provider qualification; an API test is not a complete channel activation.",
                    )}
                  </p>
                </details>
                <details id="provider-accounts">
                  <summary>
                    {t("Do I need separate provider accounts or a shortcode?")}
                  </summary>
                  <p>
                    {t(
                      "Your business owns its provider accounts and authorizes the permissions needed for a supported connection. Arrange registration, access approval, numbers or shortcodes directly with your provider. Servinexa does not automatically create provider accounts, allocate shortcodes or include third-party charges. Provider consent does not activate Production or imply provider endorsement of Servinexa.",
                    )}
                  </p>
                </details>
                <details id="data-and-access">
                  <summary>
                    {t("Where will my data and credentials be handled?")}
                  </summary>
                  <p>
                    {t(
                      "Runtime placement determines where execution and conversation storage run. Credentials are separate from authored workflows. Confirm data location, access, retention and backup requirements with Servinexa before Production.",
                    )}
                  </p>
                </details>
                <details>
                  <summary>
                    {t(
                      "Does every business need a separate Servinexa privacy policy?",
                    )}
                  </summary>
                  <p>
                    {t(
                      "No. Servinexa uses one shared platform privacy framework. Each business remains responsible for its own customer-facing notice, purposes and required consent for its service. A provider connection does not replace those responsibilities.",
                    )}{" "}
                    <a href="/privacy">{t("Read the Privacy Policy")}</a>
                  </p>
                </details>
              </div>
              <div
                className={styles.questionGroup}
                role="group"
                aria-labelledby="questions-production"
              >
                <div className={styles.questionGroupHeading}>
                  <span className={styles.iconTile}>
                    <ShieldCheck size={20} aria-hidden="true" />
                  </span>
                  <h3 id="questions-production">{t("Going live & support")}</h3>
                </div>
                <details>
                  <summary>{t("Does publishing make my app live?")}</summary>
                  <p>
                    {t(
                      "Publishing saves a version for release. Going live also requires workspace verification, agreed commercial terms and a qualified channel connection. Servinexa activates that exact publication; each later version has its own release approval.",
                    )}
                  </p>
                </details>
                <details>
                  <summary>
                    {t("Do I verify each app and channel separately?")}
                  </summary>
                  <p>
                    {t(
                      "No. Business verification belongs to your workspace and is reused across apps and channels, subject to applicable requirements and updates. Provider onboarding and exact-publication release approval remain separate. Sandbox testing needs no business documents.",
                    )}
                  </p>
                </details>
                <details>
                  <summary>
                    {t("What moves from Sandbox to Production?")}
                  </summary>
                  <p>
                    {t(
                      "An explicit promotion copies the chosen published workflow into a separate Production draft. Test credentials, integrations, bindings, sessions and approvals are not copied. Configure Production separately and obtain operator activation before serving real traffic.",
                    )}
                  </p>
                </details>
                <details id="support-and-rollout">
                  <summary>
                    {t(
                      "How do I arrange Production, support or an on-premises rollout?",
                    )}
                  </summary>
                  <p>
                    {t(
                      "Start free in Sandbox or discuss your project with us. We agree the service scope, pricing, usage, support and launch requirements before activation. Managed cloud is available today; on-premises Runtime is a planned option, not an available installation.",
                    )}
                  </p>
                  <a href="/contact">{t("Discuss your project")}</a>
                </details>
              </div>
            </div>
          </section>
        )}

        {page === "credits" && (
          <section
            className={styles.section}
            aria-labelledby="icon-credits-title"
          >
            <h2 id="icon-credits-title">Font Awesome Free</h2>
            <p>
              {t(
                "Brand icons from Font Awesome Free are provided by Fonticons, Inc., licensed under Creative Commons Attribution 4.0 International (CC BY 4.0).",
              )}
            </p>
            <p>
              {t(
                "The SVG paths are unchanged; display size and color are adapted to the interface. Brand names and logos belong to their respective owners and do not imply endorsement.",
              )}
            </p>
            <p>
              <a href="https://fontawesome.com">{t("Font Awesome source")}</a>
              {" · "}
              <a href="https://creativecommons.org/licenses/by/4.0/">
                {t("CC BY 4.0 license")}
              </a>
            </p>
          </section>
        )}

        {page === "contact" && (
          <section className={styles.section} aria-labelledby="contact-title">
            <h2 id="contact-title">{t("Tell us about your project")}</h2>
            <div className={styles.billingGrid}>
              <Card className={styles.plan}>
                <h3>{t("Discuss your Production launch")}</h3>
                <p>
                  {t(
                    "Share your service goal, intended channels, systems to connect and expected usage, if known. We will discuss the scope and next steps with you.",
                  )}
                </p>
                <Button
                  as="a"
                  appearance="primary"
                  href={`mailto:sales@servinexa.com?subject=${encodeURIComponent(t("Planning a service with Servinexa"))}`}
                >
                  sales@servinexa.com
                </Button>
                <p>
                  {t(
                    "Please keep credentials, identity documents and private customer data out of your initial email.",
                  )}
                </p>
              </Card>
              <Card className={styles.plan}>
                <h3>{t("Explore before you decide")}</h3>
                <p>
                  {t(
                    "Start free with your Google account. Design your workflow and try the no-call simulator before discussing Production. No card or business documents are needed for Sandbox.",
                  )}
                </p>
                <Button as="a" href="/signup" appearance="secondary">
                  {t("Start free")}
                </Button>
                <a href="/pricing">{t("Understand pricing")}</a>
              </Card>
            </div>
          </section>
        )}

        {page !== "credits" && page !== "contact" && (
          <section className={styles.closing} aria-labelledby="start-title">
            <ServinexaMark size={240} className={styles.closingMark} />
            <div>
              <h2 id="start-title">{t("An idea is enough to get started.")}</h2>
              <p>
                {t("Create your Developer account and make your first flow.")}
              </p>
            </div>
            <Button
              as="a"
              href="/signup"
              appearance="primary"
              size="large"
              icon={<ArrowRight aria-hidden="true" />}
            >
              {t("Create your free Sandbox")}
            </Button>
            <Button as="a" href="/contact" appearance="secondary" size="large">
              {t("Discuss your project")}
            </Button>
          </section>
        )}
      </main>
      <PublicFooter />
      {showBackToTop && (
        <ActionButton
          type="button"
          className={styles.backToTop}
          iconOnly
          title={t("Back to top")}
          icon={<ArrowUp aria-hidden="true" size={22} />}
          onClick={() => {
            document
              .getElementById("main-content")
              ?.focus({ preventScroll: true });
            window.scrollTo({
              top: 0,
              behavior: window.matchMedia("(prefers-reduced-motion: reduce)")
                .matches
                ? "instant"
                : "smooth",
            });
          }}
        />
      )}
    </FluentProvider>
  );
}
