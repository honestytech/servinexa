"use client";

import { useEffect, useState } from "react";
import { Copy, Save } from "lucide-react";
import { controlMessage, type ControlClient } from "@servinexa/api-client";
import type {
  ChannelBinding,
  ProductionStatus,
  StudioVersion,
} from "@servinexa/contracts";
import {
  Button,
  Card,
  Input,
  Label,
  MessageBar,
  Select,
  Textarea,
  useNotification,
} from "./ui";
import { useLocale } from "../lib/i18n";

export default function WebsiteChatSettings({
  client,
  appId,
  versions,
  publisher,
  onStatus,
}: {
  client: ControlClient;
  appId: string;
  versions: Pick<StudioVersion, "id" | "version">[];
  publisher: boolean;
  onStatus?: (status: ProductionStatus | null) => void;
}) {
  const { t } = useLocale();
  const [configured, setConfigured] = useState(false),
    [bindings, setBindings] = useState<ChannelBinding[]>([]);
  const [selected, setSelected] = useState(""),
    [version, setVersion] = useState("");
  const [title, setTitle] = useState(""),
    [origins, setOrigins] = useState(""),
    [privacy, setPrivacy] = useState("");
  const [enabled, setEnabled] = useState(true),
    [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState("");
  const setNotice = useNotification();
  const [production, setProduction] = useState<ProductionStatus | null>(null);
  const path = `/connect/apps/${appId}/website-chat`;
  useEffect(() => {
    let active = true;
    setConfigured(false);
    setBindings([]);
    setSelected("");
    setTitle("");
    setOrigins("");
    setPrivacy("");
    setVersion("");
    setEnabled(true);
    setLoadError("");
    setNotice("");
    void Promise.all([
      client.request<{ configured: boolean; bindings: ChannelBinding[] }>(path),
      client.request<ProductionStatus>("/platform/production"),
    ])
      .then(([result, status]) => {
        if (active) {
          setConfigured(result.configured);
          setBindings(result.bindings);
          setProduction(status);
          onStatus?.(status);
        }
      })
      .catch(() => {
        if (active)
          setLoadError("Website connection settings are unavailable.");
      });
    return () => {
      active = false;
    };
  }, [client, path, onStatus]);
  function select(id: string) {
    const binding = bindings.find((item) => item.id === id),
      settings = binding?.website_chat;
    setSelected(id);
    setVersion(binding?.version_id ?? "");
    setTitle(settings?.title ?? "");
    setOrigins(settings?.origins.join("\n") ?? "");
    setPrivacy(settings?.privacy_url ?? "");
    setEnabled(settings?.enabled ?? true);
    setNotice("");
  }
  if (!configured)
    return loadError ? (
      <MessageBar className="alert error">{t(loadError)}</MessageBar>
    ) : null;
  const binding = bindings.find((item) => item.id === selected);
  const candidate = production?.candidates.find(
    (item) =>
      item.binding_id === binding?.id &&
      item.version_id === binding?.version_id,
  );
  const live =
    binding?.enabled &&
    binding?.website_chat?.enabled &&
    production?.production_allowed &&
    candidate &&
    production.grants.some(
      (grant) =>
        grant.binding_id === binding.id &&
        grant.version_id === binding.version_id &&
        grant.fingerprint === candidate.fingerprint,
    );
  const snippet =
    binding && typeof window !== "undefined"
      ? `<script src="${window.location.origin}/servinexa-widget.js" data-binding="${binding.id}" data-language="en" defer></script>`
      : "";
  return (
    <Card as="section" className="card website-connection">
      <div className="website-connection-heading">
        <div>
          <p className="eyebrow">{t("MEET YOUR CUSTOMERS WHERE THEY ARE")}</p>
          <h2>{t("Website chat")}</h2>
        </div>
        <span className={"status-badge " + (live ? "success" : "neutral")}>
          {t(
            live
              ? "Live for approved websites"
              : binding?.website_chat?.enabled === false
                ? "Paused"
                : "Awaiting production approval",
          )}
        </span>
      </div>
      <p>
        {t(
          "Embed your published flow on your company website. Visitors do not need a Servinexa account.",
        )}
      </p>
      <p className="muted">
        {t(
          "Only listed HTTPS origins are allowed. Sessions expire after 30 minutes, with encrypted storage and bounded traffic.",
        )}
      </p>
      <p className="muted">
        {t(
          "Saving a connection never grants production access. A platform operator must independently approve its exact origins and publication.",
        )}
      </p>
      {!publisher && (
        <p className="muted">
          {t(
            "Changing website connections requires this workspace’s developer account.",
          )}
        </p>
      )}
      <Label htmlFor={"website-connection-" + appId}>
        {t("Website connection")}
      </Label>
      <Select
        id={"website-connection-" + appId}
        value={selected}
        disabled={busy}
        onChange={(event) => select(event.target.value)}
      >
        <option value="">{t("New website connection")}</option>
        {bindings.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name}
          </option>
        ))}
      </Select>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setBusy(true);
          setNotice("");
          void client
            .request<ChannelBinding>(path, {
              ...(binding ? { binding_id: binding.id } : {}),
              revision: binding?.website_chat?.revision ?? 0,
              version_id: version || versions[0]?.id,
              settings: {
                enabled,
                title,
                origins: origins
                  .split(/\r?\n/)
                  .map((value) => value.trim())
                  .filter(Boolean),
                privacy_url: privacy,
              },
            })
            .then(async (next) => {
              setProduction(null);
              if (production)
                onStatus?.({
                  ...production,
                  production_allowed: false,
                  state: "blocked",
                  grants: [],
                });
              setBindings((old) => [
                next,
                ...old.filter((item) => item.id !== next.id),
              ]);
              setSelected(next.id);
              const status = await client.request<ProductionStatus>(
                "/platform/production",
              );
              setProduction(status);
              onStatus?.(status);
              setNotice(
                next.website_chat?.enabled
                  ? "Connection saved. A platform operator must independently approve this exact website publication before visitors can chat."
                  : "Connection paused. Existing visitors are blocked.",
              );
            })
            .catch((error: unknown) =>
              setNotice(
                error instanceof Error
                  ? controlMessage(error.message)
                  : "Website connection settings are unavailable.",
                "error",
              ),
            )
            .finally(() => setBusy(false));
        }}
      >
        <fieldset disabled={busy || !publisher}>
          <div className="website-connection-grid">
            <Label>
              {t("Chat title")}
              <Input
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                maxLength={60}
                required
              />
            </Label>
            <div>
              <Label htmlFor={"website-flow-" + appId}>
                {t("Published flow")}
              </Label>
              <Select
                id={"website-flow-" + appId}
                value={version || versions[0]?.id || ""}
                onChange={(event) => setVersion(event.target.value)}
                required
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
            </div>
          </div>
          <Label>
            {t("Allowed website origins")}
            <Textarea
              value={origins}
              onChange={(event) => setOrigins(event.target.value)}
              rows={3}
              placeholder={"https://example.com\nhttps://www.example.com"}
              required
            />
          </Label>
          <p className="muted">
            {t(
              "One exact origin per line, including https:// and any port. No paths or wildcards.",
            )}
          </p>
          <Label>
            {t("Company privacy notice URL")}
            <Input
              type="url"
              value={privacy}
              onChange={(event) => setPrivacy(event.target.value)}
              maxLength={2048}
              required
            />
          </Label>
          <p className="muted">
            {t(
              "The privacy notice must be hosted on one of the allowed website origins.",
            )}
          </p>
          <Label>
            <input
              type="checkbox"
              checked={enabled}
              onChange={(event) => setEnabled(event.target.checked)}
            />{" "}
            {t("Accept website visitors after approval")}
          </Label>
          <p>
            {t(
              "Changing or pausing this connection invalidates its current approval and existing visitor sessions.",
            )}
          </p>
          <Button icon={<Save />} type="submit" disabled={!versions.length}>
            {t("Save website connection")}
          </Button>
        </fieldset>
      </form>
      {binding && (
        <>
          <h3>{t("Add to your website")}</h3>
          <p>
            {t(
              'Place this script before the closing body tag. Use data-language="fr" for French. Your website policy must allow this script and connections to the Servinexa host.',
            )}
          </p>
          <Textarea
            aria-label={t("Website embed code")}
            value={snippet}
            readOnly
            rows={4}
            spellCheck={false}
          />
          <Button
            icon={<Copy />}
            className="secondary"
            onClick={() => {
              void navigator.clipboard
                .writeText(snippet)
                .then(() => setNotice("Embed code copied."))
                .catch(() =>
                  setNotice(
                    "Select and copy the embed code manually.",
                    "warning",
                  ),
                );
            }}
          >
            {t("Copy embed code")}
          </Button>
        </>
      )}
    </Card>
  );
}
