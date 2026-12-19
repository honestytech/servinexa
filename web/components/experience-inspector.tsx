"use client";

import {
  canonicalJson,
  cloneJson,
  parseCapability,
  parseExperienceDraft,
  navigationFor,
  supportsHistory,
  parseJson,
  type ExperienceDocument,
} from "@servinexa/contracts";
import { Button, Input, Label, MessageBar, Select, Textarea } from "./ui";
import { useState } from "react";
import { Braces, RotateCcw, SlidersHorizontal } from "lucide-react";
import type { ControlClient } from "@servinexa/api-client";
import JsonEditor from "./json-editor";
import { useLocale } from "../lib/i18n";
import { integrationLabel } from "../lib/menu";
import SharedVariables, { ChoiceVariables } from "./shared-variables";
import ApiRouting from "./api-routing";
import { orderExperienceNodes } from "../lib/canvas-layout";

export default function ExperienceInspector({
  document,
  selected,
  editable,
  onChange,
  onSelect,
  onValidity,
  selectedTab,
  onTab,
  client,
  appId,
}: {
  document: ExperienceDocument;
  selected: string;
  editable: boolean;
  onChange: (value: ExperienceDocument) => void;
  onSelect: (id: string) => void;
  onValidity: (field: string, valid: boolean) => void;
  selectedTab?: "node" | "settings";
  onTab?: (tab: "node" | "settings") => void;
  client?: ControlClient;
  appId?: string;
}) {
  const { t } = useLocale();
  const [localTab, setLocalTab] = useState<"node" | "settings">("node");
  const [error, setError] = useState("");
  const tab = selectedTab ?? localTab;
  const selectTab = (next: "node" | "settings") => {
    setLocalTab(next);
    onTab?.(next);
  };
  const definition = parseExperienceDraft(parseJson(document.definition));
  const node = definition.nodes[selected];
  const update = (work: (value: typeof definition) => void) => {
    try {
      const value = cloneJson(definition);
      work(value);
      onChange({
        ...document,
        definition: canonicalJson(parseExperienceDraft(value)),
      });
      setError("");
    } catch {
      setError(
        "Check variable names, types and bounds. Referenced variables cannot be removed.",
      );
    }
  };
  return (
    <section
      className="editor-panel experience-inspector"
      aria-labelledby="experience-inspector-title"
    >
      <div className="experience-inspector-header">
        <h2 id="experience-inspector-title">{t("Menu inspector")}</h2>
        {error && <MessageBar role="alert">{t(error)}</MessageBar>}
        <div
          role="tablist"
          aria-label={t("Inspector sections")}
          className="inspector-tabs"
        >
          {(["node", "settings"] as const).map((item) => (
            <Button
              key={item}
              icon={
                item === "node" ? (
                  <SlidersHorizontal size={16} />
                ) : (
                  <Braces size={16} />
                )
              }
              id={`${item}-experience-tab`}
              role="tab"
              aria-selected={tab === item}
              tabIndex={tab === item ? 0 : -1}
              aria-controls={`${item}-experience-panel`}
              aria-label={t(item === "node" ? "Node" : "Shared settings")}
              onClick={() => selectTab(item)}
              onKeyDown={(event) => {
                if (
                  !["ArrowLeft", "ArrowRight", "Home", "End"].includes(
                    event.key,
                  )
                )
                  return;
                event.preventDefault();
                const next =
                  event.key === "Home"
                    ? "node"
                    : event.key === "End"
                      ? "settings"
                      : tab === "node"
                        ? "settings"
                        : "node";
                selectTab(next);
                window.document
                  .getElementById(`${next}-experience-tab`)
                  ?.focus();
              }}
            >
              {t(item === "node" ? "Node" : "Settings")}
            </Button>
          ))}
        </div>
      </div>
      <div
        role="tabpanel"
        id="settings-experience-panel"
        aria-labelledby="settings-experience-tab"
        hidden={tab !== "settings"}
      >
        {tab === "settings" && (
          <SharedVariables
            document={document}
            editable={editable}
            onChange={onChange}
            client={client}
            appId={appId}
          />
        )}
      </div>
      <div
        role="tabpanel"
        id="node-experience-panel"
        aria-labelledby="node-experience-tab"
        hidden={tab !== "node"}
      >
        <fieldset disabled={!editable}>
          <Label>
            {t("Experience name")}
            <Input
              value={definition.name}
              maxLength={120}
              onChange={(event) =>
                update((value) => {
                  value.name = event.target.value;
                })
              }
            />
          </Label>
          <Label>
            {t("Selected step")}
            <Select
              aria-label={t("Selected step")}
              value={selected}
              onChange={(event) => onSelect(event.target.value)}
            >
              {orderExperienceNodes(definition).map(({ id }, index) => (
                <option key={id} value={id}>
                  {integrationLabel(
                    id,
                    document.canvas.names[id],
                    t("Step {0}", { 0: index + 1 }),
                  )}
                </option>
              ))}
            </Select>
          </Label>
          <Label>
            {t("Step name")}
            <Input
              value={
                document.canvas.names[selected]
                  ? integrationLabel(selected, document.canvas.names[selected])
                  : ""
              }
              maxLength={120}
              onChange={(event) =>
                onChange({
                  ...document,
                  canvas: {
                    ...document.canvas,
                    names: {
                      ...document.canvas.names,
                      [selected]: event.target.value,
                    },
                  },
                })
              }
            />
          </Label>
          {node && "message" in node && (
            <Label>
              {t("Step message")}
              <Textarea
                value={definition.messages[node.message] ?? ""}
                maxLength={4096}
                onChange={(event) =>
                  update((value) => {
                    value.messages[node.message] = event.target.value;
                  })
                }
              />
            </Label>
          )}
          {node?.type === "menu" && (
            <section aria-label={t("Choice variables")}>
              <h3>{t("Choice variables")}</h3>
              {node.choices.map((choice, index) => (
                <div className="choice-variable-card" key={index}>
                  <strong>
                    {choice.id}. {choice.label}
                  </strong>
                  {choice.when && (
                    <p className="muted small">
                      {choice.when.variable} ={" "}
                      {canonicalJson(choice.when.equals, false)}
                    </p>
                  )}
                  <ChoiceVariables
                    variables={definition.variables}
                    assignments={choice.assign ?? {}}
                    sources={choice.assign_from ?? {}}
                    onSourcesChange={(sources) =>
                      update((value) => {
                        if (!supportsHistory(value.schema_version)) {
                          value.navigation = {
                            history_return: true,
                            main_menu_return: true,
                          };
                          value.schema_version = "1.2";
                        }
                        const target = value.nodes[selected];
                        if (target?.type === "menu") {
                          target.choices[index]!.assign_from = sources;
                          for (const key of Object.keys(sources))
                            delete target.choices[index]!.assign?.[key];
                        }
                      })
                    }
                    onChange={(assignments) =>
                      update((value) => {
                        if (!supportsHistory(value.schema_version)) {
                          value.navigation = {
                            history_return: true,
                            main_menu_return: true,
                          };
                          value.schema_version = "1.2";
                        }
                        const target = value.nodes[selected];
                        if (target?.type === "menu") {
                          target.choices[index]!.assign = assignments;
                          for (const key of Object.keys(assignments))
                            delete target.choices[index]!.assign_from?.[key];
                        }
                      })
                    }
                  />
                </div>
              ))}
            </section>
          )}
          {(node?.type === "menu" || node?.type === "collect") && (
            <section aria-label={t("Navigation for this step")}>
              <h3>{t("Navigation for this step")}</h3>
              {(["history_return", "main_menu_return", "goodbye"] as const)
                .filter(
                  (key) => selected !== definition.entry || key === "goodbye",
                )
                .map((key) => (
                  <Label className="checkbox-label" key={key}>
                    <Input
                      type="checkbox"
                      checked={
                        key === "goodbye"
                          ? !!navigationFor(definition, selected).goodbye_target
                          : navigationFor(definition, selected)[key]
                      }
                      disabled={
                        key === "goodbye" &&
                        !definition.navigation.goodbye_target
                      }
                      onChange={(event) =>
                        update((value) => {
                          if (!supportsHistory(value.schema_version)) {
                            value.navigation = {
                              history_return: true,
                              main_menu_return: true,
                            };
                            value.schema_version = "1.2";
                          }
                          const target = value.nodes[selected];
                          if (
                            target?.type === "menu" ||
                            target?.type === "collect"
                          )
                            target.navigation = {
                              ...target.navigation,
                              [key]: event.target.checked,
                            };
                        })
                      }
                    />
                    {t(
                      key === "history_return"
                        ? "0 · Return to the previous screen"
                        : key === "main_menu_return"
                          ? "00 · Return to the main menu"
                          : "99 · Goodbye",
                    )}
                  </Label>
                ))}
              <Button
                icon={<RotateCcw />}
                onClick={() =>
                  update((value) => {
                    const target = value.nodes[selected];
                    if (target?.type === "menu" || target?.type === "collect")
                      delete target.navigation;
                  })
                }
              >
                {t("Use shared navigation settings")}
              </Button>
            </section>
          )}
          {node?.type === "action" && (
            <ApiRouting
              key={selected}
              node={node}
              definition={definition}
              capabilities={document.capabilities}
              names={document.canvas.names}
              onChange={(routing) =>
                update((value) => {
                  if (!supportsHistory(value.schema_version)) {
                    value.navigation = {
                      history_return: true,
                      main_menu_return: true,
                    };
                    value.schema_version = "1.2";
                  }
                  const target = value.nodes[selected];
                  if (target?.type === "action") {
                    if (routing) target.routing = routing;
                    else delete target.routing;
                  }
                })
              }
            />
          )}
          <details>
            <summary>{t("Technical details")}</summary>
            <JsonEditor
              label={t("Canonical experience JSON")}
              value={definition}
              onValidityChange={(valid) =>
                onValidity("experience-definition", valid)
              }
              onChange={(value) => {
                const parsed = parseExperienceDraft(value);
                onChange({ ...document, definition: canonicalJson(parsed) });
                if (!parsed.nodes[selected]) onSelect(parsed.entry);
              }}
            />
            <JsonEditor
              label={t("Capabilities JSON")}
              value={parseJson(document.capabilities)}
              kind="array"
              onValidityChange={(valid) =>
                onValidity("experience-capabilities", valid)
              }
              onChange={(value) => {
                if (!Array.isArray(value))
                  throw new Error("INVALID_CAPABILITIES");
                value.forEach((item) => parseCapability(item));
                onChange({
                  ...document,
                  capabilities: canonicalJson(value, false),
                });
              }}
            />
          </details>
        </fieldset>
      </div>
    </section>
  );
}
