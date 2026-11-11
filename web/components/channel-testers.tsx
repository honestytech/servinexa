"use client";

import { useEffect, useState } from "react";
import type { ControlClient } from "@servinexa/api-client";
import type { SandboxTestRoutingSettings } from "@servinexa/contracts";
import { Button, Card, Input, Label, MessageBar, Select } from "./ui";
import { useLocale } from "../lib/i18n";

export default function ChannelTesters({
  client,
  appId,
  publisher,
}: {
  client: ControlClient;
  appId: string;
  publisher: boolean;
}) {
  const { t } = useLocale();
  const [settings, setSettings] = useState<SandboxTestRoutingSettings | null>(
    null,
  );
  const [bindingId, setBindingId] = useState(""),
    [version, setVersion] = useState("");
  const [enabled, setEnabled] = useState(false),
    [users, setUsers] = useState("");
  const [expiry, setExpiry] = useState("");
  const [remove, setRemove] = useState<string[]>([]);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(false);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    let active = true;
    setSettings(null);
    setError(false);
    setSaved(false);
    void client
      .sandboxTestRouting(appId)
      .then((value) => {
        if (active) setSettings(value);
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, [client, appId]);
  const binding =
    settings?.bindings.find((item) => item.id === bindingId) ??
    settings?.bindings[0];
  const routing = binding?.sandbox_test_routing;
  useEffect(() => {
    setVersion(routing?.version_id ?? "");
    setEnabled(routing?.enabled ?? false);
    const date = new Date(
      (routing?.expires_at ?? Math.floor(Date.now() / 1000) + 7 * 86400) * 1000,
    );
    setExpiry(
      new Date(date.getTime() - date.getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, 16),
    );
    setUsers("");
    setRemove([]);
  }, [binding?.id, routing]);
  if (!settings?.available)
    return error ? (
      <MessageBar>{t("Tester settings could not be loaded.")}</MessageBar>
    ) : null;
  return (
    <Card as="section" className="card channel-testers">
      <h2>{t("Sandbox testers")}</h2>
      <p>
        {t(
          "Listed users get Sandbox on this channel. Everyone else gets Production. New conversations only; Sandbox uses mocks.",
        )}
      </p>
      {!binding ? (
        <p>{t("Bind a channel first.")}</p>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!publisher || busy) return;
            setBusy(true);
            setError(false);
            setSaved(false);
            void client
              .saveSandboxTestRouting(appId, binding.id, {
                revision: routing?.revision ?? 0,
                enabled,
                application_id:
                  routing?.application_id ?? settings.application_id!,
                version_id: enabled
                  ? version || settings.versions[0]?.id || ""
                  : (routing?.version_id ?? ""),
                expires_at: Math.floor(new Date(expiry).getTime() / 1000),
                add_user_ids: users.split(/[\s,;]+/).filter(Boolean),
                remove_tester_ids: remove,
              })
              .then((value) => {
                setSettings((current) =>
                  current
                    ? {
                        ...current,
                        bindings: current.bindings.map((item) =>
                          item.id === value.id ? value : item,
                        ),
                      }
                    : current,
                );
                setSaved(true);
              })
              .catch(() => setError(true))
              .finally(() => setBusy(false));
          }}
        >
          <fieldset disabled={!publisher || busy}>
            <Label>
              {t("Channel")}
              <Select
                value={binding.id}
                onChange={(event) => {
                  setBindingId(event.target.value);
                  setSaved(false);
                  setError(false);
                }}
              >
                {settings.bindings.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} · {item.channel}
                  </option>
                ))}
              </Select>
            </Label>
            <Label className="checkbox-label">
              <Input
                type="checkbox"
                checked={enabled}
                onChange={(event) => setEnabled(event.target.checked)}
              />
              {t("Route testers to Sandbox")}
            </Label>
            <Label>
              {t("Sandbox version")}
              <Select
                value={version || settings.versions[0]?.id || ""}
                onChange={(event) => setVersion(event.target.value)}
                disabled={!enabled}
              >
                {!settings.versions.length && (
                  <option value="">{t("Publish a version first")}</option>
                )}
                {settings.versions.map((item) => (
                  <option key={item.id} value={item.id}>
                    {t("Version {0}", { 0: String(item.version) })}
                  </option>
                ))}
              </Select>
            </Label>
            <Label>
              {t("Expires")}
              <Input
                type="datetime-local"
                value={expiry}
                required={enabled}
                disabled={!enabled}
                onChange={(event) => setExpiry(event.target.value)}
              />
            </Label>
            <Label>
              {t("Add tester user IDs")}
              <Input
                value={users}
                onChange={(event) => setUsers(event.target.value)}
                autoComplete="off"
                maxLength={12900}
              />
            </Label>
            <p className="muted small">
              {t(
                "Separate IDs with spaces or commas. Use channel phone numbers, signed-in user IDs, or a copied context.user_id. Saved IDs are masked.",
              )}
            </p>
            {routing?.testers.map((tester) => (
              <Label className="checkbox-label" key={tester.id}>
                <Input
                  type="checkbox"
                  checked={remove.includes(tester.id)}
                  onChange={(event) =>
                    setRemove((current) =>
                      event.target.checked
                        ? [...current, tester.id]
                        : current.filter((id) => id !== tester.id),
                    )
                  }
                />
                {t("Remove {0}", { 0: tester.label })}
              </Label>
            ))}
            <Button type="submit" disabled={!routing && !enabled}>
              {t("Save tester routing")}
            </Button>
          </fieldset>
          {saved && <p role="status">{t("Tester routing saved.")}</p>}
        </form>
      )}
      {error && (
        <MessageBar>
          {t(
            "Tester routing could not be saved. Check the version, IDs, expiry and your access; reload if another administrator changed it.",
          )}
        </MessageBar>
      )}
    </Card>
  );
}
