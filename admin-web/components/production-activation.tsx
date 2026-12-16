"use client";

import { useEffect, useState } from "react";
import {
  Button,
  Card,
  Input,
  Label,
  Select,
  Textarea,
} from "../../web/components/ui";
import { useLocale } from "../../web/lib/i18n";
import type { DocumentApi } from "../../web/lib/api";
import type { ProductionStatus } from "@servinexa/contracts";
import { controlMessage } from "@servinexa/api-client";

export default function ProductionActivation({
  api,
  tenant,
  revision,
  busy,
  run,
  refresh,
  onStatus,
  scopedProduction = false,
}: {
  api: DocumentApi;
  tenant: string;
  revision: number;
  busy: boolean;
  run: (operation: () => Promise<void>) => Promise<void>;
  refresh: () => Promise<void>;
  onStatus?: (status: ProductionStatus) => void;
  scopedProduction?: boolean;
}) {
  const { t, date } = useLocale();
  const [status, setStatus] = useState<ProductionStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [binding, setBinding] = useState(""),
    [reason, setReason] = useState(""),
    [evidence, setEvidence] = useState("");
  const [expires, setExpires] = useState("");
  const path = `/customers/${tenant}/production`;
  useEffect(() => {
    let active = true;
    setStatus(null);
    setFailed(false);
    setBinding("");
    setReason("");
    setEvidence("");
    setExpires("");
    void api
      .request<ProductionStatus>(path)
      .then((value) => {
        if (active) setStatus(value);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [api, path, revision]);
  const change = (state: "active" | "suspended") =>
    void run(async () => {
      if (
        !status ||
        !window.confirm(
          t(
            state === "active"
              ? "Confirm technical release for this exact publication? Workspace approval and commercial admission remain separate."
              : scopedProduction
                ? "Suspend legacy Production? Scoped Meta grants and independent workspace suspension remain separate."
                : "Suspend production? New and existing conversations will be blocked.",
          ),
        )
      )
        return;
      const candidate = status.candidates.find(
        (item) =>
          item.binding_id === (binding || status.candidates[0]?.binding_id),
      );
      const next = await api.request<ProductionStatus>(path, {
        revision: status.revision,
        state,
        reason,
        ...(state === "active"
          ? {
              evidence_ref: evidence,
              expires_at: new Date(expires).getTime() / 1000,
              grants: candidate
                ? [
                    {
                      binding_id: candidate.binding_id,
                      version_id: candidate.version_id,
                    },
                  ]
                : [],
            }
          : {}),
      });
      setStatus(next);
      onStatus?.(next);
      setEvidence("");
      setExpires("");
      await refresh();
    });
  return (
    <Card as="section" className="card">
      <h2>
        {t(
          scopedProduction
            ? "Legacy Production activation"
            : "Production activation",
        )}
      </h2>
      <p>
        {t(
          scopedProduction
            ? "This legacy release form remains available for Web Chat and other legacy-supported channels. Scoped Meta grants are separate and are not changed here."
            : "Production supports member Web Chat and separately configured anonymous website chat without external capabilities. Carrier, WhatsApp, external connectors and paid credits are not enabled.",
        )}
      </p>
      {failed ? (
        <p role="alert">{t("Production status unavailable.")}</p>
      ) : !status ? (
        <p>{t("Loading...")}</p>
      ) : !status.configured ? (
        <p>
          {t(
            "Production composition is not configured. Activation is unavailable.",
          )}
        </p>
      ) : (
        <>
          <Button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() =>
              void run(async () =>
                setStatus(await api.request<ProductionStatus>(path)),
              )
            }
          >
            {t("Refresh production status")}
          </Button>
          <p>
            <strong>{t("Production status")}:</strong>{" "}
            {t("Production " + status.state)}
          </p>
          {status.blockers.length > 0 && (
            <p>
              {t("Activation prerequisites")}:{" "}
              {status.blockers
                .map((item) => t(controlMessage(item)))
                .join(", ")}
            </p>
          )}
          <p>
            {t("Activation expiry")}: {date(status.expires_at)}
          </p>
          <p>
            {t("Granted publications")}:{" "}
            {status.grants.map((grant) => grant.version_id).join(", ") ||
              t("None")}
          </p>
          <p>
            {t(
              scopedProduction
                ? "Activating replaces only the workspace's legacy publication grants, not its scoped Meta grants."
                : "Activating replaces the tenant's existing publication grants.",
            )}
          </p>
          {status.candidates.find(
            (item) =>
              item.binding_id === (binding || status.candidates[0]?.binding_id),
          )?.audience === "website_visitors" && (
            <p className="alert warning">
              {t(
                "This publication serves anonymous website visitors. Review its public content and privacy notice before activation.",
              )}{" "}
              {status.candidates
                .find(
                  (item) =>
                    item.binding_id ===
                    (binding || status.candidates[0]?.binding_id),
                )
                ?.origins?.join(", ")}
            </p>
          )}
          <form
            onSubmit={(event) => {
              event.preventDefault();
              change("active");
            }}
          >
            <fieldset disabled={busy}>
              <Label>
                {t("Published production Web Chat")}
                <Select
                  value={binding || status.candidates[0]?.binding_id || ""}
                  onChange={(event) => setBinding(event.target.value)}
                  required
                >
                  {!status.candidates.length && (
                    <option value="">
                      {t("No eligible production publication")}
                    </option>
                  )}
                  {status.candidates.map((item) => (
                    <option key={item.binding_id} value={item.binding_id}>
                      {item.name} · {item.version_id}
                    </option>
                  ))}
                </Select>
              </Label>
              <Label>
                {t("Release review reference")}
                <Input
                  value={evidence}
                  onChange={(event) => setEvidence(event.target.value)}
                  required
                  maxLength={200}
                  pattern={"[A-Za-z0-9][A-Za-z0-9_.:\\/\\-]{0,199}"}
                />
              </Label>
              <p>
                {t(
                  "Record a non-secret technical release review ID. This does not replace workspace approval or paid entitlement.",
                )}
              </p>
              <Label>
                {t("Activation expiry")}
                <Input
                  type="datetime-local"
                  value={expires}
                  onChange={(event) => setExpires(event.target.value)}
                  required
                />
              </Label>
              <Label>
                {t("Reason")}
                <Textarea
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  required
                  maxLength={2000}
                />
              </Label>
              <Button
                type="submit"
                disabled={
                  !status.candidates.length ||
                  status.blockers.some((item) =>
                    [
                      "VERIFICATION_REQUIRED",
                      "WORKSPACE_APPROVAL_REQUIRED",
                      "DOCUMENTS_REQUIRED",
                      "BOUND_ADMIN_REQUIRED",
                      "INCOMPLETE_PROFILE",
                    ].includes(item),
                  )
                }
              >
                {t("Activate selected publication")}
              </Button>
              <Button
                type="button"
                className="secondary"
                disabled={
                  !status.revision ||
                  status.state === "suspended" ||
                  !reason.trim()
                }
                onClick={() => change("suspended")}
              >
                {t("Suspend production")}
              </Button>
            </fieldset>
          </form>
        </>
      )}
    </Card>
  );
}
