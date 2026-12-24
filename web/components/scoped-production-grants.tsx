"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ScopedProductionClient,
  controlMessage,
  type JsonApi,
} from "@servinexa/api-client";
import type {
  ScopedProductionGrant,
  ScopedProductionGrantPage,
  ScopedProductionTarget,
} from "@servinexa/contracts";
import { useLocale } from "../lib/i18n";
import {
  Button,
  Card,
  Input,
  Label,
  MessageBar,
  StatusBadge,
  Textarea,
} from "./ui";
import TechnicalDetails from "./technical-details";
import OperatorCommerceReview from "./operator-commerce-review";
import styles from "./scoped-production.module.css";

const activationFeedbackCodes = new Set([
  "SCOPED_PRODUCTION_RETRY_REQUIRED",
  "OPERATOR_REVOKED",
  "MARKET_QUALIFICATION_REQUIRED",
  "PRODUCTION_ELIGIBILITY_WINDOW_EXCEEDED",
  "PRIVACY_POLICY_LIMIT_EXCEEDED",
  "STANDING_RULE_REQUIRED",
  "EXACT_OPERATOR_APPROVAL_REQUIRED",
  "PRODUCTION_ELIGIBILITY_CONFIRMATION_REQUIRED",
  "PRODUCTION_ELIGIBILITY_CHANGED",
  "META_COMMERCE_SCHEMA_NOT_APPROVED",
  "WORKSPACE_RULE_RESTRICTED",
]);

export function GrantAction({
  api,
  target,
  grant,
  name,
  operator = false,
  disabled = false,
  disabledMessage,
  changed,
  admission,
  selectionRequired = false,
  selected,
}: {
  api: JsonApi;
  target: ScopedProductionTarget;
  grant: ScopedProductionGrant | null;
  name: string;
  operator?: boolean;
  disabled?: boolean;
  disabledMessage?: string;
  changed: (
    blockers?: string[],
    grant?: ScopedProductionGrant,
  ) => Promise<void>;
  admission?: "absent" | "allowed" | "denied";
  selectionRequired?: boolean;
  selected?: boolean;
}) {
  const { t, date } = useLocale();
  const client = useMemo(() => new ScopedProductionClient(api), [api]);
  const [reason, setReason] = useState("");
  const [expiry, setExpiry] = useState("");
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [result, setResult] = useState("");
  const [failure, setFailure] = useState("");
  const reviewScope = useMemo(
    () => ({}),
    [
      api,
      target.tenant_id,
      target.application_id,
      target.binding_id,
      target.publication_id,
    ],
  );
  const [review, setReview] = useState<{
    scope: object;
    eligibilityDigest?: string;
  }>();
  const reviewed = useCallback(
    (proof?: { eligibilityDigest?: string }) => {
      setReview(proof ? { scope: reviewScope, ...proof } : undefined);
    },
    [reviewScope],
  );
  const reviewReady = review?.scope === reviewScope;
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  async function change(operation: "request" | "approve" | "revoke") {
    if (busy || uncertain || disabled) return;
    if (operation === "approve" && !reviewReady) return;
    if (
      !window.confirm(
        t(
          operation === "request"
            ? "Request activation for this exact publication? Saving and publishing never activate it."
            : operation === "approve"
              ? "Approve only this exact publication? Other publication grants remain unchanged."
              : "Revoke only this exact publication? Other publication grants remain unchanged.",
        ),
      )
    )
      return;
    setBusy(true);
    setResult("");
    setFailure("");
    try {
      const decision = await client.change(target, operation, {
        request_id: crypto.randomUUID().replaceAll("-", ""),
        expected_revision: grant?.revision ?? 0,
        expires_at:
          operation === "revoke"
            ? grant!.expires_at
            : new Date(expiry).getTime() / 1000,
        reason: reason.trim(),
        ...(operation === "approve" && review?.eligibilityDigest
          ? { expected_eligibility_digest: review.eligibilityDigest }
          : {}),
      });
      if (!alive.current) return;
      setResult(
        decision.outcome === "active"
          ? "Activation recorded. Current eligibility and expiry still apply."
          : decision.outcome === "denied"
            ? "Activation denied. Workspace, market and provider prerequisites still apply."
            : "This publication grant was revoked.",
      );
      setReason("");
      await changed(decision.blockers, decision.grant);
    } catch (error) {
      if (alive.current) {
        if (
          error instanceof Error &&
          activationFeedbackCodes.has(error.message)
        )
          setFailure(controlMessage(error.message));
        setUncertain(true);
        setResult(
          "The outcome is unconfirmed. Refresh status before another decision; do not assume activation.",
        );
      }
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  const label = operator
    ? "Approve activation for {0}"
    : "Request activation for {0}";
  const maximumExpiry = new Date(Date.now() + 30 * 86400000);
  maximumExpiry.setMinutes(
    maximumExpiry.getMinutes() - maximumExpiry.getTimezoneOffset(),
  );
  return (
    <div aria-busy={busy}>
      <div>
        <StatusBadge status="unknown">
          {t(
            !grant
              ? "No scoped grant"
              : grant.state === "active"
                ? grant.expires_at <= Date.now() / 1000
                  ? "Scoped grant expired"
                  : admission === "denied"
                    ? "Scoped grant blocked"
                    : admission === "allowed"
                      ? selectionRequired
                        ? "Scoped grant eligible"
                        : "Scoped grant active"
                      : "Recorded grant active · current admission unverified"
                : grant.state === "denied"
                  ? "Scoped grant denied"
                  : "Scoped grant revoked",
          )}
        </StatusBadge>
        {grant && (
          <>
            {" "}
            · {t("Activation expiry")}: {date(grant.expires_at)}
          </>
        )}
      </div>
      {selectionRequired && (
        <p>
          {t(
            selected === true
              ? "Selected channel publication"
              : selected === false
                ? "This publication is not selected for the channel"
                : "Channel menu selection is unavailable.",
          )}
        </p>
      )}
      {admission === "denied" && (
        <p>
          {t(
            "Current scoped admission is blocked. A recorded approval does not override changed eligibility.",
          )}
          {grant &&
            "operator_revoked" in grant &&
            grant.operator_revoked === true && (
              <MessageBar intent="warning">
                {t(controlMessage("OPERATOR_REVOKED"))}
              </MessageBar>
            )}
        </p>
      )}
      {grant && (
        <p>
          {t(
            grant.authorization === "operator"
              ? "Recorded authorization method: exact Operator decision"
              : grant.authorization === "channel_owner"
                ? "Recorded authorization method: verified channel owner"
                : "Recorded authorization method: standing rule",
          )}
        </p>
      )}
      {grant && (
        <>
          <p>
            {t("Exact market scope")}:{" "}
            {[
              grant.market.country,
              grant.market.sector,
              grant.market.channel,
              grant.market.provider,
              grant.market.runtime_placement,
              grant.market.processing_region,
            ].join(" · ")}
          </p>
          <p>
            {t("Recorded reason")}: {grant.reason}
          </p>
          <TechnicalDetails
            id={grant.market_profile_id}
            label={t("Market profile ID")}
            name={name}
          />
        </>
      )}
      <TechnicalDetails
        id={target.binding_id}
        label={t("Binding ID")}
        name={name}
      />
      <TechnicalDetails
        id={target.publication_id}
        label={t("Publication ID")}
        name={name}
      />
      {operator && (
        <OperatorCommerceReview
          api={api}
          target={target}
          name={name}
          onReviewed={reviewed}
        />
      )}
      {!disabled && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void change(operator ? "approve" : "request");
          }}
        >
          <fieldset disabled={busy || uncertain}>
            <Label>
              {t("Activation expiry")}
              <Input
                type="datetime-local"
                value={expiry}
                max={maximumExpiry.toISOString().slice(0, 16)}
                required
                onChange={(event) => setExpiry(event.target.value)}
              />
            </Label>
            <p>
              {t(
                "Choose an expiry within 30 days. Current policy, qualification and provider approval may require an earlier expiry.",
              )}
            </p>
            <Label>
              {t("Reason")}
              <Textarea
                value={reason}
                required
                maxLength={1000}
                onChange={(event) => setReason(event.target.value)}
              />
            </Label>
            <Button type="submit" disabled={operator && !reviewReady}>
              {t(label, { 0: name })}
            </Button>
            {operator && grant && (
              <Button
                type="button"
                className="secondary"
                disabled={!reason.trim() || grant.state === "revoked"}
                onClick={() => void change("revoke")}
              >
                {t("Revoke activation for {0}", { 0: name })}
              </Button>
            )}
          </fieldset>
        </form>
      )}
      {disabled && (
        <p>
          {t(
            disabledMessage ??
              "Only a Developer can request activation. Read-only status remains available.",
          )}
        </p>
      )}
      {result && <p role="status">{t(result)}</p>}
      {failure && <MessageBar intent="warning">{t(failure)}</MessageBar>}
    </div>
  );
}

export default function ScopedProductionGrants({
  api,
  tenant,
  app,
  candidate,
  developer = false,
  actionsAvailable = true,
  operator = false,
  selectionRequired = false,
  selected,
  onChanged,
}: {
  api: JsonApi;
  tenant: string;
  app: string;
  candidate?: { binding: string; publication: string; name: string };
  developer?: boolean;
  actionsAvailable?: boolean;
  operator?: boolean;
  selectionRequired?: boolean;
  selected?: boolean;
  onChanged?: () => Promise<void>;
}) {
  const { t } = useLocale();
  const client = useMemo(() => new ScopedProductionClient(api), [api]);
  const [page, setPage] = useState<ScopedProductionGrantPage | null>(null);
  const [records, setRecords] = useState<ScopedProductionGrant[]>([]);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [admission, setAdmission] = useState<"absent" | "allowed" | "denied">();
  const [blockers, setBlockers] = useState<string[]>([]);
  const generation = useRef(0);
  useEffect(() => {
    const attempt = ++generation.current;
    setPage(null);
    setRecords([]);
    setError(false);
    setAdmission(undefined);
    setBusy(true);
    const request = candidate
      ? client
          .get({
            tenant_id: tenant,
            application_id: app,
            binding_id: candidate.binding,
            publication_id: candidate.publication,
          })
          .then(({ grant, admission }) => {
            if (attempt === generation.current) setAdmission(admission);
            return {
              grants: grant ? [grant] : [],
              next_cursor: null,
              state_basis: "recorded" as const,
            };
          })
      : client.list(tenant, app);
    void request
      .then((value) => {
        if (attempt !== generation.current) return;
        setPage(value);
        setRecords(value.grants);
      })
      .catch(() => {
        if (attempt === generation.current) setError(true);
      })
      .finally(() => {
        if (attempt === generation.current) setBusy(false);
      });
    return () => {
      generation.current++;
    };
  }, [
    client,
    tenant,
    app,
    revision,
    candidate?.binding,
    candidate?.publication,
  ]);
  async function next() {
    if (!page?.next_cursor || busy) return;
    const attempt = generation.current;
    setBusy(true);
    setError(false);
    try {
      const value = await client.list(tenant, app, page.next_cursor);
      if (attempt !== generation.current) return;
      setRecords((current) => [...current, ...value.grants]);
      setPage(value);
    } catch {
      if (attempt === generation.current) setError(true);
    } finally {
      if (attempt === generation.current) setBusy(false);
    }
  }
  const match =
    candidate &&
    records.find(
      (item) =>
        item.binding_id === candidate.binding &&
        item.publication_id === candidate.publication,
    );
  const changed = async (
    values?: string[],
    updated?: ScopedProductionGrant,
  ) => {
    setBlockers(
      (values ?? []).filter((value) => activationFeedbackCodes.has(value)),
    );
    if (operator && updated) {
      setRecords((current) =>
        current.map((item) =>
          item.binding_id === updated.binding_id &&
          item.publication_id === updated.publication_id
            ? updated
            : item,
        ),
      );
    } else {
      setRevision((value) => value + 1);
    }
    await onChanged?.();
  };
  const target = candidate && {
    tenant_id: tenant,
    application_id: app,
    binding_id: candidate.binding,
    publication_id: candidate.publication,
  };
  return (
    <Card as="section" className={`card ${styles.panel}`} aria-busy={busy}>
      <h3>{t("Scoped Production activation")}</h3>
      <p>
        {t(
          "Each decision applies only to one immutable publication. Onboarding, workspace approval and standing rules are separate. Saving and publishing never activate a flow.",
        )}
      </p>
      <p>
        {t(
          "Recorded grants do not prove current admission. Workspace, market, provider and expiry checks still apply.",
        )}
      </p>
      <Button
        className="secondary"
        disabled={busy}
        onClick={() => void changed()}
      >
        {t("Refresh scoped activation")}
      </Button>
      {error && (
        <MessageBar intent="error">
          {t(
            "Scoped activation status is unavailable. No activation is assumed.",
          )}
        </MessageBar>
      )}
      {blockers.map((blocker) => (
        <MessageBar key={blocker} intent="warning">
          {t(controlMessage(blocker))}
        </MessageBar>
      ))}
      {page && !error && (
        <>
          {candidate && target && (match || !page.next_cursor) && (
            <GrantAction
              key={`${candidate.binding}.${candidate.publication}.${revision}`}
              api={api}
              target={target}
              grant={match || null}
              name={candidate.name}
              disabled={!developer || !actionsAvailable}
              disabledMessage={
                developer && !actionsAvailable
                  ? "Candidate actions require complete publication history containing this version."
                  : undefined
              }
              changed={changed}
              admission={admission}
              selectionRequired={selectionRequired}
              selected={selected}
            />
          )}
          {candidate && !match && page.next_cursor && (
            <p>
              {t(
                "Load remaining records to establish this candidate's status before requesting activation.",
              )}
            </p>
          )}
          {operator &&
            records.map((grant, index) => {
              const name = t("Publication record {0}", { 0: index + 1 });
              return (
                <section
                  key={`${grant.binding_id}.${grant.publication_id}.${revision}`}
                >
                  <h4>{name}</h4>
                  <GrantAction
                    api={api}
                    target={grant}
                    grant={grant}
                    name={name}
                    operator
                    changed={changed}
                  />
                </section>
              );
            })}
          {!records.length && (
            <p>{t("No scoped grants recorded for this app.")}</p>
          )}
          {page.next_cursor && (
            <Button disabled={busy} onClick={() => void next()}>
              {t("Load more scoped grants")}
            </Button>
          )}
        </>
      )}
    </Card>
  );
}
