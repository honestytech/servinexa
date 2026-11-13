"use client";

import { useEffect, useId, useState } from "react";
import {
  FileUp,
  FlaskConical,
  KeyRound,
  Plug,
  Plus,
  Workflow,
  X,
} from "lucide-react";
import type { ControlClient } from "@servinexa/api-client";
import {
  canonicalJson,
  parseCapability,
  parseJson,
  type ExperienceDocument,
} from "@servinexa/contracts";
import { Button, Input, Label } from "./ui";
import OpenApiImport from "./openapi-import";
import ApiConnectionSettings from "./api-connection-settings";
import RuntimePhone from "./runtime-phone";
import { useLocale } from "../lib/i18n";

export default function ApiIntegrations({
  document,
  editable,
  onChange,
  client,
  appId,
  environment,
  active,
  onConnect,
}: {
  document: ExperienceDocument;
  editable: boolean;
  onChange: (document: ExperienceDocument) => void;
  client?: ControlClient;
  appId?: string;
  environment?: "sandbox" | "production";
  active: boolean;
  onConnect?: () => void;
}) {
  const { t } = useLocale();
  const groupId = useId();
  const [selected, setSelected] = useState("");
  const [search, setSearch] = useState("");
  const [actionLocked, setActionLocked] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [step, setStep] = useState<"setup" | "test">("setup");
  const [visited, setVisited] = useState(active);
  useEffect(() => {
    if (active) setVisited(true);
  }, [active]);
  const raw = parseJson(document.capabilities);
  const capabilities = Array.isArray(raw)
    ? raw.map(parseCapability).filter((item) => item.execution.kind === "http")
    : [];
  const [importOpen, setImportOpen] = useState(() => capabilities.length === 0);
  const capability =
    capabilities.find(
      (item) => `${item.id}:${item.contract_version}` === selected,
    ) ?? capabilities[0];
  const key = capability
    ? `${capability.id}:${capability.contract_version}`
    : "";
  const query = search.trim().toLowerCase();
  const visible = capabilities.filter((item) =>
    `${item.id} ${item.description} ${item.execution.kind === "http" ? `${item.execution.method} ${item.execution.path}` : ""}`
      .toLowerCase()
      .includes(query),
  );
  if (!active && !visited) return null;

  return (
    <div className="api-integrations api-workspace">
      <div className="api-workspace-toolbar">
        <p className="muted small">
          {t(
            "Configure and test your APIs here. Select the API on a node in Menu Studio to connect it to your flow.",
          )}
        </p>
        <Button
          className="primary"
          icon={<Plus />}
          type="button"
          disabled={!editable || actionLocked}
          onClick={() => {
            setUpdating(false);
            setImportOpen(true);
          }}
        >
          {t("Add API")}
        </Button>
      </div>
      {!capability && (
        <section className="api-workspace-empty">
          <span className="api-workspace-mark" aria-hidden="true">
            <Plug />
          </span>
          <h3>{t("No endpoints yet.")}</h3>
          <p>
            {t(
              "Start with an OpenAPI file. Choose an operation and we will read its endpoint, authentication and fields.",
            )}
          </p>
          <ol className="api-workspace-guide">
            <li>
              <FileUp aria-hidden="true" />
              <strong>{t("Import your API")}</strong>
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
        aria-label={t(updating ? "Update API specification" : "Import OpenAPI")}
      >
        <div className="api-workspace-section-heading">
          <h3>
            <FileUp aria-hidden="true" />
            {t(updating ? "Update API specification" : "Import OpenAPI")}
          </h3>
          <Button
            type="button"
            icon={<X />}
            aria-label={t("Close API import")}
            onClick={() => setImportOpen(false)}
          />
        </div>
        <OpenApiImport
          document={document}
          editable={editable && !actionLocked}
          {...(updating && capability ? { expectedId: capability.id } : {})}
          onImport={(next, connection) => {
            onChange(next);
            setSelected(connection.capabilityKey);
            setSearch("");
            setStep("setup");
            setImportOpen(false);
            setUpdating(false);
          }}
        />
      </section>
      {capability && (
        <div className="api-workspace-grid">
          <aside className="api-workspace-library" aria-label={t("Your APIs")}>
            <div className="api-workspace-section-heading">
              <h3>{t("Your APIs")}</h3>
              <span className="api-workspace-count">{capabilities.length}</span>
            </div>
            <Label>
              {t("Search APIs")}
              <Input
                aria-label={t("Search APIs")}
                value={search}
                placeholder={t("Search by name, method or path")}
                onChange={(event) => setSearch(event.target.value)}
              />
            </Label>
            <div
              className="api-workspace-list"
              role="radiogroup"
              aria-label={t("API action")}
            >
              {visible.map((item) => (
                <label
                  className="api-workspace-option"
                  key={`${item.id}:${item.contract_version}`}
                >
                  <input
                    type="radio"
                    name={groupId}
                    value={`${item.id}:${item.contract_version}`}
                    aria-label={t("Select API {0}", {
                      0: `${item.id}:${item.contract_version}`,
                    })}
                    checked={key === `${item.id}:${item.contract_version}`}
                    disabled={actionLocked}
                    onChange={(event) => setSelected(event.target.value)}
                  />
                  <span>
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
                        {item.contract_version}
                      </span>
                    </span>
                    <strong>{item.id}</strong>
                    {item.execution.kind === "http" && (
                      <code>{item.execution.path}</code>
                    )}
                  </span>
                </label>
              ))}
            </div>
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
              <div>
                <h3>{capability.id}</h3>
                <span className="muted small">
                  {t("Version {0}", { 0: capability.contract_version })}
                </span>
                {document.api_connections?.[key] && (
                  <span className="api-workspace-connection">
                    {t("Connection selected")}
                  </span>
                )}
              </div>
              <div className="api-workspace-actions">
                <Button
                  type="button"
                  icon={<FileUp />}
                  disabled={!editable || actionLocked}
                  onClick={() => {
                    setUpdating(true);
                    setImportOpen(true);
                  }}
                >
                  {t("Update API specification")}
                </Button>
                {onConnect && (
                  <Button type="button" icon={<Workflow />} onClick={onConnect}>
                    {t("Connect on a node")}
                  </Button>
                )}
              </div>
            </header>
            <div className="api-workspace-endpoint">
              {capability.execution.kind === "http" && (
                <>
                  <span
                    className="api-method"
                    data-method={capability.execution.method}
                  >
                    {capability.execution.method}
                  </span>
                  <code>{capability.execution.path}</code>
                </>
              )}
            </div>
            {capability.description && (
              <p className="muted small">{capability.description}</p>
            )}
            <nav
              className="api-workspace-steps"
              aria-label={t("API integration steps")}
            >
              <Button
                type="button"
                icon={<KeyRound />}
                aria-pressed={step === "setup"}
                onClick={() => setStep("setup")}
              >
                {t("1. Set up API")}
              </Button>
              <Button
                type="button"
                icon={<FlaskConical />}
                aria-pressed={step === "test"}
                onClick={() => setStep("test")}
              >
                {t("2. Test API")}
              </Button>
            </nav>
            {(active || visited) && client && appId && (
              <ApiConnectionSettings
                key={appId}
                client={client}
                appId={appId}
                document={document}
                editable={editable}
                selectedCapability={key}
                environment={environment}
                step={step}
                onActivityChange={setActionLocked}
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
            <details className="api-workspace-contract">
              <summary>{t("Request and response fields")}</summary>
              <div className="api-workspace-fields">
                {(["inputs", "outputs"] as const).map((direction) => (
                  <section key={direction}>
                    <h4>{t(direction === "inputs" ? "Inputs" : "Outputs")}</h4>
                    <ul>
                      {Object.entries(capability[direction].properties).map(
                        ([field, schema]) => (
                          <li key={field}>
                            <code>{field}</code>
                            <span className="muted small">
                              {schema.type}
                              {capability[direction].required.includes(field) &&
                                ` · ${t("Required")}`}
                            </span>
                          </li>
                        ),
                      )}
                    </ul>
                  </section>
                ))}
              </div>
            </details>
            <p className="api-workspace-safety muted small">
              {t(
                "Credentials stay separate from your flow. Real API tests require your confirmation; mock responses never call your API.",
              )}
            </p>
          </section>
        </div>
      )}
      {capability && (
        <div className="api-workspace-mocks">
          {(active || visited) && client && appId && (
            <RuntimePhone
              client={client}
              appId={appId}
              document={document}
              editable={editable}
              variant="settings"
              mockCapabilities={canonicalJson([capability], false)}
              allowRandomMocks={environment === "sandbox"}
            />
          )}
        </div>
      )}
    </div>
  );
}
