"use client";

import { useEffect, useState } from "react";
import { FlaskConical, LoaderCircle } from "lucide-react";
import { errorMessage, type JsonApi } from "../lib/api";
import { useLocale } from "../lib/i18n";
import type { Action, Connector } from "../lib/menu";
import { Button, Input, Label, MessageBar } from "./ui";
import JsonEditor from "./json-editor";
import { sandboxHttpFrench } from "../lib/sandbox-http-messages-fr";

interface TestResult {
  success: boolean;
  http_status: number | null;
  elapsed_ms: number;
  response_bytes: number;
  mapping_types: Record<string, "String" | "Number" | "Boolean" | "Null">;
  error?: string;
}

export default function IntegrationTest({
  api,
  connector,
  action,
  name,
  variables,
  editable,
  valid,
}: {
  api?: JsonApi;
  connector?: Connector;
  action?: Action;
  name: string;
  variables: Record<string, string>;
  editable: boolean;
  valid: boolean;
}) {
  const { t: ui, number: uiNumber, language } = useLocale();
  const defaults = JSON.stringify(variables);
  const [samples, setSamples] = useState<unknown>({
    ...variables,
    mobile_number: "243000000000",
    input: "",
  });
  const [samplesValid, setSamplesValid] = useState(true);
  const [path, setPath] = useState("/");
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<{
    signature: string;
    result?: TestResult;
    error?: string;
  }>();
  useEffect(() => {
    setSamples({
      ...JSON.parse(defaults),
      mobile_number: "243000000000",
      input: "",
    });
  }, [defaults]);
  const requestAction: Action = action || {
    connector: "test",
    method: "GET",
    path,
    body_type: "none",
    body: {},
    result_variables: {},
    on_error_target: null,
    idempotent: false,
  };
  const signature = JSON.stringify([
    connector,
    requestAction,
    samples,
    defaults,
    valid,
    samplesValid,
  ]);
  const current = outcome?.signature === signature ? outcome : undefined;
  const canTest =
    editable &&
    valid &&
    samplesValid &&
    !!api &&
    !!connector &&
    !!connector.base_url &&
    (["GET", "HEAD", "OPTIONS"].includes(requestAction.method) ||
      requestAction.idempotent);
  async function send() {
    if (!canTest || busy) return;
    if (
      !window.confirm(
        ui(
          "Send a real test request for {0}? The external system may change its data. Use a safe test endpoint and sample data. No menu is saved or published.",
          { 0: name },
        ),
      )
    )
      return;
    setBusy(true);
    setOutcome(undefined);
    try {
      const result = await api!.request<TestResult>("/integrations/test", {
        connector,
        action: requestAction,
        variables: samples,
        confirmed: true,
      });
      setOutcome({ signature, result });
    } catch (error) {
      setOutcome({ signature, error: errorMessage(error) });
    } finally {
      setBusy(false);
    }
  }
  if (api && "canonical" in api && api.canonical === true)
    return <p className="muted small">{language === "fr"
      ? sandboxHttpFrench["Existing connector tests in canonical Studio use the Sandbox API integrations panel. Unsaved legacy settings are not sent."]
      : "Existing connector tests in canonical Studio use the Sandbox API integrations panel. Unsaved legacy settings are not sent."}</p>;
  return (
    <details className="request-section integration-test">
      <summary>{ui(action ? "Test action" : "Test connector")}</summary>
      <fieldset disabled={!editable || busy}>
        <p className="muted small">
          {ui(
            "Tests use these unsaved settings and call the real external system once. Use sandbox endpoints and dummy data. Saving and assigning actions never sends test requests.",
          )}
        </p>
        {!action && (
          <>
            <Label>
              {ui("Safe GET probe path")}
              <Input
                aria-label={ui("Test path for {0}", { 0: name })}
                value={path}
                maxLength={1024}
                onChange={(event) => setPath(event.target.value)}
              />
            </Label>
            <p className="muted small">
              {ui(
                "Use a harmless health or lookup endpoint. A connector probe checks HTTP access and authentication, not every action.",
              )}
            </p>
          </>
        )}
        <JsonEditor
          label={ui("Sample variables for {0}", { 0: name })}
          value={samples}
          kind="object"
          onChange={setSamples}
          onValidityChange={setSamplesValid}
        />
        <p className="muted small">
          {ui(
            "Sample values are temporary. The backend generates a separate test session and Idempotency-Key; live sessions are not changed.",
          )}
        </p>
        <Button
          type="button"
          className="secondary"
          icon={busy ? <LoaderCircle className="spin" /> : <FlaskConical />}
          disabled={!canTest || busy}
          aria-label={
            busy ? ui("Testing…") : ui("Send test for {0}", { 0: name })
          }
          onClick={() => void send()}
        >
          {ui(busy ? "Testing…" : "Send test")}
        </Button>
      </fieldset>
      {current?.error && (
        <MessageBar className="alert error" role="alert">
          {ui(current.error)}
        </MessageBar>
      )}
      {current?.result && (
        <div className="integration-test-result">
          <MessageBar
            className={`alert ${current.result.success ? "success" : "warning"}`}
            role="status"
          >
            {ui(
              current.result.success
                ? "Test succeeded for these settings."
                : "Test failed: {0}",
              { 0: current.result.error || "" },
            )}
          </MessageBar>
          <p>
            {ui("HTTP {0} · {1} ms · {2} bytes", {
              0:
                current.result.http_status === null
                  ? ui("No response")
                  : current.result.http_status,
              1: uiNumber(current.result.elapsed_ms),
              2: uiNumber(current.result.response_bytes),
            })}
          </p>
          {!!Object.keys(current.result.mapping_types).length && (
            <dl className="details-list">
              {Object.entries(current.result.mapping_types).map(
                ([variable, type]) => (
                  <div key={variable}>
                    <dt>{variable}</dt>
                    <dd>{ui(type)}</dd>
                  </div>
                ),
              )}
            </dl>
          )}
          <p className="muted small">
            {ui(
              "Response bodies and mapped values are withheld to protect credentials and personal data. Mapping names and types confirm successful extraction. Results apply only to these settings; they are not a production approval.",
            )}
          </p>
        </div>
      )}
    </details>
  );
}
