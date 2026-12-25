"use client";

import { useEffect, useId, useMemo, useState } from "react";
import type { ControlClient } from "@servinexa/api-client";
import type {
  Page,
  SandboxWorkflowRequest,
  SandboxWorkflowResult,
  StudioVersion,
} from "@servinexa/contracts";
import { useLocale } from "../lib/i18n";
import { Button, Input, Label, MessageBar, Modal, Select } from "./ui";
import TechnicalDetails from "./technical-details";
import WebChat, { type WebChatTransport } from "./web-chat";

export default function SandboxWorkflowTest({
  client,
  application,
  integration,
  editable,
}: {
  client: ControlClient;
  application: string;
  integration: string;
  editable: boolean;
}) {
  const { t: ui } = useLocale();
  const [versions, setVersions] = useState<StudioVersion[]>([]);
  const [version, setVersion] = useState("");
  const [run, setRun] = useState("");
  const [lastOperation, setLastOperation] = useState("");
  const [channelBinding, setChannelBinding] = useState("");
  const [result, setResult] = useState<SandboxWorkflowResult>();
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [authorizing, setAuthorizing] = useState(false);
  const authorizeTitle = useId();
  const authorizeDescription = useId();
  const transport = useMemo<WebChatTransport>(
    () => ({
      start: (binding, id, locale) =>
        client.startChat(binding, id, locale, { confirmed: true }),
      get: (id) => client.chat(id),
      send: (id, message, sequence, input) =>
        client.chatInput(id, message, sequence, input),
    }),
    [client],
  );
  useEffect(() => {
    let active = true;
    void client
      .request<Page<StudioVersion>>(`/studio/apps/${application}/versions`)
      .then((page) => {
        if (active) setVersions(Array.isArray(page.items) ? page.items : []);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [client, application]);
  const path = (runId: string) =>
    `/connect/apps/${application}/integrations/${integration}/sandbox-workflows/${version}/${runId}`;
  // settled runs in the same update that clears busy, so a dialog closed by
  // it hands focus back to an opener that is already enabled again.
  async function send(source?: SandboxWorkflowRequest, settled?: () => void) {
    if (busy || !editable || !version) return;
    const runId = run || crypto.randomUUID().replaceAll("-", "");
    setRun(runId);
    if (source) setLastOperation(source.operation_id);
    setBusy(true);
    setFailed(false);
    try {
      setResult(
        await client.request<SandboxWorkflowResult>(path(runId), source),
      );
      setValue("");
    } catch {
      setFailed(true);
    } finally {
      settled?.();
      setBusy(false);
    }
  }
  const view = result?.view;
  const operationId = () => crypto.randomUUID().replaceAll("-", "");
  const canExecute =
    view?.pending &&
    ["ready", "awaiting_confirmation", "awaiting_authorization"].includes(
      view.pending.status ?? "",
    );
  return (
    <section>
      <h4>{ui("Real Sandbox workflow")}</h4>
      <p>
        {ui(
          "Run an immutable published Sandbox flow. Every real API action requires separate consent. The phone simulator never calls your API. Provider values are withheld.",
        )}
      </p>
      <Label>
        {ui("Published Sandbox version")}
        <Select
          value={version}
          disabled={busy || !!run || !!channelBinding || !editable}
          onChange={(event) => setVersion(event.target.value)}
        >
          <option value="">{ui("Choose a version")}</option>
          {versions.map((item) => (
            <option key={item.id} value={item.id}>
              {ui("Version {0}", { 0: item.version })}
            </option>
          ))}
        </Select>
      </Label>
      <Button
        disabled={!editable || busy || !version || !!channelBinding}
        onClick={() => {
          if (
            !window.confirm(
              ui(
                "Open real Sandbox Web Chat for this immutable version? Each real API action requires confirmation and your customer-owned SMS verification. External test data may change.",
              ),
            )
          )
            return;
          setBusy(true);
          setFailed(false);
          void client
            .bindChannel(
              application,
              "web_chat",
              version,
              {},
              undefined,
              "Sandbox Web Chat",
              {
                confirmed: true,
                integration_id: integration,
              },
            )
            .then((binding) => setChannelBinding(binding.id))
            .catch(() => setFailed(true))
            .finally(() => setBusy(false));
        }}
      >
        {ui("Open real Sandbox Web Chat")}
      </Button>
      {channelBinding && (
        <section>
          <h4>{ui("Real Sandbox Web Chat")}</h4>
          <p>
            {ui(
              "This chat uses real Sandbox HTTPS and customer-owned SMS verification, not mock phone proofs.",
            )}
          </p>
          <WebChat
            bindingId={channelBinding}
            transport={transport}
            storageKey={`servinexa-real-sandbox:${application}`}
          />
        </section>
      )}
      {!run ? (
        <Button
          disabled={!editable || busy || !version}
          onClick={() =>
            void send({ operation: "create", operation_id: operationId() })
          }
        >
          {ui("Start real Sandbox workflow")}
        </Button>
      ) : (
        <>
          <TechnicalDetails
            id={run}
            label={ui("Workflow run ID")}
            name={ui("Real Sandbox workflow")}
          />
          {lastOperation && (
            <TechnicalDetails
              id={lastOperation}
              label={ui("Workflow operation ID")}
              name={ui("Real Sandbox workflow")}
            />
          )}
          <Button disabled={busy || !editable} onClick={() => void send()}>
            {ui("Check workflow without sending again")}
          </Button>
          <Button
            disabled={busy}
            onClick={() => {
              setRun("");
              setLastOperation("");
              setResult(undefined);
              setFailed(false);
              setValue("");
            }}
          >
            {ui("Close workflow")}
          </Button>
        </>
      )}
      {view && (
        <div>
          <p>{view.message}</p>
          <p>
            {ui("Workflow status")}: {ui(view.status)}
          </p>
          {view.type === "menu" &&
            view.choices?.map((choice) => (
              <Button
                key={choice.id}
                disabled={!editable || busy || !choice.enabled}
                onClick={() =>
                  void send({
                    operation: "input",
                    operation_id: operationId(),
                    revision: view.revision,
                    event: JSON.stringify({
                      type: "selection",
                      choice_id: choice.id,
                    }),
                  })
                }
              >
                {choice.label}
              </Button>
            ))}
          {view.type === "collect" && (
            <>
              <Label>
                {ui("Workflow input")}
                <Input
                  value={value}
                  maxLength={4096}
                  disabled={busy || !editable}
                  onChange={(event) => setValue(event.target.value)}
                />
              </Label>
              <Button
                disabled={!editable || busy}
                onClick={() =>
                  void send({
                    operation: "input",
                    operation_id: operationId(),
                    revision: view.revision,
                    event:
                      view.input_type === "string"
                        ? JSON.stringify({ type: "value", value })
                        : `{"type":"value","value":${value}}`,
                  })
                }
              >
                {ui("Continue workflow")}
              </Button>
            </>
          )}
          {canExecute && (
            <Button
              disabled={!editable || busy}
              onClick={() => setAuthorizing(true)}
            >
              {ui("Authorize this real Sandbox action")}
            </Button>
          )}
        </div>
      )}
      {(failed ||
        ["unknown", "pending", "started"].includes(
          result?.operation?.status ?? "",
        )) && (
        <MessageBar role="status">
          {ui(
            "Workflow result unavailable. Check this run without sending again before authorizing another action.",
          )}
        </MessageBar>
      )}
      {authorizing && view?.pending && (
        <Modal
          busy={busy}
          onClose={() => setAuthorizing(false)}
          aria-labelledby={authorizeTitle}
          aria-describedby={authorizeDescription}
          className="publish-dialog"
        >
          <h2 id={authorizeTitle}>
            {ui("Authorize this real Sandbox action")}
          </h2>
          <MessageBar intent="warning" id={authorizeDescription}>
            {ui(
              "Send one real request to this provider’s test API? It may change external test data. No Production grant is created.",
            )}
          </MessageBar>
          <dl className="publish-summary">
            <div>
              <dt>{ui("Action")}</dt>
              <dd>
                <code>{view.pending.capability_id}</code>
              </dd>
            </div>
          </dl>
          <div className="dialog-actions">
            <Button
              className="secondary"
              disabled={busy}
              onClick={() => setAuthorizing(false)}
            >
              {ui("Cancel")}
            </Button>
            <Button
              className="primary"
              disabled={busy || !editable}
              onClick={() => {
                const pending = view.pending!;
                // Stay open in the busy state until the request settles.
                void send(
                  {
                    operation: "execute",
                    operation_id: operationId(),
                    revision: view.revision,
                    confirmed: true,
                    invocation_id: pending.invocation_id,
                    input_digest: pending.input_digest,
                  },
                  () => setAuthorizing(false),
                );
              }}
            >
              {ui("Authorize and send")}
            </Button>
          </div>
        </Modal>
      )}
    </section>
  );
}
