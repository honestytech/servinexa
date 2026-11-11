"use client";

import { useLocale } from "../lib/i18n";
import {
  Badge,
  Button,
  Card,
  Input,
  Label,
  MessageBar,
  Select,
  Textarea,
} from "./ui";

import { useState } from "react";
import { Cable, Plus, Trash2, Workflow } from "lucide-react";
import {
  generateId,
  resourceLabels,
  type Action,
  type Connector,
  type MenuConfig,
  type RequestBodyType,
} from "../lib/menu";
import ActionSelect from "./action-select";
import JsonEditor from "./json-editor";
import RequestFields from "./request-fields";
import TechnicalDetails from "./technical-details";
import IntegrationTest from "./integration-test";
import type { JsonApi } from "../lib/api";
import { ControlWorkspace } from "../lib/control-workspace";
import SandboxHttpIntegrations from "./sandbox-http-integrations";
import ProviderConnections from "./provider-connections";

export default function IntegrationsEditor({
  menu,
  editable,
  onChange,
  onJsonValidity,
  api,
}: {
  menu: MenuConfig;
  editable: boolean;
  onChange: (menu: MenuConfig) => void;
  onJsonValidity: (key: string, valid: boolean) => void;
  api?: JsonApi;
}) {
  const { t: ui } = useLocale();
  const [newConnectorName, setNewConnectorName] = useState("");
  const [newActionName, setNewActionName] = useState("");
  const [error, setError] = useState("");
  const [invalidFields, setInvalidFields] = useState<Record<string, boolean>>(
    {},
  );
  const reportValidity = (key: string, valid: boolean) => {
    setInvalidFields((current) =>
      current[key] === !valid ? current : { ...current, [key]: !valid },
    );
    onJsonValidity(key, valid);
  };
  const validResource = (id: string) =>
    !Object.entries(invalidFields).some(
      ([key, invalid]) => invalid && key.startsWith(`${id}-`),
    );
  const connectors = menu.connectors || {};
  const actions = menu.actions || {};
  const connectorNames = resourceLabels(connectors, ui("Unnamed connector"));
  const actionNames = resourceLabels(actions, ui("Unnamed action"));
  const nodeNames = resourceLabels(menu.nodes, ui("Unnamed node"));
  const updateConnector = (id: string, patch: Partial<Connector>) =>
    onChange({
      ...menu,
      connectors: { ...connectors, [id]: { ...connectors[id], ...patch } },
    });
  const updateAction = (id: string, patch: Partial<Action>) =>
    onChange({
      ...menu,
      actions: { ...actions, [id]: { ...actions[id], ...patch } },
    });
  return (
    <div className="integration-stack">
      {api instanceof ControlWorkspace && api.application && (
        <ProviderConnections
          key={"providers." + api.application}
          client={api.control}
          application={api.application}
          editable={editable}
        />
      )}
      {api instanceof ControlWorkspace && api.application && (
        <SandboxHttpIntegrations
          key={api.application}
          client={api.control}
          application={api.application}
          editable={editable}
        />
      )}
      <MessageBar className="alert warning">
        {ui(
          "Connector hosts must be deployment-allowlisted; secrets are backend environment references only. External calls happen only after you explicitly confirm a test request. Editing and saving never execute integrations.",
        )}
      </MessageBar>
      {!editable && (
        <div className="read-only">
          {ui(
            "Read-only access. Connector and workflow changes require write permission.",
          )}
        </div>
      )}
      {error && (
        <div className="inline-error" role="alert">
          {ui(error)}
        </div>
      )}
      <fieldset>
        <Card
          as="section"
          className="card connectors-panel"
          aria-labelledby="connectors-title"
        >
          <div className="card-heading">
            <h2 id="connectors-title">
              <Cable size={20} /> {ui(" Application connectors")}
            </h2>
            <Badge className="pill">
              {Object.keys(connectors).length} {ui(" configured")}
            </Badge>
          </div>
          <p className="muted">
            {ui(
              "HTTP applications used during USSD navigation and durable completion delivery.",
            )}
          </p>
          {!Object.keys(connectors).length && (
            <div className="empty-state">
              {ui("No connectors configured by the backend or customer.")}
            </div>
          )}
          <div className="integration-cards">
            {Object.entries(connectors).map(([id, connector]) => (
              <article className="integration-item" key={id}>
                <div className="section-heading">
                  <h3>
                    <Cable size={17} />
                    <span>{connectorNames[id]}</span>
                  </h3>
                  <Button
                    className="icon-button danger"
                    disabled={!editable}
                    aria-label={ui("Delete connector {0}", {
                      0: connectorNames[id],
                    })}
                    onClick={() => {
                      if (
                        Object.values(actions).some(
                          (action) => action.connector === id,
                        )
                      ) {
                        setError(
                          "Remove or reassign actions referencing this connector first.",
                        );
                        return;
                      }
                      if (
                        !window.confirm(
                          ui('Delete connector "{0}" from this working copy?', {
                            0: connectorNames[id],
                          }),
                        )
                      )
                        return;
                      const next = { ...connectors };
                      delete next[id];
                      onChange({ ...menu, connectors: next });
                    }}
                  >
                    <Trash2 size={16} />
                  </Button>
                </div>
                <TechnicalDetails
                  id={id}
                  label={ui("Connector ID")}
                  name={connectorNames[id]}
                />
                <fieldset disabled={!editable} className="integration-fields">
                  <Label>
                    {ui("Friendly name")}
                    <Input
                      aria-label={ui("{0} friendly name", {
                        0: connectorNames[id],
                      })}
                      value={connector.name || ""}
                      maxLength={120}
                      placeholder={ui("For example, Billing API")}
                      onChange={(event) =>
                        updateConnector(id, { name: event.target.value })
                      }
                    />
                  </Label>
                  <Label>
                    {ui("Base URL")}
                    <Input
                      type="url"
                      aria-label={ui("{0} base URL", { 0: connectorNames[id] })}
                      value={connector.base_url}
                      placeholder="https://your-allowlisted-application"
                      onChange={(event) =>
                        updateConnector(id, { base_url: event.target.value })
                      }
                    />
                  </Label>
                  <Label>
                    {ui("Authentication")}
                    <Select
                      aria-label={ui("{0} authentication", {
                        0: connectorNames[id],
                      })}
                      value={
                        connector.auth_type ??
                        (connector.auth_secret ? "header" : "none")
                      }
                      onChange={(event) =>
                        updateConnector(id, {
                          auth_type: event.target
                            .value as Connector["auth_type"],
                          auth_location: "header",
                          auth_header:
                            event.target.value === "api_key"
                              ? "X-API-Key"
                              : "Authorization",
                        })
                      }
                    >
                      <option value="none">{ui("No authentication")}</option>
                      <option value="header">
                        {ui("Header value (existing integration)")}
                      </option>
                      <option value="bearer">{ui("Bearer token")}</option>
                      <option value="basic">
                        {ui("Basic authentication")}
                      </option>
                      <option value="api_key">{ui("API key")}</option>
                    </Select>
                  </Label>
                  {(connector.auth_type ??
                    (connector.auth_secret ? "header" : "none")) !== "none" && (
                    <>
                      <Label>
                        {ui("Auth secret environment reference")}
                        <Input
                          aria-label={ui("{0} auth secret reference", {
                            0: connectorNames[id],
                          })}
                          autoComplete="off"
                          spellCheck={false}
                          value={connector.auth_secret || ""}
                          placeholder="CONNECTOR_BILLING_TOKEN"
                          onChange={(event) =>
                            updateConnector(id, {
                              auth_secret: event.target.value || null,
                            })
                          }
                        />
                      </Label>
                      {connector.auth_type === "basic" && (
                        <Label>
                          {ui("Username environment reference")}
                          <Input
                            aria-label={ui("{0} username secret reference", {
                              0: connectorNames[id],
                            })}
                            autoComplete="off"
                            spellCheck={false}
                            value={connector.auth_username_secret || ""}
                            placeholder="CONNECTOR_BILLING_USERNAME"
                            onChange={(event) =>
                              updateConnector(id, {
                                auth_username_secret:
                                  event.target.value || null,
                              })
                            }
                          />
                        </Label>
                      )}
                      {connector.auth_type === "api_key" && (
                        <Label>
                          {ui("API-key location")}
                          <Select
                            aria-label={ui("{0} API-key location", {
                              0: connectorNames[id],
                            })}
                            value={connector.auth_location || "header"}
                            onChange={(event) =>
                              updateConnector(id, {
                                auth_location: event.target
                                  .value as Connector["auth_location"],
                              })
                            }
                          >
                            <option value="header">{ui("Header")}</option>
                            <option value="query">
                              {ui("Query parameter")}
                            </option>
                          </Select>
                        </Label>
                      )}
                      {(connector.auth_type === "api_key" ||
                        (connector.auth_type ?? "header") === "header") && (
                        <Label>
                          {ui("Authentication header / parameter name")}
                          <Input
                            aria-label={ui("{0} authentication name", {
                              0: connectorNames[id],
                            })}
                            value={connector.auth_header || "Authorization"}
                            onChange={(event) =>
                              updateConnector(id, {
                                auth_header: event.target.value,
                              })
                            }
                          />
                        </Label>
                      )}
                      <p className="muted small">
                        {ui(
                          "Enter environment reference names only. Bearer and Basic prefixes are added by the backend; Header value sends the complete stored value.",
                        )}
                      </p>
                    </>
                  )}
                  <Label>
                    {ui("Timeout (seconds)")}
                    <Input
                      type="number"
                      min="0.1"
                      max="10"
                      step="0.1"
                      aria-label={ui("{0} timeout seconds", {
                        0: connectorNames[id],
                      })}
                      value={
                        Number.isFinite(connector.timeout_seconds)
                          ? connector.timeout_seconds
                          : ""
                      }
                      onChange={(event) =>
                        updateConnector(id, {
                          timeout_seconds: event.target.value
                            ? Number(event.target.value)
                            : 0,
                        })
                      }
                    />
                  </Label>
                  <details
                    className="request-section"
                    open={
                      !!(
                        Object.keys(connector.headers || {}).length +
                        Object.keys(connector.header_secrets || {}).length
                      )
                    }
                  >
                    <summary>{ui("Default headers")}</summary>
                    <RequestFields
                      label={ui("{0} default headers", {
                        0: connectorNames[id],
                      })}
                      values={connector.headers || {}}
                      secrets={connector.header_secrets}
                      allowSecrets
                      onChange={(values, secrets) =>
                        updateConnector(id, {
                          headers: values as Record<string, string>,
                          header_secrets: secrets,
                        })
                      }
                      onValidityChange={(valid) =>
                        reportValidity(`${id}-headers`, valid)
                      }
                    />
                  </details>
                  <details
                    className="request-section"
                    open={!!Object.keys(connector.query_params || {}).length}
                  >
                    <summary>{ui("Default query parameters")}</summary>
                    <RequestFields
                      label={ui("{0} default query parameters", {
                        0: connectorNames[id],
                      })}
                      values={connector.query_params || {}}
                      repeat
                      onChange={(values) =>
                        updateConnector(id, { query_params: values })
                      }
                      onValidityChange={(valid) =>
                        reportValidity(`${id}-query`, valid)
                      }
                    />
                  </details>
                </fieldset>
                <IntegrationTest
                  api={api}
                  connector={connector}
                  name={connectorNames[id]}
                  variables={menu.variables}
                  editable={editable}
                  valid={validResource(id)}
                />
              </article>
            ))}
          </div>
          <fieldset disabled={!editable} className="add-integration">
            <Label>
              {ui("New connector name")}
              <Input
                value={newConnectorName}
                maxLength={120}
                onChange={(event) => setNewConnectorName(event.target.value)}
                placeholder={ui("For example, Billing API")}
              />
            </Label>
            <Button
              className="secondary"
              onClick={() => {
                const id = generateId("connector", connectors);
                const next = {
                  ...connectors,
                  [id]: {
                    name: newConnectorName.trim(),
                    base_url: "",
                    auth_type: "none" as const,
                    auth_secret: null,
                    timeout_seconds: 5,
                  },
                };
                onChange({ ...menu, connectors: next });
                setNewConnectorName("");
                setError("");
              }}
            >
              <Plus size={16} /> {ui(" Add connector")}
            </Button>
          </fieldset>
        </Card>
        <Card as="section" className="card" aria-labelledby="actions-title">
          <div className="card-heading">
            <h2 id="actions-title">
              <Workflow size={20} /> {ui(" Workflow actions")}
            </h2>
            <Badge className="pill">
              {Object.keys(actions).length} {ui(" configured")}
            </Badge>
          </div>
          <p className="muted">
            {ui(
              "Actions may run synchronously on navigation. Completion hooks are delivered by the backend’s durable outbox, never by this browser.",
            )}
          </p>
          {!Object.keys(actions).length && (
            <div className="empty-state">
              {ui("No application actions configured.")}
            </div>
          )}
          <div className="action-cards">
            {Object.entries(actions).map(([id, action]) => (
              <article className="integration-item" key={id}>
                <div className="section-heading">
                  <h3>
                    <Workflow size={17} />
                    <span>{actionNames[id]}</span>
                  </h3>
                  <Button
                    className="icon-button danger"
                    disabled={!editable}
                    aria-label={ui("Delete action {0}", { 0: actionNames[id] })}
                    onClick={() => {
                      const referenced =
                        menu.on_session_end?.includes(id) ||
                        Object.values(menu.nodes).some(
                          (node) =>
                            node.on_enter?.includes(id) ||
                            node.on_end?.includes(id) ||
                            node.choices.some((choice) =>
                              choice.actions?.includes(id),
                            ),
                        );
                      if (referenced) {
                        setError(
                          "Remove this action’s node, choice and session assignments before deleting it.",
                        );
                        return;
                      }
                      if (
                        !window.confirm(
                          ui('Delete action "{0}" from this working copy?', {
                            0: actionNames[id],
                          }),
                        )
                      )
                        return;
                      const next = { ...actions };
                      delete next[id];
                      onChange({ ...menu, actions: next });
                    }}
                  >
                    <Trash2 size={16} />
                  </Button>
                </div>
                <TechnicalDetails
                  id={id}
                  label={ui("Action ID")}
                  name={actionNames[id]}
                />
                <fieldset disabled={!editable} className="integration-fields">
                  <Label>
                    {ui("Friendly name")}
                    <Input
                      aria-label={ui("{0} friendly name", {
                        0: actionNames[id],
                      })}
                      value={action.name || ""}
                      maxLength={120}
                      placeholder={ui("For example, Check balance")}
                      onChange={(event) =>
                        updateAction(id, { name: event.target.value })
                      }
                    />
                  </Label>
                  <div className="form-grid">
                    <Label>
                      {ui("Connector")}
                      <Select
                        aria-label={ui("{0} connector", { 0: actionNames[id] })}
                        value={action.connector}
                        onChange={(event) =>
                          updateAction(id, { connector: event.target.value })
                        }
                      >
                        <option value="">{ui("Select a connector")}</option>
                        {Object.keys(connectors).map((key) => (
                          <option key={key} value={key}>
                            {connectorNames[key]}
                          </option>
                        ))}
                      </Select>
                    </Label>
                    <Label>
                      {ui("Method")}
                      <Select
                        aria-label={ui("{0} method", { 0: actionNames[id] })}
                        value={action.method}
                        onChange={(event) =>
                          updateAction(id, {
                            method: event.target.value as Action["method"],
                          })
                        }
                      >
                        {[
                          "GET",
                          "POST",
                          "PUT",
                          "PATCH",
                          "DELETE",
                          "HEAD",
                          "OPTIONS",
                        ].map((method) => (
                          <option key={method}>{method}</option>
                        ))}
                      </Select>
                    </Label>
                  </div>
                  <Label>
                    {ui("Relative path")}
                    <Input
                      aria-label={ui("{0} path", { 0: actionNames[id] })}
                      value={action.path}
                      placeholder="/customer-defined-path"
                      onChange={(event) =>
                        updateAction(id, { path: event.target.value })
                      }
                    />
                  </Label>
                  <div className="request-destination">
                    <code>
                      {action.method}{" "}
                      {connectors[action.connector]
                        ? `${connectors[action.connector].base_url.replace(/\/+$/, "")}/${action.path.replace(/^\/+/, "")}`
                        : ui("Select a connector to see the destination.")}
                    </code>
                  </div>
                  <p className="muted small">
                    {ui(
                      "Path, headers, parameters and bodies accept variable templates. Path values are URL-encoded; JSON preserves typed values.",
                    )}
                  </p>
                  <p className="muted small">
                    {ui(
                      "For body or parameter credentials, use {0}. Only customer-approved backend references are resolved.",
                      { 0: "{secret:CONNECTOR_API_KEY}" },
                    )}
                  </p>
                  <details className="request-section">
                    <summary>{ui("Available request variables")}</summary>
                    <div className="request-variables">
                      {[
                        "session_id",
                        "mobile_number",
                        "input",
                        ...Object.keys(menu.variables),
                      ].map((name) => (
                        <code key={name}>{`{${name}}`}</code>
                      ))}
                    </div>
                  </details>
                  <details
                    className="request-section"
                    open={
                      !!(
                        Object.keys(action.headers || {}).length +
                        Object.keys(action.header_secrets || {}).length
                      )
                    }
                  >
                    <summary>{ui("Request headers")}</summary>
                    <RequestFields
                      label={ui("{0} headers", { 0: actionNames[id] })}
                      values={action.headers || {}}
                      secrets={action.header_secrets}
                      allowSecrets
                      onChange={(values, secrets) =>
                        updateAction(id, {
                          headers: values as Record<string, string>,
                          header_secrets: secrets,
                        })
                      }
                      onValidityChange={(valid) =>
                        reportValidity(`${id}-headers`, valid)
                      }
                    />
                    <p className="muted small">
                      {ui(
                        "Action headers override connector defaults by name. Authentication and Idempotency-Key remain backend-managed.",
                      )}
                    </p>
                  </details>
                  <details
                    className="request-section"
                    open={!!Object.keys(action.query_params || {}).length}
                  >
                    <summary>{ui("Query parameters")}</summary>
                    <RequestFields
                      label={ui("{0} query parameters", { 0: actionNames[id] })}
                      values={action.query_params || {}}
                      repeat
                      onChange={(values) =>
                        updateAction(id, { query_params: values })
                      }
                      onValidityChange={(valid) =>
                        reportValidity(`${id}-query`, valid)
                      }
                    />
                  </details>
                  <Label>
                    {ui("Request body format")}
                    <Select
                      aria-label={ui("{0} body format", { 0: actionNames[id] })}
                      value={action.body_type || "legacy"}
                      onChange={(event) =>
                        updateAction(id, {
                          body_type: event.target.value as RequestBodyType,
                          content_type: null,
                        })
                      }
                    >
                      <option value="legacy">
                        {ui("Existing behavior (GET query / JSON body)")}
                      </option>
                      <option value="none">{ui("No body")}</option>
                      <option value="json">
                        {ui("JSON (object, array or value)")}
                      </option>
                      <option value="form">{ui("Form URL-encoded")}</option>
                      <option value="multipart">
                        {ui("Multipart text fields")}
                      </option>
                      <option value="raw">{ui("Raw text / XML")}</option>
                    </Select>
                  </Label>
                  {(!action.body_type ||
                    ["legacy", "json"].includes(action.body_type)) && (
                    <JsonEditor
                      label={ui("{0} body JSON", { 0: actionNames[id] })}
                      value={action.body}
                      kind={action.body_type === "json" ? "value" : "object"}
                      onValidityChange={(valid) =>
                        reportValidity(`${id}-body`, valid)
                      }
                      onChange={(value) => updateAction(id, { body: value })}
                    />
                  )}
                  {["form", "multipart"].includes(action.body_type || "") && (
                    <RequestFields
                      label={ui("{0} body fields", { 0: actionNames[id] })}
                      values={action.form_fields || {}}
                      repeat
                      onChange={(values) =>
                        updateAction(id, { form_fields: values })
                      }
                      onValidityChange={(valid) =>
                        reportValidity(`${id}-form`, valid)
                      }
                    />
                  )}
                  {action.body_type === "multipart" && (
                    <p className="muted small">
                      {ui(
                        "Multipart supports text fields, not file uploads. The backend generates the boundary and Content-Type.",
                      )}
                    </p>
                  )}
                  {action.body_type === "raw" && (
                    <Label>
                      {ui("Raw body")}
                      <Textarea
                        aria-label={ui("{0} raw body", { 0: actionNames[id] })}
                        rows={6}
                        maxLength={8192}
                        value={action.raw_body || ""}
                        onChange={(event) =>
                          updateAction(id, { raw_body: event.target.value })
                        }
                      />
                    </Label>
                  )}
                  {["legacy", "json", "form", "raw"].includes(
                    action.body_type || "legacy",
                  ) && (
                    <Label>
                      {ui("Content-Type (optional override)")}
                      <Input
                        aria-label={ui("{0} content type", {
                          0: actionNames[id],
                        })}
                        value={action.content_type || ""}
                        placeholder={
                          action.body_type === "raw"
                            ? "application/xml"
                            : action.body_type === "form"
                              ? "application/x-www-form-urlencoded"
                              : "application/json"
                        }
                        onChange={(event) =>
                          updateAction(id, {
                            content_type: event.target.value || null,
                          })
                        }
                      />
                    </Label>
                  )}
                  <details
                    className="request-section"
                    open={!!Object.keys(action.result_variables).length}
                  >
                    <summary>{ui("Response mappings (optional)")}</summary>
                    <JsonEditor
                      label={ui("{0} response variable mappings JSON", {
                        0: actionNames[id],
                      })}
                      value={action.result_variables}
                      onValidityChange={(valid) =>
                        reportValidity(`${id}-mappings`, valid)
                      }
                      onChange={(value) =>
                        updateAction(id, {
                          result_variables: value as Record<string, string>,
                        })
                      }
                    />
                    <p className="muted small">
                      {ui(
                        "Map a declared variable name to a JSON pointer, for example /data/balance. Declare variables in Menu Studio.",
                      )}
                    </p>
                    <p className="muted small">
                      {ui(
                        "JSON responses are required only when mappings are configured. Otherwise any successful 2xx response is accepted.",
                      )}
                    </p>
                  </details>
                  <Label>
                    {ui("Error destination")}
                    <Select
                      aria-label={ui("{0} error destination", {
                        0: actionNames[id],
                      })}
                      value={action.on_error_target || ""}
                      onChange={(event) =>
                        updateAction(id, {
                          on_error_target: event.target.value || null,
                        })
                      }
                    >
                      <option value="">
                        {ui("No explicit error destination")}
                      </option>
                      {Object.keys(menu.nodes).map((key) => (
                        <option key={key} value={key}>
                          {nodeNames[key]}
                        </option>
                      ))}
                    </Select>
                  </Label>
                  <Label className="checkbox-label">
                    <Input
                      type="checkbox"
                      aria-label={ui("{0} idempotent", { 0: actionNames[id] })}
                      checked={action.idempotent}
                      onChange={(event) =>
                        updateAction(id, { idempotent: event.target.checked })
                      }
                    />{" "}
                    {ui(" Idempotent receiver")}
                  </Label>
                  <p className="muted small">
                    {ui(
                      "Required for POST, PUT, PATCH and DELETE. The receiving application must honor the backend’s Idempotency-Key.",
                    )}
                  </p>
                </fieldset>
                <IntegrationTest
                  api={api}
                  connector={connectors[action.connector]}
                  action={action}
                  name={actionNames[id]}
                  variables={menu.variables}
                  editable={editable}
                  valid={validResource(id) && validResource(action.connector)}
                />
              </article>
            ))}
          </div>
          <fieldset disabled={!editable} className="add-integration">
            <Label>
              {ui("New action name")}
              <Input
                value={newActionName}
                maxLength={120}
                onChange={(event) => setNewActionName(event.target.value)}
                placeholder={ui("For example, Check balance")}
              />
            </Label>
            <Button
              className="secondary"
              onClick={() => {
                const id = generateId("action", actions);
                const next = {
                  ...actions,
                  [id]: {
                    name: newActionName.trim(),
                    connector: "",
                    method: "GET" as const,
                    path: "",
                    body_type: "none" as const,
                    body: {},
                    result_variables: {},
                    on_error_target: null,
                    idempotent: false,
                  },
                };
                onChange({ ...menu, actions: next });
                setNewActionName("");
                setError("");
              }}
            >
              <Plus size={16} /> {ui(" Add action")}
            </Button>
          </fieldset>
        </Card>
        <Card
          as="section"
          className="card session-completion"
          aria-labelledby="completion-title"
        >
          <div className="card-heading">
            <h2 id="completion-title">{ui("Session completion delivery")}</h2>
          </div>
          <fieldset disabled={!editable}>
            <ActionSelect
              label={ui("Session completion actions")}
              value={menu.on_session_end}
              actions={menu.actions}
              onChange={(ids) => onChange({ ...menu, on_session_end: ids })}
            />
          </fieldset>
          <p className="muted small">
            {ui(
              "These assignments only configure delivery. Saving does not execute actions; explicit publication is required to change the live service.",
            )}
          </p>
        </Card>
      </fieldset>
    </div>
  );
}
