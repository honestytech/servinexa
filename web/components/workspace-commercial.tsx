"use client";

import type { ControlClient } from "@servinexa/api-client";
import { useLocale } from "../lib/i18n";
import BillingUsageView from "./billing-usage";
import SandboxUsageView from "./sandbox-usage";
import styles from "./commercial.module.css";

export default function WorkspaceCommercial({
  client,
  tenant,
  disclosure = false,
}: {
  client: ControlClient;
  tenant: string;
  disclosure?: boolean;
}) {
  const { t } = useLocale();
  const content = (
    <div className="history-stack">
      <BillingUsageView key={tenant} api={client} tenant={tenant} />
      <SandboxUsageView client={client} />
    </div>
  );
  return disclosure ? (
    <details className={styles.disclosure}>
      <summary>{t("Billing & usage")}</summary>
      {content}
    </details>
  ) : (
    content
  );
}
