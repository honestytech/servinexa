"use client";

import { useEffect, useState } from "react";
import type { ControlClient } from "@servinexa/api-client";
import {
  canonicalJson,
  parseCapability,
  parseExperienceDraft,
  parseJson,
  type ExperienceDocument,
} from "@servinexa/contracts";
import { Label, Select } from "./ui";
import OpenApiImport from "./openapi-import";
import ApiConnectionSettings from "./api-connection-settings";
import RuntimePhone from "./runtime-phone";
import { apiInputReadiness } from "../lib/api-input-readiness";
import type { OpenApiConnection } from "../lib/openapi";
import { useLocale } from "../lib/i18n";

export default function ApiIntegrations({
  document,
  editable,
  onChange,
  client,
  appId,
  environment,
  active,
}: {
  document: ExperienceDocument;
  editable: boolean;
  onChange: (document: ExperienceDocument) => void;
  client?: ControlClient;
  appId?: string;
  environment?: "sandbox" | "production";
  active: boolean;
}) {
  const { t } = useLocale();
  const [selected, setSelected] = useState("");
  const [visited, setVisited] = useState(active);
  useEffect(() => {
    if (active) setVisited(true);
  }, [active]);
  const [sources, setSources] = useState<Record<string, OpenApiConnection>>({});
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
  const definition = parseExperienceDraft(parseJson(document.definition));
  const aliases = Object.entries(definition.capability_refs)
    .filter(
      ([, reference]) =>
        reference.id === capability?.id &&
        reference.version === capability?.contract_version,
    )
    .map(([name]) => name);
  const actionIds = Object.entries(definition.nodes)
    .filter(
      ([, node]) => node.type === "action" && aliases.includes(node.capability),
    )
    .map(([id]) => id);
  const inputs = apiInputReadiness(document).filter((item) =>
    actionIds.includes(item.node),
  );
  return (
    <div className="api-integrations">
      <details
        className="canvas-options-section"
        open={importOpen}
        onToggle={(event) => setImportOpen(event.currentTarget.open)}
      >
        <summary>{t("Import OpenAPI")}</summary>
        <OpenApiImport
          document={document}
          editable={editable}
          onImport={(next, connection) => {
            onChange(next);
            setSources((current) => ({
              ...current,
              [connection.capabilityKey]: connection,
            }));
            setSelected(connection.capabilityKey);
            setImportOpen(false);
          }}
        />
      </details>
      {!capability ? (
        <p className="muted small">{t("No endpoints yet.")}</p>
      ) : (
        <>
          <Label>
            {t("API action")}
            <Select
              aria-label={t("API action")}
              value={key}
              disabled={!editable}
              onChange={(event) => setSelected(event.target.value)}
            >
              {capabilities.map((item) => (
                <option
                  key={`${item.id}:${item.contract_version}`}
                  value={`${item.id}:${item.contract_version}`}
                >
                  {item.id} · {item.contract_version}
                </option>
              ))}
            </Select>
          </Label>
          <p className="muted small api-endpoint-caption">
            {capability.execution.kind === "http" && (
              <>
                <strong>{capability.execution.method}</strong>{" "}
                <code>{capability.execution.path}</code>
              </>
            )}
          </p>
          {capability.inputs.required.length > 0 && (
            <details className="canvas-options-section">
              <summary>
                {t("Required inputs")}{" "}
                <span className="muted">
                  {capability.inputs.required.length}
                </span>
              </summary>
              {!actionIds.length && (
                <p className="muted small">
                  {t("Add this action to the flow to map its inputs.")}
                </p>
              )}
              {capability.inputs.required.map((field) => {
                const checks = inputs.filter((item) => item.field === field);
                return (
                  <div className="api-input-row" key={field}>
                    <code>{field}</code>
                    <span className="muted small">
                      {t(
                        checks.length && checks.every((item) => item.ready)
                          ? "Ready"
                          : "Collect in flow",
                      )}
                    </span>
                  </div>
                );
              })}
            </details>
          )}
          {(active || visited) &&
            capability.execution.kind === "http" &&
            client &&
            appId && (
              <ApiConnectionSettings
                key={appId}
                client={client}
                appId={appId}
                document={document}
                editable={editable}
                imported={sources[key]}
                selectedCapability={key}
                environment={environment}
              />
            )}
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
        </>
      )}
    </div>
  );
}
