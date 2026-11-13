"use client";

import { useEffect, useId, useState } from "react";
import type { ControlClient } from "@servinexa/api-client";
import type {
  ConnectIntegration,
  Page,
  SandboxHttpPolicy,
  SandboxHttpTestRequest,
  SandboxHttpTestResult,
  StudioApplication,
} from "@servinexa/contracts";
import { parseJson } from "@servinexa/contracts";
import { useLocale } from "../lib/i18n";
import { Button, Card, Input, Label, MessageBar, Select, Textarea } from "./ui";
import TechnicalDetails from "./technical-details";
import SandboxWorkflowTest from "./sandbox-workflow-test";

function objectJson(source: string) {
  try {
    const value = parseJson(source);
    return (
      value !== null &&
      typeof value === "object" &&
      [null, Object.prototype].includes(Object.getPrototypeOf(value))
    );
  } catch {
    return false;
  }
}

function JsonDocument({
  label,
  value,
  onChange,
  maxLength = 262144,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  maxLength?: number;
}) {
  const { t: ui } = useLocale();
  const help = useId();
  const invalid = !objectJson(value);
  return (
    <Label>
      {label}
      <Textarea
        value={value}
        rows={6}
        maxLength={maxLength}
        spellCheck={false}
        aria-label={label}
        aria-invalid={invalid}
        aria-describedby={invalid ? help : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      {invalid && (
        <span id={help} role="alert">
          {ui("Invalid JSON. Check braces, quotes and commas.")}
        </span>
      )}
    </Label>
  );
}

export default function SandboxHttpIntegrations({
  client,
  application,
  editable,
}: {
  client: ControlClient;
  application: string;
  editable: boolean;
}) {
  return (
    <ScopedSandboxHttpIntegrations
      key={application}
      client={client}
      application={application}
      editable={editable}
    />
  );
}

function ScopedSandboxHttpIntegrations({
  client,
  application,
  editable,
}: {
  client: ControlClient;
  application: string;
  editable: boolean;
}) {
  const { t: ui } = useLocale();
  const [policy, setPolicy] = useState<SandboxHttpPolicy>();
  const [sandbox, setSandbox] = useState<boolean>();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [revision, reload] = useState(0);
  const [integrations, setIntegrations] = useState<ConnectIntegration[]>([]);
  const [selected, setSelected] = useState("");
  const [inputs, setInputs] = useState("{}");
  const valid = {
    inputs: objectJson(inputs),
  };
  const [reference, setReference] = useState("CONNECTOR_TEST_KEY");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [attempt, setAttempt] = useState<{
    integration: string;
    request: SandboxHttpTestRequest;
  }>();
  const [result, setResult] = useState<SandboxHttpTestResult>();
  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(false);
    setSandbox(undefined);
    setPolicy(undefined);
    setIntegrations([]);
    void Promise.all([
      client
        .request<StudioApplication>(`/studio/apps/${application}`)
        .then((app) => {
          if (active) setSandbox(app.environment === "sandbox");
          return app;
        }),
      client.sandboxHttpPolicy(),
      client.request<Page<ConnectIntegration>>(
        `/connect/apps/${application}/integrations`,
      ),
    ])
      .then(([, configured, list]) => {
        if (!active) return;
        setPolicy(configured);
        setIntegrations(list.items.filter((item) => item.mode === "http"));
      })
      .catch(() => {
        if (active) setLoadError(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [application, client, revision]);
  async function mutate(work: () => Promise<void>) {
    setBusy(true);
    setNotice("");
    try {
      await work();
    } catch {
      setNotice(
        "Sandbox API operation failed. Check permissions, allowed origin, credential scope and remaining limits.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function send(check = false) {
    if (!selected || !editable || busy) return;
    if (
      !check &&
      !window.confirm(
        ui(
          "Send one real request to this provider’s test API? It may change external test data. No Production grant is created.",
        ),
      )
    )
      return;
    const current = check
      ? attempt
      : {
          integration: selected,
          request: {
            test_id: crypto.randomUUID().replaceAll("-", ""),
            confirmed: true as const,
            inputs,
          },
        };
    if (!current) return;
    setAttempt(current);
    setBusy(true);
    setNotice("");
    setResult(undefined);
    try {
      const outcome = check
        ? await client.sandboxHttpTestResult(
            application,
            current.integration,
            current.request.test_id,
          )
        : await client.sandboxHttpTest(
            application,
            current.integration,
            current.request,
          );
      setResult(outcome);
      setNotice(
        outcome.status === "succeeded"
          ? "Test succeeded. Provider bodies and credentials are withheld."
          : outcome.status === "failed"
            ? "Test failed. No automatic retry will be made."
            : "Test pending or outcome unknown. Check with the provider before explicitly starting another test.",
      );
    } catch {
      setNotice(
        "Test result unavailable. Keep this test ID and check it; do not resend with a new ID until the provider outcome is known.",
      );
    } finally {
      setBusy(false);
    }
  }
  if (sandbox === false) return null;
  return (
    <Card as="section" className="card">
      <h3>{ui(sandbox ? "Sandbox API integrations" : "API integrations")}</h3>
      <p>
        {ui(
          "Test provider APIs over HTTPS with isolated test credentials and bounded usage. These tests do not activate channels or Production.",
        )}
      </p>
      {policy?.self_service && (
        <p>
          {ui(
            "Connect a public HTTPS API you are authorized to test. No manual hostname approval is needed. Private network addresses, redirects and automatic retries are blocked; use test-only credentials and data.",
          )}
        </p>
      )}
      {loading ? (
        <p role="status">{ui("Loading API integrations…")}</p>
      ) : loadError ? (
        <>
          <MessageBar role="alert">
            {ui(
              "API integration settings could not be loaded. Retry loading; no provider request was sent.",
            )}
          </MessageBar>
          <Button
            type="button"
            disabled={busy}
            onClick={() => reload((value) => value + 1)}
          >
            {ui("Retry loading integrations")}
          </Button>
        </>
      ) : !policy?.enabled ? (
        <MessageBar>
          {ui(
            "Real Sandbox HTTPS tests are not configured on this server. The phone simulator remains mock-only.",
          )}{" "}
          {ui(
            "An operator must enable Sandbox HTTPS and approve your API's test origin. Then configure your endpoint in Flow settings > Integrations and store test credentials here.",
          )}
        </MessageBar>
      ) : (
        <>
          <p>
            {ui(
              "API tests per day: {0}; per minute: {1}. Failed and uncertain attempts count.",
              {
                0: policy.limits.tests_per_day,
                1: policy.limits.tests_per_minute,
              },
            )}
          </p>
          <Label>
            {ui("Saved HTTP integration")}
            <Select
              value={selected}
              disabled={busy}
              onChange={(event) => {
                setSelected(event.target.value);
                setSecret("");
                setAttempt(undefined);
                setResult(undefined);
                setNotice("");
              }}
            >
              <option value="">{ui("Choose an integration")}</option>
              {integrations.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </Select>
          </Label>
          <p className="muted small">
            {ui("Configure endpoints in Flow settings > Integrations.")}
          </p>
          {selected && (
            <fieldset disabled={!editable || busy}>
              <h4>{ui("Test credentials")}</h4>
              <p>
                {ui(
                  "Use provider-issued test credentials only. Values are encrypted, write-only and scoped to this Sandbox app and integration.",
                )}
              </p>
              <Label>
                {ui("Credential reference")}
                <Input
                  value={reference}
                  maxLength={128}
                  onChange={(event) => setReference(event.target.value)}
                />
              </Label>
              <Label>
                {ui("Test credential value")}
                <Input
                  type="password"
                  autoComplete="new-password"
                  value={secret}
                  maxLength={4096}
                  onChange={(event) => setSecret(event.target.value)}
                />
              </Label>
              <Button
                disabled={secret.length < 8}
                onClick={() =>
                  void mutate(async () => {
                    await client.sandboxCredential(
                      application,
                      selected,
                      reference,
                      secret,
                    );
                    setSecret("");
                    setNotice(
                      "Test credential updated. Its value will not be returned.",
                    );
                  })
                }
              >
                {ui("Store test credential")}
              </Button>
              <Button
                onClick={() =>
                  void mutate(async () => {
                    await client.sandboxCredential(
                      application,
                      selected,
                      reference,
                      null,
                    );
                    setSecret("");
                    setNotice(
                      "Test credential updated. Its value will not be returned.",
                    );
                  })
                }
              >
                {ui("Remove test credential")}
              </Button>
              <JsonDocument
                label={ui("Sample API inputs")}
                value={inputs}
                onChange={setInputs}
                maxLength={16384}
              />
              <Button disabled={!valid.inputs} onClick={() => void send()}>
                {ui("Send real Sandbox test")}
              </Button>
              {attempt && (
                <>
                  <TechnicalDetails
                    id={attempt.request.test_id}
                    label={ui("Test ID")}
                    name={ui("Sandbox API integrations")}
                  />
                  <Button onClick={() => void send(true)}>
                    {ui("Check this test without sending again")}
                  </Button>
                </>
              )}
            </fieldset>
          )}
          {selected && (
            <SandboxWorkflowTest
              key={`${application}:${selected}`}
              client={client}
              application={application}
              integration={selected}
              editable={editable}
            />
          )}
        </>
      )}
      {notice && (
        <MessageBar
          role="status"
          intent={result?.status === "succeeded" ? "success" : "info"}
        >
          {ui(notice)}
        </MessageBar>
      )}
    </Card>
  );
}
