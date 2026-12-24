"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ControlClient } from "@servinexa/api-client";
import type {
  MetaCommerceCatalogPage,
  MetaCommerceRequestPage,
  MetaCommerceStatus,
} from "@servinexa/contracts";
import { useLocale } from "../lib/i18n";
import { Button, MessageBar } from "./ui";
import TechnicalDetails from "./technical-details";
import CommerceCheckout from "./commerce-checkout";
import MetaCommerceSettingsPanel from "./meta-commerce-settings";
import MetaCommerceSettingsHistory from "./meta-commerce-settings-history";
import MetaCommerceBinding from "./meta-commerce-binding";
import {
  MetaAvailability,
  newestMetaStockUpdate,
  SellerStockCheck,
} from "./meta-stock";

export default function MetaCommerce({
  client,
  application,
  connection,
  editable,
  binding,
  onBindingSaved,
  onDirtyChange,
  onActivityChange,
}: {
  client: ControlClient;
  application: string;
  connection: string;
  editable: boolean;
  binding?: { binding_id: string; publication_id: string };
  onBindingSaved?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
  onActivityChange?: (pending: boolean) => void;
}) {
  const { t, date, number } = useLocale();
  const [status, setStatus] = useState<MetaCommerceStatus>();
  const [requests, setRequests] = useState<MetaCommerceRequestPage>();
  const [historyRefresh, setHistoryRefresh] = useState(0);
  // Failures read the started attempt synchronously, not the last rendered result.
  const historyAttempt = useRef(0);
  const [catalog, setCatalog] = useState<MetaCommerceCatalogPage>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [statusError, setStatusError] = useState(false);
  const generation = useRef(0);
  const statusRequest = useRef(0);
  const root = `/connect/apps/${application}/providers/${connection}/commerce`;
  const refreshStatus = useCallback(async () => {
    const current = generation.current;
    const attempt = ++statusRequest.current;
    setStatusError(false);
    try {
      const value = await client.request<MetaCommerceStatus>(root);
      if (current === generation.current && attempt === statusRequest.current)
        setStatus(value);
    } catch {
      if (current === generation.current && attempt === statusRequest.current)
        setStatusError(true);
    }
  }, [client, root]);
  useEffect(() => {
    generation.current++;
    setStatus(undefined);
    setRequests(undefined);
    setHistoryRefresh(0);
    historyAttempt.current = 0;
    setCatalog(undefined);
    setError(false);
    setStatusError(false);
    setBusy(false);
    void refreshStatus();
    return () => {
      generation.current++;
    };
  }, [client, root, refreshStatus]);
  async function load(kind: "catalog" | "requests", next = false) {
    if (busy) return;
    if (
      kind === "catalog" &&
      !window.confirm(
        t(
          "Read the connected Meta catalog now? This calls Meta using this connection. No products or messages will be changed.",
        ),
      )
    )
      return;
    const current = generation.current;
    const attempt = kind === "requests" ? ++historyAttempt.current : 0;
    setBusy(true);
    setError(false);
    try {
      if (kind === "catalog") {
        const page = await client.request<MetaCommerceCatalogPage>(
          root + "/catalog",
          {
            confirmProviderCalls: true,
            ...(next && catalog?.after ? { after: catalog.after } : {}),
          },
        );
        if (current === generation.current)
          setCatalog((previous) => {
            const known = new Map(
              previous?.products.map((product) => [
                product.id,
                product.stock_update,
              ]),
            );
            return {
              ...page,
              products: page.products.map((product) => ({
                ...product,
                stock_update: newestMetaStockUpdate(
                  known.get(product.id),
                  product.stock_update,
                ),
              })),
            };
          });
      } else {
        const page = await client.request<MetaCommerceRequestPage>(
          root +
            "/requests" +
            (next && requests?.next_cursor
              ? "?cursor=" + encodeURIComponent(requests.next_cursor)
              : ""),
        );
        if (current === generation.current) {
          setRequests(page);
          setHistoryRefresh((value) => Math.max(value, attempt));
        }
      }
    } catch {
      if (current === generation.current) setError(true);
    } finally {
      if (current === generation.current) setBusy(false);
    }
  }
  if (!status) {
    return statusError ? (
      <section aria-label={t("WhatsApp catalog and requests")}>
        <h3>{t("WhatsApp catalog and requests")}</h3>
        <MessageBar role="alert" intent="error">
          {t(
            "Commerce information could not be loaded. Check access and connection readiness.",
          )}
        </MessageBar>
        <Button type="button" onClick={() => void refreshStatus()}>
          {t("Retry loading commerce information")}
        </Button>
      </section>
    ) : null;
  }
  if (
    !status.configured &&
    !status.has_requests &&
    !status.settings &&
    !status.settings_history?.total &&
    !status.settings_observations?.total &&
    !status.binding?.configured &&
    !status.binding?.proposal
  )
    return null;
  return (
    <section aria-label={t("WhatsApp catalog and requests")}>
      <h3>{t("WhatsApp catalog and requests")}</h3>
      {statusError && (
        <MessageBar role="alert" intent="error">
          {t(
            "Commerce information could not be loaded. Check access and connection readiness.",
          )}
          <Button type="button" onClick={() => void refreshStatus()}>
            {t("Retry loading commerce information")}
          </Button>
        </MessageBar>
      )}
      {status.binding && (
        <MetaCommerceBinding
          api={client}
          application={application}
          connection={connection}
          initial={status.binding}
          target={binding}
          editable={editable}
          onDirtyChange={onDirtyChange}
          onActivityChange={onActivityChange}
          onUncertain={onBindingSaved}
          onSaved={() => {
            void refreshStatus();
            onBindingSaved?.();
          }}
        />
      )}
      <p>
        {t(
          "Submitted carts are requests only. Prices, stock, order acceptance and payment must be verified by the seller.",
        )}
      </p>
      {status.catalog_id && (
        <TechnicalDetails
          id={status.catalog_id}
          label={t("Catalog ID")}
          name={t("WhatsApp catalog and requests")}
        />
      )}
      {error && (
        <MessageBar role="alert" intent="error">
          {t(
            "Commerce information could not be loaded. Check access and connection readiness.",
          )}
        </MessageBar>
      )}
      {(status.settings_configured || status.settings) && (
        <MetaCommerceSettingsPanel
          key={root}
          client={client}
          root={root}
          initial={status.settings}
          context={status.settings_context}
          editable={editable}
          readable={status.settings_configured === true}
          writable={status.settings_write_configured === true}
          onStatus={setStatus}
        />
      )}
      {(status.settings_history || status.settings_observations) && (
        <MetaCommerceSettingsHistory
          key={root + "/settings/history"}
          client={client}
          root={root}
          initial={status.settings_history}
          observations={status.settings_observations}
        />
      )}
      <Button
        type="button"
        disabled={busy || !editable || !status.configured}
        onClick={() => void load("catalog")}
      >
        {t("Read Meta catalog")}
      </Button>
      {!editable && (
        <div>
          {t(
            "Reading Meta requires the workspace Developer account and confirmation.",
          )}
          {status.availability_configured && (
            <p>
              {t(
                "Only a Developer can record stock checks or update Meta availability.",
              )}
            </p>
          )}
        </div>
      )}
      <Button
        type="button"
        disabled={busy}
        onClick={() => void load("requests")}
      >
        {t("Load order requests")}
      </Button>
      {catalog && (
        <section aria-label={t("Catalog products")}>
          <h4>{t("Catalog products")}</h4>
          {!catalog.products.length && <p>{t("No catalog products found.")}</p>}
          <ul>
            {catalog.products.map((product) => (
              <li key={product.id}>
                <strong>{product.name}</strong> — {product.price}{" "}
                {product.currency} — {product.availability}
                <TechnicalDetails
                  id={product.retailerId}
                  label={t("Retailer product ID")}
                  name={product.name}
                />
                <TechnicalDetails
                  id={product.id}
                  label={t("Product ID")}
                  name={product.name}
                />
                <MetaAvailability
                  client={client}
                  root={root}
                  product={product}
                  editable={editable}
                  enabled={!!status.availability_configured}
                  onUpdate={(update) =>
                    setCatalog(
                      (page) =>
                        page && {
                          ...page,
                          products: page.products.map((item) =>
                            item.id === product.id &&
                            newestMetaStockUpdate(item.stock_update, update) ===
                              update
                              ? {
                                  ...item,
                                  availability:
                                    update.observed_availability ??
                                    item.availability,
                                  stock_update: update,
                                }
                              : item,
                          ),
                        },
                    )
                  }
                />
              </li>
            ))}
          </ul>
          {catalog.hasMore && (
            <Button
              type="button"
              disabled={busy || !editable}
              onClick={() => void load("catalog", true)}
            >
              {t("Next products")}
            </Button>
          )}
        </section>
      )}
      {requests && (
        <section aria-label={t("Submitted order requests")}>
          <h4>{t("Submitted order requests")}</h4>
          {!requests.items.length && <p>{t("No order requests received.")}</p>}
          {requests.items.map((request, requestIndex) => {
            const requestLabel = t("Request received {0}", {
              0: number(requestIndex + 1),
            });
            return (
              <article key={request.reference}>
                <h5>{requestLabel}</h5>
                <p>{date(request.received_at)}</p>
                <TechnicalDetails
                  id={request.reference}
                  label={t("Request ID")}
                  name={requestLabel}
                />
                {request.text && <p>{request.text}</p>}
                <ul>
                  {request.items.map((item, index) => (
                    <li key={item.retailer_id}>
                      {t("Item {0}", { 0: number(index + 1) })}:{" "}
                      {number(item.quantity)} × {item.submitted_price}{" "}
                      {item.currency}
                      <TechnicalDetails
                        id={item.retailer_id}
                        label={t("Retailer product ID")}
                        name={t("{0}, item {1}", {
                          0: requestLabel,
                          1: number(index + 1),
                        })}
                      />
                    </li>
                  ))}
                </ul>
                {request.bsuid && (
                  <TechnicalDetails
                    id={request.bsuid}
                    label={t("Customer business-scoped ID")}
                    name={requestLabel}
                  />
                )}
                {request.phone && (
                  <TechnicalDetails
                    id={request.phone}
                    label={t("Customer phone number")}
                    name={requestLabel}
                  />
                )}
                <CommerceCheckout
                  client={client}
                  root={root}
                  reference={request.reference}
                  initial={request.checkout}
                  enabled={!!status.checkout_configured}
                  editable={editable}
                  historyRefresh={historyRefresh}
                  historyAttempt={historyAttempt}
                  requestLabel={requestLabel}
                />
                <SellerStockCheck
                  client={client}
                  root={root}
                  reference={request.reference}
                  initial={request.seller_stock_check}
                  enabled={!!status.availability_configured}
                  editable={editable}
                  historyRefresh={historyRefresh}
                  historyAttempt={historyAttempt}
                />
                {!status.checkout_configured && !request.checkout && (
                  <p>
                    {t(
                      "Payment integration is not configured. No checkout or payment will be started.",
                    )}
                  </p>
                )}
              </article>
            );
          })}
          {requests.next_cursor && (
            <Button
              type="button"
              disabled={busy}
              onClick={() => void load("requests", true)}
            >
              {t("Next requests")}
            </Button>
          )}
        </section>
      )}
    </section>
  );
}
