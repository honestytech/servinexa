"use client";

import type { WorkspaceApproval } from "@servinexa/contracts";
import { useLocale } from "../lib/i18n";

export default function WorkspaceApprovalStatus({
  approval,
  current,
}: {
  approval?: WorkspaceApproval | null;
  current: boolean;
}) {
  const { t, date } = useLocale();
  const approved =
    current &&
    approval?.state === "approved" &&
    approval.expires_at > Date.now() / 1000;
  return (
    <>
      <h2>{t("Production access")}</h2>
      <p>
        {t(
          approved
            ? "Workspace approved"
            : approval?.state === "revoked"
              ? "Workspace approval revoked"
              : approval && approval.expires_at <= Date.now() / 1000
                ? "Workspace approval expired"
                : "Workspace approval required",
        )}
      </p>
      {approval && (
        <dl>
          <dt>{t("Approval expiry")}</dt>
          <dd>{date(approval.expires_at)}</dd>
        </dl>
      )}
      <p>
        {t(
          approved
            ? "Only a Servinexa operator can make an app live in Production."
            : "Build and test in Sandbox. Contact Servinexa when you are ready to go live.",
        )}
      </p>
    </>
  );
}
