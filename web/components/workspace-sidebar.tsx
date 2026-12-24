"use client";

import {
  Activity,
  Cable,
  History,
  Layers,
  LayoutDashboard,
  Network,
  PackageCheck,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Sparkles,
  X,
} from "lucide-react";
import { useLocale } from "../lib/i18n";
import type { useWorkspaceNavigation } from "../lib/use-workspace-navigation";
import { ServinexaMark, ServinexaWordmark } from "./brand-mark";
import { Button } from "./ui";

export const workspacePageLabels = {
  billing: "Billing & usage",
  overview: "Overview",
  studio: "Menu Studio",
  ai: "AI Assistant",
  history: "Versions / Audit",
  integrations: "Connections",
  delivery: "Delivery / Outbox",
  settings: "App settings",
};

export type WorkspacePage = keyof typeof workspacePageLabels;

export const workspaceNavigation = [
  { id: "overview" as const, icon: LayoutDashboard, group: "Build" },
  { id: "studio" as const, icon: Network, group: "Build" },
  { id: "ai" as const, icon: Sparkles, group: "Build" },
  { id: "integrations" as const, icon: Cable, group: "Build" },
  { id: "delivery" as const, icon: PackageCheck, group: "Operate" },
  { id: "history" as const, icon: History, group: "Operate" },
  { id: "billing" as const, icon: Activity, group: "Operate" },
  { id: "settings" as const, icon: Settings, group: "Operate" },
];

export default function WorkspaceSidebar({
  navigation,
  canonical,
  page,
  busy,
  onNavigate,
  onBackToApps,
}: {
  navigation: ReturnType<typeof useWorkspaceNavigation>;
  canonical: boolean;
  page: WorkspacePage;
  busy: boolean;
  onNavigate: (page: WorkspacePage) => void;
  onBackToApps: () => void;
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
          title={`${toggleLabel} (Ctrl+B / ⌘B)`}
          aria-keyshortcuts="Control+B Meta+B"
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
            <small>{ui("Workflow orchestration")}</small>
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
        <nav id="workspace-navigation-links" aria-label={ui("Main navigation")}>
          {workspaceNavigation
            .filter((item) => canonical || item.id !== "billing")
            .map((item, index, items) => [
              items[index - 1]?.group !== item.group && (
                <p
                  key={`group-${item.group}`}
                  className="nav-label"
                  lang={language}
                  aria-hidden={sidebarCollapsed && !isMobile ? true : undefined}
                >
                  {ui(item.group)}
                </p>
              ),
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
              </Button>,
            ])}
        </nav>
      </div>
    </>
  );
}
