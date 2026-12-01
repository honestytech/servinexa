"use client";

import type { ReactNode } from "react";
import {
  ServinexaMark,
  ServinexaWordmark,
} from "../../web/components/brand-mark";
import LanguageSwitcher from "../../web/components/language-switcher";
import { useLocale } from "../../web/lib/i18n";

export default function OperatorHeader({
  children,
  context,
}: {
  children?: ReactNode;
  context?: string;
}) {
  const { t } = useLocale();
  return (
    <header className="operator-header">
      <div className="operator-identity">
        <div className="operator-brand">
          <ServinexaMark size={32} />
          <ServinexaWordmark />
        </div>
        <span className="operator-context">
          {context ?? t("Administration")}
        </span>
      </div>
      <nav
        className="operator-navigation"
        aria-label={t("Operator navigation")}
      >
        <LanguageSwitcher />
        {children}
      </nav>
    </header>
  );
}
