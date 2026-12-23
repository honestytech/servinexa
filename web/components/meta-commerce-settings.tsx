"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ControlClient } from "@servinexa/api-client";
import type {
  MetaCommerceSettings,
  MetaCommerceSettingsContext,
  MetaCommerceSettingsView,
  MetaCommerceStatus,
} from "@servinexa/contracts";
import { useLocale } from "../lib/i18n";
import { Badge, Button, MessageBar } from "./ui";
import TechnicalDetails from "./technical-details";

function newest(
  current?: MetaCommerceSettingsView,
  incoming?: MetaCommerceSettingsView,
): MetaCommerceSettingsView | undefined {
  if (!incoming) return current;
  if (!current || !sameContext(current.context, incoming.context))
    return incoming;
  if (current.revision > incoming.revision) return current;
  if (incoming.revision > current.revision) return incoming;
  if (
    current.update?.state === "unknown" &&
    incoming.update?.state !== "unknown"
  )
    return current;
  return incoming;
}

function sameContext(
  left?: MetaCommerceSettingsContext,
  right?: MetaCommerceSettingsContext,
) {
  return (
    left?.phone_number_id === right?.phone_number_id &&
    left?.provider_revision === right?.provider_revision
  );
}

export default function MetaCommerceSettingsPanel({
  client,
  root,
  initial,
  context,
  editable,
  readable,
  writable,
  onStatus,
}: {
  client: ControlClient;
  root: string;
  initial?: MetaCommerceSettingsView;
  context?: MetaCommerceSettingsContext;
  editable: boolean;
  readable: boolean;
  writable: boolean;
  onStatus?: (status: MetaCommerceStatus) => void;
}) {
  const { t, date } = useLocale();
  const [view, setView] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<"read" | "write">();
  const [statusError, setStatusError] = useState(false);
  const generation = useRef(0);
  const active = useRef(false);
  const failedRevision = useRef<number | undefined>(undefined);
  const latest = useRef(view);
  latest.current = view;
  const suppliedContext = context ?? initial?.context;
  const authority = suppliedContext ?? view?.context;
  useLayoutEffect(() => {
    generation.current++;
    setView(initial);
    setBusy(false);
    setError(undefined);
    setStatusError(false);
    active.current = false;
    failedRevision.current = undefined;
    return () => {
      generation.current++;
    };
  }, [
    client,
    root,
    suppliedContext?.phone_number_id,
    suppliedContext?.provider_revision,
  ]);
  useEffect(() => {
    setView((current) => newest(current, initial));
  }, [initial]);

  async function run(
    action: "read" | "status",
    change?: keyof MetaCommerceSettings,
  ) {
    if (active.current || (action === "read" && (!editable || !readable)))
      return;
    const currentView = latest.current;
    if (
      change &&
      (!writable ||
        error ||
        statusError ||
        !currentView?.observed ||
        !sameContext(currentView.context, authority) ||
        currentView.read_required ||
        currentView.update?.state === "unknown")
    )
      return;
    const target = change
      ? {
          [change]: !currentView!.observed![change],
        }
      : undefined;
    const label = target
      ? change === "is_cart_enabled"
        ? target.is_cart_enabled
          ? "Enable cart in WhatsApp"
          : "Disable cart in WhatsApp"
        : target.is_catalog_visible
          ? "Show catalog in WhatsApp"
          : "Hide catalog in WhatsApp"
      : undefined;
    if (
      action !== "status" &&
      !window.confirm(
        label
          ? t(
              'Confirm "{0}" for this business phone number? This changes Meta settings. No products or messages will be changed.',
              { 0: t(label) },
            )
          : t(
              "Read the WhatsApp cart and catalog settings now? This calls Meta. No settings or messages will be changed.",
            ),
      )
    )
      return;
    const scope = generation.current;
    active.current = true;
    setBusy(true);
    try {
      if (action === "status") {
        const status = await client.request<MetaCommerceStatus>(root);
        if (scope !== generation.current) return;
        const incoming = status.settings;
        setView((current) => newest(current, incoming));
        if (
          failedRevision.current !== undefined &&
          incoming &&
          (incoming.revision > failedRevision.current ||
            !sameContext(currentView?.context, incoming.context))
        )
          failedRevision.current = undefined;
        setError((current) =>
          current === "read" || failedRevision.current !== undefined
            ? current
            : undefined,
        );
        setStatusError(false);
        onStatus?.(status);
      } else {
        const result = await client.request<MetaCommerceSettingsView>(
          root + (target ? "/settings" : "/settings/read"),
          target
            ? {
                ...target,
                context: currentView!.context,
                request_id: crypto.randomUUID().replaceAll("-", ""),
                expected_revision: currentView!.revision,
                confirmProviderCalls: true,
              }
            : { confirmProviderCalls: true },
        );
        if (scope !== generation.current) return;
        if (!sameContext(currentView?.context, result.context))
          failedRevision.current = undefined;
        setView((current) => newest(current, result));
        setStatusError(false);
        setError(
          !target && failedRevision.current !== undefined ? "write" : undefined,
        );
      }
    } catch {
      if (scope === generation.current) {
        if (target) failedRevision.current = currentView!.revision;
        if (action === "status") setStatusError(true);
        else setError(target ? "write" : "read");
      }
    } finally {
      if (scope === generation.current) {
        active.current = false;
        setBusy(false);
      }
    }
  }

  const unknown = view?.update?.state === "unknown";
  const observation = sameContext(view?.context, authority)
    ? view?.observed
    : undefined;
  const blocked =
    busy ||
    !editable ||
    !readable ||
    !writable ||
    !!error ||
    statusError ||
    !view?.observed ||
    !sameContext(view?.context, authority) ||
    !!view?.read_required ||
    unknown;
  return (
    <section aria-label={t("WhatsApp shopping settings")}>
      <h4>{t("WhatsApp shopping settings")}</h4>
      {!observation ? (
        <p>{t("Not checked with Meta.")}</p>
      ) : (
        <>
          <dl>
            <div>
              <dt>{t("Shopping cart")}</dt>
              <dd>
                <Badge>
                  {t(observation.is_cart_enabled ? "Enabled" : "Disabled")}
                </Badge>{" "}
                <Button
                  type="button"
                  disabled={blocked}
                  onClick={() => void run("read", "is_cart_enabled")}
                >
                  {t(
                    observation.is_cart_enabled
                      ? "Disable cart in WhatsApp"
                      : "Enable cart in WhatsApp",
                  )}
                </Button>
              </dd>
            </div>
            <div>
              <dt>{t("Catalog visibility")}</dt>
              <dd>
                <Badge>
                  {t(observation.is_catalog_visible ? "Visible" : "Hidden")}
                </Badge>{" "}
                <Button
                  type="button"
                  disabled={blocked}
                  onClick={() => void run("read", "is_catalog_visible")}
                >
                  {t(
                    observation.is_catalog_visible
                      ? "Hide catalog in WhatsApp"
                      : "Show catalog in WhatsApp",
                  )}
                </Button>
              </dd>
            </div>
          </dl>
          {view?.observed_at !== undefined && (
            <p>{t("Meta last checked: {0}", { 0: date(view.observed_at) })}</p>
          )}
        </>
      )}
      {view?.update?.state === "accepted" && view.read_required && (
        <MessageBar intent="info">
          {t(
            "Meta accepted the settings update. Read the settings to verify their current values.",
          )}
        </MessageBar>
      )}
      {view?.update?.state === "not_sent" && view.read_required && (
        <MessageBar intent="warning">
          {t(
            "The settings update was not executed. Read the current settings before another change.",
          )}
        </MessageBar>
      )}
      {unknown && (
        <MessageBar intent="warning" role="status">
          {t(
            "Settings update outcome unknown. Further changes remain blocked. Reading settings cannot prove the original write will not execute later; no automatic recovery is available.",
          )}
        </MessageBar>
      )}
      {(error || statusError) && (
        <MessageBar intent="error" role="alert">
          {t(
            error === "read"
              ? "Settings could not be read. Previously observed values may be outdated."
              : "Settings result unavailable. Reload settings status before another change.",
          )}
        </MessageBar>
      )}
      <Button
        type="button"
        disabled={busy || !editable || !readable}
        onClick={() => void run("read")}
      >
        {t("Read WhatsApp settings")}
      </Button>{" "}
      <Button type="button" disabled={busy} onClick={() => void run("status")}>
        {t("Reload settings status")}
      </Button>
      {!editable && (
        <p>
          {t(
            "Only the workspace Developer can read or change WhatsApp settings.",
          )}
        </p>
      )}
      {!writable && editable && (
        <p>
          {t(
            "Changes to WhatsApp settings are not enabled for this connection.",
          )}
        </p>
      )}
      {view?.update && (
        <TechnicalDetails
          id={view.update.operation_id}
          label={t("Operation ID")}
          name={t("WhatsApp shopping settings")}
        />
      )}
    </section>
  );
}
