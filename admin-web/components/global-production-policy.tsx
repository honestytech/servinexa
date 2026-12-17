"use client";

import { useEffect, useMemo, useState } from "react";
import { ScopedProductionClient, type JsonApi } from "@servinexa/api-client";
import type {
  ProductionGlobalStandingRule,
  CommercialMarketScope,
} from "@servinexa/contracts";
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
import styles from "../../web/components/scoped-production.module.css";

export interface ApprovedMarketProfile {
  id: string;
  approval_ref: string;
  approved_at: number;
  expires_at: number;
  scopes: CommercialMarketScope[];
}

export default function GlobalProductionPolicy({
  api,
  profiles,
}: {
  api: JsonApi;
  profiles: ApprovedMarketProfile[];
}) {
  const { t, date } = useLocale();
  const client = useMemo(() => new ScopedProductionClient(api), [api]);
  const [profileId, setProfileId] = useState("");
  const [scopeIndex, setScopeIndex] = useState("0");
  const profile = profiles.find((item) => item.id === profileId);
  const market = profile?.scopes[Number(scopeIndex)];
  const [rule, setRule] = useState<ProductionGlobalStandingRule | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [expiry, setExpiry] = useState("");
  const [duration, setDuration] = useState("");
  const [reason, setReason] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setRule(null);
    setLoaded(false);
    setError(false);
    if (profile && market)
      void client
        .globalRule(profile.id, market)
        .then(({ rule: value }) => {
          if (active) {
            setRule(value);
            setLoaded(true);
          }
        })
        .catch(() => {
          if (active) setError(true);
        });
    return () => {
      active = false;
    };
  }, [client, profile, market, revision]);
  async function change(state: "approved" | "revoked") {
    if (!profile || !market || !loaded || busy) return;
    if (
      !window.confirm(
        t(
          state === "approved"
            ? "Approve this reusable global standing rule for the exact market profile and scope? It does not qualify or activate any workspace."
            : "Revoke this reusable global standing rule? Grants depending on it may no longer be admitted.",
        ),
      )
    )
      return;
    setBusy(true);
    setError(false);
    try {
      await client.setGlobalRule({
        market_profile_id: profile.id,
        market,
        expected_revision: rule?.revision ?? 0,
        state,
        expires_at:
          state === "revoked" && rule
            ? rule.expires_at
            : new Date(expiry).getTime() / 1000,
        max_grant_seconds:
          state === "revoked" && rule
            ? rule.max_grant_seconds
            : Number(duration),
        reason: reason.trim(),
      });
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
    <Card
      as="section"
      className={`card ${styles.panel}`}
      aria-label={t("Reusable global Production policy")}
    >
      <h3>{t("Reusable global Production policy")}</h3>
      <p>
        {t(
          "Approve a standing rule once for an approved market profile and exact scope. This is not a per-customer approval. Workspace qualification and each publication grant remain independent; consequential actions still require exact Operator approval.",
        )}
      </p>
      <Label>
        {t("Approved market profile")}
        <Select
          value={profileId}
          disabled={busy}
          onChange={(event) => {
            setLoaded(false);
            setProfileId(event.target.value);
            setScopeIndex("0");
            setReason("");
            setExpiry("");
            setDuration("");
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
      {profile && (
        <>
          <TechnicalDetails
            id={profile.id}
            label={t("Market profile ID")}
            name={t("Approved market profile")}
          />
          <TechnicalDetails
            id={profile.approval_ref}
            label={t("Approval reference")}
            name={t("Approved market profile")}
          />
          <Label>
            {t("Exact approved market scope")}
            <Select
              value={scopeIndex}
              disabled={busy}
              onChange={(event) => {
                setLoaded(false);
                setScopeIndex(event.target.value);
                setReason("");
                setExpiry("");
                setDuration("");
              }}
            >
              {profile.scopes.map((item, index) => (
                <option key={index} value={index}>
                  {[
                    item.country,
                    item.sector,
                    item.channel,
                    item.provider,
                    item.runtime_placement,
                    item.processing_region,
                  ].join(" · ")}
                </option>
              ))}
            </Select>
          </Label>
        </>
      )}
      {error && (
        <MessageBar intent="warning">
          {t(
            "Global policy status is unconfirmed. Refresh before another decision.",
          )}
        </MessageBar>
      )}
      <Button
        className="secondary"
        disabled={busy || !market}
        onClick={() => setRevision((value) => value + 1)}
      >
        {t("Refresh global policy")}
      </Button>
      {loaded && (
        <p role="status">
          {t(
            rule?.state === "approved"
              ? "Global standing rule approved"
              : rule?.state === "revoked"
                ? "Global standing rule revoked"
                : "No global standing rule approved",
          )}
          {rule && (
            <>
              {" "}
              · {t("Activation expiry")}: {date(rule.expires_at)}
            </>
          )}
        </p>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void change("approved");
        }}
      >
        <fieldset
          disabled={
            busy ||
            !loaded ||
            !market ||
            !profile ||
            profile.expires_at <= Date.now() / 1000
          }
        >
          <Label>
            {t("Rule expiry")}
            <Input
              type="datetime-local"
              value={expiry}
              required
              onChange={(event) => setExpiry(event.target.value)}
            />
          </Label>
          <Label>
            {t("Maximum grant duration (seconds)")}
            <Input
              type="number"
              min={1}
              max={31622400}
              step={1}
              value={duration}
              required
              onChange={(event) => setDuration(event.target.value)}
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
          <Button type="submit">{t("Approve reusable global rule")}</Button>
          <Button
            type="button"
            className="secondary"
            disabled={!reason.trim() || !rule || rule.state === "revoked"}
            onClick={() => void change("revoked")}
          >
            {t("Revoke reusable global rule")}
          </Button>
        </fieldset>
      </form>
    </Card>
  );
}
