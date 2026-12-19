"use client";

import { useEffect, useMemo, useState } from "react";
import {
  canonicalJson,
  parseCapability,
  parseExperienceDraft,
  parseJson,
  type ExperienceDocument,
} from "@servinexa/contracts";
import { Button, FileUpload, Label, MessageBar, Select } from "./ui";
import {
  compileOpenApi,
  importOpenApiOperation,
  readOpenApi,
  type OpenApiConnection,
  type OpenApiSource,
} from "../lib/openapi";
import { useLocale } from "../lib/i18n";

export default function OpenApiImport({
  document,
  editable,
  onImport,
  expectedId,
  onDirtyChange,
}: {
  document: ExperienceDocument;
  editable: boolean;
  onImport: (
    document: ExperienceDocument,
    connection: OpenApiConnection,
  ) => void;
  expectedId?: string;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { t } = useLocale();
  const [source, setSource] = useState<OpenApiSource>();
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    onDirtyChange?.(busy || !!source);
  }, [busy, source, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
  const preview = useMemo(() => {
    if (!source || !selected) return undefined;
    try {
      return compileOpenApi(
        source,
        source.operations.find((operation) => operation.key === selected)!,
      );
    } catch {
      return undefined;
    }
  }, [source, selected]);
  const definition = parseExperienceDraft(parseJson(document.definition));
  const affected = expectedId
    ? Object.values(definition.nodes).filter(
        (node) =>
          node.type === "action" &&
          definition.capability_refs[node.capability]?.id === expectedId,
      ).length
    : 0;
  const raw = parseJson(document.capabilities);
  const previous =
    expectedId && Array.isArray(raw)
      ? raw.map(parseCapability).find((cap) => cap.id === expectedId)
      : undefined;
  const changes =
    preview && previous
      ? (["inputs", "outputs"] as const).flatMap((direction) => {
          const before = previous[direction].properties;
          const after = preview.capability[direction].properties;
          return [
            ...new Set([...Object.keys(before), ...Object.keys(after)]),
          ].flatMap((field) => {
            const kind = !before[field]
              ? "Added"
              : !after[field]
                ? "Removed"
                : canonicalJson(before[field]) !==
                      canonicalJson(after[field]) ||
                    previous[direction].required.includes(field) !==
                      preview.capability[direction].required.includes(field)
                  ? "Changed"
                  : "";
            return kind
              ? [
                  t(
                    `${kind} ${direction === "inputs" ? "input" : "output"}: {0}`,
                    { 0: field },
                  ),
                ]
              : [];
          });
        })
      : [];
  return (
    <fieldset
      disabled={!editable || busy}
      className="flow-settings-capabilities"
    >
      <FileUpload
        label={t("OpenAPI file")}
        accept=".json,.yaml,.yml,application/json,application/yaml,text/yaml"
        onChange={(event) => {
          const file = event.target.files?.[0];
          setSource(undefined);
          setSelected("");
          setError("");
          setNotice("");
          if (!file) return;
          if (file.size > 2_097_152) {
            setError("The specification must be at most 2 MB.");
            return;
          }
          setBusy(true);
          void file
            .text()
            .then((text) => {
              const parsed = readOpenApi(text);
              setSource(parsed);
              const operation = expectedId
                ? parsed.operations.find((operation) => {
                    try {
                      return (
                        compileOpenApi(parsed, operation).capability.id ===
                        expectedId
                      );
                    } catch {
                      return false;
                    }
                  })
                : undefined;
              setSelected((operation ?? parsed.operations[0]!).key);
            })
            .catch((error) =>
              setError(
                error instanceof Error
                  ? error.message
                  : "Invalid OpenAPI specification.",
              ),
            )
            .finally(() => setBusy(false));
        }}
      />
      {source && (
        <>
          <Label>
            {t("OpenAPI operation")}
            <Select
              aria-label={t("OpenAPI operation")}
              value={selected}
              onChange={(event) => {
                setSelected(event.target.value);
                setError("");
              }}
            >
              {source.operations.map((operation) => (
                <option key={operation.key} value={operation.key}>
                  {operation.key}
                  {operation.title ? ` · ${operation.title}` : ""}
                </option>
              ))}
            </Select>
          </Label>
          {preview && (
            <div className="muted small">
              <p>
                <strong>
                  {preview.capability.execution.kind === "http" &&
                    preview.capability.execution.method}
                </strong>{" "}
                <code>
                  {preview.capability.execution.kind === "http" &&
                    preview.capability.execution.path}
                </code>
                {" · "}
                {preview.capability.contract_version}
              </p>
              <p>
                {t("Inputs")}:{" "}
                {Object.keys(preview.capability.inputs.properties).join(", ") ||
                  t("None")}
              </p>
              <p>
                {t("Outputs")}:{" "}
                {Object.keys(preview.capability.outputs.properties).join(
                  ", ",
                ) || t("None")}
              </p>
              {expectedId && (
                <p>
                  {t(
                    "This updates {0} existing API nodes. Review mappings before saving.",
                    { 0: affected },
                  )}
                </p>
              )}
              {previous?.execution.kind === "http" && (
                <p>
                  {t("Previous endpoint: {0}", {
                    0: `${previous.execution.method} ${previous.execution.path} · ${previous.contract_version}`,
                  })}
                </p>
              )}
              {changes.map((change) => (
                <p key={change}>{change}</p>
              ))}
            </div>
          )}
          <Button
            type="button"
            onClick={() => {
              setError("");
              setNotice("");
              try {
                const operation = source.operations.find(
                  (item) => item.key === selected,
                )!;
                const imported = compileOpenApi(source, operation);
                if (expectedId && imported.capability.id !== expectedId)
                  throw new Error(
                    t("Choose operation {0} to update this API.", {
                      0: expectedId,
                    }),
                  );
                onImport(
                  importOpenApiOperation(
                    document,
                    imported.capability,
                    imported.connection,
                  ),
                  imported.connection,
                );
                setSource(undefined);
                setSelected("");
                setNotice("Imported. Map required inputs before testing.");
              } catch (error) {
                setError(
                  error instanceof Error
                    ? error.message
                    : "Invalid OpenAPI specification.",
                );
              }
            }}
          >
            {t(expectedId ? "Update operation" : "Import operation")}
          </Button>
        </>
      )}
      {error && (
        <MessageBar role="alert">
          {t("OpenAPI import failed: {0}", { 0: t(error) })}
        </MessageBar>
      )}
      {notice && <MessageBar role="status">{t(notice)}</MessageBar>}
    </fieldset>
  );
}
