"use client";

import { useEffect, useMemo, useState } from "react";
import { Link2 } from "lucide-react";
import type { ControlClient } from "@servinexa/api-client";
import type {
  ChannelBinding,
  StudioVersion,
  ProductionStatus,
} from "@servinexa/contracts";
import WebChat, { type WebChatTransport } from "./web-chat";
import { Button, Card, Label, MessageBar, Select } from "./ui";
import { useLocale } from "../lib/i18n";
import WebsiteChatSettings from "./website-chat-settings";
import ChannelTesters from "./channel-testers";
import PhoneVerificationSettingsPanel from "./phone-verification-settings";
import { loadControlPages } from "../lib/control-pages";

export default function CanonicalChannelsPanel({
  client,
  appId,
  versions,
  publisher,
}: {
  client: ControlClient;
  appId: string;
  versions: Pick<StudioVersion, "id" | "version">[];
  publisher: boolean;
}) {
  const { t } = useLocale();
  const [binding, setBinding] = useState<ChannelBinding | null>(null),
    [version, setVersion] = useState("");
  const [error, setError] = useState(false),
    [busy, setBusy] = useState(false);
  const [production, setProduction] = useState<ProductionStatus | null>(null);
  const [bindingsLoaded, setBindingsLoaded] = useState(false);
  const transport = useMemo<WebChatTransport>(
    () => ({
      start: (binding, id, locale) => client.startChat(binding, id, locale),
      get: (id) => client.chat(id),
      send: (id, message, sequence, input) =>
        client.chatInput(id, message, sequence, input),
    }),
    [client],
  );
  useEffect(() => {
    let active = true;
    setBinding(null);
    setProduction(null);
    setError(false);
    setBindingsLoaded(false);
    void Promise.all([
      loadControlPages((offset, cursor) =>
        cursor
          ? client.bindings(appId, offset, cursor)
          : client.bindings(appId, offset),
      ),
      client.request<ProductionStatus>("/platform/production"),
    ])
      .then(([result, status]) => {
        if (active) {
          setProduction(status);
          setBindingsLoaded(true);
          setBinding(
            result.find(
              (item) =>
                item.channel === "web_chat" &&
                !item.website_chat &&
                (status.configured
                  ? item.execution_mode === "production" && item.enabled
                  : item.local_active && !item.enabled),
            ) ?? null,
          );
        }
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, [client, appId]);
  return (
    <>
      <PhoneVerificationSettingsPanel
        client={client}
        appId={appId}
        editable={publisher}
      />
      <ChannelTesters client={client} appId={appId} publisher={publisher} />
      <Card as="section" className="card">
        <h2>
          {t(
            production?.configured
              ? "Production Web Chat"
              : "Omnichannel · local only",
          )}
        </h2>
        <p>
          {t(
            production?.configured
              ? "Production Web Chat requires separate operator approval of this exact publication. External capabilities are unsupported."
              : "Web Chat uses the same immutable experience and trusted mock execution. No provider is activated.",
          )}
        </p>
        {error && (
          <MessageBar>{t("The control plane is unavailable.")}</MessageBar>
        )}
        {production?.configured && (
          <p>
            {t(
              production.production_allowed
                ? "Production access is active for approved publications."
                : "Production access is not active.",
            )}
          </p>
        )}
        <Label htmlFor={"chat-version-" + appId}>
          {t("Web Chat published version")}
        </Label>
        <Select
          id={"chat-version-" + appId}
          disabled={busy || !bindingsLoaded || !!binding || !publisher}
          value={version || versions[0]?.id || ""}
          onChange={(event) => setVersion(event.target.value)}
        >
          {!versions.length && (
            <option value="">
              {t(
                production?.configured
                  ? "Publish a version first"
                  : "Publish a local version first",
              )}
            </option>
          )}
          {versions.map((item) => (
            <option key={item.id} value={item.id}>
              {t(production?.configured ? "Version {0}" : "Local version {0}", {
                0: String(item.version),
              })}
            </option>
          ))}
        </Select>
        <Button
          icon={<Link2 />}
          disabled={
            busy ||
            !bindingsLoaded ||
            !production ||
            !publisher ||
            !versions.length ||
            !!binding
          }
          onClick={() => {
            setBusy(true);
            setError(false);
            void client
              .bindChannel(
                appId,
                "web_chat",
                version || versions[0]!.id,
                {},
                undefined,
                production?.configured
                  ? "Production Web Chat"
                  : "Local web_chat",
              )
              .then(setBinding)
              .catch(() => setError(true))
              .finally(() => setBusy(false));
          }}
        >
          {t(
            production?.configured
              ? "Bind production Web Chat"
              : "Bind local Web Chat",
          )}
        </Button>
        {binding &&
          (!production?.configured ||
            (production.production_allowed &&
              production.grants.some(
                (grant) =>
                  grant.binding_id === binding.id &&
                  grant.version_id === binding.version_id,
              ))) && (
            <WebChat
              bindingId={binding.id}
              transport={transport}
              storageKey={"servinexa-chat:" + appId}
            />
          )}
      </Card>
      <WebsiteChatSettings
        client={client}
        appId={appId}
        versions={versions}
        publisher={publisher}
        onStatus={setProduction}
      />
    </>
  );
}
