"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Braces, Check, Copy, Plus, Trash2, Workflow } from "lucide-react";
import {
  canonicalJson,
  parseExperience,
  parseExperienceDraft,
  parseJson,
  variableValue,
  validateValue,
  supportsHistory,
  type ExperienceDocument,
  type Scalar,
  type FlowValue,
  type VariableDefinition,
  type StudioTemplate,
} from "@servinexa/contracts";
import type { ControlClient } from "@servinexa/api-client";
import { reuseTemplateNodes } from "../lib/canonical-menu";
import RuntimePhone from "./runtime-phone";
import { orderExperienceNodes } from "../lib/canvas-layout";
import { Badge, Button, Input, Label, MessageBar, Select } from "./ui";
import { useLocale } from "../lib/i18n";

function text(value: FlowValue | undefined) {
  return value === undefined
    ? ""
    : typeof value === "string"
      ? value
      : canonicalJson(value, false);
}
function valueFor(variable: VariableDefinition, value: string): FlowValue {
  const parsed = variable.type === "string" ? value : parseJson(value);
  validateValue(variableValue(variable), parsed);
  return parsed;
}

function VariableRow({
  name,
  variable,
  onApply,
  onRemove,
}: {
  name: string;
  variable: VariableDefinition;
  onApply: (value: string) => void;
  onRemove: () => void;
}) {
  const { t } = useLocale();
  const inputId = useId();
  const [value, setValue] = useState(text(variable.default));
  useEffect(() => setValue(text(variable.default)), [variable.default]);
  return (
    <div className="shared-variable-row">
      <Label htmlFor={inputId} className="shared-variable-label">
        <code>{name}</code> <Badge size="small">{variable.type}</Badge>
      </Label>
      <div className="shared-variable-controls">
        <Input
          id={inputId}
          aria-label={t("Default value for {0}", { 0: name })}
          type={variable.sensitivity === "sensitive" ? "password" : "text"}
          value={value}
          autoComplete="off"
          onChange={(event) => setValue(event.target.value)}
        />
        <div className="shared-variable-actions">
          <Button
            type="button"
            className="secondary"
            iconOnly
            icon={<Check size={17} />}
            onClick={() => onApply(value)}
            aria-label={t("Apply variable {0}", { 0: name })}
          >
            {t("Apply")}
          </Button>
          <Button
            type="button"
            className="icon-button danger"
            iconOnly
            icon={<Trash2 size={17} />}
            onClick={onRemove}
            aria-label={t("Remove variable {0}", { 0: name })}
          >
            {t("Remove")}
          </Button>
        </div>
      </div>
    </div>
  );
}

export default function SharedVariables({
  document,
  editable,
  onChange,
  client,
  appId,
  section = "all",
}: {
  document: ExperienceDocument;
  editable: boolean;
  onChange: (value: ExperienceDocument) => void;
  client?: ControlClient;
  appId?: string;
  section?: "all" | "variables" | "navigation";
}) {
  const { t } = useLocale();
  const definition = parseExperienceDraft(parseJson(document.definition));
  const [name, setName] = useState("");
  const [type, setType] =
    useState<Exclude<VariableDefinition["type"], "array">>("string");
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [templates, setTemplates] = useState<StudioTemplate[]>([]);
  useEffect(() => {
    let active = true;
    if (client && section !== "navigation")
      void client
        .templates()
        .then((result) => {
          if (active) setTemplates(result.items);
        })
        .catch(() => {});
    return () => {
      active = false;
    };
  }, [client, section]);
  const parsedTemplates = templates.map((document) => ({
    document,
    definition: parseExperience(parseJson(document.definition)),
  }));
  const converted = parsedTemplates
    .flatMap((original) =>
      supportsHistory(original.definition.schema_version)
        ? []
        : parsedTemplates
            .filter(
              (shared) =>
                supportsHistory(shared.definition.schema_version) &&
                shared.definition.id === original.definition.id,
            )
            .map((shared) =>
              reuseTemplateNodes(document, original.document, shared.document),
            ),
    )
    .find((value) => value !== null);
  const change = (work: (variables: typeof definition.variables) => void) => {
    try {
      const next = parseExperienceDraft(parseJson(document.definition));
      if (!supportsHistory(next.schema_version))
        next.navigation = { history_return: true, main_menu_return: true };
      if (!supportsHistory(next.schema_version)) next.schema_version = "1.2";
      work(next.variables);
      onChange({
        ...document,
        definition: canonicalJson(parseExperienceDraft(next)),
      });
      setError("");
      return true;
    } catch {
      setError(
        "Check variable names, types and bounds. Referenced variables cannot be removed.",
      );
      return false;
    }
  };
  return (
    <section
      className="shared-variables"
      data-section={section}
      aria-label={t(
        section === "navigation" ? "Shared navigation" : "Shared variables",
      )}
    >
      <h3>
        {section === "navigation" ? (
          t("Navigation defaults")
        ) : (
          <>
            {t("Shared variables")}
            <span className="shared-variable-count">
              {Object.keys(definition.variables).length}
            </span>
          </>
        )}
      </h3>
      <p className="muted small">
        {section === "navigation"
          ? t(
              "Shared navigation applies to every eligible step unless that step overrides it on the canvas.",
            )
          : t(
              "Use {variable} in messages and choice labels. Defaults belong to each conversation; choices can update any shared variable. Applying changes edits this draft only.",
            )}
      </p>
      {error && <MessageBar role="alert">{t(error)}</MessageBar>}
      <fieldset disabled={!editable}>
        {section !== "navigation" && converted && (
          <div className="shared-currency-conversion">
            <Button icon={<Workflow />} onClick={() => onChange(converted)}>
              {t("Use shared-variable menus")}
            </Button>
            <p className="muted small">
              {t(
                "Update this unchanged imported template to reuse menus with shared variables. Existing saved drafts and published versions are not changed.",
              )}
            </p>
          </div>
        )}
        {!supportsHistory(definition.schema_version) && (
          <Button icon={<Braces />} onClick={() => change(() => {})}>
            {t("Activate shared variables")}
          </Button>
        )}
        {section !== "variables" && (
          <>
            {(
              ["history_return", "main_menu_return", "goodbye_enabled"] as const
            ).map((key) => (
              <Label className="checkbox-label" key={key}>
                <Input
                  type="checkbox"
                  checked={
                    key === "goodbye_enabled"
                      ? definition.navigation.goodbye_enabled !== false
                      : !!definition.navigation[key]
                  }
                  onChange={(event) => {
                    try {
                      const next = parseExperienceDraft(
                        parseJson(document.definition),
                      );
                      if (!supportsHistory(next.schema_version))
                        next.navigation = {
                          history_return: true,
                          main_menu_return: true,
                        };
                      if (!supportsHistory(next.schema_version))
                        next.schema_version = "1.2";
                      next.navigation[key] = event.target.checked;
                      onChange({
                        ...document,
                        definition: canonicalJson(parseExperienceDraft(next)),
                      });
                      setError("");
                    } catch {
                      setError(
                        "Check variable names, types and bounds. Referenced variables cannot be removed.",
                      );
                    }
                  }}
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
            <Label>
              {t("Goodbye screen")}
              <Select
                aria-label={t("Goodbye screen")}
                value={definition.navigation.goodbye_target ?? ""}
                onChange={(event) => {
                  try {
                    const next = parseExperienceDraft(
                      parseJson(document.definition),
                    );
                    if (!supportsHistory(next.schema_version))
                      next.navigation = {
                        history_return: true,
                        main_menu_return: true,
                      };
                    if (!supportsHistory(next.schema_version))
                      next.schema_version = "1.2";
                    if (event.target.value)
                      next.navigation.goodbye_target = event.target.value;
                    else delete next.navigation.goodbye_target;
                    onChange({
                      ...document,
                      definition: canonicalJson(parseExperienceDraft(next)),
                    });
                    setError("");
                  } catch {
                    setError(
                      "Check variable names, types and bounds. Referenced variables cannot be removed.",
                    );
                  }
                }}
              >
                <option value="">{t("No goodbye screen configured")}</option>
                {orderExperienceNodes(definition)
                  .filter(({ id }) => definition.nodes[id]!.type === "end")
                  .map(({ id }) => (
                    <option value={id} key={id}>
                      {document.canvas.names[id] ?? id}
                    </option>
                  ))}
              </Select>
            </Label>
          </>
        )}
        {section !== "navigation" && (
          <>
            {section === "variables" &&
              Object.keys(definition.variables).length > 3 && (
                <Input
                  aria-label={t("Search variables")}
                  placeholder={t("Search variables")}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              )}
            {Object.entries(definition.variables)
              .filter(([key]) =>
                key.toLowerCase().includes(query.toLowerCase()),
              )
              .map(([key, variable]) => (
                <VariableRow
                  key={key}
                  name={key}
                  variable={variable}
                  onApply={(value) =>
                    change((variables) => {
                      const parsed = valueFor(variable, value);
                      if (variable.type === "array")
                        variables[key] = {
                          ...variable,
                          default: parsed as Exclude<FlowValue, Scalar>,
                        };
                      else
                        variables[key] = {
                          ...variable,
                          default: parsed as Scalar,
                        };
                    })
                  }
                  onRemove={() =>
                    change((variables) => {
                      delete variables[key];
                    })
                  }
                />
              ))}
            {query &&
              !Object.keys(definition.variables).some((key) =>
                key.toLowerCase().includes(query.toLowerCase()),
              ) && <p className="muted small">{t("No matching variables.")}</p>}
            <details
              className="shared-variable-create"
              open={section === "all" ? true : undefined}
            >
              <summary>{t("New variable")}</summary>
              <div className="shared-variable-add">
                <Label>
                  {t("Variable name")}
                  <Input
                    value={name}
                    maxLength={64}
                    placeholder="variable_name"
                    onChange={(event) => setName(event.target.value)}
                  />
                </Label>
                <Label>
                  {t("Variable type")}
                  <Select
                    value={type}
                    onChange={(event) => {
                      const next = event.target.value as typeof type;
                      setType(next);
                      setValue(
                        next === "string"
                          ? ""
                          : next === "boolean"
                            ? "false"
                            : "0",
                      );
                    }}
                  >
                    {["string", "integer", "number", "boolean"].map((item) => (
                      <option key={item} value={item}>
                        {item}
                      </option>
                    ))}
                  </Select>
                </Label>
                <Label>
                  {t("Initial value")}
                  <Input
                    value={value}
                    onChange={(event) => setValue(event.target.value)}
                  />
                </Label>
                <Button
                  icon={<Plus />}
                  disabled={!name.trim()}
                  onClick={() => {
                    if (
                      change((variables) => {
                        const key = name.trim();
                        if (
                          !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(key) ||
                          Object.hasOwn(variables, key)
                        )
                          throw new Error("Invalid variable name");
                        const variable: VariableDefinition = {
                          type,
                          sensitivity: "public",
                          persistence: "conversation",
                          ...(type === "string"
                            ? { max_length: 4096 }
                            : type === "boolean"
                              ? {}
                              : {
                                  minimum: -1_000_000_000,
                                  maximum: 1_000_000_000,
                                }),
                        };
                        variables[key] = {
                          ...variable,
                          default: valueFor(variable, value) as Scalar,
                        };
                      })
                    ) {
                      setName("");
                      setQuery("");
                      setValue(
                        type === "string"
                          ? ""
                          : type === "boolean"
                            ? "false"
                            : "0",
                      );
                    }
                  }}
                >
                  {t("Add variable")}
                </Button>
              </div>
            </details>
          </>
        )}
      </fieldset>
      {section === "all" &&
        client &&
        appId &&
        Object.keys(definition.capability_refs).length > 0 && (
          <RuntimePhone
            client={client}
            appId={appId}
            document={document}
            editable={editable}
            variant="settings"
          />
        )}
    </section>
  );
}

export function ChoiceVariables({
  variables,
  assignments,
  sources = {},
  onSourcesChange,
  onChange,
  onDirty,
}: {
  variables: Record<string, VariableDefinition>;
  assignments: Record<string, Scalar>;
  sources?: Record<string, string>;
  onSourcesChange?: (value: Record<string, string>) => void;
  onChange: (value: Record<string, Scalar>) => void;
  /** Reports whether a typed Value has not been set yet. */
  onDirty?: (dirty: boolean) => void;
}) {
  const { t } = useLocale();
  const scalarNames = Object.keys(variables).filter(
    (key) => variables[key]!.type !== "array",
  );
  const [name, setName] = useState(scalarNames[0] ?? "");
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const [copySource, setCopySource] = useState("");
  const available = Object.keys(variables).filter(
    (key) =>
      variables[key]!.type === variables[name]?.type &&
      variables[key]!.type !== "array" &&
      (variables[key]!.sensitivity !== "sensitive" ||
        variables[name]?.sensitivity === "sensitive"),
  );
  const selectedSource = available.includes(copySource)
    ? copySource
    : available[0];
  // Depend on content, not object identity: parents rebuild these objects
  // on every render, which would otherwise wipe a typed Value.
  const usable = Boolean(variables[name]) && variables[name]!.type !== "array";
  const firstName = scalarNames[0] ?? "";
  const baseline = text(assignments[name] ?? variables[name]?.default);
  useEffect(() => {
    if (!usable) setName(firstName);
    setValue(baseline);
  }, [usable, firstName, baseline, name]);
  const staged = Boolean(variables[name]) && value !== baseline;
  const reportDirty = useRef(onDirty);
  reportDirty.current = onDirty;
  useEffect(() => {
    reportDirty.current?.(staged);
  }, [staged]);
  useEffect(() => () => reportDirty.current?.(false), []);
  return (
    <details className="choice-variable-bindings">
      <summary>{t("Set variables on selection")}</summary>
      {Object.keys(assignments).map((key) => (
        <div className="button-row" key={key}>
          <code>
            {key} ={" "}
            {variables[key]?.sensitivity === "sensitive"
              ? "••••"
              : text(assignments[key])}
          </code>
          <Button
            type="button"
            iconOnly
            icon={<Trash2 />}
            className="icon-button danger"
            aria-label={t("Remove assignment {0}", { 0: key })}
            onClick={() => {
              const next = { ...assignments };
              delete next[key];
              onChange(next);
            }}
          >
            {t("Remove")}
          </Button>
        </div>
      ))}
      {Object.entries(sources).map(([target, source]) => (
        <div className="button-row" key={target}>
          <code>
            {target} = {source}
          </code>
          <Button
            type="button"
            iconOnly
            icon={<Trash2 />}
            className="icon-button danger"
            aria-label={t("Remove assignment {0}", { 0: target })}
            onClick={() => {
              const next = { ...sources };
              delete next[target];
              onSourcesChange?.(next);
            }}
          >
            {t("Remove")}
          </Button>
        </div>
      ))}
      <Label>
        {t("Variable")}
        <Select
          aria-label={t("Variable")}
          value={name}
          onChange={(event) => setName(event.target.value)}
        >
          {!scalarNames.length && (
            <option value="">{t("Add a shared variable first")}</option>
          )}
          {scalarNames.map((key) => (
            <option key={key} value={key}>
              {key}
            </option>
          ))}
        </Select>
      </Label>
      <Label>
        {t("Value")}
        <Input
          aria-label={t("Value")}
          value={value}
          type={
            variables[name]?.sensitivity === "sensitive" ? "password" : "text"
          }
          onChange={(event) => setValue(event.target.value)}
        />
      </Label>
      <Button
        type="button"
        icon={<Check />}
        disabled={!variables[name]}
        onClick={() => {
          try {
            onChange({
              ...assignments,
              [name]: valueFor(variables[name]!, value) as Scalar,
            });
            setError("");
          } catch {
            setError("Value does not match the variable type or bounds.");
          }
        }}
      >
        {t("Set variable")}
      </Button>
      {error && <MessageBar role="alert">{t(error)}</MessageBar>}
      {onSourcesChange && (
        <>
          <Label>
            {t("Copy from shared variable")}
            <Select
              aria-label={t("Copy from shared variable")}
              value={selectedSource ?? ""}
              onChange={(event) => setCopySource(event.target.value)}
            >
              {available.map((key) => (
                <option value={key} key={key}>
                  {key}
                </option>
              ))}
            </Select>
          </Label>
          <Button
            type="button"
            icon={<Copy />}
            disabled={!variables[name] || !selectedSource}
            onClick={() =>
              onSourcesChange({ ...sources, [name]: selectedSource! })
            }
          >
            {t("Copy variable on selection")}
          </Button>
        </>
      )}
    </details>
  );
}
