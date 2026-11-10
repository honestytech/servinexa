"use client";

import type { ReactNode } from "react";
import { FolderOpen, X } from "lucide-react";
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
      className="flow-settings-drawer"
      aria-label={t("Flow settings")}
      onClose={onClose}
    >
      <div className="flow-settings-heading">
        <h2>{t("Flow settings")}</h2>
        <Button type="button" iconOnly icon={<X />} onClick={onClose}>
          {t("Close flow settings")}
        </Button>
      </div>
      {children}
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
        if (event.key === "Escape") {
          event.preventDefault();
          event.currentTarget.open = false;
          event.currentTarget.querySelector("summary")?.focus();
        }
      }}
    >
      <summary aria-label={t("Saved drafts")} title={t("Saved drafts")}>
        <FolderOpen size={20} aria-hidden="true" />
      </summary>
      {controls}
    </details>
  );
}
