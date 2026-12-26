"use client";

import type { ReactNode } from "react";
import { ChevronDown, SlidersHorizontal, X } from "lucide-react";
import { useLocale } from "../lib/i18n";
import { Button, Modal } from "./ui";

export function StudioInspector({
  modern,
  open,
  onClose,
  children,
}: {
  modern: boolean;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useLocale();
  if (!modern)
    return (
      <div
        id="studio-inspector"
        className="studio-inspector-slot"
        hidden={!open}
      >
        {children}
      </div>
    );
  if (!open) return null;
  return (
    <Modal
      busy={false}
      dismissOnOutside
      frame={false}
      className="flow-settings-drawer studio-properties"
      aria-label={t("Flow settings")}
      onClose={onClose}
    >
      <div className="flow-settings-heading">
        <div className="flow-settings-title">
          <span className="flow-settings-title-icon" aria-hidden="true">
            <SlidersHorizontal size={22} />
          </span>
          <div>
            <h2>{t("Flow settings")}</h2>
            <p>{t("One place for your flow-wide defaults.")}</p>
          </div>
        </div>
        <Button type="button" iconOnly icon={<X />} onClick={onClose}>
          {t("Close flow settings")}
        </Button>
      </div>
      {children}
      <div className="flow-settings-footer">
        <span className="flow-settings-draft-dot" aria-hidden="true" />
        {t("Edits stay local until you save a draft.")}
      </div>
    </Modal>
  );
}

export function StudioDrafts({
  compact,
  children,
}: {
  compact: boolean;
  children: ReactNode;
}) {
  const { t } = useLocale();
  const controls = (
    <section className="draft-bar" aria-label={t("Draft management")}>
      {children}
    </section>
  );
  if (!compact) return controls;
  return (
    <details
      className="studio-draft-menu"
      onKeyDown={(event) => {
        if (
          event.key === "Escape" &&
          event.currentTarget.contains(event.target as Node)
        ) {
          event.preventDefault();
          event.currentTarget.open = false;
          event.currentTarget.querySelector("summary")?.focus();
        }
      }}
    >
      <summary aria-label={t("Draft menu")} title={t("Saved drafts")}>
        <span aria-hidden="true">{t("Draft")}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </summary>
      {controls}
    </details>
  );
}
