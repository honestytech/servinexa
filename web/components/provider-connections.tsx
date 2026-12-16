"use client";

import { useEffect, useRef, useState } from "react";
import { controlMessage, type ControlClient } from "@servinexa/api-client";
import type {
  ChannelProvider,
  ProviderConnection,
  ProviderOnboardingPolicy,
  ProviderReadiness,
} from "@servinexa/contracts";
import { useLocale } from "../lib/i18n";
import { Button, Card, Input, Label, MessageBar, Select } from "./ui";

const initialAssets: Record<ChannelProvider, Record<string, string>> = {
  ussd_xmlrpc: { service_key: "" },
  meta_cloud: {
    app_id: "",
    waba_id: "",
    phone_number_id: "",
    graph_version: "",
  },
  whatsapp_bsp: { provider_id: "", account_id: "" },
};
function providerFailure(error: unknown, fallback: string): string {
  return error instanceof Error && error.message === "PROVIDER_RETRY_REQUIRED"
    ? controlMessage("PROVIDER_RETRY_REQUIRED")
    : fallback;
}

export default function ProviderConnections({
  client,
  application,
  editable,
}: {
  client: ControlClient;
  application: string;
  editable: boolean;
}) {
  const { t: ui, language } = useLocale();
  const [configuration, setConfiguration] =
    useState<ProviderOnboardingPolicy>();
  const [connections, setConnections] = useState<ProviderConnection[]>([]);
  const [selected, setSelected] = useState<ProviderConnection>();
  const [provider, setProvider] = useState<ChannelProvider>("ussd_xmlrpc");
  const [name, setName] = useState("");
  const [assets, setAssets] = useState<Record<string, string>>(
    initialAssets.ussd_xmlrpc,
  );
  const [reference, setReference] = useState("");
  const [approved, setApproved] = useState(false);
  const [expiry, setExpiry] = useState("");
  const [slot, setSlot] = useState("");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [failure, setFailure] = useState("");
  const [readiness, setReadiness] = useState<ProviderReadiness>();
  const generation = useRef(0);
  useEffect(() => {
    let active = true;
    setReadiness(undefined);
    if (selected)
      void client
        .request<ProviderReadiness>(
          `/connect/apps/${application}/providers/${selected.id}/readiness`,
        )
        .then(
          (value) => {
            if (active && value.revision === selected.revision)
              setReadiness(value);
          },
          (error: unknown) => {
            if (active)
              setFailure(
                providerFailure(
                  error,
                  "Provider configuration is unavailable.",
                ),
              );
          },
        );
    return () => {
      active = false;
    };
  }, [client, application, selected]);
  useEffect(() => {
    let active = true;
    generation.current++;
    setBusy(false);
    setNotice("");
    setConfiguration(undefined);
    setConnections([]);
    setSelected(undefined);
    setProvider("ussd_xmlrpc");
    setAssets(initialAssets.ussd_xmlrpc);
    setName("");
    setReference("");
    setApproved(false);
    setExpiry("");
    setSlot("");
    setSecret("");
    setFailure("");
    void client
      .request<ProviderOnboardingPolicy>("/connect/providers/config")
      .then(async (config) => {
        const page = config.configured
          ? await client.request<{ items: ProviderConnection[] }>(
              `/connect/apps/${application}/providers`,
            )
          : { items: [] };
        if (active) {
          setConfiguration(config);
          setConnections(page.items);
        }
      })
      .catch((error: unknown) => {
        if (active)
          setFailure(
            providerFailure(error, "Provider configuration is unavailable."),
          );
      });
    return () => {
      active = false;
      generation.current++;
    };
  }, [client, application]);
  function choose(connection?: ProviderConnection) {
    setSelected(connection);
    setProvider(connection?.provider ?? "ussd_xmlrpc");
    setAssets(connection?.assets ?? initialAssets.ussd_xmlrpc);
    setName(connection?.name ?? "");
    setReference(connection?.provider_reference ?? "");
    setApproved(connection?.provider_approved ?? false);
    setExpiry(
      connection
        ? new Date(connection.expires_at * 1000).toISOString().slice(0, 10)
        : "",
    );
    setSlot("");
    setSecret("");
    setFailure("");
    setNotice("");
  }
  async function run(work: () => Promise<ProviderConnection>) {
    if (busy) return;
    const current = generation.current;
    setBusy(true);
    setFailure("");
    setNotice("");
    try {
      const saved = await work();
      if (current !== generation.current) return;
      choose(saved);
      setConnections((items) => [
        ...items.filter((item) => item.id !== saved.id),
        saved,
      ]);
      setNotice("Provider configuration saved. No channel has been activated.");
    } catch (error) {
      if (current !== generation.current) return;
      setSecret("");
      setFailure(
        providerFailure(
          error,
          "Provider configuration could not be saved. Refresh before retrying.",
        ),
      );
    } finally {
      if (current === generation.current) setBusy(false);
    }
  }
  return (
    <Card as="section" className="card" aria-label={ui("Channel providers")}>
      <h2>{ui("Channel providers")}</h2>
      <p>
        {ui(
          "Configure customer-owned provider assets separately for this app and environment. Provider approval is an external attestation, not Servinexa workspace approval or permission to execute.",
        )}
      </p>
      <MessageBar className="alert warning">
        {ui(
          "Configuration only: saving assets or credentials never sends traffic or activates USSD or WhatsApp. Credentials are write-only. Technical release and commercial approval remain separate.",
        )}
      </MessageBar>
      {failure && (
        <MessageBar role="alert" className="alert error">
          {ui(failure)}
        </MessageBar>
      )}
      {notice && <p role="status">{ui(notice)}</p>}
      {readiness && (
        <p role="status">
          {readiness.configuration_ready
            ? language === "fr"
              ? "Configuration complète ; la qualification et l’activation restent distinctes."
              : "Configuration complete; qualification and activation remain separate."
            : language === "fr"
              ? "Configuration incomplète ou expirée. Vérifiez l’approbation du fournisseur et les identifiants requis."
              : "Configuration is incomplete or expired. Check provider approval and required credentials."}
          {!!readiness.missing_credentials.length && (
            <span> {readiness.missing_credentials.join(", ")}</span>
          )}
        </p>
      )}
      {configuration && !configuration.configured && (
        <p>{ui("Provider onboarding is disabled for this installation.")}</p>
      )}
      {configuration?.configured && (
        <>
          {(!editable || !configuration.can_configure) && (
            <p>
              {ui(
                "Provider changes require this workspace's Developer account.",
              )}
            </p>
          )}
          <Label>
            {ui("Provider connection")}
            <Select
              value={selected?.id ?? ""}
              disabled={busy}
              onChange={(event) =>
                choose(
                  connections.find((item) => item.id === event.target.value),
                )
              }
            >
              <option value="">{ui("New provider connection")}</option>
              {connections.map((connection) => (
                <option key={connection.id} value={connection.id}>
                  {connection.name}
                </option>
              ))}
            </Select>
          </Label>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const id =
                selected?.id ?? crypto.randomUUID().replaceAll("-", "");
              void run(() =>
                client.request<ProviderConnection>(
                  `/connect/apps/${application}/providers/${id}`,
                  {
                    revision: selected?.revision ?? 0,
                    name,
                    provider,
                    assets,
                    provider_reference: reference,
                    provider_approved: approved,
                    expires_at: Date.parse(expiry + "T23:59:59Z") / 1000,
                  },
                  "PUT",
                ),
              );
            }}
          >
            <fieldset
              disabled={busy || !editable || !configuration.can_configure}
            >
              <Label>
                {ui("Connection name")}
                <Input
                  required
                  maxLength={120}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </Label>
              <Label>
                {ui("Provider protocol")}
                <Select
                  value={provider}
                  disabled={!!selected}
                  onChange={(event) => {
                    const value = event.target.value as ChannelProvider;
                    setProvider(value);
                    setAssets(initialAssets[value]);
                    setSecret("");
                    setSlot("");
                  }}
                >
                  <option value="ussd_xmlrpc">
                    {ui("USSD XML-RPC gateway")}
                  </option>
                  <option value="meta_cloud">
                    {ui("WhatsApp Meta Cloud")}
                  </option>
                  <option value="whatsapp_bsp">
                    {ui("WhatsApp business solution provider")}
                  </option>
                </Select>
              </Label>
              {Object.keys(initialAssets[provider]).map((key) => (
                <Label key={key}>
                  {key}
                  <Input
                    required
                    maxLength={128}
                    value={assets[key] ?? ""}
                    onChange={(event) =>
                      setAssets({ ...assets, [key]: event.target.value })
                    }
                  />
                </Label>
              ))}
              <Label>
                {ui("Provider agreement reference")}
                <Input
                  required
                  maxLength={128}
                  value={reference}
                  onChange={(event) => setReference(event.target.value)}
                />
              </Label>
              <Label>
                {ui("Provider access expiry")}
                <Input
                  required
                  type="date"
                  value={expiry}
                  onChange={(event) => setExpiry(event.target.value)}
                />
              </Label>
              <Label>
                <Input
                  type="checkbox"
                  checked={approved}
                  onChange={(event) => setApproved(event.target.checked)}
                />
                {ui("The provider has approved these assets externally.")}
              </Label>
              <Button type="submit">{ui("Save provider configuration")}</Button>
            </fieldset>
          </form>
          {selected && (
            <fieldset
              disabled={busy || !editable || !configuration.can_configure}
            >
              <legend>{ui("Write-only provider credentials")}</legend>
              <p>
                {ui("Configured credential slots")}:{" "}
                {selected.credential_slots.join(", ") || ui("None")}
              </p>
              <Label>
                {ui("Credential slot")}
                <Select
                  value={slot}
                  onChange={(event) => {
                    setSlot(event.target.value);
                    setSecret("");
                  }}
                >
                  <option value="">{ui("Select a credential slot")}</option>
                  {configuration.providers[selected.provider].map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </Select>
              </Label>
              <Label>
                {ui("New provider credential")}
                <Input
                  type="password"
                  autoComplete="new-password"
                  value={secret}
                  maxLength={4096}
                  onChange={(event) => setSecret(event.target.value)}
                />
              </Label>
              <Button
                type="button"
                disabled={!slot || secret.length < 8}
                onClick={() =>
                  void run(() =>
                    client.request<ProviderConnection>(
                      `/connect/apps/${application}/providers/${selected.id}/credential`,
                      { revision: selected.revision, slot, value: secret },
                      "PUT",
                    ),
                  )
                }
              >
                {ui("Rotate provider credential")}
              </Button>
              <Button
                type="button"
                disabled={!slot || !selected.credential_slots.includes(slot)}
                onClick={() =>
                  void run(() =>
                    client.request<ProviderConnection>(
                      `/connect/apps/${application}/providers/${selected.id}/credential`,
                      { revision: selected.revision, slot, value: null },
                      "PUT",
                    ),
                  )
                }
              >
                {ui("Revoke provider credential")}
              </Button>
            </fieldset>
          )}
        </>
      )}
    </Card>
  );
}
