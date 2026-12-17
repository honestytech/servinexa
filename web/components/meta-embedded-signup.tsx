"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  MetaOnboardingClient,
  type JsonApi,
  type MetaSignupLaunch,
  type MetaSignupView,
} from "@servinexa/api-client";
import {
  launchMetaSignup,
  prepareMetaSdk,
  trustedMetaSignupEvent,
} from "../lib/meta-embedded-signup";
import { useLocale } from "../lib/i18n";
import { Button, Card, MessageBar } from "./ui";
import TechnicalDetails from "./technical-details";
import styles from "./scoped-production.module.css";
import layout from "./applications-actions.module.css";

const statusMessage: Record<MetaSignupView["status"], string> = {
  pending: "Awaiting explicit customer authorization.",
  recovery_required:
    "Provider outcome is uncertain. Contact an Operator for investigation. Do not retry the exchange or assume connection.",
  ready_to_commit:
    "Provider verification is recorded; only the local connection commit remains. No provider operation will be repeated.",
  connected:
    "Receive-only connection saved. Provider approval, workspace qualification and Production activation are still separate.",
  cancelled:
    "This local onboarding session was cancelled. Remote permissions were not revoked.",
  expired: "This onboarding session expired. No activation is implied.",
};

export default function MetaEmbeddedSignup({
  api,
  tenant,
  app,
  actor,
  developer,
  onConnected,
}: {
  api: JsonApi;
  tenant: string;
  app: string;
  actor: string;
  developer: boolean;
  onConnected?: () => void;
}) {
  const { t, date } = useLocale();
  const client = useMemo(
    () => new MetaOnboardingClient(api, tenant, app),
    [api, tenant, app],
  );
  const key = `servinexa-meta-onboarding:${tenant}:${app}:${actor}`;
  const [view, setView] = useState<MetaSignupView | null>(null);
  const [restoreId, setRestoreId] = useState<string | null>(null);
  const [launch, setLaunch] = useState<MetaSignupLaunch | null>(null);
  const [busy, setBusy] = useState(false);
  const [sdkReady, setSdkReady] = useState(false);
  const [hasCode, setHasCode] = useState(false);
  const [error, setError] = useState(false);
  const [progress, setProgress] = useState(false);
  const code = useRef<string | null>(null);
  const current = useRef(0);
  const launching = useRef(false);
  useEffect(() => {
    const attempt = ++current.current;
    let id: string | null = null;
    try {
      id = sessionStorage.getItem(key);
    } catch {
      // Storage is optional; authorization is never recovered from it.
    }
    if (id) {
      setRestoreId(id);
      setBusy(true);
      void client
        .status(id)
        .then((value) => {
          if (attempt === current.current) setView(value);
        })
        .catch(() => {
          if (attempt === current.current) setError(true);
        })
        .finally(() => {
          if (attempt === current.current) setBusy(false);
        });
    }
    const receive = (event: MessageEvent) => {
      if (launching.current && trustedMetaSignupEvent(event)) setProgress(true);
    };
    window.addEventListener("message", receive);
    return () => {
      current.current++;
      code.current = null;
      launching.current = false;
      window.removeEventListener("message", receive);
    };
  }, [client, key]);
  async function refresh() {
    const id = view?.id ?? restoreId;
    if (!id) return;
    const attempt = current.current;
    setBusy(true);
    setError(false);
    try {
      const value = await client.status(id);
      if (attempt === current.current) {
        setView(value);
        if (value.status === "connected" && view?.status !== "connected")
          onConnected?.();
      }
    } catch {
      if (attempt === current.current) setError(true);
    } finally {
      if (attempt === current.current) setBusy(false);
    }
  }
  async function start() {
    if (
      !window.confirm(
        t(
          "Prepare customer-authorized Meta signup? Meta will open only after you choose Launch. No workspace or Production approval is granted.",
        ),
      )
    )
      return;
    const attempt = current.current;
    setBusy(true);
    setError(false);
    setProgress(false);
    code.current = null;
    setHasCode(false);
    try {
      const value = await client.start();
      if (attempt !== current.current) return;
      setView(value);
      setRestoreId(value.id);
      setLaunch(value);
      try {
        sessionStorage.setItem(key, value.id);
      } catch {
        // The current in-memory session remains usable without storage.
      }
      await prepareMetaSdk();
      if (attempt === current.current) setSdkReady(true);
    } catch {
      if (attempt === current.current) setError(true);
    } finally {
      if (attempt === current.current) setBusy(false);
    }
  }
  async function complete() {
    if (
      !view ||
      !launch ||
      !code.current ||
      !window.confirm(
        t(
          view.status === "ready_to_commit"
            ? "Commit the verified receive-only connection locally? No provider operation will be repeated."
            : "Authorize code exchange, Meta asset verification and webhook subscription? This saves a receive-only connection, not permission to send or activate Production.",
        ),
      )
    )
      return;
    const attempt = current.current;
    setBusy(true);
    setError(false);
    try {
      const value = await client.complete(view.id, launch.state, code.current);
      if (attempt !== current.current) return;
      setView(value);
      if (value.status === "connected") onConnected?.();
      if (value.status !== "ready_to_commit") {
        code.current = null;
        setHasCode(false);
      }
    } catch {
      if (attempt !== current.current) return;
      setError(true);
      // Reconcile by a read, never by redispatching an uncertain provider call.
      try {
        const value = await client.status(view.id);
        if (attempt === current.current) {
          setView(value);
          if (value.status === "connected") onConnected?.();
          if (value.status !== "ready_to_commit") {
            code.current = null;
            setHasCode(false);
          }
        }
      } catch {
        if (attempt === current.current) {
          code.current = null;
          setHasCode(false);
          setView({ ...view, status: "recovery_required" });
        }
      }
    } finally {
      if (attempt === current.current) setBusy(false);
    }
  }
  return (
    <Card as="section" className={`card ${styles.panel}`} aria-busy={busy}>
      <header className={layout.connectionHeader}>
        <h3>{t("Connect Meta with Embedded Signup")}</h3>
        <p>
          {t(
            "Use your customer business account to authorize Meta access. No messages, phone registration, payment setup or Production activation are performed.",
          )}
        </p>
      </header>
      <ol className={layout.steps} aria-label={t("Meta connection steps")}>
        {["Prepare signup", "Authorize with Meta", "Save connection"].map(
          (label, index) => {
            const step =
              view?.status === "connected"
                ? 0
                : hasCode ||
                    view?.status === "ready_to_commit" ||
                    view?.status === "recovery_required"
                  ? 3
                  : view?.status === "pending"
                    ? 2
                    : 1;
            return (
              <li
                key={label}
                aria-current={step === index + 1 ? "step" : undefined}
              >
                <span className={layout.stepNumber} aria-hidden="true">
                  {index + 1}
                </span>
                <span>{t(label)}</span>
              </li>
            );
          },
        )}
      </ol>
      {!developer && (
        <p>{t("Only a Developer can authorize customer Meta onboarding.")}</p>
      )}
      {error && (
        <MessageBar intent="warning">
          {t(
            "Meta onboarding could not be confirmed. Refresh the session status; no successful provider operation is assumed.",
          )}
        </MessageBar>
      )}
      {view && (
        <>
          <p role="status">{t(statusMessage[view.status])}</p>
          <p>
            {t("Session expiry")}: {date(view.expiresAt)}
          </p>
          <TechnicalDetails
            id={view.id}
            label={t("Onboarding session ID")}
            name={t("Meta connection")}
          />
          {view.assets && (
            <>
              <TechnicalDetails
                id={view.assets.wabaId}
                label={t("WhatsApp Business Account ID")}
                name={t("Meta connection")}
              />
              <TechnicalDetails
                id={view.assets.phoneNumberId}
                label={t("Phone number ID")}
                name={t("Meta connection")}
              />
            </>
          )}
        </>
      )}
      {!view && restoreId && (
        <TechnicalDetails
          id={restoreId}
          label={t("Onboarding session ID")}
          name={t("Meta connection")}
        />
      )}
      <div className={layout.signupActions}>
        {(view || restoreId) && (
          <Button
            disabled={busy}
            className="secondary"
            onClick={() => void refresh()}
          >
            {t("Refresh onboarding status")}
          </Button>
        )}
        {developer && (
          <>
            {((!view && !restoreId) ||
              ["cancelled", "expired", "connected"].includes(
                view?.status ?? "",
              )) && (
              <Button
                className="primary"
                disabled={busy}
                onClick={() => void start()}
              >
                {t("Prepare Meta signup")}
              </Button>
            )}
            {view?.status === "pending" && launch && !hasCode && (
              <Button
                className="primary"
                disabled={
                  busy || !sdkReady || launch.expiresAt * 1000 <= Date.now()
                }
                onClick={() => {
                  const attempt = current.current;
                  setBusy(true);
                  setError(false);
                  launching.current = true;
                  launchMetaSignup(launch, (value) => {
                    if (attempt !== current.current || !launching.current)
                      return;
                    launching.current = false;
                    setBusy(false);
                    code.current = value;
                    setHasCode(!!value);
                    if (!value) setError(true);
                  });
                }}
              >
                {t("Launch Meta signup")}
              </Button>
            )}
            {hasCode &&
              (view?.status === "pending" ||
                view?.status === "ready_to_commit") && (
                <Button
                  className="primary"
                  disabled={busy}
                  onClick={() => void complete()}
                >
                  {t(
                    view.status === "ready_to_commit"
                      ? "Retry local connection commit"
                      : "Confirm Meta verification and subscription",
                  )}
                </Button>
              )}
            {view?.status === "ready_to_commit" && !hasCode && (
              <p>
                {t(
                  "This browser no longer holds the authorization context. Contact an Operator; do not repeat the provider exchange.",
                )}
              </p>
            )}
            {view?.status === "pending" && (
              <Button
                disabled={busy}
                className="secondary"
                onClick={async () => {
                  if (
                    !window.confirm(
                      t(
                        "Cancel this local onboarding session? This does not revoke remote Meta permissions.",
                      ),
                    )
                  )
                    return;
                  const attempt = current.current;
                  setBusy(true);
                  launching.current = false;
                  code.current = null;
                  setHasCode(false);
                  try {
                    const value = await client.cancel(view.id);
                    if (attempt === current.current) {
                      setView(value);
                      setLaunch(null);
                    }
                  } catch {
                    if (attempt === current.current) setError(true);
                  } finally {
                    if (attempt === current.current) setBusy(false);
                  }
                }}
              >
                {t("Cancel Meta signup")}
              </Button>
            )}
          </>
        )}
        {progress && (
          <p>
            {t(
              "Meta signup window finished. Confirm verification separately; window completion is not connection approval.",
            )}
          </p>
        )}
      </div>
    </Card>
  );
}
