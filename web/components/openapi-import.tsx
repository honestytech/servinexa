"use client";

import { useState } from "react";
import type { ExperienceDocument } from "@servinexa/contracts";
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
}: {
  document: ExperienceDocument;
  editable: boolean;
  onImport: (
    document: ExperienceDocument,
    connection: OpenApiConnection,
  ) => void;
}) {
  const { t } = useLocale();
  const [source, setSource] = useState<OpenApiSource>();
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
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
              setSelected(parsed.operations[0]!.key);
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
                onImport(
                  importOpenApiOperation(
                    document,
                    imported.capability,
                    imported.connection,
                  ),
                  imported.connection,
                );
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
            {t("Import operation")}
          </Button>
        </>
      )}
      {error && (
        <MessageBar role="alert">
          {t("OpenAPI import failed: {0}", { 0: error })}
        </MessageBar>
      )}
      {notice && <MessageBar role="status">{t(notice)}</MessageBar>}
    </fieldset>
  );
}
