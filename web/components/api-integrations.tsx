"use client";

import { useEffect, useRef, useState } from "react";
import type { ControlClient } from "@servinexa/api-client";
import {
  canonicalJson,
  addInputVariables,
  parseCapability,
  parseExperienceDraft,
  parseJson,
  type ExperienceDocument,
} from "@servinexa/contracts";
import { Button, Input, Label, MessageBar, Select } from "./ui";
import {
  addCanvasStep,
  connectStep,
  editCanvas,
  stepRoutes,
} from "../lib/canvas-editing";
import CanvasStepEditor from "./canvas-step-editor";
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
  const [updating, setUpdating] = useState(false);
  const [step, setStep] = useState<"setup" | "test">();
  const [incoming, setIncoming] = useState("");
  const [collectInputs, setCollectInputs] = useState(true);
  const [mappingOpen, setMappingOpen] = useState(false);
  const [error, setError] = useState("");
  const nodePanel = useRef<HTMLDivElement>(null);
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
  const routes = Object.entries(definition.nodes).flatMap(([id, node]) =>
    stepRoutes(node).map((route) => ({ source: id, ...route })),
  );
  const inputs = apiInputReadiness(document).filter((item) =>
    actionIds.includes(item.node),
  );
  return (
    <div className="api-integrations">
      <p className="muted small">
        {t(
          "Set up your API, test it, then connect it to your flow. Saving and connecting send no API request.",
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
        <Button
          type="button"
          disabled={!capability}
          onClick={() => {
            setStep(undefined);
            nodePanel.current?.scrollIntoView?.({ block: "nearest" });
          }}
        >
          {t("3. Connect to flow")}
        </Button>
      </nav>
      {error && <MessageBar role="alert">{t(error)}</MessageBar>}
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
            if (!updating) {
              setNodeId("");
              setIncoming("");
            }
            setConnected("");
            setMappingOpen(false);
            setUpdating(false);
          }}
        />
      </details>
      {!capability ? (
        <p className="muted small">{t("No endpoints yet.")}</p>
      ) : (
        <>
          <div ref={nodePanel} className="api-node-connection">
            <Label>
              {t("API action")}
              <Select
                aria-label={t("API action")}
                value={key}
                disabled={!editable}
                onChange={(event) => {
                  setSelected(event.target.value);
                  setConnected("");
                  setNodeId("");
                  setIncoming("");
                  setMappingOpen(false);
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
            <Label>
              {t("Connect from")}
              <Select
                aria-label={t("Connect from")}
                value={incoming}
                disabled={!editable}
                onChange={(event) => setIncoming(event.target.value)}
              >
                <option value="">
                  {t("Choose an incoming flow route (optional)")}
                </option>
                {routes
                  .filter((route) => route.source !== nodeId)
                  .map((route) => (
                    <option
                      key={JSON.stringify([route.source, route.key])}
                      value={JSON.stringify([route.source, route.key])}
                    >
                      {document.canvas.names[route.source] ?? route.source} ·{" "}
                      {route.label}
                    </option>
                  ))}
              </Select>
            </Label>
            <Label>
              <Input
                type="checkbox"
                checked={collectInputs}
                disabled={!editable}
                onChange={(event) => setCollectInputs(event.target.checked)}
              />
              {t("Add collection steps for missing required inputs")}
            </Label>
            <Button
              type="button"
              disabled={!editable || !aliases.length}
              onClick={() => {
                try {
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
                    addInputVariables(flow, {
                      ...capability,
                      inputs: capability.outputs,
                    });
                    node.inputs = Object.fromEntries(
                      Object.keys(capability.inputs.properties).flatMap(
                        (field) => {
                          const variable =
                            node.inputs[field] ??
                            (capability.inputs.required.includes(field)
                              ? field
                              : "");
                          return variable &&
                            Object.hasOwn(flow.variables, variable)
                            ? [[field, variable]]
                            : [];
                        },
                      ),
                    );
                    node.outputs = Object.fromEntries(
                      Object.entries(capability.outputs.properties).flatMap(
                        ([field, schema]) => {
                          const variable = node.outputs[field] ?? field;
                          return flow.variables[variable]?.type === schema.type
                            ? [[field, variable]]
                            : [];
                        },
                      ),
                    );
                    node.confirmation_required ||=
                      capability.policy.confirmation_required;
                  });
                  let linked = next;
                  const route = routes.find(
                    (route) =>
                      JSON.stringify([route.source, route.key]) === incoming,
                  );
                  if (route) {
                    if (!existing && route.target && route.target !== added.id)
                      linked = editCanvas(linked, (flow) => {
                        const node = flow.nodes[added.id];
                        if (node?.type === "action")
                          node.success = route.target!;
                      });
                    linked = connectStep(
                      linked,
                      route.source,
                      route.key,
                      added.id,
                    );
                    const missing = collectInputs
                      ? apiInputReadiness(linked).filter(
                          (input) =>
                            input.node === added.id &&
                            input.variable &&
                            !input.ready &&
                            capability.inputs.required.includes(input.field),
                        )
                      : [];
                    let target = added.id;
                    for (const [index, input] of [
                      ...new Map(
                        missing.map((input) => [input.variable, input]),
                      ).values(),
                    ]
                      .reverse()
                      .entries()) {
                      const collect = addCanvasStep(
                        linked,
                        "collect",
                        { x: 320 * (index + 1), y: 180 },
                        input.field,
                        t("Enter {0}", { 0: input.field }),
                      );
                      linked = editCanvas(collect.document, (flow) => {
                        const node = flow.nodes[collect.id];
                        if (node?.type === "collect") {
                          delete flow.variables[node.variable];
                          node.variable = input.variable;
                          node.next = target;
                        }
                      });
                      target = collect.id;
                    }
                    linked = connectStep(
                      linked,
                      route.source,
                      route.key,
                      target,
                    );
                  }
                  onChange(linked);
                  setNodeId(added.id);
                  setConnected(added.id);
                  setError("");
                } catch {
                  setError(
                    "Check the API mappings and selected flow route before connecting.",
                  );
                }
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
            {editable &&
              nodeId &&
              definition.nodes[nodeId]?.type === "action" && (
                <Button type="button" onClick={() => setMappingOpen(true)}>
                  {t("Edit node mappings and routes")}
                </Button>
              )}
            {mappingOpen &&
              editable &&
              definition.nodes[nodeId]?.type === "action" && (
                <CanvasStepEditor
                  key={`${key}:${nodeId}`}
                  document={document}
                  id={nodeId}
                  onApply={(next) => {
                    onChange(next);
                    setMappingOpen(false);
                  }}
                  onClose={() => setMappingOpen(false)}
                />
              )}
          </div>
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
                {...(step ? { step } : {})}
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
