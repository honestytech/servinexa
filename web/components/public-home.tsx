"use client";

import { Button, Card, FluentProvider } from "@fluentui/react-components";
import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Check,
  Cloud,
  FileText,
  Gauge,
  GitBranch,
  Layers,
  Menu,
  Moon,
  MessageCircle,
  MessagesSquare,
  Pause,
  Play,
  Plug,
  ShieldCheck,
  Server,
  Search,
  Smartphone,
  Sun,
  X,
} from "lucide-react";
import { useLocale } from "../lib/i18n";
import { publicDarkTheme, publicLightTheme } from "../lib/public-theme";
import { ServinexaMark } from "./brand-mark";
import LanguageSwitcher from "./language-switcher";
import PublicFooter from "./public-footer";
import PublicUssdDemo from "./public-ussd-demo";
import { Button as ActionButton } from "./ui";
import styles from "./public-home.module.css";

const themePreference = "servinexa-public-theme";
const navigationSections = [
  "use-cases",
  "platform",
  "channels",
  "journey",
  "deployment",
  "billing",
  "questions",
];

export default function PublicHome() {
  const { language, t } = useLocale();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const header = useRef<HTMLElement>(null);
  const [activeSection, setActiveSection] = useState<string | null>(null);
  const [showBackToTop, setShowBackToTop] = useState(false);
  const workflowPreview = useRef<HTMLElement>(null);
  const [workflowStarted, setWorkflowStarted] = useState(false);
  const [workflowVisible, setWorkflowVisible] = useState(false);
  const [workflowPaused, setWorkflowPaused] = useState(false);
  const [dark, setDark] = useState(false);
  const explicitTheme = useRef(false);
  useEffect(() => {
    let frame: number | undefined;
    const update = () => {
      frame = undefined;
      const firstSection = document.getElementById(navigationSections[0]!);
      const anchorMargin = firstSection
        ? parseFloat(getComputedStyle(firstSection).scrollMarginTop) || 0
        : 0;
      const marker =
        Math.max(
          header.current?.getBoundingClientRect().height ?? 0,
          anchorMargin,
        ) + 2;
      let current: string | null = null;
      for (const id of navigationSections) {
        const section = document.getElementById(id);
        if (section && section.getBoundingClientRect().top <= marker)
          current = id;
      }
      setActiveSection(current);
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
  }, [language]);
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
  }, []);
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(themePreference);
      if (saved === "dark" || saved === "light") {
        explicitTheme.current = true;
        setDark(saved === "dark");
      }
    } catch {}
    const system = window.matchMedia("(prefers-color-scheme: dark)");
    const changed = () => {
      if (!explicitTheme.current) setDark(system.matches);
    };
    changed();
    system.addEventListener("change", changed);
    return () => system.removeEventListener("change", changed);
  }, []);
  function changeTheme() {
    explicitTheme.current = true;
    const next = !dark;
    setDark(next);
    try {
      window.localStorage.setItem(themePreference, next ? "dark" : "light");
    } catch {}
  }
  return (
    <FluentProvider
      theme={dark ? publicDarkTheme : publicLightTheme}
      className={`${styles.page} ${dark ? styles.dark : styles.light}`}
      data-servinexa-public-home=""
    >
      <header
        ref={header}
        className={styles.header}
        onKeyDown={(event) => {
          if (event.key === "Escape" && menuOpen) {
            setMenuOpen(false);
            menuButton.current?.focus();
          }
        }}
      >
        <div className={styles.headerInner}>
          <a className="brand" href="/" aria-label={t("Servinexa homepage")}>
            <span className="brand-icon">
              <ServinexaMark size={22} />
            </span>
            servinexa
          </a>
          <div
            id="public-navigation"
            className={`${styles.menuPanel} ${menuOpen ? styles.navigationOpen : ""}`}
            onClick={(event) => {
              if ((event.target as HTMLElement).closest("a"))
                setMenuOpen(false);
            }}
          >
            <nav
              className={styles.navigation}
              aria-label={t("Platform navigation")}
            >
              <a
                href="#use-cases"
                aria-current={
                  activeSection === "use-cases" ? "location" : undefined
                }
              >
                {t("Use cases")}
              </a>
              <a
                href="#platform"
                aria-current={
                  activeSection === "platform" ? "location" : undefined
                }
              >
                {t("Platform")}
              </a>
              <a
                href="#channels"
                aria-current={
                  activeSection === "channels" ? "location" : undefined
                }
              >
                {t("Channels")}
              </a>
              <a
                href="#journey"
                aria-current={
                  activeSection === "journey" ? "location" : undefined
                }
              >
                {t("How it works")}
              </a>
              <a
                href="#deployment"
                aria-current={
                  activeSection === "deployment" ? "location" : undefined
                }
              >
                {t("Deployment")}
              </a>
              <a
                href="#billing"
                aria-current={
                  activeSection === "billing" ? "location" : undefined
                }
              >
                {t("Billing")}
              </a>
              <a
                href="#questions"
                aria-current={
                  activeSection === "questions" ? "location" : undefined
                }
              >
                {t("FAQs")}
              </a>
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
                menuOpen ? (
                  <X aria-hidden="true" />
                ) : (
                  <Menu aria-hidden="true" />
                )
              }
              onClick={() => setMenuOpen(!menuOpen)}
            />
          </div>
        </div>
      </header>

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
        <section className={styles.hero} aria-labelledby="home-title">
          <div className={styles.heroCopy}>
            <p className={`${styles.eyebrow} ${styles.heroEyebrow}`}>
              {t("Your ideas. Connected.")}
            </p>
            <h1 id="home-title">
              {t("Turn everyday requests")}{" "}
              <span>{t("into connected services.")}</span>
            </h1>
            <p className={styles.lead}>
              {t(
                "Design workflows visually. Test in Sandbox. Launch approved services with Servinexa.",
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
                {t("Start building")}
              </Button>
              <Button
                as="a"
                href="#use-cases"
                appearance="secondary"
                size="large"
              >
                {t("See what you can build")}
              </Button>
            </div>
            <p className={styles.note}>
              <Check size={17} aria-hidden="true" />
              {t("Free to start. No payment details required.")}
            </p>
            <a className={styles.productionLink} href="#production-planning">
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
              <span className={styles.sandbox}>{t("Sandbox")}</span>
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
            <figcaption>
              <span className={styles.previewCaption}>
                <span className={styles.previewDot} />
                {t("Illustrative workflow · Test safely before going live")}
              </span>
              <div className={styles.previewActions}>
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
                <PublicUssdDemo />
              </div>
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
                icon: MessagesSquare,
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
                icon: FileText,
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
                icon: Layers,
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
                icon: Search,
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
                icon: Layers,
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
                icon: FileText,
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
              "Templates do not send job alerts, take payments, create tickets, book appointments or fetch orders. Connect and test your own APIs separately. Channels and integrations depend on qualified connections.",
            )}{" "}
            <a href="#channel-availability">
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
                {t("Arrange menus, questions and branches on a visual canvas.")}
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
          <div className={styles.grid}>
            {[
              {
                icon: MessagesSquare,
                name: "Web Chat",
                status: "Available for approved releases",
                provider: "Servinexa-managed Runtime",
                description:
                  "Run approved web-chat workflows on our managed cloud, with Production setup and activation agreed with Servinexa.",
              },
              {
                icon: Smartphone,
                name: "USSD",
                status: "Production qualification pending",
                provider: "Mobile operator or USSD gateway",
                description:
                  "The planned connection requires provider access, a shortcode and a qualified USSD adapter. It is not yet available in managed Production.",
              },
              {
                icon: MessageCircle,
                name: "WhatsApp",
                status: "Production qualification pending",
                provider: "Meta or a WhatsApp Business provider",
                description:
                  "The planned connection requires a business account, an approved sender and a qualified messaging adapter. It is not yet available in managed Production.",
              },
            ].map(({ icon: Icon, name, status, provider, description }) => (
              <article
                key={name}
                className={styles.channelCard}
                aria-label={t(name)}
              >
                <span className={styles.iconTile}>
                  <Icon size={22} aria-hidden="true" />
                </span>
                <h3>{t(name)}</h3>
                <p className={styles.channelStatus}>{t(status)}</p>
                <p>{t(description)}</p>
                <dl>
                  <dt>{t("Provider route")}</dt>
                  <dd>{t(provider)}</dd>
                </dl>
              </article>
            ))}
          </div>
          <div className={styles.channelPlanning}>
            <p>
              {t(
                "Provider accounts, approvals, numbers, shortcodes and third-party fees are separate unless your agreement says otherwise. Signup does not activate a telecom or messaging provider.",
              )}
            </p>
            <Button
              as="a"
              href="#support-and-rollout"
              appearance="secondary"
              icon={<ArrowRight size={18} aria-hidden="true" />}
            >
              {t("Plan a provider connection")}
            </Button>
          </div>
        </section>

        <section
          id="why-servinexa"
          className={styles.assurance}
          aria-labelledby="assurance-title"
        >
          <div className={styles.assuranceIntro}>
            <p className={styles.eyebrow}>{t("BUILT FOR CONTROL")}</p>
            <h2 id="assurance-title">{t("Move forward. Stay in control.")}</h2>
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
                <h3>{t("Create your Developer account")}</h3>
                <p>
                  {t(
                    "Sign up with Google to get your own workspace. No invitation or team setup is needed.",
                  )}
                </p>
              </div>
            </li>
            <li>
              <span className={styles.stepNumber}>2</span>
              <div>
                <h3>{t("Build and test in Sandbox")}</h3>
                <p>
                  {t(
                    "Create your first flow, save a version and explore the conversation in the no-call simulator.",
                  )}
                </p>
              </div>
            </li>
            <li>
              <span className={styles.stepNumber}>3</span>
              <div>
                <h3>{t("Go live with Servinexa")}</h3>
                <p>
                  {t(
                    "Confirm your plan and supported connections with Servinexa, then request Production activation.",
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
                "Design once in Servinexa Studio. Run on our managed cloud today, with an on-premises Runtime planned for organizations that need local execution and operational control.",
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
                  <Server aria-hidden="true" />
                </span>
                <span className={styles.deploymentStatus}>
                  {t("Planned enterprise option")}
                </span>
              </div>
              <h3>{t("On-premises Runtime")}</h3>
              <p className={styles.deploymentPitch}>
                {t("Keep execution close to your business.")}
              </p>
              <p>
                {t(
                  "Planned for organizations that need provider connections, credentials and conversation data within their own infrastructure, with workflow design and release management in Servinexa Studio.",
                )}
              </p>
              <ul className={styles.deploymentBenefits}>
                <li>
                  <Check size={18} aria-hidden="true" />
                  {t("Local provider connections")}
                </li>
                <li>
                  <Check size={18} aria-hidden="true" />
                  {t("Execution and credentials on your infrastructure")}
                </li>
                <li>
                  <Check size={18} aria-hidden="true" />
                  {t("Centralized design and release management")}
                </li>
              </ul>
              <p className={styles.deploymentReadiness}>
                {t(
                  "Not yet available. Enterprise delivery, installation, security, upgrades and support require a separately qualified rollout.",
                )}
              </p>
              <div className={styles.deploymentAction}>
                <Button
                  as="a"
                  href="#support-and-rollout"
                  appearance="secondary"
                  icon={<ArrowRight aria-hidden="true" size={18} />}
                >
                  {t("Plan your deployment")}
                </Button>
              </div>
            </Card>
          </div>
          <p className={styles.deploymentNote}>
            {t(
              "Production activation and commercial terms are agreed with Servinexa. Channel-provider contracts and fees are separate unless your agreement states otherwise. Runtime placement never bypasses operator activation.",
            )}
          </p>
        </section>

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
              <p className={styles.planTitle}>{t("Free to build and test")}</p>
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
                {t("A plan for your workspace")}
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
                    "AI credits and channel-provider fees are separate from Runtime usage. Your agreed terms explain the charges.",
                  )}
                </dd>
              </dl>
              <Button
                as="a"
                href="#support-and-rollout"
                appearance="secondary"
                icon={<ArrowRight aria-hidden="true" size={18} />}
              >
                {t("Plan your Production launch")}
              </Button>
            </Card>
          </div>
        </section>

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
                    "You can build workflows manually. Where configured, AI assistance produces proposals for your review, not automatic publication. AI credits are separate from your workspace plan and provider fees.",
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
                <h3 id="questions-integrations">{t("Integrations & data")}</h3>
              </div>
              <details id="channel-availability">
                <summary>{t("Which channels and APIs can I connect?")}</summary>
                <p>
                  {t(
                    "The platform has USSD, Web Chat and WhatsApp channel models and HTTPS API integration contracts. Actual availability depends on the qualified adapter and configured provider. Managed Production currently supports approved Web Chat releases; creating a Sandbox does not activate a telecom or messaging provider.",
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
                    "Arrange provider registration, access approval, numbers or shortcodes directly with your channel provider. Servinexa does not automatically create provider accounts, allocate shortcodes or include third-party charges.",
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
                    "No. Publishing saves an immutable version. Production requires agreed commercial terms, supported channel configuration and explicit Servinexa operator activation.",
                  )}
                </p>
              </details>
              <details>
                <summary>{t("What moves from Sandbox to Production?")}</summary>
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
                    "Start with a Developer account and Sandbox. Agree the service scope, pricing, support and deployment requirements directly with Servinexa before activation. On-premises delivery requires separate qualification; signing up does not create an installation or service-level commitment.",
                  )}
                </p>
              </details>
            </div>
          </div>
        </section>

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
        </section>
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
