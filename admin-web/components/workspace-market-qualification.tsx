"use client";

import { useEffect, useState } from "react";
import type { JsonApi } from "@servinexa/api-client";
import { useLocale } from "../../web/lib/i18n";
import {
  Button,
  Card,
  Input,
  Label,
  MessageBar,
  Select,
  Textarea,
} from "../../web/components/ui";
import TechnicalDetails from "../../web/components/technical-details";
import type { ApprovedMarketProfile } from "./global-production-policy";
import styles from "../../web/components/scoped-production.module.css";

export interface WorkspaceMarketQualification {
  tenant_id: string;
  profile_id: string;
  revision: number;
  state: "approved" | "revoked";
  country: string;
  sector: string;
  profile_digest: string;
  verification_revision: number;
  verification_digest: string;
  approved_by: string;
  approved_at: number;
  expires_at: number;
  reason: string;
}

export default function WorkspaceMarketQualificationPanel({
  api,
  tenant,
  profiles,
}: {
  api: JsonApi;
  tenant: string;
  profiles: ApprovedMarketProfile[];
}) {
  const { t, date } = useLocale();
  const path = `/operator/workspaces/${encodeURIComponent(tenant)}/production-market-qualification`;
  const [record, setRecord] = useState<WorkspaceMarketQualification | null>(
    null,
  );
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [profileId, setProfileId] = useState("");
  const [sector, setSector] = useState("");
  const [expiry, setExpiry] = useState("");
  const [reason, setReason] = useState("");
  const profile = profiles.find((item) => item.id === profileId);
  const sectors = [
    ...new Set(profile?.scopes.map((scope) => scope.sector) ?? []),
  ];
  useEffect(() => {
    let active = true;
    setRecord(null);
    setLoaded(false);
    setError(false);
    void api
      .request<{ qualification: WorkspaceMarketQualification | null }>(path)
      .then(({ qualification }) => {
        if (active) {
          setRecord(qualification);
          setLoaded(true);
        }
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, [api, path, revision]);
  async function change(state: "approved" | "revoked") {
    if (!loaded || busy) return;
    if (
      !window.confirm(
        t(
          state === "approved"
            ? "Qualify this workspace for the selected approved market profile and sector? Country and current verification are bound by the server. No publication is activated."
            : "Revoke this workspace market qualification? Publication records and audit history are retained.",
        ),
      )
    )
      return;
    setBusy(true);
    setError(false);
    try {
      await api.request(
        path,
        {
          expected_revision: record?.revision ?? 0,
          profile_id: state === "revoked" ? record!.profile_id : profileId,
          sector: state === "revoked" ? record!.sector : sector,
          state,
          expires_at:
            state === "revoked"
              ? record!.expires_at
              : new Date(expiry).getTime() / 1000,
          reason: reason.trim(),
        },
        "PUT",
      );
      setReason("");
      setRevision((value) => value + 1);
    } catch {
      setError(true);
      setLoaded(false);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card as="section" className={`card ${styles.panel}`}>
      <h3>{t("Workspace market qualification")}</h3>
      <p>
        {t(
          "Review this workspace once against an approved market profile. The server binds country and current workspace verification. Profile or verification changes invalidate qualification. This does not approve provider access or activate a publication.",
        )}
      </p>
      {error && (
        <MessageBar intent="warning">
          {t(
            "Workspace qualification is unconfirmed. Refresh before another decision.",
          )}
        </MessageBar>
      )}
      <Button
        disabled={busy}
        className="secondary"
        onClick={() => setRevision((value) => value + 1)}
      >
        {t("Refresh workspace qualification")}
      </Button>
      {loaded && (
        <p role="status">
          {t(
            record?.state === "approved"
              ? "Workspace market qualification approved"
              : record?.state === "revoked"
                ? "Workspace market qualification revoked"
                : "Workspace not qualified",
          )}
          {record && (
            <>
              {" "}
              · {record.country} · {record.sector} · {date(record.expires_at)}
            </>
          )}
        </p>
      )}
      {record && (
        <TechnicalDetails
          id={record.profile_id}
          label={t("Market profile ID")}
          name={t("Workspace market qualification")}
        />
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void change("approved");
        }}
      >
        <fieldset disabled={busy || !loaded}>
          <Label>
            {t("Approved market profile")}
            <Select
              value={profileId}
              required
              onChange={(event) => {
                setProfileId(event.target.value);
                setSector("");
              }}
            >
              <option value="">{t("Select an approved market profile")}</option>
              {profiles.map((item, index) => (
                <option
                  key={item.id}
                  value={item.id}
                  disabled={item.expires_at <= Date.now() / 1000}
                >
                  {t("Approved market profile {0}", { 0: index + 1 })}
                </option>
              ))}
            </Select>
          </Label>
          <Label>
            {t("Sector")}
            <Select
              value={sector}
              required
              disabled={!profileId}
              onChange={(event) => setSector(event.target.value)}
            >
              <option value="">{t("Select an approved sector")}</option>
              {sectors.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </Select>
          </Label>
          <Label>
            {t("Qualification expiry")}
            <Input
              type="datetime-local"
              value={expiry}
              required
              onChange={(event) => setExpiry(event.target.value)}
            />
          </Label>
          <Label>
            {t("Reason")}
            <Textarea
              value={reason}
              required
              maxLength={1000}
              onChange={(event) => setReason(event.target.value)}
            />
          </Label>
          <Button
            type="submit"
            disabled={
              !profile || profile.expires_at <= Date.now() / 1000 || !sector
            }
          >
            {t("Approve workspace qualification")}
          </Button>
          <Button
            type="button"
            className="secondary"
            disabled={!record || record.state === "revoked" || !reason.trim()}
            onClick={() => void change("revoked")}
          >
            {t("Revoke workspace qualification")}
          </Button>
        </fieldset>
      </form>
    </Card>
  );
}
