"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ControlClient } from "@servinexa/api-client";
import type {
  CommerceCheckoutView,
  CommerceCommand,
} from "@servinexa/contracts";
import { useLocale } from "../lib/i18n";
import { commercialAmount } from "../lib/commercial-format";
import { Badge, Button, Link, MessageBar } from "./ui";
import TechnicalDetails from "./technical-details";

const labels: Record<CommerceCommand, string> = {
  "checkout.create": "Create checkout",
  "payment.verify": "Verify payment",
  "stock.commit": "Commit reserved stock",
  "checkout.cancel": "Cancel checkout and release stock",
  "stock.sync": "Sync Meta stock",
};
function newestCheckout(
  current?: CommerceCheckoutView,
  incoming?: CommerceCheckoutView,
) {
  if (!current) return incoming;
  if (!incoming || current.revision > incoming.revision) return current;
  if (incoming.revision > current.revision) return incoming;
  return incoming.operation.state === "unknown" ? incoming : current;
}

export default function CommerceCheckout({
  client,
  root,
  reference,
  initial,
  enabled,
  editable,
  historyRefresh = 0,
  historyAttempt,
  requestLabel,
}: {
  client: ControlClient;
  root: string;
  reference: string;
  initial?: CommerceCheckoutView;
  enabled: boolean;
  editable: boolean;
  historyRefresh?: number;
  historyAttempt?: { readonly current: number };
  requestLabel?: string;
}) {
  const { t, date, language } = useLocale();
  const [localView, setView] = useState(initial);
  const view = newestCheckout(localView, initial);
  const recordName =
    requestLabel ?? t("Checkout for request {0}", { 0: reference });
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(false);
  const generation = useRef(0);
  const failedHistoryAttempt = useRef<number | null>(null);
  const [, refreshExpiration] = useState(0);
  const expiresAt = view?.snapshot?.expires_at;
  useLayoutEffect(() => {
    generation.current++;
    setView(initial);
    setBusy(false);
    setError(false);
    failedHistoryAttempt.current = null;
    return () => {
      generation.current++;
    };
  }, [client, root, reference]);
  useEffect(() => {
    setView((current) => newestCheckout(current, initial));
  }, [initial]);
  useEffect(() => {
    if (
      failedHistoryAttempt.current !== null &&
      historyRefresh > failedHistoryAttempt.current
    ) {
      failedHistoryAttempt.current = null;
      setError(false);
    }
  }, [historyRefresh]);
  useEffect(() => {
    if (expiresAt === undefined) return;
    const expiresAtMilliseconds = expiresAt * 1000;
    let timer: ReturnType<typeof setTimeout>;
    function schedule() {
      const remaining = expiresAtMilliseconds - Date.now();
      if (remaining <= 0) {
        refreshExpiration((value) => value + 1);
      } else {
        timer = setTimeout(schedule, Math.min(remaining, 2_147_483_647));
      }
    }
    schedule();
    return () => clearTimeout(timer);
  }, [client, root, reference, expiresAt]);
  async function run(command: CommerceCommand | "reconcile") {
    if (busy || !editable || !enabled) return;
    if (
      !window.confirm(
        t(
          'Confirm "{0}" for "{1}"? This calls the approved commerce provider and may change payment or stock. No card details are handled by Servinexa.',
          {
            0: t(
              command === "reconcile" ? "Reconcile operation" : labels[command],
            ),
            1: recordName,
          },
        ),
      )
    )
      return;
    const current = generation.current;
    setBusy(true);
    setError(false);
    failedHistoryAttempt.current = null;
    try {
      const result = await client.request<CommerceCheckoutView>(
        `${root}/requests/${reference}/checkout${command === "reconcile" ? "/reconcile" : ""}`,
        command === "reconcile"
          ? { confirmProviderCalls: true }
          : {
              confirmProviderCalls: true,
              command,
              request_id: crypto.randomUUID().replaceAll("-", ""),
              expected_revision: view?.revision ?? 0,
            },
      );
      if (current === generation.current)
        setView((value) => newestCheckout(value, result));
    } catch {
      if (current === generation.current) {
        failedHistoryAttempt.current =
          historyAttempt?.current ?? historyRefresh;
        setError(true);
      }
    } finally {
      if (current === generation.current) setBusy(false);
    }
  }
  if (!enabled && !view) return null;
  const snapshot = view?.snapshot;
  const expired = !!snapshot && snapshot.expires_at <= Date.now() / 1000;
  const unknown = view?.operation.state === "unknown";
  const commands: CommerceCommand[] = !snapshot
    ? ["checkout.create"]
    : snapshot.stock === "released"
      ? []
      : snapshot.stock === "committed"
        ? snapshot.catalog === "pending"
          ? ["stock.sync"]
          : []
        : snapshot.payment === "paid"
          ? ["stock.commit"]
          : ["payment.verify", "checkout.cancel"];
  return (
    <section aria-label={t("Checkout for request {0}", { 0: reference })}>
      <h6>{t("Checkout, payment and stock")}</h6>
      <p>
        {t(
          "The merchant system sets the total and reserves stock. A checkout link or browser return is not proof of payment.",
        )}
      </p>
      {snapshot && (
        <>
          <p>
            {commercialAmount(
              snapshot.amount_minor,
              snapshot.currency,
              snapshot.minor_unit_exponent,
              language,
            )}
          </p>
          <p>
            {t("Checkout expires")}: {date(snapshot.expires_at)}
          </p>
          {expired && <Badge>{t("Checkout expired")}</Badge>}
          <Badge
            color={
              snapshot.payment === "paid"
                ? "success"
                : snapshot.payment === "failed"
                  ? "danger"
                  : "subtle"
            }
          >
            {t(
              snapshot.payment === "paid"
                ? "Payment verified"
                : snapshot.payment === "failed"
                  ? "Payment failed"
                  : "Payment not verified",
            )}
          </Badge>
          <Badge color={snapshot.stock === "committed" ? "success" : "subtle"}>
            {t(
              snapshot.stock === "committed"
                ? "Stock committed"
                : snapshot.stock === "released"
                  ? "Stock released"
                  : "Stock reserved",
            )}
          </Badge>
          {snapshot.catalog && (
            <Badge
              color={snapshot.catalog === "updated" ? "success" : "subtle"}
            >
              {t(
                snapshot.catalog === "updated"
                  ? "Meta stock updated"
                  : "Meta stock sync pending",
              )}
            </Badge>
          )}
          {snapshot.stock === "reserved" &&
            snapshot.payment !== "paid" &&
            !expired && (
              <p>
                <Link
                  href={snapshot.checkout_url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {t("Open hosted checkout in a new tab")}
                </Link>
              </p>
            )}
          <TechnicalDetails
            id={snapshot.order_id}
            label={t("Merchant order ID")}
            name={recordName}
          />
          <TechnicalDetails
            id={snapshot.checkout_id}
            label={t("Checkout ID")}
            name={recordName}
          />
        </>
      )}
      {unknown && (
        <MessageBar role="status" intent="info">
          {t(
            "Outcome unknown. Do not retry the write. Reconcile this operation with the provider.",
          )}
        </MessageBar>
      )}
      {view?.operation.state === "rejected" && (
        <MessageBar intent="warning">
          {t(
            "The provider rejected the operation without applying it. Review the request and current stock before another attempt.",
          )}
        </MessageBar>
      )}
      {error && (
        <MessageBar role="alert" intent="error">
          {t(
            "The operation result could not be loaded. Reload order requests before taking another action.",
          )}
        </MessageBar>
      )}
      {(!editable || !enabled) && (
        <p>
          {t(
            "Commerce actions require the workspace Developer account and a current approved provider configuration.",
          )}
        </p>
      )}
      {view && (
        <TechnicalDetails
          id={view.operation.id}
          label={t("Operation ID")}
          name={recordName}
        />
      )}
      {unknown ? (
        <Button
          type="button"
          disabled={busy || error || !editable || !enabled}
          onClick={() => void run("reconcile")}
        >
          {t("Reconcile operation")}
        </Button>
      ) : (
        commands.map((command) => (
          <Button
            type="button"
            key={command}
            disabled={busy || error || !editable || !enabled}
            onClick={() => void run(command)}
          >
            {t(labels[command])}
          </Button>
        ))
      )}
    </section>
  );
}
