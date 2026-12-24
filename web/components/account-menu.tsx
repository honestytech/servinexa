"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { BookOpen, ChevronDown, LogOut } from "lucide-react";
import { useLocale } from "../lib/i18n";
import LanguageSwitcher from "./language-switcher";
import { StatusBadge } from "./ui";

function initials(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = (words.length > 1 ? [words[0], words[1]] : words)
    .map((word) => word[0])
    .join("");
  return (letters || "?").toUpperCase();
}

/**
 * Top bar account menu (design A): one avatar button that opens a panel with
 * the workspace, role, API connection, interface language and account
 * actions. The panel stays mounted while closed so dialogs it opens keep
 * their state.
 */
// A modal opened from the panel (email sign-in) returns focus to its opener
// inside the panel, so the panel stays while any modal is open, backdrop
// clicks included. Non-modal canvas editors do not hold it open.
function modalOpen() {
  return !!document.querySelector(
    '[role="dialog"][aria-modal="true"], [role="alertdialog"]',
  );
}

export function AccountMenu({
  workspace,
  role,
  signOutDisabled = false,
  onSignOut,
  children,
}: {
  workspace: string;
  role: string;
  signOutDisabled?: boolean;
  onSignOut: () => void;
  children?: ReactNode;
}) {
  const { t } = useLocale();
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node) || root.current?.contains(target)) return;
      if (modalOpen()) return;
      setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || modalOpen()) return;
      setOpen(false);
      toggle.current?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  return (
    <div
      className="account-menu"
      ref={root}
      onBlur={(event) => {
        // Tabbing out of the menu closes it so it never covers the control
        // that now has focus.
        const next = event.relatedTarget;
        if (
          open &&
          next instanceof Node &&
          !root.current?.contains(next) &&
          !modalOpen()
        )
          setOpen(false);
      }}
    >
      <button
        ref={toggle}
        type="button"
        className="account-menu-toggle"
        aria-label={`${t("Account: workspace, language, sign out")} – ${initials(workspace)}`}
        aria-expanded={open}
        aria-controls={panelId}
        title={workspace}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="account-avatar" aria-hidden="true">
          {initials(workspace)}
        </span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      <div
        id={panelId}
        className="account-menu-panel"
        role="group"
        aria-label={t("Account")}
        hidden={!open}
      >
        <div className="account-menu-identity">
          <span
            className="account-avatar account-avatar--large"
            aria-hidden="true"
          >
            {initials(workspace)}
          </span>
          <span className="account-menu-names">
            <strong title={workspace}>{workspace}</strong>
            <span className="workspace-session">
              <span className="role-badge">{role}</span>
              <StatusBadge
                className="api-badge"
                status="connected"
                title={t("API authenticated")}
              >
                {t("Connected")}
              </StatusBadge>
            </span>
          </span>
        </div>
        <div className="account-menu-separator" aria-hidden="true" />
        <div className="account-menu-row workspace-language">
          <span className="workspace-field-label">{t("Language")}</span>
          <LanguageSwitcher />
        </div>
        {children && <div className="account-menu-row">{children}</div>}
        <a
          className="account-menu-item"
          href="/docs/menu-studio"
          target="_blank"
          rel="noopener noreferrer"
          aria-label={t("Open Studio guide in a new tab")}
        >
          <BookOpen size={16} aria-hidden="true" />
          <span>{t("Studio guide")}</span>
        </a>
        <div className="account-menu-separator" aria-hidden="true" />
        <button
          type="button"
          className="account-menu-item account-menu-item--danger"
          disabled={signOutDisabled}
          onClick={onSignOut}
        >
          <LogOut size={16} aria-hidden="true" />
          <span>{t("Sign out")}</span>
        </button>
      </div>
    </div>
  );
}
