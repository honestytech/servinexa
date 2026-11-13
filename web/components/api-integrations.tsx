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
import { Button, Label, MessageBar, Select } from "./ui";
import { addCanvasStep, editCanvas } from "../lib/canvas-editing";
import OpenApiImport from "./openapi-import";
import ApiConnectionSettings from "./api-connection-settings";
import RuntimePhone from "./runtime-phone";
import { apiInputReadiness } from "../lib/api-input-readiness";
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
  const [nodeId, setNodeId] = useState("");
  const [connected, setConnected] = useState("");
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
  const actionNodes = Object.entries(definition.nodes).filter(
    ([, node]) => node.type === "action",
  );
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
              onChange={(event) => {
                setSelected(event.target.value);
                setConnected("");
              }}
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
          <Label>
            {t("API action node")}
            <Select
              aria-label={t("API action node")}
              value={actionNodes.some(([id]) => id === nodeId) ? nodeId : ""}
              disabled={!editable}
              onChange={(event) => {
                setNodeId(event.target.value);
                setConnected("");
              }}
            >
              <option value="">{t("Create a new API action node")}</option>
              {actionNodes.map(([id]) => (
                <option key={id} value={id}>
                  {document.canvas.names[id] ?? id} · {id}
                </option>
              ))}
            </Select>
          </Label>
          <Button
            type="button"
            disabled={!editable || !aliases.length}
            onClick={() => {
              const existing = actionNodes.some(([id]) => id === nodeId)
                ? nodeId
                : "";
              const added = existing
                ? { id: existing, document }
                : addCanvasStep(
                    document,
                    "action",
                    {
                      x: Math.min(
                        99000,
                        Math.max(
                          0,
                          ...Object.values(document.canvas.positions).map(
                            (position) => position.x,
                          ),
                        ) + 320,
                      ),
                      y: 0,
                    },
                    capability.description || capability.id,
                    t("Continue"),
                  );
              const next = editCanvas(added.document, (flow) => {
                const node = flow.nodes[added.id];
                if (node?.type !== "action") return;
                node.capability = aliases[0]!;
                node.inputs = Object.fromEntries(
                  Object.keys(capability.inputs.properties).flatMap((field) => {
                    const variable =
                      node.inputs[field] ??
                      (capability.inputs.required.includes(field) ? field : "");
                    return variable && Object.hasOwn(flow.variables, variable)
                      ? [[field, variable]]
                      : [];
                  }),
                );
                node.outputs = Object.fromEntries(
                  Object.entries(node.outputs).filter(
                    ([field, variable]) =>
                      Object.hasOwn(capability.outputs.properties, field) &&
                      Object.hasOwn(flow.variables, variable),
                  ),
                );
                node.confirmation_required ||=
                  capability.policy.confirmation_required;
              });
              onChange(next);
              setNodeId(added.id);
              setConnected(added.id);
            }}
          >
            {t("Connect API to node")}
          </Button>
          {connected && (
            <MessageBar role="status">
              {t(
                "API connected to node {0}. Map its inputs and connect the flow routes in the canvas; this sends no API request.",
                { 0: connected },
              )}
            </MessageBar>
          )}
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
