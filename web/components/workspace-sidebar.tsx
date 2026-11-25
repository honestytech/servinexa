"use client";

import {
  Activity,
  ArrowRight,
  BookOpen,
  Cable,
  History,
  Layers,
  LayoutDashboard,
  LogOut,
  Network,
  PackageCheck,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Sparkles,
  X,
} from "lucide-react";
import type { ApplicationEnvironment } from "@servinexa/contracts";
import { useLocale } from "../lib/i18n";
import type { Application, Identity } from "../lib/menu";
import type { useWorkspaceNavigation } from "../lib/use-workspace-navigation";
import { ServinexaMark, ServinexaWordmark } from "./brand-mark";
import { Button } from "./ui";

export const workspacePageLabels = {
  billing: "Billing & usage",
  overview: "Overview",
  studio: "Menu Studio",
  ai: "AI Assistant",
  history: "Versions / Audit",
  integrations: "Applications & Actions",
  delivery: "Delivery / Outbox",
  settings: "App settings",
};

export type WorkspacePage = keyof typeof workspacePageLabels;

const nav = [
  { id: "overview" as const, icon: LayoutDashboard },
  { id: "studio" as const, icon: Network },
  { id: "ai" as const, icon: Sparkles },
  { id: "integrations" as const, icon: Cable },
  { id: "delivery" as const, icon: PackageCheck },
  { id: "history" as const, icon: History },
  { id: "billing" as const, icon: Activity },
  { id: "settings" as const, icon: Settings },
];

export default function WorkspaceSidebar({
  navigation,
  application,
  identity,
  canonical,
  production,
  environment,
  page,
  busy,
  onNavigate,
  onBackToApps,
  onSignOut,
}: {
  navigation: ReturnType<typeof useWorkspaceNavigation>;
  application: Pick<Application, "name" | "short_code">;
  identity: Pick<Identity, "role" | "customer">;
  canonical: boolean;
  production: boolean;
  environment: ApplicationEnvironment;
  page: WorkspacePage;
  busy: boolean;
  onNavigate: (page: WorkspacePage) => void;
  onBackToApps: () => void;
  onSignOut: () => void;
}) {
  const { t: ui, language } = useLocale();
  const {
    mobileOpen,
    setMobileOpen,
    sidebarCollapsed,
    setSidebarCollapsed,
    isMobile,
    sidebar,
  } = navigation;
  const toggleLabel = ui(
    sidebarCollapsed ? "Expand navigation" : "Collapse navigation",
  );
  return (
    <>
      {isMobile && mobileOpen && (
        <div
          className="sidebar-backdrop"
          aria-hidden="true"
          onClick={() => setMobileOpen(false)}
        />
      )}
      <div
        ref={sidebar}
        id="workspace-navigation"
        inert={isMobile && !mobileOpen}
        aria-hidden={isMobile && !mobileOpen ? true : undefined}
        role={isMobile && mobileOpen ? "dialog" : "complementary"}
        aria-modal={isMobile && mobileOpen ? true : undefined}
        aria-label={ui("Workspace navigation")}
        className={`sidebar ${mobileOpen ? "mobile-open" : ""}`}
      >
        <Button
          className="icon-button mobile-close"
          aria-label={ui("Close navigation")}
          onClick={() => setMobileOpen(false)}
        >
          <X size={20} />
        </Button>
        <Button
          lang={language}
          className="icon-button sidebar-toggle"
          aria-label={toggleLabel}
          title={toggleLabel}
          aria-expanded={!sidebarCollapsed}
          aria-controls="workspace-navigation-links"
          onClick={() => setSidebarCollapsed((value) => !value)}
        >
          {sidebarCollapsed ? (
            <PanelLeftOpen size={20} />
          ) : (
            <PanelLeftClose size={20} />
          )}
        </Button>
        <div className="brand">
          <span className="brand-icon">
            <ServinexaMark size={32} />
          </span>
          <span>
            <ServinexaWordmark />
            <small>{ui("USSD EXPERIENCE PLATFORM")}</small>
          </span>
        </div>
        <Button
          iconOnly={sidebarCollapsed && !isMobile}
          className="back-to-apps"
          aria-label={ui("Back to My apps")}
          title={ui("Back to My apps")}
          disabled={busy}
          onClick={onBackToApps}
        >
          <Layers size={15} />
          <span>{ui("Back to My apps")}</span>
        </Button>
        <div
          className="workspace-switch"
          title={`${application.name} · ${application.short_code}`}
        >
          <span className="workspace-avatar" aria-hidden="true">
            {application.name.slice(0, 1).toUpperCase() || "•"}
          </span>
          <div>
            <strong>
              <span>{application.name}</span>
              <code
                title={
                  production
                    ? ui("Supported production channel")
                    : canonical
                      ? ui("Local USSD code")
                      : ui("Assigned shortcode {0}", {
                          0: application.short_code,
                        })
                }
              >
                {canonical && environment === "sandbox"
                  ? ui("Sandbox workspace")
                  : production
                    ? ui("Approved channels only")
                    : application.short_code ||
                      (canonical ? ui("Not bound") : "")}
              </code>
            </strong>
          </div>
        </div>
        <p className="nav-label" lang={language}>
          {ui("WORKSPACE")}
        </p>
        <nav id="workspace-navigation-links" aria-label={ui("Main navigation")}>
          {nav
            .filter((item) => canonical || item.id !== "billing")
            .map((item) => (
              <Button
                iconOnly={sidebarCollapsed && !isMobile}
                lang={language}
                key={item.id}
                aria-label={
                  sidebarCollapsed && !isMobile
                    ? ui(workspacePageLabels[item.id])
                    : undefined
                }
                title={ui(workspacePageLabels[item.id])}
                className={`nav-item ${page === item.id ? "active" : ""}`}
                aria-current={page === item.id ? "page" : undefined}
                onClick={() => onNavigate(item.id)}
              >
                <item.icon size={19} />
                <span>{ui(workspacePageLabels[item.id])}</span>
                {item.id === "ai" && (
                  <span className="nav-new" aria-hidden="true">
                    {ui("AI")}
                  </span>
                )}
              </Button>
            ))}
        </nav>
        <a
          className="nav-item"
          href="/docs/menu-studio"
          target="_blank"
          rel="noopener noreferrer"
          aria-label={ui("Open Studio guide in a new tab")}
          title={ui("Open Studio guide in a new tab")}
        >
          <BookOpen size={19} aria-hidden="true" />
          <span>{ui("Studio guide")}</span>
        </a>
        <div className="sidebar-tip">
          <Sparkles size={21} />
          <strong>{ui("Human intent. AI precision.")}</strong>
          <p>
            {ui("Propose with AI. Review the diff. You decide what ships.")}
          </p>
          <Button onClick={() => onNavigate("ai")}>
            {ui("Open assistant ")}
            <ArrowRight size={14} />
          </Button>
        </div>
        <div className="sidebar-bottom">
          <div className="role-avatar" aria-hidden="true">
            {identity.role === "admin"
              ? "D"
              : identity.role.slice(0, 1).toUpperCase()}
          </div>
          <div>
            <strong title={identity.customer.name}>
              {identity.customer.name}
            </strong>
          </div>
          <Button
            lang={language}
            className="icon-button"
            aria-label={ui("Sign out")}
            title={ui("Sign out")}
            disabled={busy}
            onClick={onSignOut}
          >
            <LogOut size={17} />
          </Button>
        </div>
      </div>
    </>
  );
}
