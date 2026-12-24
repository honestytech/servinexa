"use client";

import { useEffect, useId, useRef, useState } from "react";
import { makeStyles, shorthands, tokens } from "@fluentui/react-components";
import {
  CloudOff,
  LoaderCircle,
  Pause,
  Play,
  RefreshCw,
  X,
} from "lucide-react";
import {
  ApiError,
  controlMessage,
  errorMessage,
  type ControlClient,
} from "@servinexa/api-client";
import type {
  ApplicationAvailability,
  AvailabilityState,
  StudioAudit,
} from "@servinexa/contracts";
import { useLocale } from "../lib/i18n";
import { Badge, Button, Card, Label, MessageBar, Modal, Textarea } from "./ui";
import TechnicalDetails from "./technical-details";

type Props = {
  client: Pick<ControlClient, "availability" | "changeAvailability">;
  app: { id: string; name: string; published_version: number };
  admin: boolean;
  version?: { id: string; number?: number };
  disabled?: boolean;
  onClose?: () => void;
  onBusy?: (busy: boolean) => void;
  onUpdated?: (result: ApplicationAvailability) => void;
};

const useStyles = makeStyles({
  root: { display: "grid", minWidth: 0, gap: tokens.spacingVerticalM },
  heading: {
    display: "flex",
    flexWrap: "wrap",
    justifyContent: "space-between",
    alignItems: "center",
    gap: tokens.spacingHorizontalS,
  },
  scope: {
    color: tokens.colorNeutralForeground2,
    overflowWrap: "anywhere",
  },
  actions: {
    display: "flex",
    flexWrap: "wrap",
    gap: tokens.spacingHorizontalS,
    "& button": { minHeight: "44px", whiteSpace: "normal" },
  },
  details: {
    display: "grid",
    gap: tokens.spacingVerticalS,
    "& dt": {
      color: tokens.colorNeutralForeground2,
      fontSize: tokens.fontSizeBase200,
    },
    "& dd": {
      margin: 0,
      overflowWrap: "anywhere",
      whiteSpace: "pre-wrap",
    },
  },
  dialog: {
    width: "min(38rem, calc(100vw - 2rem))",
    maxHeight: "calc(100dvh - 2rem)",
    minHeight: 0,
    boxSizing: "border-box",
    overflowY: "auto",
    overscrollBehaviorY: "contain",
    "& h2": { overflowWrap: "anywhere" },
  },
  reason: {
    display: "grid",
    gap: tokens.spacingVerticalS,
    "& label.fui-Label:not(.checkbox-label)": {
      display: "inline-flex",
      alignItems: "baseline",
      flexWrap: "nowrap",
      gap: tokens.spacingHorizontalXXS,
      "& .fui-Label__required": { flexShrink: 0 },
    },
  },
  danger: {
    color: tokens.colorPaletteRedForeground1,
    ...shorthands.borderColor(tokens.colorPaletteRedBorder1),
    "&:hover": { color: tokens.colorPaletteRedForeground2 },
  },
});

const statusLabels: Record<AvailabilityState, string> = {
  active: "Available",
  paused: "Paused",
  unpublished: "Unpublished",
};
const impact: Record<AvailabilityState, string> = {
  active:
    "Requests may proceed only when binding, authentication and still-valid production approval requirements also pass. Available does not mean production is activated.",
  paused:
    "New channel sessions are blocked. Already admitted conversations may continue.",
  unpublished:
    "New and existing channel requests are blocked. Already admitted in-flight operations cannot be cancelled.",
};

const auditActionLabels: Record<string, string> = {
  "payment.create.retry_requested":
    "UAT payment retry requested (previous request not sent)",
  "payment.create.fenced": "UAT payment request recorded",
  "payment.create.unknown":
    "UAT payment outcome uncertain — awaiting automatic confirmation",
  "payment.create.not_sent": "UAT payment request not sent",
  "payment.create.pending": "UAT payment pending",
  "payment.verify.requested": "UAT payment verification requested",
  "payment.verify.automatic_requested":
    "Automatic UAT payment status check requested",
  "payment.verify.automatic_paused":
    "Automatic UAT payment checks paused or slowed — recovery follows the connection policy: scheduled merchant API checks or matching provider callbacks",
  "payment.callback.received":
    "UAT payment callback received — sender not authenticated",
  "payment.callback.paid": "Unsigned UAT payment callback: paid (test only)",
  "payment.callback.failed": "Unsigned UAT payment callback: failed",
  "payment.callback.conflict":
    "UAT payment callback conflict — recorded result preserved",
  "payment.receipt.uncertain":
    "Payment receipt delivery uncertain — reconciliation required",
  "payment.receipt.delivered": "Payment receipt recorded by recipient",
  "payment.verify.paid": "UAT payment verification: paid (test only)",
  "payment.verify.pending": "UAT payment verification: pending",
  "payment.verify.failed": "UAT payment verification: failed",
  "payment.verify.conflict":
    "UAT verification disagrees with the recorded payment",
  "payment.verify.unavailable":
    "UAT payment verification unavailable — outcome unconfirmed",
  "application.promoted": "Application promoted to production draft",
  "app.availability.active": "App availability restored",
  "app.availability.paused": "App availability paused",
  "app.availability.unpublished": "App unpublished",
  "version.availability.active": "Version availability restored",
  "version.availability.paused": "Version availability paused",
  "version.availability.unpublished": "Version unpublished",
};

export function AvailabilityAuditAction({
  action,
  details,
}: {
  action: string;
  details?: StudioAudit["details"];
}) {
  const { t } = useLocale();
  const label = Object.hasOwn(auditActionLabels, action)
    ? auditActionLabels[action]
    : details
      ? details.scope === "app"
        ? "App availability updated"
        : "Version availability updated"
      : undefined;
  return <>{label ? t(label) : action}</>;
}

export function AvailabilityAuditDetails({
  details,
}: {
  details: NonNullable<StudioAudit["details"]>;
}) {
  const styles = useStyles();
  const { t } = useLocale();
  return (
    <>
      <dl className={styles.details}>
        <div>
          <dt>{t("Availability scope")}</dt>
          <dd>{t(details.scope === "app" ? "App" : "Published version")}</dd>
        </div>
        <div>
          <dt>{t("Availability change")}</dt>
          <dd>
            {t("{0} → {1}", {
              0: t(statusLabels[details.previous_state]),
              1: t(statusLabels[details.state]),
            })}
          </dd>
        </div>
        <div>
          <dt>{t("Reason")}</dt>
          <dd>{details.reason}</dd>
        </div>
      </dl>
      {details.version_id && (
        <TechnicalDetails
          id={details.version_id}
          label={t("Version ID")}
          name={t("Published version")}
        />
      )}
    </>
  );
}

/** Availability is independent of the working canvas and immutable publications. */
export default function ScopedAvailability({
  client,
  app,
  admin,
  version,
  disabled = false,
  onClose,
  onBusy,
  onUpdated,
}: Props) {
  const styles = useStyles();
  const { t, date, number } = useLocale();
  const id = useId();
  const [record, setRecord] = useState<ApplicationAvailability | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [target, setTarget] = useState<AvailabilityState | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [stale, setStale] = useState(false);
  const mounted = useRef(true);
  const pending = useRef(false);
  const updated = useRef(onUpdated);
  updated.current = onUpdated;
  const versionId = version?.id;
  const previousTarget = useRef<AvailabilityState | null>(null);

  useEffect(() => {
    if (!versionId) return;
    if (target) document.getElementById(`${id}-reason`)?.focus();
    else if (previousTarget.current)
      (
        document.getElementById(`${id}-action-${previousTarget.current}`) ??
        document.getElementById(`${id}-close`)
      )?.focus();
    previousTarget.current = target;
  }, [target, versionId, id]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setRecord(null);
    setTarget(null);
    setReason("");
    setError("");
    setNotice("");
    setStale(false);
    void client
      .availability(app.id, versionId)
      .then((result) => {
        if (!active) return;
        setRecord(result);
        updated.current?.(result);
      })
      .catch((err) => {
        if (active) setError(errorMessage(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [client, app.id, versionId]);

  async function reload() {
    if (pending.current) return;
    pending.current = true;
    setLoading(true);
    setError("");
    try {
      const result = await client.availability(app.id, versionId);
      if (!mounted.current) return;
      setRecord(result);
      setStale(false);
      setTarget(null);
      setNotice(
        "Availability refreshed. Review the current status before choosing an action.",
      );
      updated.current?.(result);
    } catch (err) {
      if (mounted.current) setError(errorMessage(err));
    } finally {
      pending.current = false;
      if (mounted.current) setLoading(false);
    }
  }

  const scopedVersion = version?.number ?? record?.version;
  const scope = version
    ? scopedVersion === undefined
      ? t("Published version availability")
      : t("Version {0} availability", { 0: number(scopedVersion) })
    : t("App availability");
  const actionLabel = (state: AvailabilityState) =>
    state === "paused"
      ? t("Pause availability")
      : state === "unpublished"
        ? t("Unpublish")
        : record?.availability.state === "unpublished"
          ? t("Restore availability")
          : t("Resume availability");
  const unavailable =
    !admin ||
    disabled ||
    busy ||
    loading ||
    stale ||
    !record ||
    app.published_version === 0;

  async function change() {
    if (
      unavailable ||
      !record ||
      !target ||
      !reason.trim() ||
      reason.length > 2000 ||
      pending.current ||
      target === record.availability.state
    )
      return;
    pending.current = true;
    setBusy(true);
    onBusy?.(true);
    setError("");
    setNotice("");
    try {
      const result = await client.changeAvailability(app.id, {
        state: target,
        revision: record.availability.revision,
        reason: reason.trim(),
        ...(versionId ? { version_id: versionId } : {}),
      });
      if (!mounted.current) return;
      setRecord(result);
      setTarget(null);
      setReason("");
      setNotice(
        "Availability updated. Publications, bindings and production permissions were not changed.",
      );
      updated.current?.(result);
    } catch (err) {
      if (!mounted.current) return;
      const conflict =
        err instanceof ApiError &&
        (err.status === 409 ||
          err.message === controlMessage("AVAILABILITY_CONFLICT"));
      setStale(conflict);
      setError(
        conflict
          ? "Availability changed or this action is no longer valid. Reload availability and review the current status. Your working edits are preserved."
          : errorMessage(err),
      );
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
      onBusy?.(false);
    }
  }

  const feedback = (
    <>
      {error && (
        <MessageBar intent="error" role="alert">
          {t(error)}
        </MessageBar>
      )}
      {notice && (
        <MessageBar intent="success" role="status">
          {t(notice)}
        </MessageBar>
      )}
      {loading && <p role="status">{t("Loading availability…")}</p>}
    </>
  );
  const reloadButton = (
    <Button
      type="button"
      icon={<RefreshCw size={16} />}
      disabled={busy || loading || disabled}
      onClick={() => void reload()}
    >
      {t("Reload availability")}
    </Button>
  );
  const summary = record && (
    <>
      <div className={styles.heading}>
        <Badge
          color={
            record.availability.state === "paused"
              ? "warning"
              : record.availability.state === "unpublished"
                ? "danger"
                : "informative"
          }
        >
          {t(statusLabels[record.availability.state])}
        </Badge>
        <span>
          {t("Channel bindings: {0}", { 0: number(record.binding_count) })}
        </span>
      </div>
      <p>{t(impact[record.availability.state])}</p>
      {version && (
        <MessageBar
          intent={
            record.application_availability.state === "active"
              ? "info"
              : "warning"
          }
        >
          {t("Parent app availability: {0}", {
            0: t(statusLabels[record.application_availability.state]),
          })}{" "}
          {t(
            "App-level restrictions override this version’s availability. Changing this version never changes the app or other versions.",
          )}
        </MessageBar>
      )}
      {!version && (
        <p>
          {t(
            "This applies to every published version of this app. A version’s own restrictions still apply.",
          )}
        </p>
      )}
    </>
  );
  const metadata = record && (
    <>
      {!version && (
        <p>
          {t("Latest publication: v{0}", { 0: number(app.published_version) })}
        </p>
      )}
      <dl className={styles.details}>
        <div>
          <dt>{t("Last availability change")}</dt>
          <dd>{date(record.availability.changed_at)}</dd>
        </div>
        <div>
          <dt>{t("Last reason")}</dt>
          <dd>{record.availability.reason || t("No reason recorded")}</dd>
        </div>
      </dl>
    </>
  );
  const confirmation = target && (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void change();
      }}
    >
      <p id={`${id}-impact`}>{t(impact[target])}</p>
      {target === "active" && (
        <MessageBar intent="warning">
          {t(
            "Existing bindings are retained. Only still-valid approvals remain applicable; restoring availability does not publish a version or grant production permission.",
          )}
        </MessageBar>
      )}
      {target === "unpublished" && (
        <MessageBar intent="warning">
          {t(
            "Unpublishing retains published version data, channel bindings and audit history. It is not deletion.",
          )}
        </MessageBar>
      )}
      <p>
        {t(
          "Studio editing and draft simulations are unaffected. No publication or production permission is created by this action.",
        )}
      </p>
      <div className={styles.reason}>
        <Label htmlFor={`${id}-reason`} required>
          {t("Reason for availability change")}
        </Label>
        <Textarea
          id={`${id}-reason`}
          required
          maxLength={2000}
          rows={4}
          value={reason}
          disabled={busy || loading}
          aria-describedby={`${id}-reason-help`}
          onChange={(event) => setReason(event.target.value)}
        />
        <p id={`${id}-reason-help`} className="muted small">
          {t("Required, up to 2,000 characters. Recorded in audit history.")}{" "}
          {t("{0} / {1} characters", {
            0: number(reason.length),
            1: number(2000),
          })}
        </p>
      </div>
      <div className={styles.actions}>
        <Button
          type="button"
          disabled={busy}
          onClick={() => setTarget(null)}
          icon={<X size={16} />}
        >
          {t("Cancel")}
        </Button>
        {stale ? (
          reloadButton
        ) : (
          <Button
            type="submit"
            className={
              target === "unpublished" ? `danger ${styles.danger}` : "primary"
            }
            disabled={unavailable || !reason.trim() || reason.length > 2000}
            icon={
              busy ? (
                <LoaderCircle size={16} className="spin" />
              ) : target === "paused" ? (
                <Pause size={16} />
              ) : target === "unpublished" ? (
                <CloudOff size={16} />
              ) : (
                <Play size={16} />
              )
            }
          >
            {busy
              ? t("Updating availability…")
              : t("Confirm: {0}", { 0: actionLabel(target) })}
          </Button>
        )}
      </div>
    </form>
  );
  const content = (
    <>
      <p className={styles.scope}>{app.name}</p>
      {feedback}
      {summary}
      {(!version || !target) && metadata}
      <p className="muted small">
        {t(
          "Publication stores an immutable version. Serving availability is a separate control, not production activation.",
        )}
      </p>
      {!admin && (
        <MessageBar intent="info">
          {t(
            "Changing availability requires this workspace’s developer account. You can inspect the status and history.",
          )}
        </MessageBar>
      )}
      {app.published_version === 0 && (
        <MessageBar intent="info">
          {t(
            "Publish a version before managing availability. Saving a draft does not publish it.",
          )}
        </MessageBar>
      )}
      {target && version ? (
        confirmation
      ) : (
        <div className={styles.actions}>
          {record &&
            (["paused", "active", "unpublished"] as const)
              .filter(
                (state) =>
                  state !== record.availability.state &&
                  (record.availability.state !== "unpublished" ||
                    state === "active"),
              )
              .map((state) => (
                <Button
                  key={state}
                  id={`${id}-action-${state}`}
                  disabled={unavailable}
                  className={
                    state === "unpublished" ? styles.danger : undefined
                  }
                  icon={
                    state === "paused" ? (
                      <Pause size={16} />
                    ) : state === "unpublished" ? (
                      <CloudOff size={16} />
                    ) : (
                      <Play size={16} />
                    )
                  }
                  onClick={() => {
                    setError("");
                    setNotice("");
                    setTarget(state);
                  }}
                >
                  {actionLabel(state)}
                </Button>
              ))}
          {reloadButton}
        </div>
      )}
    </>
  );
  if (version)
    return (
      <Modal
        busy={busy}
        onClose={() => {
          if (!busy) onClose?.();
        }}
        frame={false}
        className={styles.dialog}
        aria-labelledby={`${id}-title`}
        aria-describedby={target ? `${id}-impact` : undefined}
      >
        <div className={styles.root}>
          <h2 id={`${id}-title`}>
            {target
              ? t("{0} — {1}", { 0: actionLabel(target), 1: scope })
              : scope}
          </h2>
          {content}
          <div className={styles.actions}>
            <Button
              id={`${id}-close`}
              disabled={busy}
              onClick={onClose}
              icon={<X size={16} />}
            >
              {t("Close")}
            </Button>
          </div>
        </div>
      </Modal>
    );
  return (
    <>
      <Card
        as="section"
        className={`card ${styles.root}`}
        aria-labelledby={`${id}-card-title`}
        aria-busy={loading || busy}
      >
        <h2 id={`${id}-card-title`}>{scope}</h2>
        {content}
      </Card>
      {target && (
        <Modal
          busy={busy}
          onClose={() => setTarget(null)}
          frame={false}
          className={styles.dialog}
          aria-labelledby={`${id}-title`}
          aria-describedby={`${id}-impact`}
        >
          <h2 id={`${id}-title`}>
            {t("{0} — {1}", { 0: actionLabel(target), 1: scope })}
          </h2>
          <p className={styles.scope}>{app.name}</p>
          {summary}
          {feedback}
          {confirmation}
        </Modal>
      )}
    </>
  );
}
