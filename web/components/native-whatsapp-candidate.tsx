"use client";

import { useCallback, useEffect, useState } from "react";
import {
  ScopedProductionClient,
  type ControlClient,
  type ProductionMenuSelection,
} from "@servinexa/api-client";
import type {
  ChannelBinding,
  ProviderConnection,
  StudioVersion,
} from "@servinexa/contracts";
import { useLocale } from "../lib/i18n";
import { Button, Card, Label, MessageBar, Select } from "./ui";
import ScopedProductionGrants from "./scoped-production-grants";
import MetaEmbeddedSignup from "./meta-embedded-signup";
import styles from "./applications-actions.module.css";
import MetaCommerce from "./meta-commerce";
import { loadControlPages } from "../lib/control-pages";

export default function NativeWhatsAppCandidate({
  client,
  appId,
  versions,
  publisher,
  providerKind = "twilio",
  tenant,
  actor,
  scopedProduction = false,
  metaOnboarding = false,
  historyAvailable = true,
  onDirtyChange,
  onActivityChange,
}: {
  client: ControlClient;
  appId: string;
  versions: Pick<StudioVersion, "id" | "version">[];
  publisher: boolean;
  providerKind?: "twilio" | "meta_cloud";
  tenant?: string;
  actor?: string;
  scopedProduction?: boolean;
  metaOnboarding?: boolean;
  historyAvailable?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
  onActivityChange?: (pending: boolean) => void;
}) {
  const { t } = useLocale();
  const meta = providerKind === "meta_cloud";
  const canInspectScopedGrants = meta && scopedProduction && !!tenant;
  const [connections, setConnections] = useState<ProviderConnection[]>([]);
  const [bindings, setBindings] = useState<ChannelBinding[]>([]);
  const [provider, setProvider] = useState("");
  const [version, setVersion] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [connectionRevision, setConnectionRevision] = useState(0);
  const [commerceRevision, setCommerceRevision] = useState(0);
  const [commerceDirty, setCommerceDirty] = useState(false);
  const [commerceActivity, setCommerceActivity] = useState(false);
  const commerceDirtyChanged = useCallback(
    (value: boolean) => {
      setCommerceDirty(value);
      onDirtyChange?.(value);
    },
    [onDirtyChange],
  );
  const commerceActivityChanged = useCallback(
    (value: boolean) => {
      setCommerceActivity(value);
      onActivityChange?.(value);
    },
    [onActivityChange],
  );
  function canChangeSelection() {
    return (
      !commerceActivity &&
      (!commerceDirty ||
        window.confirm(
          t(
            "Discard unsaved commerce setup edits before changing the connection or workflow?",
          ),
        ))
    );
  }
  const [selections, setSelections] = useState<
    ProductionMenuSelection[] | null
  >(null);
  async function refreshSelections() {
    if (!canInspectScopedGrants || !tenant) return;
    try {
      const result = await new ScopedProductionClient(client).menuSelections(
        tenant,
        appId,
      );
      setSelections(result.items ?? []);
    } catch {
      setSelections(null);
      setError(true);
    }
  }
  useEffect(() => {
    let active = true;
    setConnections([]);
    setBindings([]);
    setProvider("");
    setVersion("");
    setError(false);
    setSelections(null);
    void Promise.all([
      client.request<{ items: ProviderConnection[] }>(
        `/connect/apps/${appId}/providers`,
      ),
      loadControlPages((offset, cursor) =>
        cursor
          ? client.bindings(appId, offset, cursor)
          : client.bindings(appId, offset),
      ),
      canInspectScopedGrants
        ? new ScopedProductionClient(client)
            .menuSelections(tenant!, appId)
            .catch(() => {
              if (active) setError(true);
              return { items: null };
            })
        : Promise.resolve({ items: [] }),
    ])
      .then(([providers, saved, current]) => {
        if (!active) return;
        const available = providers.items.filter(
          (item) =>
            (meta
              ? item.provider === "meta_cloud"
              : item.provider === "whatsapp_bsp" &&
                item.assets.provider_id === "twilio") &&
            item.environment === "production",
        );
        setConnections(available);
        setBindings(
          saved.filter(
            (item) =>
              item.channel === "whatsapp" &&
              item.execution_mode === "production",
          ),
        );
        const selections = Array.isArray(current.items) ? current.items : [];
        setSelections(Array.isArray(current.items) ? selections : null);
        const selection = selections.find(
          (item) => item.channel === "whatsapp",
        );
        setProvider(
          selection?.provider_connection_id ?? available[0]?.id ?? "",
        );
        if (selection) {
          setVersion(selection.publication_id);
        }
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, [client, appId, meta, canInspectScopedGrants, tenant]);
  useEffect(() => {
    if (historyAvailable)
      setVersion((current) => current || versions[0]?.id || "");
  }, [
    client,
    appId,
    meta,
    canInspectScopedGrants,
    tenant,
    versions,
    historyAvailable,
  ]);
  useEffect(() => {
    if (!connectionRevision) return;
    let active = true;
    void client
      .request<{ items: ProviderConnection[] }>(
        `/connect/apps/${appId}/providers`,
      )
      .then(({ items }) => {
        if (active) {
          const available = items.filter(
            (item) =>
              item.provider === "meta_cloud" &&
              item.environment === "production",
          );
          setConnections(available);
          setProvider((current) => current || available[0]?.id || "");
        }
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, [client, appId, connectionRevision]);
  const selected = provider;
  const selectedVersion = version;
  const candidateAvailable =
    historyAvailable && versions.some((item) => item.id === selectedVersion);
  const candidateEditable = publisher && candidateAvailable;
  const existing = bindings.find(
    (item) =>
      item.account_id === selected && item.version_id === selectedVersion,
  );
  return (
    <section
      className={styles.whatsapp}
      aria-labelledby={"native-whatsapp-title-" + appId}
    >
      <h2 id={"native-whatsapp-title-" + appId}>
        {t(
          meta ? "Production WhatsApp · Meta" : "Production WhatsApp · Twilio",
        )}
      </h2>
      <p className={styles.channelIntroduction}>
        {t("Connect your business account, then choose a published workflow.")}
      </p>
      <MessageBar intent="info">
        {t(
          "Connecting an account or saving a candidate does not send messages or activate Production.",
        )}
      </MessageBar>
      {error && (
        <MessageBar intent="error">
          {t("The control plane is unavailable.")}
        </MessageBar>
      )}
      {meta && metaOnboarding && tenant && actor && (
        <MetaEmbeddedSignup
          key={`${tenant}.${appId}.${actor}`}
          api={client}
          tenant={tenant}
          app={appId}
          actor={actor}
          developer={publisher}
          onConnected={() => setConnectionRevision((value) => value + 1)}
        />
      )}
      <Card
        as="section"
        className="card"
        aria-labelledby={"whatsapp-publication-title-" + appId}
      >
        <div className={styles.connectionHeader}>
          <h3 id={"whatsapp-publication-title-" + appId}>
            {t("Choose a published workflow")}
          </h3>
          <p>
            {t(
              "Pair a business connection with the version you want to request for activation.",
            )}
          </p>
        </div>
        <div className={styles.channelFields}>
          <div className={styles.field}>
            <Label htmlFor={"native-whatsapp-provider-" + appId}>
              {t(
                meta
                  ? "Meta provider connection"
                  : "Twilio provider connection",
              )}
            </Label>
            <Select
              id={"native-whatsapp-provider-" + appId}
              aria-describedby={"native-whatsapp-provider-help-" + appId}
              value={selected}
              disabled={busy || commerceActivity || (!publisher && !meta)}
              onChange={(event) => {
                if (!canChangeSelection()) return;
                setProvider(event.target.value);
                setVersion(
                  selections?.find(
                    (item) =>
                      item.channel === "whatsapp" &&
                      item.provider_connection_id === event.target.value,
                  )?.publication_id ??
                    versions[0]?.id ??
                    "",
                );
              }}
            >
              {!connections.length && (
                <option value="">
                  {t(
                    meta
                      ? "Configure a Production Meta provider first"
                      : "Configure a Production Twilio provider first",
                  )}
                </option>
              )}
              {connections.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </Select>
            <p id={"native-whatsapp-provider-help-" + appId}>
              {t("Choose the business connection for this app.")}
            </p>
          </div>
          <div className={styles.field}>
            <Label htmlFor={"native-whatsapp-version-" + appId}>
              {t("WhatsApp published version")}
            </Label>
            <Select
              id={"native-whatsapp-version-" + appId}
              aria-describedby={"native-whatsapp-version-help-" + appId}
              value={selectedVersion}
              disabled={
                busy ||
                commerceActivity ||
                (!publisher && !canInspectScopedGrants)
              }
              onChange={(event) => {
                if (canChangeSelection()) setVersion(event.target.value);
              }}
            >
              {!versions.length && (
                <option value="">{t("Publish a version first")}</option>
              )}
              {versions.map((item) => (
                <option key={item.id} value={item.id}>
                  {t("Version {0}", { 0: String(item.version) })}
                </option>
              ))}
            </Select>
            <p id={"native-whatsapp-version-help-" + appId}>
              {t("Only saved, immutable publications can be selected.")}
            </p>
          </div>
        </div>
        <Button
          className="primary"
          disabled={
            busy ||
            !candidateEditable ||
            !selected ||
            !versions.length ||
            !!existing
          }
          onClick={() => {
            setBusy(true);
            setError(false);
            void client
              .bindChannel(
                appId,
                "whatsapp",
                selectedVersion,
                {},
                selected,
                meta
                  ? "Production WhatsApp Meta"
                  : "Production WhatsApp Twilio",
              )
              .then((saved) => setBindings((current) => [saved, ...current]))
              .catch(() => setError(true))
              .finally(() => setBusy(false));
          }}
        >
          {t(existing ? "WhatsApp candidate saved" : "Save WhatsApp candidate")}
        </Button>
        {existing && (
          <p>
            {t(
              meta
                ? "The saved candidate does not grant execution. The approved shared Meta callback, saved provider access token and separate Operator activation are required; Production simulation and manual sends are not available."
                : "The saved candidate does not grant execution. Use the approved Twilio webhook; Production simulation and manual sends are not available.",
            )}
          </p>
        )}
        <details className={styles.requirements}>
          <summary>{t("Connection and activation requirements")}</summary>
          <p>
            {t(
              meta
                ? "Save a candidate for an immutable published version. Market policy, protected Meta configuration, workspace approval, provider access token and separate Operator activation are still required. Saving never sends a message or activates a provider."
                : "Save a candidate for an immutable published version. Market policy, protected Twilio configuration, workspace approval and separate Operator activation are still required. Saving never sends a message or activates a provider.",
            )}
          </p>
        </details>
      </Card>
      {meta && selected && (
        <MetaCommerce
          key={`${tenant}.${appId}.${actor}.${selected}.${connections.find((item) => item.id === selected)?.revision ?? 0}`}
          client={client}
          application={appId}
          connection={selected}
          editable={publisher}
          binding={
            existing?.version_id
              ? {
                  binding_id: existing.id,
                  publication_id: existing.version_id,
                }
              : undefined
          }
          onBindingSaved={() => setCommerceRevision((value) => value + 1)}
          onDirtyChange={commerceDirtyChanged}
          onActivityChange={commerceActivityChanged}
        />
      )}
      {meta && scopedProduction && tenant && existing?.version_id && (
        <ScopedProductionGrants
          key={`${tenant}.${appId}.${existing.id}.${commerceRevision}`}
          api={client}
          tenant={tenant}
          app={appId}
          developer={publisher}
          actionsAvailable={candidateAvailable}
          selectionRequired
          selected={
            selections === null
              ? undefined
              : selections.some(
                  (item) =>
                    item.channel === "whatsapp" &&
                    item.binding_id === existing.id &&
                    item.publication_id === existing.version_id,
                )
          }
          onChanged={refreshSelections}
          candidate={{
            binding: existing.id,
            publication: existing.version_id,
            name: t("Version {0}", {
              0: String(
                versions.find((item) => item.id === existing.version_id)
                  ?.version ?? "",
              ),
            }),
          }}
        />
      )}
    </section>
  );
}
