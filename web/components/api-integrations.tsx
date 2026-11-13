"use client";

import { useEffect, useState } from "react";
import type { ControlClient } from "@servinexa/api-client";
import {
  canonicalJson,
  parseCapability,
  parseJson,
  type ExperienceDocument,
} from "@servinexa/contracts";
import { Button, Label, Select } from "./ui";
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
  const [selected, setSelected] = useState("");
  const [updating, setUpdating] = useState(false);
  const [step, setStep] = useState<"setup" | "test">();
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
  if (!active && !visited) return null;

  return (
    <div className="api-integrations">
      <p className="muted small">
        {t(
          "Configure and test your APIs here. Select the API on a node in Menu Studio to connect it to your flow.",
        )}
      </p>
      <nav aria-label={t("API integration steps")}>
        <Button
          type="button"
          onClick={() => {
            setStep("setup");
            setImportOpen(!capability);
          }}
        >
          {t("1. Set up API")}
        </Button>
        <Button
          type="button"
          disabled={!capability}
          onClick={() => setStep("test")}
        >
          {t("2. Test API")}
        </Button>
        {onConnect && (
          <Button type="button" disabled={!capability} onClick={onConnect}>
            {t("Connect on a node")}
          </Button>
        )}
      </nav>
      <Button
        type="button"
        disabled={!editable}
        onClick={() => {
          setUpdating(false);
          setImportOpen(true);
        }}
      >
        {t("Add API")}
      </Button>
      {capability && (
        <Button
          type="button"
          disabled={!editable}
          onClick={() => {
            setUpdating(true);
            setImportOpen(true);
          }}
        >
          {t("Update API specification")}
        </Button>
      )}
      <details
        className="canvas-options-section"
        open={importOpen}
        onToggle={(event) => setImportOpen(event.currentTarget.open)}
      >
        <summary>
          {t(updating ? "Update API specification" : "Import OpenAPI")}
        </summary>
        <OpenApiImport
          document={document}
          editable={editable}
          {...(updating && capability ? { expectedId: capability.id } : {})}
          onImport={(next, connection) => {
            onChange(next);
            setSelected(connection.capabilityKey);
            setImportOpen(false);
            setUpdating(false);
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
          {(active || visited) && client && appId && (
            <ApiConnectionSettings
              key={appId}
              client={client}
              appId={appId}
              document={document}
              editable={editable}
              selectedCapability={key}
              environment={environment}
              {...(step ? { step } : {})}
              onConnectionChange={(id) => {
                if (document.api_connections?.[key] !== id)
                  onChange({
                    ...document,
                    api_connections: { ...document.api_connections, [key]: id },
                  });
              }}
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
