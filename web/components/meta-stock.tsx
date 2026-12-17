"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ControlClient } from "@servinexa/api-client";
import type {
  MetaCommerceCatalogPage,
  MetaStockUpdate,
} from "@servinexa/contracts";
import { useLocale } from "../lib/i18n";
import { Badge, Button, MessageBar } from "./ui";
import TechnicalDetails from "./technical-details";

export function newestMetaStockUpdate(
  current?: MetaStockUpdate,
  incoming?: MetaStockUpdate,
) {
  if (!current) return incoming;
  if (!incoming || current.revision > incoming.revision) return current;
  if (incoming.revision > current.revision) return incoming;
  if (current.state === "unknown" && incoming.state !== "unknown")
    return current;
  if (incoming.state === "unknown" && current.state !== "unknown")
    return incoming;
  return (incoming.observed_at ?? -Infinity) >
    (current.observed_at ?? -Infinity)
    ? incoming
    : current;
}

export function MetaAvailability({
  client,
  root,
  product,
  editable,
  enabled,
  onUpdate,
}: {
  client: ControlClient;
  root: string;
  product: MetaCommerceCatalogPage["products"][number];
  editable: boolean;
  enabled: boolean;
  onUpdate?: (update: MetaStockUpdate) => void;
}) {
  const { t, date } = useLocale();
  const [localView, setView] = useState(product.stock_update),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(false);
  const [observation, setObservation] = useState<{
    product: typeof product;
    availability: string;
  }>();
  const view = newestMetaStockUpdate(localView, product.stock_update);
  const latest = useRef({ product, view });
  latest.current = { product, view };
  // Catalog responses are newer readings than their historical stock metadata.
  const availability =
    observation?.product === product
      ? observation.availability
      : product.availability;
  const generation = useRef(0);
  useEffect(() => {
    generation.current++;
    setView(product.stock_update);
    setObservation(undefined);
    setBusy(false);
    setError(false);
    return () => {
      generation.current++;
    };
  }, [client, root, product.id]);
  useEffect(() => {
    setView((current) => newestMetaStockUpdate(current, product.stock_update));
    setError(false);
  }, [product]);
  async function run(target: MetaStockUpdate["availability"] | "observe") {
    if (busy || !editable || !enabled) return;
    if (
      !window.confirm(
        target === "observe"
          ? t(
              "Read Meta availability for {0}? This cannot resolve an uncertain write.",
              { 0: product.name },
            )
          : t(
              "Set {0} to {1} in Meta? This does not reserve units or confirm payment.",
              {
                0: product.name,
                1: t(
                  target === "in stock"
                    ? "Available in Meta"
                    : "Unavailable in Meta",
                ),
              },
            ),
      )
    )
      return;
    const current = generation.current;
    setBusy(true);
    setError(false);
    try {
      const result = await client.request<MetaStockUpdate>(
        `${root}/products/${product.id}/availability${target === "observe" ? "/observe" : ""}`,
        target === "observe"
          ? { confirmProviderCalls: true }
          : {
              request_id: crypto.randomUUID().replaceAll("-", ""),
              expected_revision: view?.revision ?? 0,
              retailer_id: product.retailerId,
              expected_availability: availability,
              availability: target,
              confirmProviderCalls: true,
            },
      );
      if (current === generation.current) {
        const merged = newestMetaStockUpdate(latest.current.view, result);
        if (merged === result) {
          latest.current.view = result;
          setView((value) => newestMetaStockUpdate(value, result));
          if (result.observed_availability !== undefined) {
            setObservation({
              product: latest.current.product,
              availability: result.observed_availability,
            });
          }
          onUpdate?.(result);
        }
      }
    } catch {
      if (current === generation.current) setError(true);
    } finally {
      if (current === generation.current) setBusy(false);
    }
  }
  if (!enabled && !view) return null;
  const unknown = view?.state === "unknown",
    refresh = view?.state === "accepted" && view.observed_at === undefined;
  return (
    <section aria-label={t("Meta availability for {0}", { 0: product.name })}>
      <p>
        {t(
          "Availability changes do not reserve quantities or prevent concurrent sales. Check physical stock before checkout.",
        )}
      </p>
      {view?.state === "accepted" && (
        <MessageBar intent="info">
          {t(
            "Meta accepted the availability update. WhatsApp may refresh later.",
          )}
        </MessageBar>
      )}
      {view?.state === "not_sent" && (
        <MessageBar intent="warning">
          {t(
            "The availability update was not executed. Refresh the catalog and check access, product identity and current availability.",
          )}
        </MessageBar>
      )}
      {unknown && (
        <MessageBar intent="warning" role="status">
          {t(
            "Update outcome unknown. Further writes are blocked. A stock read cannot prove that the original write will not execute later; operator recovery is required.",
          )}
        </MessageBar>
      )}
      {view?.observed_availability !== undefined && (
        <p>
          {t("Meta last reported: {0}", { 0: view.observed_availability })}{" "}
          {view.observed_at !== undefined && date(view.observed_at)}
        </p>
      )}
      {view && (
        <TechnicalDetails
          id={view.operation_id}
          label={t("Operation ID")}
          name={product.name}
        />
      )}
      {error && (
        <MessageBar intent="error" role="alert">
          {t("Result unavailable. Reload the catalog before another update.")}
        </MessageBar>
      )}
      {!unknown &&
        !refresh &&
        (["in stock", "out of stock"] as const).map((target) => (
          <Button
            key={target}
            type="button"
            disabled={busy || error || !editable || !enabled}
            onClick={() => void run(target)}
          >
            {t(
              target === "in stock"
                ? "Mark {0} as available"
                : "Mark {0} as unavailable",
              { 0: product.name },
            )}
          </Button>
        ))}
      {view && (
        <Button
          type="button"
          disabled={busy || !editable || !enabled}
          onClick={() => void run("observe")}
        >
          {t("Refresh Meta availability for {0}", { 0: product.name })}
        </Button>
      )}
    </section>
  );
}

function newestCheck(
  current?: { checked_at: number },
  incoming?: { checked_at: number },
) {
  return !current || (incoming && incoming.checked_at > current.checked_at)
    ? incoming
    : current;
}

export function SellerStockCheck({
  client,
  root,
  reference,
  initial,
  enabled,
  editable,
  historyRefresh = 0,
  historyAttempt,
}: {
  client: ControlClient;
  root: string;
  reference: string;
  initial?: { checked_at: number };
  enabled: boolean;
  editable: boolean;
  historyRefresh?: number;
  historyAttempt?: { readonly current: number };
}) {
  const { t, date } = useLocale();
  const [localCheck, setCheck] = useState(initial),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(false);
  const check = newestCheck(localCheck, initial);
  const generation = useRef(0);
  const failedHistoryAttempt = useRef<number | null>(null);
  useLayoutEffect(() => {
    generation.current++;
    setCheck(initial);
    setBusy(false);
    setError(false);
    failedHistoryAttempt.current = null;
    return () => {
      generation.current++;
    };
  }, [client, root, reference]);
  useEffect(() => {
    setCheck((current) => newestCheck(current, initial));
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
  async function record() {
    if (
      busy ||
      !enabled ||
      !editable ||
      !window.confirm(
        t(
          "I physically checked the requested quantities. Record this check? This does not reserve stock or confirm payment.",
        ),
      )
    )
      return;
    const current = generation.current;
    setBusy(true);
    setError(false);
    failedHistoryAttempt.current = null;
    try {
      const result = await client.request<{ checked_at: number }>(
        `${root}/requests/${reference}/stock-check`,
        {
          request_id: crypto.randomUUID().replaceAll("-", ""),
          confirmPhysicalAvailability: true,
        },
      );
      if (current === generation.current)
        setCheck((value) => newestCheck(value, result));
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
  if (!enabled && !check) return null;
  return (
    <section
      aria-label={t("Seller stock check for request {0}", { 0: reference })}
    >
      <p>
        {t(
          "Seller confirmation is a dated manual check, not a reservation, accepted order or payment.",
        )}
      </p>
      {check && (
        <div>
          <Badge>{t("Seller stock check recorded")}</Badge>{" "}
          {date(check.checked_at)}
        </div>
      )}
      {error && (
        <MessageBar intent="error" role="alert">
          {t("Stock check could not be recorded. Reload order requests.")}
        </MessageBar>
      )}
      <Button
        type="button"
        disabled={busy || error || !enabled || !editable}
        onClick={() => void record()}
      >
        {t("Record physical stock check")}
      </Button>
    </section>
  );
}
