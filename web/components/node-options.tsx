"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  canonicalJson,
  channelContextFields,
  isNumeric,
  parseCapability,
  parseJson,
  supportsHistory,
  validateScalar,
  variableScalar,
  type ExperienceDefinition,
  type ExperienceNode,
  type MenuNode,
  type Scalar,
  type VariableDefinition,
} from "@servinexa/contracts";
import { Button, Input, Label, Select } from "./ui";
import {
  compatibleFieldVariable,
  fieldVariable,
} from "../lib/api-field-variables";
import { apiInputReadiness } from "../lib/api-input-readiness";
import { useLocale } from "../lib/i18n";

export function defaultScalar(variable: VariableDefinition): Scalar {
  if (variable.type === "array") throw new Error("Scalar variable required");
  return (
    variable.default ??
    variable.enum?.[0] ??
    (variable.type === "string" ? "" : variable.type === "boolean" ? false : 0)
  );
}

export function DraftValueInput({
  label,
  value,
  parse,
  onChange,
  onValidity,
  sensitive = false,
  caption,
}: {
  label: string;
  value: Scalar | undefined;
  parse: (text: string) => Scalar | undefined;
  onChange: (value: Scalar | undefined) => void;
  onValidity: (valid: boolean) => void;
  sensitive?: boolean;
  caption?: string;
}) {
  const { t } = useLocale();
  const id = useId();
  const serialized =
    value === undefined
      ? ""
      : typeof value === "string"
        ? value
        : canonicalJson(value, false);
  const [text, setText] = useState(serialized);
  const [invalid, setInvalid] = useState(false);
  const validity = useRef(onValidity);
  validity.current = onValidity;
  useEffect(() => {
    setText(serialized);
    setInvalid(false);
    validity.current(true);
  }, [serialized]);
  useEffect(() => () => validity.current(true), []);
  return (
    <Label htmlFor={id}>
      {caption ?? label}
      <Input
        id={id}
        aria-label={label}
        aria-invalid={invalid}
        aria-describedby={invalid ? `${id}-error` : undefined}
        type={sensitive ? "password" : "text"}
        autoComplete="off"
        value={text}
        onChange={(event) => {
          const next = event.target.value;
          setText(next);
          try {
            const parsed = parse(next);
            onChange(parsed);
            setInvalid(false);
            onValidity(true);
          } catch {
            setInvalid(true);
            onValidity(false);
          }
        }}
      />
      {invalid && (
        <span className="node-field-error" id={`${id}-error`} role="alert">
          {t("Value does not match the variable type or bounds.")}
        </span>
      )}
    </Label>
  );
}

export function NodeScalarInput({
  variable,
  value,
  label,
  onChange,
  onValidity,
}: {
  variable: VariableDefinition;
  value: Scalar;
  label: string;
  onChange: (value: Scalar) => void;
  onValidity: (valid: boolean) => void;
}) {
  return (
    <DraftValueInput
      label={label}
      value={value}
      sensitive={variable.sensitivity === "sensitive"}
      parse={(text) => {
        const parsed = variable.type === "string" ? text : parseJson(text);
        validateScalar(variableScalar(variable), parsed);
        return parsed;
      }}
      onChange={(next) => onChange(next!)}
      onValidity={onValidity}
    />
  );
}

export function ChoiceCondition({
  choice,
  variables,
  onChange,
  onValidity,
}: {
  choice: MenuNode["choices"][number];
  variables: ExperienceDefinition["variables"];
  onChange: (when: MenuNode["choices"][number]["when"]) => void;
  onValidity: (valid: boolean) => void;
}) {
  const { t } = useLocale();
  return (
    <details className="canvas-options-section">
      <summary>{t("Choice visibility")}</summary>
      <div className="node-options-grid">
        <Label>
          {t("Show only when")}
          <Select
            aria-label={t("Show only when")}
            value={choice.when?.variable ?? ""}
            onChange={(event) => {
              const name = event.target.value;
              onChange(
                name
                  ? { variable: name, equals: defaultScalar(variables[name]!) }
                  : undefined,
              );
            }}
          >
            <option value="">{t("Always visible")}</option>
            {Object.keys(variables)
              .filter((name) => variables[name]!.type !== "array")
              .map((name) => (
                <option key={name}>{name}</option>
              ))}
          </Select>
        </Label>
        {choice.when && (
          <NodeScalarInput
            key={choice.when.variable}
            label={t("Equals")}
            variable={variables[choice.when.variable]!}
            value={choice.when.equals}
            onChange={(equals) => onChange({ ...choice.when!, equals })}
            onValidity={onValidity}
          />
        )}
      </div>
    </details>
  );
}

export function capabilityFor(
  definition: ExperienceDefinition,
  capabilities: string,
  alias: string,
) {
  try {
    const ref = definition.capability_refs[alias];
    const parsed = parseJson(capabilities);
    return Array.isArray(parsed)
      ? parsed
          .map(parseCapability)
          .find(
            (capability) =>
              capability.id === ref?.id &&
              capability.contract_version === ref.version,
          )
      : undefined;
  } catch {
    return undefined;
  }
}

export default function NodeOptions({
  node,
  nodeId,
  definition,
  capabilities,
  onChange,
  onValidity,
  onAddVariable,
}: {
  node: ExperienceNode;
  nodeId: string;
  definition: ExperienceDefinition;
  capabilities: string;
  onChange: (value: ExperienceNode) => void;
  onValidity: (field: string, valid: boolean) => void;
  onAddVariable?: (
    name: string,
    variable: VariableDefinition,
    node: ExperienceNode,
  ) => void;
}) {
  const { t } = useLocale();
  if (node.type === "collect") {
    const variable = definition.variables[node.variable]!;
    const fields = [
      {
        key: "min_length",
        label: "Minimum length",
        applicable: variable.type === "string",
      },
      {
        key: "max_length",
        label: "Maximum length",
        applicable: variable.type === "string",
      },
      {
        key: "minimum",
        label: "Minimum value",
        applicable: ["number", "integer"].includes(variable.type),
      },
      {
        key: "maximum",
        label: "Maximum value",
        applicable: ["number", "integer"].includes(variable.type),
      },
    ] as const;
    return (
      <section
        className="node-options-section"
        aria-label={t("Input validation")}
      >
        <h4>{t("Input validation")}</h4>
        <p className="muted small">
          {t("Leave blank to use the shared variable bounds.")}
        </p>
        <div className="node-options-grid">
          {fields
            .filter(
              ({ key, applicable }) =>
                applicable || node.validation?.[key] !== undefined,
            )
            .map(({ key, label }) => (
              <DraftValueInput
                key={`${node.variable}-${key}`}
                label={t(label)}
                value={node.validation?.[key]}
                parse={(text) => {
                  if (!text.trim()) return undefined;
                  const parsed = parseJson(text);
                  if (key === "min_length" || key === "max_length") {
                    if (
                      typeof parsed !== "number" ||
                      !Number.isSafeInteger(parsed) ||
                      parsed < 0 ||
                      parsed > 4096
                    )
                      throw new Error("Invalid length");
                  } else {
                    if (!isNumeric(parsed)) throw new Error("Invalid bound");
                  }
                  return parsed as Scalar;
                }}
                onChange={(value) => {
                  const validation = { ...node.validation };
                  if (value === undefined) delete validation[key];
                  else Object.assign(validation, { [key]: value });
                  onChange({ ...node, validation });
                }}
                onValidity={(valid) => onValidity(`validation-${key}`, valid)}
              />
            ))}
        </div>
      </section>
    );
  }
  if (node.type === "end")
    return (
      <section
        className="node-options-section"
        aria-label={t("Display variables")}
      >
        <h4>{t("Display variables")}</h4>
        <p className="muted small">
          {t("Choose variables to include on the final screen.")}
        </p>
        {Object.keys(definition.variables).length ? (
          Object.keys(definition.variables)
            .filter((name) => definition.variables[name]!.type !== "array")
            .map((name) => (
              <Label className="checkbox-label" key={name}>
                <Input
                  type="checkbox"
                  checked={node.display?.includes(name) ?? false}
                  onChange={(event) =>
                    onChange({
                      ...node,
                      display: event.target.checked
                        ? [...(node.display ?? []), name]
                        : node.display?.filter((item) => item !== name),
                    })
                  }
                />
                {name}
              </Label>
            ))
        ) : (
          <p className="muted small">{t("Add a shared variable first")}</p>
        )}
      </section>
    );
  if (node.type !== "action") return null;
  const cap = capabilityFor(definition, capabilities, node.capability);
  const readiness = apiInputReadiness(
    {
      definition: canonicalJson(definition),
      capabilities,
      canvas: { positions: {}, names: {} },
    },
    { ...definition, nodes: { ...definition.nodes, [nodeId]: node } },
  ).filter((item) => item.node === nodeId);
  return (
    <>
      {(["inputs", "outputs"] as const).map((direction) => {
        const fields = [
          ...new Set([
            ...Object.keys(cap?.[direction].properties ?? {}),
            ...Object.keys(node[direction]),
          ]),
        ];
        return (
          <details className="canvas-options-section" key={direction}>
            <summary>
              {t(direction === "inputs" ? "Input mappings" : "Output mappings")}
            </summary>
            {direction === "inputs" && readiness.length > 0 && (
              <p className="muted small">
                {t(
                  readiness.every((item) => item.ready)
                    ? "All required API inputs are collected or assigned before this step."
                    : "Map required API inputs, then collect or assign their variables on every route before this step.",
                )}
              </p>
            )}
            <div className="node-options-grid">
              {fields.map((field) => (
                <Label key={field}>
                  <code>
                    {field}
                    {cap?.[direction].required.includes(field) ? " *" : ""}
                  </code>
                  <Select
                    aria-label={t(
                      direction === "inputs"
                        ? "API input {0}"
                        : "API output {0}",
                      { 0: field },
                    )}
                    value={node[direction][field] ?? ""}
                    onChange={(event) => {
                      const mapping = { ...node[direction] };
                      if (event.target.value)
                        mapping[field] = event.target.value;
                      else delete mapping[field];
                      onChange({ ...node, [direction]: mapping });
                    }}
                  >
                    <option value="">{t("Not mapped")}</option>
                    {node[direction][field] &&
                      definition.variables[node[direction][field]!] &&
                      !compatibleFieldVariable(
                        cap?.[direction].properties[field],
                        definition.variables[node[direction][field]!]!,
                        direction,
                      ) && (
                        <option value={node[direction][field]} disabled>
                          {t("Incompatible variable {0}", {
                            0: node[direction][field],
                          })}
                        </option>
                      )}
                    {direction === "inputs" &&
                      Object.keys(channelContextFields)
                        .filter((name) => {
                          const expected = cap?.inputs.properties[field];
                          return (
                            expected?.type ===
                            channelContextFields[
                              name as keyof typeof channelContextFields
                            ].type
                          );
                        })
                        .map((name) => (
                          <option key={name} value={name}>
                            {name} ({t("Read-only context")})
                          </option>
                        ))}
                    {Object.entries(definition.variables)
                      .filter(([, variable]) =>
                        compatibleFieldVariable(
                          cap?.[direction].properties[field],
                          variable,
                          direction,
                        ),
                      )
                      .map(([name, variable]) => (
                        <option
                          key={name}
                          value={name}
                          disabled={
                            direction === "outputs" &&
                            Object.entries(node.outputs).some(
                              ([other, target]) =>
                                other !== field && target === name,
                            )
                          }
                        >
                          {name} ({variable.type})
                        </option>
                      ))}
                  </Select>
                  {direction === "outputs" &&
                    onAddVariable &&
                    cap?.outputs.properties[field]?.type === "array" &&
                    !supportsHistory(definition.schema_version) && (
                      <span className="muted small">
                        {t(
                          "Activate shared variables in Settings before creating array output variables.",
                        )}
                      </span>
                    )}
                  {direction === "outputs" &&
                    onAddVariable &&
                    cap?.outputs.properties[field] &&
                    (cap.outputs.properties[field]!.type !== "array" ||
                      supportsHistory(definition.schema_version)) && (
                      <Button
                        type="button"
                        aria-label={t("Create output variable for {0}", {
                          0: field,
                        })}
                        onClick={() => {
                          const name = `api_${crypto.randomUUID().replaceAll("-", "")}`;
                          onAddVariable(
                            name,
                            fieldVariable(cap.outputs.properties[field]!),
                            {
                              ...node,
                              outputs: { ...node.outputs, [field]: name },
                            },
                          );
                        }}
                      >
                        {t("Create output variable")}
                      </Button>
                    )}
                </Label>
              ))}
              {!fields.length && (
                <p className="muted small">
                  {t("No fields declared for this capability.")}
                </p>
              )}
            </div>
          </details>
        );
      })}
      <section className="node-options-section" aria-label={t("Authorization")}>
        <h4>{t("Authorization")}</h4>
        <Label>
          {t("Required permission")}
          <Input
            aria-label={t("Required permission")}
            value={node.authorization.permission}
            maxLength={64}
            onChange={(event) =>
              onChange({
                ...node,
                authorization: { permission: event.target.value },
              })
            }
          />
        </Label>
        <Label className="checkbox-label">
          <Input
            type="checkbox"
            checked={node.confirmation_required}
            disabled={
              cap?.policy.confirmation_required && node.confirmation_required
            }
            onChange={(event) =>
              onChange({ ...node, confirmation_required: event.target.checked })
            }
          />
          {t("Require confirmation")}
        </Label>
        {cap?.policy.confirmation_required && (
          <p className="muted small">
            {t("This capability requires confirmation.")}
          </p>
        )}
      </section>
    </>
  );
}
