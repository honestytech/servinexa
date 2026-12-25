"use client";

import type { ControlClient } from "@servinexa/api-client";
import type { StudioRole } from "@servinexa/contracts";
import { useLocale } from "../lib/i18n";
import BillingUsageView from "./billing-usage";
import SandboxUsageView from "./sandbox-usage";
import CommercialReview from "./commercial-review";
import styles from "./commercial.module.css";

export default function WorkspaceCommercial({
  client,
  tenant,
  role,
  actorTenant,
  disclosure = false,
}: {
  client: ControlClient;
  tenant: string;
  role?: StudioRole;
  actorTenant?: string;
  disclosure?: boolean;
}) {
  const { t } = useLocale();
  const content = (
    <div className="history-stack billing-stack">
      <CommercialReview
        key={"offers-" + tenant}
        api={client}
        tenant={tenant}
        role={role}
        actorTenant={actorTenant}
      />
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
