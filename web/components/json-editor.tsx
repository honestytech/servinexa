"use client";

import { useLocale } from "../lib/i18n";
import { Label, Textarea } from "./ui";
import { canonicalJson, parseJson } from "@servinexa/contracts";

import { useEffect, useId, useRef, useState } from "react";

export default function JsonEditor({
  label,
  value,
  kind = "object",
  canonical = false,
  onChange,
  onValidityChange,
}: {
  label: string;
  value: unknown;
  kind?: "object" | "array" | "value";
  canonical?: boolean;
  onChange: (value: unknown) => void;
  onValidityChange?: (valid: boolean) => void;
}) {
  const { t: ui } = useLocale();
  const serialized = canonical
    ? canonicalJson(value)
    : JSON.stringify(value, null, 2);
  const [text, setText] = useState(serialized);
  const [error, setError] = useState("");
  const helpId = useId();
  const validityCallback = useRef(onValidityChange);
  validityCallback.current = onValidityChange;
  useEffect(() => {
    setText(serialized);
    setError("");
    validityCallback.current?.(true);
    return () => validityCallback.current?.(true);
  }, [serialized]);
  return (
    <Label>
      {label}
      <Textarea
        className="json-input"
        aria-label={label}
        aria-describedby={helpId}
        rows={6}
        value={text}
        aria-invalid={!!error}
        onChange={(event) => {
          setText(event.target.value);
          try {
            const parsed: unknown = canonical
              ? parseJson(event.target.value)
              : JSON.parse(event.target.value);
            if (
              kind === "array"
                ? !Array.isArray(parsed)
                : kind === "object" &&
                  (!parsed ||
                    typeof parsed !== "object" ||
                    Array.isArray(parsed))
            )
              throw new Error(`Expected a JSON ${kind}.`);
            if (canonical) canonicalJson(parsed);
            else
              JSON.stringify(parsed, (_, value) => {
                if (typeof value === "number" && !Number.isFinite(value))
                  throw new Error("JSON numbers must be finite.");
                return value;
              });
            setError("");
            onValidityChange?.(true);
            onChange(parsed);
          } catch (err) {
            setError(
              err instanceof SyntaxError
                ? "Invalid JSON. Check braces, quotes and commas."
                : err instanceof Error
                  ? err.message
                  : "Invalid JSON.",
            );
            onValidityChange?.(false);
          }
        }}
      />
      <span
        id={helpId}
        role={error ? "alert" : undefined}
        className={error ? "inline-error" : "muted small"}
      >
        {error
          ? error === `Expected a JSON ${kind}.`
            ? ui("Expected a JSON {0}.", { 0: ui(kind) })
            : ui(error)
          : ui(
              "JSON {0}. Only successfully parsed values enter the working configuration.",
              { 0: ui(kind) },
            )}
      </span>
    </Label>
  );
}
