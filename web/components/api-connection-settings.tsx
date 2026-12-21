"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ControlClient } from "@servinexa/api-client";
import { controlMessage, errorMessage } from "@servinexa/api-client";
import {
  canonicalJson,
  compileOpenApi,
  parseCapability,
  parseJson,
  readOpenApi,
  type ConnectIntegration,
  type ExperienceDocument,
  type OpenApiConnection,
  type Page,
  type SandboxHttpPolicy,
  type SandboxHttpTestResult,
} from "@servinexa/contracts";
import { Button, Input, Label, MessageBar, Select } from "./ui";
import MockResponseFields from "./mock-response-fields";
import { useLocale } from "../lib/i18n";
import type { ApiDraftCredentials } from "./api-request-editor";

type SavedConfiguration = {
  connector: {
    base_url: string;
    auth_type: string;
    auth_secret?: string;
    auth_username_secret?: string;
    timeout_seconds?: number;
  };
  openapi?: { document: string; operation: string };
};

export default function ApiConnectionSettings({
  client,
  appId,
  document,
  editable,
  imported,
  selectedCapability,
  environment,
  step,
  sendVersion,
  draftCredentials,
  onCredentialsCleared,
  onConnectionChange,
  onActivityChange,
  onDirtyChange,
}: {
  client: ControlClient;
  appId: string;
  document: ExperienceDocument;
  editable: boolean;
  imported?: OpenApiConnection;
  selectedCapability?: string;
  environment?: "sandbox" | "production";
  step?: "setup" | "test";
  sendVersion?: number;
  draftCredentials?: ApiDraftCredentials;
  onCredentialsCleared?: () => void;
  onConnectionChange?: (id: string) => void;
  onActivityChange?: (pending: boolean) => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { t } = useLocale();
  const raw = parseJson(document.capabilities);
  const capabilities = Array.isArray(raw)
    ? raw.map(parseCapability).filter((cap) => cap.execution.kind === "http")
    : [];
  const cap =
    capabilities.find(
      (item) => `${item.id}:${item.contract_version}` === selectedCapability,
    ) ?? capabilities[0];
  const key = cap ? `${cap.id}:${cap.contract_version}` : "";
  const currentCapability = useRef(cap);
  currentCapability.current = cap;
  const connectionId = document.api_connections?.[key];
  const currentConnection = useRef(connectionId);
  const lastConnection = useRef<string | undefined>(undefined);
  currentConnection.current = connectionId;
  const connectionPanel = useRef<HTMLDetailsElement>(null);
  const testPanel = useRef<HTMLDetailsElement>(null);
  const previousStep = useRef(step);
  const previousSend = useRef(sendVersion);
  const send = useRef<() => void>(() => {});
  useEffect(() => {
    if (sendVersion !== previousSend.current) {
      previousSend.current = sendVersion;
      send.current();
    }
  }, [sendVersion]);
  const [policy, setPolicy] = useState<SandboxHttpPolicy>();
  const [integrations, setIntegrations] = useState<ConnectIntegration[]>([]);
  const matching = cap
    ? integrations.filter((item) => item.capability === canonicalJson(cap))
    : [];
  const [selected, setSelected] = useState("");
  const saved = matching.find((item) => item.id === selected);
  useEffect(() => {
    if (!step) return;
    if (connectionPanel.current) connectionPanel.current.open = true;
    if (step === "test" && testPanel.current) testPanel.current.open = true;
    if (previousStep.current !== step)
      (step === "test"
        ? (testPanel.current ?? connectionPanel.current)
        : connectionPanel.current
      )?.scrollIntoView?.({ block: "nearest" });
    previousStep.current = step;
  }, [step, saved?.id]);
  const savedConfig = saved
    ? (parseJson(saved.configuration) as SavedConfiguration)
    : undefined;
  const contract = useMemo(() => {
    if (imported?.capabilityKey === key) return imported;
    const evidenceSources = [
      document.api_imports?.[key],
      ...integrations
        .filter(
          (integration) => cap && integration.capability === canonicalJson(cap),
        )
        .map((integration) => {
          try {
            return (parseJson(integration.configuration) as SavedConfiguration)
              .openapi;
          } catch {
            return undefined;
          }
        }),
    ];
    for (const evidence of evidenceSources) {
      try {
        if (!evidence) continue;
        const source = readOpenApi(evidence.document);
        const operation = source.operations.find(
          (item) => item.key === evidence.operation,
        );
        if (operation) {
          const compiled = compileOpenApi(source, operation);
          if (
            cap &&
            canonicalJson({
              ...compiled.capability,
              policy: cap.policy,
              description: cap.description,
            }) === canonicalJson(cap)
          )
            return compiled.connection;
        }
      } catch {
        continue;
      }
    }
    return undefined;
  }, [
    imported,
    key,
    integrations,
    document.capabilities,
    document.api_imports,
  ]);
  const [baseUrl, setBaseUrl] = useState("");
  const [name, setName] = useState("");
  const [timeout, setTimeout] = useState("5");
  const [secret, setSecret] = useState("");
  const [username, setUsername] = useState("");
  const [inputs, setInputs] = useState("{}");
  const [inputsValid, setInputsValid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadIndex, reload] = useState(0);
  const [testId, setTestId] = useState("");
  const [result, setResult] = useState<SandboxHttpTestResult>();
  const contractSignature = contract ? canonicalJson(contract, false) : "";
  const running = useRef(false),
    generation = useRef(0);
  useEffect(() => {
    let active = true;
    setLoadFailed(false);
    setNotice("");
    setPolicy(undefined);
    setIntegrations([]);
    void Promise.all([
      client.sandboxHttpPolicy(),
      client.request<Page<ConnectIntegration>>(
        `/connect/apps/${appId}/integrations?mode=http`,
      ),
    ])
      .then(([configured, list]) => {
        if (!active) return;
        setPolicy(configured);
        const endpoints = list.items.filter((item) => item.mode === "http");
        setIntegrations(endpoints);
        setSelected((selected) => {
          const matching = endpoints.filter(
            (item) =>
              currentCapability.current &&
              item.capability === canonicalJson(currentCapability.current),
          );
          return currentConnection.current
            ? (matching.find((item) => item.id === currentConnection.current)
                ?.id ?? "")
            : (matching.find((item) => item.id === selected)?.id ??
                (matching.length === 1 ? matching[0]!.id : ""));
        });
      })
      .catch(() => {
        if (active) {
          setLoadFailed(true);
          setNotice("Connection unavailable.");
        }
      });
    return () => {
      active = false;
      generation.current++;
    };
  }, [client, appId, reloadIndex]);
  useEffect(() => {
    generation.current++;
    setSelected(
      imported
        ? ""
        : (integrations.find(
            (item) => cap && item.capability === canonicalJson(cap),
          )?.id ?? ""),
    );
    setBaseUrl(contract?.baseUrl ?? "");
    setName(cap?.description || cap?.id || "");
    setTimeout("5");
    setSecret("");
    setUsername("");
    setInputs("{}");
    setTestId("");
    setResult(undefined);
    setNotice("");
  }, [key, document.capabilities, contractSignature]);
  useEffect(() => {
    if (!connectionId) {
      lastConnection.current = undefined;
      return;
    }
    if (
      lastConnection.current === connectionId ||
      !matching.some((item) => item.id === connectionId)
    )
      return;
    lastConnection.current = connectionId;
    if (connectionId === selected) return;
    generation.current++;
    setSelected(connectionId);
    setSecret("");
    setUsername("");
    setInputs("{}");
    setTestId("");
    setResult(undefined);
    setNotice("");
  }, [connectionId, selected, key, integrations]);
  const available =
    !!policy?.enabled && !loadFailed && environment === "sandbox";
  const unresolved =
    !!testId && !["succeeded", "failed"].includes(result?.status ?? "");
  useEffect(() => {
    onActivityChange?.(busy || unresolved);
  }, [busy, unresolved, onActivityChange]);
  const auth = savedConfig?.connector.auth_type ?? contract?.auth ?? "none";
  useEffect(() => {
    onDirtyChange?.(
      !!secret ||
        !!username ||
        (!saved &&
          (baseUrl !== (contract?.baseUrl ?? "") ||
            name !== (cap?.description || cap?.id || "") ||
            timeout !== "5")),
    );
  }, [
    secret,
    username,
    saved,
    baseUrl,
    name,
    timeout,
    contract?.baseUrl,
    cap?.description,
    cap?.id,
    onDirtyChange,
  ]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
  useEffect(() => {
    if (!draftCredentials) return;
    setSecret(draftCredentials.secret);
    setUsername(draftCredentials.username);
  }, [draftCredentials, key, contractSignature, saved?.id]);
  async function run(work: (active: () => boolean) => Promise<void>) {
    if (running.current) return;
    const current = generation.current;
    const active = () => current === generation.current;
    running.current = true;
    setBusy(true);
    setNotice("");
    try {
      await work(active);
    } catch (error) {
      if (active()) setNotice(controlMessage(errorMessage(error)));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  send.current = () => {
    if (
      !editable ||
      !available ||
      !saved ||
      !inputsValid ||
      running.current ||
      unresolved ||
      !window.confirm(
        t(
          "Send one real request to this provider’s test API? It may change external test data. No Production grant is created.",
        ),
      )
    )
      return;
    void run(async (active) => {
      if (auth !== "none" && secret) {
        if (auth === "basic")
          await client.sandboxCredential(
            appId,
            saved.id,
            savedConfig!.connector.auth_username_secret!,
            username,
          );
        await client.sandboxCredential(
          appId,
          saved.id,
          savedConfig!.connector.auth_secret!,
          secret,
        );
        if (!active()) return;
        setSecret("");
        setUsername("");
        onCredentialsCleared?.();
      }
      if (!active()) return;
      const id = crypto.randomUUID().replaceAll("-", "");
      setTestId(id);
      onConnectionChange?.(saved.id);
      setResult(undefined);
      try {
        const response = await client.sandboxHttpTest(appId, saved.id, {
          test_id: id,
          confirmed: true,
          inputs,
        });
        if (active()) {
          setResult(response);
          setNotice("Test recorded.");
        }
      } catch {
        if (active())
          setNotice("Test outcome unknown. Check the same test ID.");
      }
    });
  };
  return (
    <details
      ref={connectionPanel}
      className="canvas-options-section api-connection-settings"
    >
      <summary>{t("Connection")}</summary>
      {policy && !available && (
        <p className="muted small">{t("Real API tests are unavailable.")}</p>
      )}
      {notice && <MessageBar role="status">{t(notice)}</MessageBar>}
      {loadFailed && (
        <Button
          type="button"
          disabled={busy}
          onClick={() => reload((value) => value + 1)}
        >
          {t("Retry loading integrations")}
        </Button>
      )}
      <fieldset disabled={!editable || !available || busy}>
        {matching.length > 0 && (
          <Label>
            {t("Saved endpoint connection")}
            <Select
              aria-label={t("Saved endpoint connection")}
              disabled={unresolved}
              value={saved?.id ?? ""}
              onChange={(event) => {
                setSelected(event.target.value);
                if (event.target.value)
                  onConnectionChange?.(event.target.value);
                setSecret("");
                setUsername("");
                onCredentialsCleared?.();
                setInputs("{}");
                setTestId("");
                setResult(undefined);
              }}
            >
              <option value="">{t("Configure a new connection")}</option>
              {matching.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} · {item.id.slice(-8)}
                </option>
              ))}
            </Select>
          </Label>
        )}
        {saved && contract && (
          <>
            <p className="muted small">
              {t("Using saved connection: {0}", { 0: saved.name })}
            </p>
            <Button
              type="button"
              disabled={unresolved}
              onClick={() => {
                setSelected("");
                setBaseUrl(savedConfig!.connector.base_url);
                setName(saved.name);
                setTimeout(String(savedConfig!.connector.timeout_seconds ?? 5));
                setSecret("");
                setUsername("");
                setInputs("{}");
                setTestId("");
                setResult(undefined);
                setNotice(
                  "Saving edits creates a separate connection. Store test credentials again; published flows keep their previous connection.",
                );
              }}
            >
              {t("Edit connection")}
            </Button>
          </>
        )}
        {!saved && !contract && (
          <p className="muted small">
            {t("Import this endpoint’s OpenAPI file to configure it.")}
          </p>
        )}
        {!saved && contract && (
          <p className="muted small">
            {t(
              "Save the API connection before testing. Imported setup is preserved when you save the flow; credentials are stored separately.",
            )}
          </p>
        )}
        {(saved || contract) && (
          <>
            <Label>
              {t("API base URL")}
              <Input
                aria-label={t("API base URL")}
                value={savedConfig?.connector.base_url ?? baseUrl}
                readOnly={!!saved}
                maxLength={2048}
                onChange={(event) => {
                  setBaseUrl(event.target.value);
                  setSecret("");
                  setUsername("");
                  onCredentialsCleared?.();
                }}
              />
            </Label>
            <Label>
              {t("Authentication")}
              <Input aria-label={t("Authentication")} readOnly value={auth} />
            </Label>
            {!saved && contract && (
              <>
                <details className="canvas-options-section">
                  <summary>{t("Options")}</summary>
                  <Label>
                    {t("Integration name")}
                    <Input
                      aria-label={t("Integration name")}
                      value={name}
                      maxLength={120}
                      onChange={(event) => setName(event.target.value)}
                    />
                  </Label>
                  <Label>
                    {t("Timeout in seconds")}
                    <Input
                      aria-label={t("Timeout in seconds")}
                      type="number"
                      min={0.1}
                      max={10}
                      step={0.1}
                      value={timeout}
                      onChange={(event) => setTimeout(event.target.value)}
                    />
                  </Label>
                </details>
                <Button
                  type="button"
                  disabled={!baseUrl.trim() || !name.trim()}
                  onClick={() =>
                    void run(async (active) => {
                      if (!cap) return;
                      if (
                        policy?.self_service &&
                        !window.confirm(
                          t(
                            "I am authorized to use this API and will use test-only credentials and data. Save its public HTTPS connection? Saving sends no API request.",
                          ),
                        )
                      )
                        return;
                      const origin = new URL(baseUrl).origin;
                      const egress = policy!.egress.find(
                        (item) => item.origin === origin,
                      );
                      if (
                        (!egress && !policy?.self_service) ||
                        !Number.isFinite(Number(timeout)) ||
                        Number(timeout) <= 0 ||
                        Number(timeout) > 10
                      )
                        throw new Error("INVALID_HTTP_CONFIGURATION");
                      const mapping = (location: string) =>
                        Object.fromEntries(
                          Object.entries(contract.locations)
                            .filter(([, value]) => value === location)
                            .map(([field]) => [field, field]),
                        );
                      const configuration = {
                        openapi: contract.openapi,
                        connector: {
                          name: name.trim(),
                          base_url: baseUrl,
                          auth_type: auth,
                          auth_location: "header",
                          auth_secret:
                            auth === "none" ? null : "CONNECTOR_API_KEY",
                          auth_username_secret:
                            auth === "basic" ? "CONNECTOR_API_USERNAME" : null,
                          auth_header:
                            auth === "api_key"
                              ? contract.header
                              : "Authorization",
                          ...(contract.headers
                            ? { headers: contract.headers }
                            : {}),
                          timeout_seconds: Number(timeout),
                        },
                        ...(egress ? { egress } : {}),
                        success_contract: contract.success,
                        success_statuses: contract.successStatuses,
                        path_parameters: mapping("path"),
                        query_parameters: mapping("query"),
                        body_parameters: mapping("body"),
                        ...(contract.xmlRoot
                          ? { xml_root: contract.xmlRoot }
                          : {}),
                        output_parameters: Object.fromEntries(
                          Object.keys(cap.outputs.properties).map((field) => [
                            field,
                            "/" +
                              field.replaceAll("~", "~0").replaceAll("/", "~1"),
                          ]),
                        ),
                      };
                      const payload = canonicalJson(configuration, false);
                      if (payload.length > 262144) {
                        if (active())
                          setNotice(
                            "Use a smaller OpenAPI file for this connection.",
                          );
                        return;
                      }
                      const response = await client.configureHttp(
                        appId,
                        name.trim(),
                        canonicalJson(cap),
                        payload,
                        policy?.self_service ? true : undefined,
                      );
                      if (active()) {
                        setIntegrations((current) => [response, ...current]);
                        setSelected(response.id);
                        onConnectionChange?.(response.id);
                        setNotice("Connection saved.");
                      }
                    })
                  }
                >
                  {t("Save API connection")}
                </Button>
              </>
            )}
            {saved && (
              <>
                {auth !== "none" && !draftCredentials && (
                  <>
                    {auth === "basic" && (
                      <Label>
                        {t("Test username")}
                        <Input
                          aria-label={t("Test username")}
                          type="password"
                          autoComplete="new-password"
                          value={username}
                          maxLength={4096}
                          onChange={(event) => setUsername(event.target.value)}
                        />
                      </Label>
                    )}
                    <Label>
                      {t(
                        auth === "basic"
                          ? "Test password"
                          : "Test API credential",
                      )}
                      <Input
                        aria-label={t(
                          auth === "basic"
                            ? "Test password"
                            : "Test API credential",
                        )}
                        type="password"
                        autoComplete="new-password"
                        value={secret}
                        maxLength={4096}
                        onChange={(event) => setSecret(event.target.value)}
                      />
                    </Label>
                    <Button
                      type="button"
                      disabled={
                        secret.length < 8 ||
                        (auth === "basic" && username.length < 8)
                      }
                      onClick={() =>
                        void run(async (active) => {
                          try {
                            if (auth === "basic")
                              await client.sandboxCredential(
                                appId,
                                saved.id,
                                savedConfig!.connector.auth_username_secret!,
                                username,
                              );
                            await client.sandboxCredential(
                              appId,
                              saved.id,
                              savedConfig!.connector.auth_secret!,
                              secret,
                            );
                            if (active()) setNotice("Credentials saved.");
                          } finally {
                            if (active()) {
                              setSecret("");
                              setUsername("");
                              onCredentialsCleared?.();
                            }
                          }
                        })
                      }
                    >
                      {t("Store test credentials")}
                    </Button>
                    <Button
                      type="button"
                      onClick={() =>
                        void run(async (active) => {
                          await client.sandboxCredential(
                            appId,
                            saved.id,
                            savedConfig!.connector.auth_secret!,
                            null,
                          );
                          if (auth === "basic")
                            await client.sandboxCredential(
                              appId,
                              saved.id,
                              savedConfig!.connector.auth_username_secret!,
                              null,
                            );
                          if (active()) {
                            setSecret("");
                            setUsername("");
                            setNotice("Credentials removed.");
                          }
                        })
                      }
                    >
                      {t("Remove test credentials")}
                    </Button>
                  </>
                )}
                <details ref={testPanel} className="canvas-options-section">
                  <summary>{t("Test this endpoint")}</summary>
                  <MockResponseFields
                    direction="inputs"
                    capabilities={canonicalJson([cap], false)}
                    value={canonicalJson({ [key]: inputs }, false)}
                    editable={editable && !busy}
                    onChange={(text) =>
                      setInputs(
                        (parseJson(text) as Record<string, string>)[key] ??
                          "{}",
                      )
                    }
                    onValidity={setInputsValid}
                  />
                  {sendVersion === undefined && (
                    <Button
                      type="button"
                      disabled={!inputsValid || unresolved}
                      onClick={() => send.current()}
                    >
                      {t("Send real Sandbox test")}
                    </Button>
                  )}
                  {testId && (
                    <>
                      <p className="small">
                        {t("Test ID")}: <code>{testId}</code>
                      </p>
                      <Button
                        type="button"
                        onClick={() =>
                          void run(async (active) => {
                            const response = await client.sandboxHttpTestResult(
                              appId,
                              saved.id,
                              testId,
                            );
                            if (active()) setResult(response);
                          })
                        }
                      >
                        {t("Check this test without sending again")}
                      </Button>
                    </>
                  )}
                  {result && (
                    <p role="status">
                      {t("Test status")}: {result.status}
                    </p>
                  )}
                </details>
              </>
            )}
          </>
        )}
      </fieldset>
    </details>
  );
}
