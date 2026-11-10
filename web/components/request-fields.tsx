"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { useLocale } from "../lib/i18n";
import type { RequestParameters } from "../lib/menu";
import { Button, Input, Label, Select } from "./ui";

type Row = { id: number; name: string; value: string; secret: boolean };

export default function RequestFields({
  label,
  values,
  secrets = {},
  repeat = false,
  allowSecrets = false,
  onChange,
  onValidityChange,
}: {
  label: string;
  values: RequestParameters;
  secrets?: Record<string, string>;
  repeat?: boolean;
  allowSecrets?: boolean;
  onChange: (
    values: RequestParameters,
    secrets: Record<string, string>,
  ) => void;
  onValidityChange?: (valid: boolean) => void;
}) {
  const { t: ui } = useLocale();
  const headingId = useId();
  const counter = useRef(0);
  const rowsFromValues = () => [
    ...Object.entries(values).flatMap(([name, value]) =>
      (Array.isArray(value) ? value : [value]).map((value) => ({
        id: counter.current++,
        name,
        value,
        secret: false,
      })),
    ),
    ...Object.entries(secrets).map(([name, value]) => ({
      id: counter.current++,
      name,
      value,
      secret: true,
    })),
  ];
  const [rows, setRows] = useState<Row[]>(rowsFromValues);
  const [error, setError] = useState("");
  const serialized = JSON.stringify([values, secrets]);
  const lastAccepted = useRef(serialized);
  const validityCallback = useRef(onValidityChange);
  validityCallback.current = onValidityChange;
  useEffect(() => {
    if (serialized !== lastAccepted.current) {
      setRows(rowsFromValues());
      setError("");
      lastAccepted.current = serialized;
      validityCallback.current?.(true);
    }
  }, [serialized]);
  useEffect(() => () => validityCallback.current?.(true), []);

  const update = (next: Row[]) => {
    setRows(next);
    const fields: RequestParameters = Object.create(null);
    const references: Record<string, string> = Object.create(null);
    const names = new Set<string>();
    let nextError = "";
    for (const row of next) {
      if (!row.name && !row.value) continue;
      if (!row.name.trim()) {
        nextError = "Enter a name for every request field.";
        break;
      }
      const name = row.name;
      const normalized = repeat ? name : name.toLowerCase();
      if (!repeat && names.has(normalized)) {
        nextError = "Header names must be unique (case-insensitive).";
        break;
      }
      names.add(normalized);
      if (row.secret) {
        if (!/^CONNECTOR_[A-Z0-9_]+$/.test(row.value)) {
          nextError =
            "Use a CONNECTOR_ environment reference, not the secret value.";
          break;
        }
        references[name] = row.value;
      } else if (repeat && Object.hasOwn(fields, name)) {
        const current = fields[name];
        fields[name] = [
          ...(Array.isArray(current) ? current : [current]),
          row.value,
        ];
      } else fields[name] = row.value;
    }
    setError(nextError);
    onValidityChange?.(!nextError);
    if (!nextError) {
      lastAccepted.current = JSON.stringify([fields, references]);
      onChange(fields, references);
    }
  };
  return (
    <div className="request-fields" role="group" aria-labelledby={headingId}>
      <h4 id={headingId}>{label}</h4>
      {rows.map((row, index) => (
        <div className="request-field-row" key={row.id}>
          <Label>
            {ui("Name")}
            <Input
              aria-label={ui("{0} field {1} name", { 0: label, 1: index + 1 })}
              value={row.name}
              maxLength={128}
              onChange={(event) =>
                update(
                  rows.map((item) =>
                    item.id === row.id
                      ? { ...item, name: event.target.value }
                      : item,
                  ),
                )
              }
            />
          </Label>
          <Label>
            {row.secret
              ? ui("Secret environment reference")
              : ui("Value or variable template")}
            <Input
              aria-label={ui("{0} field {1} value", { 0: label, 1: index + 1 })}
              value={row.value}
              maxLength={2048}
              autoComplete="off"
              spellCheck={false}
              placeholder={row.secret ? "CONNECTOR_API_KEY" : "{input}"}
              onChange={(event) =>
                update(
                  rows.map((item) =>
                    item.id === row.id
                      ? { ...item, value: event.target.value }
                      : item,
                  ),
                )
              }
            />
          </Label>
          {allowSecrets && (
            <Label>
              {ui("Value source")}
              <Select
                aria-label={ui("{0} field {1} source", {
                  0: label,
                  1: index + 1,
                })}
                value={row.secret ? "secret" : "text"}
                onChange={(event) =>
                  update(
                    rows.map((item) =>
                      item.id === row.id
                        ? { ...item, secret: event.target.value === "secret" }
                        : item,
                    ),
                  )
                }
              >
                <option value="text">{ui("Text / variable")}</option>
                <option value="secret">{ui("Secret reference")}</option>
              </Select>
            </Label>
          )}
          <Button
            className="icon-button danger"
            aria-label={ui("Remove {0} field {1}", { 0: label, 1: index + 1 })}
            onClick={() => update(rows.filter((item) => item.id !== row.id))}
          >
            <Trash2 size={16} />
          </Button>
        </div>
      ))}
      {error && (
        <p className="inline-error" role="alert">
          {ui(error)}
        </p>
      )}
      <Button
        className="secondary"
        onClick={() =>
          update([
            ...rows,
            { id: counter.current++, name: "", value: "", secret: false },
          ])
        }
      >
        <Plus size={16} />
        {ui("Add field to {0}", { 0: label })}
      </Button>
      {repeat && (
        <p className="muted small">
          {ui(
            "Repeat a name to send multiple values. Values are encoded by the backend.",
          )}
        </p>
      )}
    </div>
  );
}
