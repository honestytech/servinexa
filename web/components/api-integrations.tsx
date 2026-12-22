"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import { FileUp, KeyRound, Plug, Plus, Workflow, X } from "lucide-react";
import type { ControlClient } from "@servinexa/api-client";
import { Radio, RadioGroup } from "@fluentui/react-components";
import {
  canonicalJson,
  digest,
  parseCapability,
  parseJson,
  type ExperienceDocument,
} from "@servinexa/contracts";
import { Badge, Button, Input, Label, MessageBar } from "./ui";
import OpenApiImport from "./openapi-import";
import ApiRequestEditor, {
  type ApiDraftCredentials,
} from "./api-request-editor";
import ApiConnectionSettings from "./api-connection-settings";
import RuntimePhone from "./runtime-phone";
import ManagedApiAction from "./managed-api-action";
import ApiActionUsage from "./api-action-usage";
import TechnicalDetails from "./technical-details";
import { useLocale } from "../lib/i18n";
import { integrationLabel, resourceLabels } from "../lib/menu";
import {
  readStudioConnections,
  unresolvedStudioConnections,
  type StudioConnection,
} from "../lib/studio-connections";

export default function ApiIntegrations({
  document,
  editable,
  onChange,
  onDirtyChange,
  onActivityChange,
  client,
  appId,
  environment,
  active,
  onConnect,
  toolbarActions,
}: {
  document: ExperienceDocument;
  editable: boolean;
  onChange: (document: ExperienceDocument) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onActivityChange?: (pending: boolean) => void;
  client?: ControlClient;
  appId?: string;
  environment?: "sandbox" | "production";
  active: boolean;
  onConnect?: () => void;
  toolbarActions?: ReactNode;
}) {
  const { t, number } = useLocale();
  const groupId = useId();
  const [selected, setSelected] = useState("");
  const [search, setSearch] = useState("");
  const [connectionActive, setConnectionActive] = useState(false);
  const [mockSaving, setMockSaving] = useState(false);
  const actionLocked = connectionActive || mockSaving;
  const [requestDirty, setRequestDirty] = useState(false);
  const [openApiDirty, setOpenApiDirty] = useState(false);
  const [connectionDirty, setConnectionDirty] = useState(false);
  const [mockDirty, setMockDirty] = useState(false);
  const connectionScope = appId + canonicalJson(document.api_connections ?? {});
  const [connectionLookup, setConnectionLookup] = useState<{
    scope: string;
    items?: StudioConnection[];
    failed?: boolean;
  }>();
  useEffect(() => {
    let active = true;
    setConnectionLookup(undefined);
    if (client && appId && Object.keys(document.api_connections ?? {}).length)
      void readStudioConnections(
        client,
        appId,
        Object.values(document.api_connections ?? {}),
      )
        .then((items) => {
          if (active) setConnectionLookup({ scope: connectionScope, items });
        })
        .catch(() => {
          if (active)
            setConnectionLookup({ scope: connectionScope, failed: true });
        });
    return () => {
      active = false;
    };
  }, [client, appId, connectionScope, document.api_connections]);
  const connections =
    connectionLookup?.scope === connectionScope
      ? connectionLookup.items
      : undefined;
  const connectionFailed =
    connectionLookup?.scope === connectionScope && connectionLookup.failed;
  const unresolvedConnections = connections
    ? unresolvedStudioConnections(document, connections)
    : [];
  useEffect(() => {
    onActivityChange?.(actionLocked);
  }, [actionLocked, onActivityChange]);
  useEffect(() => () => onActivityChange?.(false), [onActivityChange]);
  const [requestNotice, setRequestNotice] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [testOpen, setTestOpen] = useState(false);
  const [mockContextVisited, setMockContextVisited] = useState("");
  const [sendVersion, setSendVersion] = useState(0);
  const [credentials, setCredentials] = useState<ApiDraftCredentials>({
    secret: "",
    username: "",
  });
  useEffect(() => {
    onDirtyChange?.(
      requestDirty ||
        openApiDirty ||
        connectionDirty ||
        mockDirty ||
        !!credentials.secret ||
        !!credentials.username,
    );
  }, [
    requestDirty,
    openApiDirty,
    connectionDirty,
    mockDirty,
    credentials,
    onDirtyChange,
  ]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
  const [visited, setVisited] = useState(active);
  useEffect(() => {
    if (active) setVisited(true);
    else setRequestNotice(false);
  }, [active]);
  const raw = parseJson(document.capabilities);
  const allCapabilities = Array.isArray(raw) ? raw.map(parseCapability) : [];
  const capabilities = allCapabilities.filter(
    (item) =>
      item.execution.kind === "http" ||
      item.execution.kind === "generic_operation",
  );
  const actionNames = resourceLabels(
    Object.fromEntries(
      capabilities.map(({ id }) => [
        id,
        { name: integrationLabel(id.replaceAll(".", "_")) },
      ]),
    ),
    t("Unnamed action"),
  );
  const [importOpen, setImportOpen] = useState(() => capabilities.length === 0);
  const capability =
    capabilities.find(
      (item) => `${item.id}:${item.contract_version}` === selected,
    ) ?? capabilities[0];
  const key = capability
    ? `${capability.id}:${capability.contract_version}`
    : "";
  const mockContext = capability
    ? `${appId}:${environment}:${key}:${digest(capability)}`
    : "";
  const editingNew = importOpen && !updating;
  const unsavedRequest =
    requestDirty ||
    connectionDirty ||
    mockDirty ||
    !!credentials.secret ||
    !!credentials.username;
  const selectionLocked = actionLocked || unsavedRequest || editingNew;
  let newId = "new_api";
  for (
    let index = 1;
    allCapabilities.some((item) => item.id === newId);
    index++
  )
    newId = `new_api_${index}`;
  const savedRequest = (
    next: ExperienceDocument,
    nextKey: string,
    creating = false,
  ) => {
    if (
      creating &&
      allCapabilities.some((item) => item.id === nextKey.split(":")[0])
    )
      throw new Error(
        "This API action ID already exists. Edit the existing API instead.",
      );
    onChange(next);
    setSelected(nextKey);
    setRequestDirty(false);
    setRequestNotice(true);
    setImportOpen(false);
    setUpdating(false);
    setTestOpen(false);
    setMockContextVisited("");
  };
  const query = search.trim().toLowerCase();
  const visible = capabilities.filter((item) =>
    `${actionNames[item.id]} ${item.id} ${item.description ?? ""} ${item.contract_version} ${item.execution.kind === "http" ? `${t("HTTP API")} ${item.execution.method} ${item.execution.path}` : item.execution.kind === "generic_operation" ? `${t("Managed action")} ${item.execution.operation_id} ${item.execution.operation_version}` : ""}`
      .toLowerCase()
      .includes(query),
  );
  if (!active && !visited) return null;

  return (
    <div className="api-integrations api-workspace">
      <div className="api-workspace-toolbar">
        <Label className="api-workspace-search">
          {t("Search APIs")}
          <Input
            aria-label={t("Search APIs")}
            value={search}
            placeholder={t("Search by name, method or path")}
            onChange={(event) => setSearch(event.target.value)}
          />
        </Label>
        <div className="api-workspace-actions">
          {toolbarActions}
          <Button
            className="primary"
            icon={<Plus />}
            type="button"
            disabled={!editable || actionLocked || unsavedRequest}
            onClick={() => {
              setUpdating(false);
              setImportOpen(true);
              setCredentials({ secret: "", username: "" });
            }}
          >
            {t("Add API")}
          </Button>
        </div>
      </div>
      {connectionFailed && (
        <MessageBar intent="warning" role="status">
          {t(
            "API connections could not be checked. Verify them in Connections.",
          )}
        </MessageBar>
      )}
      {unresolvedConnections.length > 0 && (
        <MessageBar intent="warning" role="status">
          {t("Reconfigure API connections in this app: {0}", {
            0: unresolvedConnections.join(", "),
          })}
        </MessageBar>
      )}
      {!capability && (
        <section className="api-workspace-empty">
          <span className="api-workspace-mark" aria-hidden="true">
            <Plug />
          </span>
          <h3>{t("No endpoints yet.")}</h3>
          <p>
            {t(
              "Create a request below, or import an OpenAPI file to fill in its endpoint, authentication and fields.",
            )}
          </p>
          <ol className="api-workspace-guide">
            <li>
              <FileUp aria-hidden="true" />
              <strong>{t("Create or import an API")}</strong>
              <span>
                {t("OpenAPI JSON or YAML. No credentials in the file.")}
              </span>
            </li>
            <li>
              <KeyRound aria-hidden="true" />
              <strong>{t("Configure and test")}</strong>
              <span>
                {t("Save the connection and try it with test-only data.")}
              </span>
            </li>
            <li>
              <Workflow aria-hidden="true" />
              <strong>{t("Connect on a node")}</strong>
              <span>
                {t("Choose the API in the node editor and map your variables.")}
              </span>
            </li>
          </ol>
        </section>
      )}
      <section
        className="api-workspace-import"
        hidden={!importOpen}
        aria-label={t(
          updating ? "Update API specification" : "Create or import an API",
        )}
      >
        <div className="api-workspace-section-heading">
          <h3>
            <FileUp aria-hidden="true" />
            {t(
              updating ? "Update API specification" : "Create or import an API",
            )}
          </h3>
          <Button
            type="button"
            icon={<X />}
            aria-label={t("Close API import")}
            onClick={() => {
              if (requestDirty && !window.confirm(t("Discard request edits?")))
                return;
              setRequestDirty(false);
              setCredentials({ secret: "", username: "" });
              setImportOpen(false);
            }}
          />
        </div>
        {editingNew && (
          <ApiRequestEditor
            document={document}
            newId={newId}
            editable={editable && !actionLocked}
            onDirtyChange={setRequestDirty}
            onSave={(next, nextKey) => savedRequest(next, nextKey, true)}
            credentials={credentials}
            onCredentialsChange={setCredentials}
          />
        )}
        {importOpen && (
          <OpenApiImport
            onDirtyChange={setOpenApiDirty}
            document={document}
            editable={editable && !actionLocked && !requestDirty}
            {...(updating && capability ? { expectedId: capability.id } : {})}
            onImport={(next, connection) => {
              onChange(next);
              setSelected(connection.capabilityKey);
              setSearch("");
              setTestOpen(false);
              setMockContextVisited("");
              setCredentials({ secret: "", username: "" });
              setImportOpen(false);
              setUpdating(false);
              setRequestDirty(false);
            }}
          />
        )}
      </section>
      {capability && (
        <div className="api-workspace-grid">
          <aside className="api-workspace-library" aria-label={t("Your APIs")}>
            <div className="api-workspace-section-heading">
              <h2>{t("API actions")}</h2>
              <Badge>{number(capabilities.length)}</Badge>
            </div>
            <RadioGroup
              className="api-workspace-list"
              aria-label={t("API action")}
              name={groupId}
              value={key}
              disabled={selectionLocked}
              onChange={(_, data) => {
                if (selectionLocked) return;
                setSelected(data.value);
                setTestOpen(false);
                setMockContextVisited("");
                setCredentials({ secret: "", username: "" });
              }}
            >
              {visible.map((item) => (
                <Radio
                  className="api-workspace-option"
                  key={`${item.id}:${item.contract_version}`}
                  value={`${item.id}:${item.contract_version}`}
                  aria-label={t("Select API {0}", {
                    0: `${actionNames[item.id]} · ${t("Version {0}", { 0: item.contract_version })}`,
                  })}
                  label={
                    <span className="api-workspace-option-content">
                      <strong>{actionNames[item.id]}</strong>
                      <span className="api-workspace-option-meta">
                        {item.execution.kind === "http" && (
                          <span
                            className="api-method"
                            data-method={item.execution.method}
                          >
                            {item.execution.method}
                          </span>
                        )}
                        <span className="muted small">
                          {t("Version {0}", { 0: item.contract_version })}
                        </span>
                      </span>
                      {item.execution.kind === "http" && (
                        <code title={item.execution.path}>
                          {item.execution.path}
                        </code>
                      )}
                    </span>
                  }
                />
              ))}
            </RadioGroup>
            {!visible.length && (
              <p role="status" className="muted small">
                {t("No APIs match your search.")}
              </p>
            )}
            {actionLocked && (
              <p role="status" className="muted small">
                {t(
                  "An API operation is pending. Finish it or check its recorded result before changing APIs.",
                )}
              </p>
            )}
          </aside>
          <section
            className="api-workspace-detail"
            aria-label={t("Selected API")}
          >
            <header className="api-workspace-detail-heading">
              <div className="api-workspace-title">
                <h3>{actionNames[capability.id]}</h3>
                <div className="api-workspace-option-meta">
                  <Badge>
                    {t(
                      capability.execution.kind === "http"
                        ? "HTTP API"
                        : "Managed action",
                    )}
                  </Badge>
                  <span className="muted small">
                    {t("Version {0}", { 0: capability.contract_version })}
                  </span>
                </div>
                {document.api_connections?.[key] &&
                  connections &&
                  !unresolvedConnections.includes(key) && (
                    <span className="api-workspace-connection">
                      {t("Connection selected")}
                    </span>
                  )}
              </div>
              <div className="api-workspace-actions">
                {capability.execution.kind === "http" && (
                  <Button
                    type="button"
                    icon={<FileUp />}
                    className="icon-button"
                    aria-label={t("Update API specification")}
                    disabled={!editable || selectionLocked}
                    onClick={() => {
                      setUpdating(true);
                      setImportOpen(true);
                    }}
                  >
                    {t("Update API specification")}
                  </Button>
                )}
                {onConnect && (
                  <Button
                    type="button"
                    icon={<Workflow />}
                    disabled={requestDirty || editingNew}
                    onClick={onConnect}
                  >
                    {t("Connect on a node")}
                  </Button>
                )}
              </div>
              {requestNotice && (
                <MessageBar role="status">
                  {t(
                    "Request saved to the working copy. Save the flow draft to keep it permanently.",
                  )}
                </MessageBar>
              )}
            </header>
            {capability.description && (
              <p className="api-workspace-description">
                {capability.description}
              </p>
            )}
            {capability.execution.kind === "http" && (
              <TechnicalDetails
                id={capability.id}
                label={t("Action ID")}
                name={actionNames[capability.id]}
              />
            )}
            {!editingNew && (
              <ApiActionUsage document={document} capability={capability} />
            )}
            {capability.execution.kind === "generic_operation" &&
              !editingNew && (
                <ManagedApiAction
                  key={`${appId}:${environment}:${key}:${digest(capability)}`}
                  document={document}
                  capability={capability}
                  name={actionNames[capability.id]}
                  editable={editable}
                  client={client}
                  appId={appId}
                  environment={environment}
                  onDirtyChange={setRequestDirty}
                  onActivityChange={setConnectionActive}
                  onMockDirtyChange={setMockDirty}
                  onMockActivityChange={setMockSaving}
                />
              )}
            {capability.execution.kind === "http" && (
              <div hidden={editingNew}>
                <ApiRequestEditor
                  key={digest(document.api_imports?.[key] ?? capability)}
                  document={document}
                  capability={capability}
                  editable={editable && !actionLocked && !mockDirty}
                  onDirtyChange={setRequestDirty}
                  onSave={savedRequest}
                  credentials={credentials}
                  onCredentialsChange={setCredentials}
                  onTest={
                    client && appId
                      ? () => {
                          setTestOpen(true);
                          setMockContextVisited(mockContext);
                          setSendVersion((version) => version + 1);
                        }
                      : undefined
                  }
                />
              </div>
            )}
            {capability.execution.kind === "http" && (
              <section
                hidden={!testOpen || editingNew}
                aria-label={t("API test")}
                className="api-request-test"
              >
                <header className="api-workspace-section-heading">
                  <h4>{t("Test request")}</h4>
                  <Button
                    type="button"
                    className="icon-button"
                    icon={<X />}
                    aria-label={t("Close API test")}
                    disabled={actionLocked || mockDirty}
                    onClick={() => setTestOpen(false)}
                  />
                </header>
                {(active || visited) && client && appId && (
                  <ApiConnectionSettings
                    onDirtyChange={setConnectionDirty}
                    key={appId}
                    client={client}
                    appId={appId}
                    document={document}
                    editable={editable && !requestDirty && !editingNew}
                    selectedCapability={key}
                    environment={environment}
                    step="test"
                    sendVersion={sendVersion}
                    draftCredentials={credentials}
                    onCredentialsCleared={() =>
                      setCredentials({ secret: "", username: "" })
                    }
                    onActivityChange={setConnectionActive}
                    onConnectionChange={(id) => {
                      if (document.api_connections?.[key] !== id)
                        onChange({
                          ...document,
                          api_connections: {
                            ...document.api_connections,
                            [key]: id,
                          },
                        });
                    }}
                  />
                )}
              </section>
            )}
          </section>
        </div>
      )}
      {capability?.execution.kind === "http" && (
        <div className="api-workspace-mocks" hidden={!testOpen || editingNew}>
          {mockContextVisited === mockContext && client && appId && (
            <RuntimePhone
              key={mockContext}
              client={client}
              appId={appId}
              document={document}
              editable={editable}
              variant="settings"
              mockCapabilities={canonicalJson([capability], false)}
              allowRandomMocks={environment === "sandbox"}
              onDirtyChange={setMockDirty}
              onActivityChange={setMockSaving}
            />
          )}
        </div>
      )}
    </div>
  );
}
