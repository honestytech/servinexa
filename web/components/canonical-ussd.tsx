"use client";

import { useEffect, useState } from "react";
import { Link2, PhoneCall, RotateCcw } from "lucide-react";
import {
  controlMessage,
  errorMessage,
  ScopedProductionClient,
  type ProductionMenuSelection,
  type ControlClient,
} from "@servinexa/api-client";
import type {
  ChannelBinding,
  ChannelUsage,
  StudioVersion,
  UssdFields,
  UssdSessionResponse,
} from "@servinexa/contracts";
import { Badge, Button, Card, Input, Label, MessageBar, Select } from "./ui";
import { useLocale } from "../lib/i18n";
import TechnicalDetails from "./technical-details";
import ScopedProductionGrants from "./scoped-production-grants";
import { loadControlPages } from "../lib/control-pages";
import {
  PhoneChrome,
  PhoneDialPad,
  PhoneInput,
  PhoneSessionActions,
} from "./phone-simulator";

export default function CanonicalUssdPanel({
  client,
  appId,
  versions,
  publisher,
  editable,
  native = false,
  tenant,
  scopedProduction = false,
  historyAvailable = true,
  onBound,
}: {
  client: ControlClient;
  appId: string;
  versions: Pick<StudioVersion, "id" | "version">[];
  publisher: boolean;
  editable: boolean;
  native?: boolean;
  tenant?: string;
  scopedProduction?: boolean;
  historyAvailable?: boolean;
  onBound?: (binding: ChannelBinding) => void;
}) {
  const { t } = useLocale();
  const switching = native && scopedProduction;
  const [code, setCode] = useState(native ? "" : "777"),
    [version, setVersion] = useState(""),
    [storedBinding, setBinding] = useState<ChannelBinding | null>(null);
  const [session, setSession] = useState<UssdSessionResponse | null>(null),
    [request, setRequest] = useState<UssdFields | null>(null);
  const [input, setInput] = useState(""),
    [result, setResult] = useState(""),
    [usage, setUsage] = useState<ChannelUsage | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [bindings, setBindings] = useState<ChannelBinding[]>([]);
  const [selections, setSelections] = useState<
    ProductionMenuSelection[] | null
  >(null);
  const serviceKeys = [
    ...new Set([
      ...bindings.map((item) => item.service_key!),
      ...(selections ?? [])
        .filter((item) => item.channel === "ussd")
        .map((item) => item.service_key!),
    ]),
  ].sort();
  const binding = switching
    ? (bindings.find(
        (item) =>
          item.service_key === code &&
          item.version_id === (version || versions[0]?.id),
      ) ?? null)
    : storedBinding;
  const candidateAvailable =
    historyAvailable &&
    versions.some((item) => item.id === (version || versions[0]?.id));
  const candidateEditable = publisher && candidateAvailable;
  async function refreshSelections() {
    if (!switching || !tenant) return;
    try {
      const result = await new ScopedProductionClient(client).menuSelections(
        tenant,
        appId,
      );
      setSelections(result.items ?? []);
    } catch {
      setSelections(null);
      setError("Channel menu selection is unavailable.");
    }
  }
  useEffect(() => {
    let active = true;
    setBindings([]);
    setBinding(null);
    setVersion("");
    setSelections(null);
    setError("");
    void Promise.all([
      loadControlPages((offset, cursor) =>
        cursor
          ? client.bindings(appId, offset, cursor)
          : client.bindings(appId, offset),
      ),
      switching && tenant
        ? new ScopedProductionClient(client)
            .menuSelections(tenant, appId)
            .catch(() => {
              if (active) setError("Channel menu selection is unavailable.");
              return { items: null };
            })
        : Promise.resolve({ items: [] }),
    ])
      .then(([items, selected]) => {
        const candidates = items.filter(
          (binding) =>
            binding.channel === "ussd" &&
            (native
              ? binding.execution_mode === "production"
              : binding.local_active),
        );
        if (active) {
          setBindings(candidates);
          const selections = Array.isArray(selected.items)
            ? selected.items
            : [];
          setSelections(Array.isArray(selected.items) ? selections : null);
          const current = selections
            .filter((item) => item.channel === "ussd")
            .sort((a, b) =>
              (a.service_key ?? "").localeCompare(b.service_key ?? ""),
            )[0];
          const item = !switching
            ? candidates[0]
            : current &&
              candidates.find((item) => item.id === current.binding_id);
          setCode(
            !switching
              ? (item?.service_key ?? (native ? "" : "777"))
              : (current?.service_key ??
                  candidates.map((item) => item.service_key!).sort()[0] ??
                  ""),
          );
          setVersion(
            current?.publication_id ??
              (!switching ? item?.version_id : versions[0]?.id) ??
              "",
          );
          setBinding(item ?? null);
        }
      })
      .catch((error) => {
        if (active) setError(controlMessage(errorMessage(error)));
      });
    return () => {
      active = false;
    };
  }, [client, appId, native, switching, tenant]);
  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (error) {
      setError(t(controlMessage(errorMessage(error))));
    } finally {
      setBusy(false);
    }
  }
  async function send(next: UssdFields) {
    const response = await client.ussd(appId, next);
    setSession(response);
    setRequest(next);
    setInput("");
    const [inspect, metered] = await Promise.all([
      client.ussdSession(appId, response.id),
      client.usage(appId),
    ]);
    setResult(inspect.view);
    setUsage(metered);
  }
  return (
    <Card as="section" className="card" aria-labelledby="canonical-ussd-title">
      <h2 id="canonical-ussd-title">
        {t(
          native
            ? "Native USSD · release candidate"
            : "Canonical USSD · local only",
        )}
      </h2>
      <p>
        {t(
          native
            ? scopedProduction
              ? "Verified channel owners can request activation of an immutable menu. Workspace, provider and commercial eligibility still apply. Saving never allocates a shortcode or activates a menu."
              : "Create a binding candidate for this immutable publication. Operator approval, provider configuration and commercial admission are required before carrier execution. This does not allocate a shortcode."
            : "Bind an immutable publication and simulate a carrier session. No telecom or provider is activated.",
        )}
      </p>
      {error && <MessageBar className="alert error">{t(error)}</MessageBar>}
      <Label htmlFor="ussd-version">{t("USSD published version")}</Label>
      <Select
        id="ussd-version"
        value={version || versions[0]?.id || ""}
        disabled={busy || (!switching && (!!binding || !publisher))}
        onChange={(event) => {
          setVersion(event.target.value);
          if (switching)
            setBinding(
              bindings.find(
                (item) =>
                  item.version_id === event.target.value &&
                  item.service_key === code,
              ) ?? null,
            );
        }}
      >
        {!versions.length && (
          <option value="">
            {t(
              native
                ? "Publish a version first"
                : "Publish a local version first",
            )}
          </option>
        )}
        {versions.map((item) => (
          <option key={item.id} value={item.id}>
            {t(native ? "Published version {0}" : "Local version {0}", {
              0: String(item.version),
            })}
          </option>
        ))}
      </Select>
      <Label htmlFor="ussd-code">
        {t(native ? "Carrier service key" : "Local USSD code")}
      </Label>
      {switching && serviceKeys.length > 1 ? (
        <Select
          id="ussd-code"
          value={code}
          disabled={busy}
          onChange={(event) => {
            const service = event.target.value;
            setCode(service);
            setVersion(
              selections?.find(
                (item) =>
                  item.channel === "ussd" && item.service_key === service,
              )?.publication_id ??
                versions[0]?.id ??
                "",
            );
          }}
        >
          {serviceKeys.map((service) => (
            <option key={service} value={service}>
              {service}
            </option>
          ))}
        </Select>
      ) : (
        <Input
          id="ussd-code"
          value={code}
          disabled={busy || bindings.length > 0 || !publisher}
          onChange={(event) => setCode(event.target.value)}
        />
      )}
      <div className="button-row">
        <Button
          icon={<Link2 />}
          disabled={
            busy ||
            !candidateEditable ||
            !versions.length ||
            !!binding ||
            (native && !/^[0-9]{1,16}$/.test(code))
          }
          onClick={() =>
            void run(async () => {
              const publishedVersion = version || versions[0]!.id;
              const created = native
                ? await client.request<ChannelBinding>(
                    `/connect/apps/${appId}/ussd-bindings`,
                    {
                      name: "Native USSD release candidate",
                      version_id: publishedVersion,
                      service_key: code,
                    },
                  )
                : await client.bindUssd(appId, publishedVersion, code);
              setBinding(created);
              setBindings((current) => [created, ...current]);
              onBound?.(created);
            })
          }
        >
          {t(native ? "Create USSD release candidate" : "Bind local USSD")}
        </Button>
        {binding && (
          <Badge>
            {t(
              native
                ? "Release candidate saved · not execution approval"
                : "Local binding ready",
            )}
          </Badge>
        )}
        {!native && (
          <Button
            icon={<PhoneCall />}
            disabled={busy || !editable || !binding}
            onClick={() =>
              void run(async () => {
                setResult("");
                setSession(null);
                await send({
                  SEQUENCE: "0",
                  END_OF_SESSION: "FALSE",
                  LANGUAGE: "ENG",
                  SESSION_ID: "studio-" + crypto.randomUUID(),
                  SERVICE_KEY: binding!.service_key!,
                  USSD_BODY: "",
                  MOBILE_NUMBER: "243000000000",
                });
              })
            }
          >
            {t("Start USSD session")}
          </Button>
        )}
      </div>
      {native && binding && (
        <TechnicalDetails
          id={binding.id}
          label={t("Binding ID")}
          name={binding.name}
        />
      )}
      {native && scopedProduction && tenant && binding?.version_id && (
        <ScopedProductionGrants
          key={`${tenant}.${appId}.${binding.id}`}
          api={client}
          tenant={tenant}
          app={appId}
          developer={publisher}
          actionsAvailable={
            candidateAvailable &&
            versions.some((item) => item.id === binding.version_id)
          }
          selectionRequired
          selected={
            selections === null
              ? undefined
              : selections.some(
                  (item) =>
                    item.channel === "ussd" &&
                    item.binding_id === binding.id &&
                    item.publication_id === binding.version_id,
                )
          }
          onChanged={refreshSelections}
          candidate={{
            binding: binding.id,
            publication: binding.version_id,
            name: t("Version {0}", {
              0: String(
                versions.find((item) => item.id === binding.version_id)
                  ?.version ?? "",
              ),
            }),
          }}
        />
      )}
      {!native && session && (
        <section aria-label={t("USSD interaction")}>
          <PhoneChrome active>
            <div className="phone-screen" aria-live="polite" tabIndex={0}>
              <pre>{session.response.USSD_BODY}</pre>
            </div>
            <Badge>
              {session.response.END_OF_SESSION === "TRUE"
                ? t("Session closed")
                : t("Session open")}
            </Badge>
            {session.response.END_OF_SESSION === "FALSE" && (
              <PhoneInput
                label={t("USSD input")}
                sendLabel={t("Send USSD input")}
                value={input}
                disabled={busy || !editable}
                onChange={setInput}
                onSend={() =>
                  void run(() =>
                    send({
                      ...request!,
                      SEQUENCE: String(Number(request!.SEQUENCE) + 1),
                      USSD_BODY: input,
                    }),
                  )
                }
              />
            )}
            <PhoneSessionActions
              ended={session.response.END_OF_SESSION === "TRUE"}
              disabled={busy}
              onCancel={() => {
                setSession(null);
                setRequest(null);
                setInput("");
              }}
            />
            <PhoneDialPad
              disabled={
                busy || !editable || session.response.END_OF_SESSION === "TRUE"
              }
              onKey={(key) => setInput((value) => value + key)}
            />
          </PhoneChrome>
          <Button
            icon={<RotateCcw />}
            disabled={busy || !request || !editable}
            onClick={() => void run(() => send(request!))}
          >
            {t("Replay last USSD request")}
          </Button>
        </section>
      )}
      {!native && usage && usage.configured !== false && (
        <p aria-label={t("Local USSD usage")}>
          {t("Local requests: {0}. Sessions: {1}. Billing is disabled.", {
            0: usage.requests,
            1: usage.sessions,
          })}
        </p>
      )}
      {!native && result && (
        <details>
          <summary>{t("USSD execution result")}</summary>
          <pre aria-label={t("USSD execution result")}>{result}</pre>
        </details>
      )}
    </Card>
  );
}
