"use client";

import { useEffect, useState } from "react";
import type { ProductionStatus } from "@servinexa/contracts";
import type { DocumentApi } from "../../web/lib/api";
import { useLocale } from "../../web/lib/i18n";
import { Button, Card, Input, Label, Textarea } from "../../web/components/ui";
import WorkspaceApprovalStatus from "../../web/components/workspace-approval-status";

export default function WorkspaceApproval({
  api,
  tenant,
  busy,
  run,
  refresh,
}: {
  api: DocumentApi;
  tenant: string;
  busy: boolean;
  run: (operation: () => Promise<void>) => Promise<void>;
  refresh: () => Promise<void>;
}) {
  const { t, date } = useLocale();
  const [status, setStatus] = useState<ProductionStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [reference, setReference] = useState("");
  const [reason, setReason] = useState("");
  const [expires, setExpires] = useState("");
  useEffect(() => {
    let active = true;
    setStatus(null);
    setFailed(false);
    setReference("");
    setReason("");
    setExpires("");
    void api
      .request<ProductionStatus>(`/customers/${tenant}/production`)
      .then((value) => {
        if (active) setStatus(value);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [api, tenant]);
  const change = (state: "approved" | "revoked") =>
    void run(async () => {
      if (
        !status ||
        !window.confirm(
          t(
            state === "approved"
              ? "Record external workspace approval? This does not activate billing or release any publication."
              : "Revoke workspace approval? Production work will be blocked.",
          ),
        )
      )
        return;
      const next = await api.request<ProductionStatus>(
        `/customers/${tenant}/workspace-approval`,
        {
          revision: status.workspace_approval?.revision ?? 0,
          state,
          reason,
          ...(state === "approved"
            ? { reference, expires_at: new Date(expires).getTime() / 1000 }
            : {}),
        },
      );
      setStatus(next);
      setReason("");
      setReference("");
      setExpires("");
      await refresh();
    });
  return (
    <Card
      as="section"
      id="operator-production"
      className="card"
      aria-label={t("Workspace Production approval")}
    >
      {failed ? (
        <p role="alert">{t("Production status unavailable.")}</p>
      ) : !status ? (
        <p>{t("Loading...")}</p>
      ) : (
        <>
          <WorkspaceApprovalStatus
            approval={status.workspace_approval}
            current={status.workspace_approval_current === true}
          />
          {status.workspace_approval && (
            <dl>
              <dt>{t("External verification reference")}</dt>
              <dd>{status.workspace_approval.reference}</dd>
              <dt>{t("Approved by")}</dt>
              <dd>{status.workspace_approval.approved_by}</dd>
              <dt>{t("Approved at")}</dt>
              <dd>{date(status.workspace_approval.approved_at)}</dd>
            </dl>
          )}
          <Button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() =>
              void run(async () =>
                setStatus(
                  await api.request<ProductionStatus>(
                    `/customers/${tenant}/production`,
                  ),
                ),
              )
            }
          >
            {t("Refresh approval")}
          </Button>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              change("approved");
            }}
          >
            <fieldset
              disabled={
                busy ||
                !status.configured ||
                status.approval_mode !== "external"
              }
            >
              <Label>
                {t("External verification reference")}
                <Input
                  required
                  maxLength={200}
                  value={reference}
                  pattern={"[A-Za-z0-9][A-Za-z0-9_.:\\/\\-]{0,199}"}
                  onChange={(event) => setReference(event.target.value)}
                />
              </Label>
              <p>
                {t(
                  "Use a non-secret case or decision ID. References are not fetched or automatically verified.",
                )}
              </p>
              <Label>
                {t("Approval expiry")}
                <Input
                  type="datetime-local"
                  required
                  value={expires}
                  onChange={(event) => setExpires(event.target.value)}
                />
              </Label>
              <Label>
                {t("Decision reason")}
                <Textarea
                  required
                  maxLength={2000}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              </Label>
              <Button type="submit">{t("Approve workspace")}</Button>
              <Button
                type="button"
                className="secondary"
                disabled={
                  !reason.trim() ||
                  !status.workspace_approval ||
                  status.workspace_approval.state === "revoked"
                }
                onClick={() => change("revoked")}
              >
                {t("Revoke workspace approval")}
              </Button>
            </fieldset>
          </form>
          <details>
            <summary>{t("Workspace approval audit")}</summary>
            {(status.workspace_approval_events ?? []).map((event) => (
              <p key={event.id}>
                {date(event.created_at)} · {event.actor} ·{" "}
                {t(event.approval.state)} · {event.approval.reference} ·{" "}
                {event.reason}
              </p>
            ))}
          </details>
        </>
      )}
    </Card>
  );
}
