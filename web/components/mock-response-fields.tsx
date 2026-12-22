"use client";

import { useEffect, useRef, useState } from "react";
import {
  canonicalJson,
  equalScalar,
  parseCapability,
  parseJson,
  validatePayload,
  validateScalar,
  validateValue,
  type Scalar,
  type FlowValue,
  type ArraySchema,
} from "@servinexa/contracts";
import { Button, Input, Label, MessageBar, Select, Textarea } from "./ui";
import { DraftValueInput } from "./node-options";
import { useLocale } from "../lib/i18n";
import { randomMockResponse } from "../lib/mock-values";
import { apiTemplate } from "../lib/api-templates";

function ArrayValueInput({
  label,
  value,
  schema,
  onChange,
  onValidity,
}: {
  label: string;
  value: FlowValue | undefined;
  schema: ArraySchema;
  onChange: (value: FlowValue) => void;
  onValidity: (valid: boolean) => void;
}) {
  const { t } = useLocale();
  const serialized = value === undefined ? "" : canonicalJson(value, false);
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
    <Label>
      {label}
      <Textarea
        aria-label={label}
        value={text}
        rows={3}
        maxLength={32768}
        aria-invalid={invalid}
        onChange={(event) => {
          setText(event.target.value);
          try {
            const value = parseJson(event.target.value);
            validateValue(schema, value);
            onChange(value);
            setInvalid(false);
            onValidity(true);
          } catch {
            setInvalid(true);
            onValidity(false);
          }
        }}
      />
      {invalid && (
        <span role="alert">
          {t("Value does not match the variable type or bounds.")}
        </span>
      )}
    </Label>
  );
}

export default function MockResponseFields({
  capabilities,
  value,
  editable,
  onChange,
  onValidity,
  direction = "outputs",
  randomizable = false,
}: {
  capabilities: string;
  value: string;
  editable: boolean;
  onChange: (value: string) => void;
  onValidity: (valid: boolean) => void;
  direction?: "inputs" | "outputs";
  randomizable?: boolean;
}) {
  const { t } = useLocale();
  const [invalidFields, setInvalidFields] = useState<Record<string, boolean>>(
    {},
  );
  const [generations, setGenerations] = useState<Record<string, number>>({});
  const [examples, setExamples] = useState<Record<string, string>>({});
  const [pendingExamples, setPendingExamples] = useState<
    Record<string, boolean>
  >({});
  const [exampleErrors, setExampleErrors] = useState<Record<string, boolean>>(
    {},
  );
  const raw = parseJson(capabilities);
  const items = Array.isArray(raw) ? raw.map(parseCapability) : [];
  let responses: Record<string, string> = {};
  const outputFor = (key: string): Record<string, FlowValue> => {
    try {
      const output = parseJson(responses[key] ?? "{}");
      if (!output || typeof output !== "object" || Array.isArray(output))
        return {};
      return output as Record<string, FlowValue>;
    } catch {
      return {};
    }
  };
  let valid =
    !Object.values(invalidFields).some(Boolean) &&
    !Object.values(pendingExamples).some(Boolean) &&
    !Object.values(exampleErrors).some(Boolean);
  try {
    const parsed = parseJson(value);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      throw new Error("Invalid responses");
    responses = parsed as Record<string, string>;
    for (const cap of items)
      validatePayload(
        direction === "inputs" ? cap.inputs : cap.outputs,
        parseJson(
          responses[cap.id + ":" + cap.contract_version] ?? "{}",
        ) as Record<string, Scalar>,
      );
  } catch {
    valid = false;
  }
  const validity = useRef(onValidity);
  validity.current = onValidity;
  useEffect(() => {
    validity.current(valid);
  }, [valid]);
  return (
    <fieldset className="mock-response-fields" disabled={!editable}>
      <p className="muted small">
        {t(
          direction === "inputs"
            ? "Enter the request data for one explicitly confirmed Sandbox test."
            : "Set the values returned by each action during simulation. No live API is called.",
        )}
      </p>
      {items.map((cap) => {
        const key = cap.id + ":" + cap.contract_version;
        const fields = direction === "inputs" ? cap.inputs : cap.outputs;
        const output = outputFor(key);
        const update = (name: string, next: FlowValue | undefined) => {
          const payload = { ...output };
          if (next === undefined) delete payload[name];
          else payload[name] = next;
          onChange(
            canonicalJson(
              { ...responses, [key]: canonicalJson(payload, false) },
              false,
            ),
          );
        };
        return (
          <section
            className="mock-response-capability"
            key={key}
            aria-label={cap.id}
          >
            {items.length > 1 && (
              <h4>
                <code>{cap.id}</code>
                <span className="muted">{cap.contract_version}</span>
              </h4>
            )}
            <details className="canvas-options-section">
              <summary>
                {t(
                  direction === "inputs"
                    ? "Request example"
                    : "Response example",
                )}
              </summary>
              <Label>
                {t("JSON example")}
                <Textarea
                  aria-label={t("JSON example")}
                  rows={3}
                  maxLength={32768}
                  value={examples[key] ?? ""}
                  onChange={(event) => {
                    setExamples((current) => ({
                      ...current,
                      [key]: event.target.value,
                    }));
                    setPendingExamples((current) => ({
                      ...current,
                      [key]: event.target.value.length > 0,
                    }));
                  }}
                />
              </Label>
              <Button
                type="button"
                disabled={!examples[key]?.trim()}
                onClick={() => {
                  try {
                    const response = apiTemplate(examples[key]!, fields);
                    onChange(
                      canonicalJson({ ...responses, [key]: response }, false),
                    );
                    setExampleErrors((current) => ({
                      ...current,
                      [key]: false,
                    }));
                    setPendingExamples((current) => ({
                      ...current,
                      [key]: false,
                    }));
                    setInvalidFields((current) =>
                      Object.fromEntries(
                        Object.entries(current).filter(
                          ([field]) => !field.startsWith(key + ":"),
                        ),
                      ),
                    );
                    setGenerations((current) => ({
                      ...current,
                      [key]: (current[key] ?? 0) + 1,
                    }));
                  } catch {
                    setExampleErrors((current) => ({
                      ...current,
                      [key]: true,
                    }));
                  }
                }}
              >
                {t("Use example")}
              </Button>
              <Button
                type="button"
                onClick={() => {
                  setExamples((current) => ({ ...current, [key]: "" }));
                  setPendingExamples((current) => ({
                    ...current,
                    [key]: false,
                  }));
                  setExampleErrors((current) => ({ ...current, [key]: false }));
                }}
              >
                {t("Clear")}
              </Button>
              {pendingExamples[key] && !exampleErrors[key] && (
                <p className="muted small">
                  {t("Use or clear the JSON example before continuing.")}
                </p>
              )}
              {exampleErrors[key] && (
                <MessageBar role="alert">
                  {t("The example must match the imported contract.")}
                </MessageBar>
              )}
            </details>
            {randomizable && direction === "outputs" && (
              <Button
                type="button"
                aria-label={t("Generate random mock response for {0}", {
                  0: cap.id,
                })}
                onClick={() => {
                  onChange(
                    canonicalJson(
                      { ...responses, [key]: randomMockResponse(fields) },
                      false,
                    ),
                  );
                  setInvalidFields((current) =>
                    Object.fromEntries(
                      Object.entries(current).filter(
                        ([field]) => !field.startsWith(key + ":"),
                      ),
                    ),
                  );
                  setGenerations((current) => ({
                    ...current,
                    [key]: (current[key] ?? 0) + 1,
                  }));
                  setExampleErrors((current) => ({ ...current, [key]: false }));
                }}
              >
                {t("Generate random response")}
              </Button>
            )}
            {Object.entries(fields.properties).map(([name, schema]) => {
              const label = t(
                direction === "inputs" ? "Test input {0}" : "Mock output {0}",
                { 0: cap.id + ": " + name },
              );
              const required = fields.required.includes(name);
              const options =
                schema.type === "array"
                  ? null
                  : (schema.enum ??
                    (schema.type === "boolean" ? [true, false] : null));
              return (
                <div
                  className="mock-response-field"
                  key={`${name}:${generations[key] ?? 0}`}
                >
                  {!required && (
                    <Label className="checkbox-label">
                      <Input
                        type="checkbox"
                        checked={Object.hasOwn(output, name)}
                        onChange={(event) =>
                          update(
                            name,
                            event.target.checked
                              ? schema.type === "array"
                                ? []
                                : (schema.enum?.[0] ??
                                  (schema.type === "string"
                                    ? ""
                                    : schema.type === "boolean"
                                      ? false
                                      : (schema.minimum ?? 0)))
                              : undefined,
                          )
                        }
                      />
                      {t("Include optional field {0}", { 0: name })}
                    </Label>
                  )}
                  {(required || Object.hasOwn(output, name)) &&
                    (schema.type === "array" ? (
                      <ArrayValueInput
                        label={label}
                        value={output[name]}
                        schema={schema}
                        onChange={(next) => update(name, next)}
                        onValidity={(valid) =>
                          setInvalidFields((current) => ({
                            ...current,
                            [key + ":" + name]: !valid,
                          }))
                        }
                      />
                    ) : options ? (
                      <Label>
                        {name}
                        {required ? " *" : ""}
                        <Select
                          aria-label={label}
                          value={
                            output[name] === undefined
                              ? ""
                              : options.findIndex((option) =>
                                  equalScalar(option, output[name]! as Scalar),
                                )
                          }
                          onChange={(event) => {
                            const index = Number(event.target.value);
                            if (
                              event.target.value !== "" &&
                              options[index] !== undefined
                            )
                              update(name, options[index]);
                          }}
                        >
                          <option value="">{t("Choose a value")}</option>
                          {options.map((option, index) => (
                            <option value={index} key={index}>
                              {typeof option === "string"
                                ? option
                                : typeof option === "boolean"
                                  ? t(option ? "True" : "False")
                                  : canonicalJson(option, false)}
                            </option>
                          ))}
                        </Select>
                      </Label>
                    ) : (
                      <DraftValueInput
                        label={label}
                        caption={name}
                        value={output[name] as Scalar | undefined}
                        parse={(text) => {
                          const parsed =
                            schema.type === "string" ? text : parseJson(text);
                          validateScalar(schema, parsed);
                          return parsed;
                        }}
                        onChange={(next) => update(name, next)}
                        onValidity={(valid) => {
                          const field = key + ":" + name;
                          setInvalidFields((current) =>
                            (current[field] ?? false) === !valid
                              ? current
                              : { ...current, [field]: !valid },
                          );
                        }}
                      />
                    ))}
                </div>
              );
            })}
            {!valid && (
              <p className="muted small">
                {t(
                  direction === "inputs"
                    ? "Complete the required request fields and check their types and limits."
                    : "Complete the required mock fields and check their types and limits.",
                )}
              </p>
            )}
            {!Object.keys(fields.properties).length && (
              <p className="muted small">
                {t(
                  direction === "inputs"
                    ? "This endpoint requires no request fields."
                    : "This action returns no fields.",
                )}
              </p>
            )}
          </section>
        );
      })}
    </fieldset>
  );
}
