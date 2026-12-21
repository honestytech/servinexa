"use client";

import type { ManagedConnectionSettings } from "@servinexa/contracts";
import { useLocale } from "../lib/i18n";
import { Button, Input, Label } from "./ui";

export const mappingKeys = [
  "path_parameters",
  "query_parameters",
  "body_parameters",
  "output_parameters",
] as const;
export type MappingKey = (typeof mappingKeys)[number];
export type MappingRows = Record<MappingKey, [string, string][]>;
const titles: Record<MappingKey, string> = {
  path_parameters: "Path field mappings",
  query_parameters: "Query field mappings",
  body_parameters: "Body field mappings",
  output_parameters: "Output field mappings",
};

export function mappingRows(settings: ManagedConnectionSettings): MappingRows {
  return Object.fromEntries(
    mappingKeys.map((key) => [key, Object.entries(settings[key])]),
  ) as MappingRows;
}

export default function ManagedConnectionFields({
  rows,
  onChange,
}: {
  rows: MappingRows;
  onChange: (rows: MappingRows) => void;
}) {
  const { t } = useLocale();
  return mappingKeys.map((key) => (
    <section key={key} aria-label={t(titles[key])}>
      <h4>{t(titles[key])}</h4>
      {rows[key].map(([name, value], index) => (
        <div className="managed-connection-mapping" key={index}>
          <Label>
            {t("Field name")}
            <Input
              aria-label={t("Field name — {0}, row {1}", {
                0: t(titles[key]),
                1: index + 1,
              })}
              value={name}
              required
              onChange={(event) =>
                onChange({
                  ...rows,
                  [key]: rows[key].map((row, i) =>
                    i === index ? [event.target.value, value] : row,
                  ),
                })
              }
            />
          </Label>
          <Label>
            {t("Mapped value")}
            <Input
              aria-label={t("Mapped value — {0}, row {1}", {
                0: t(titles[key]),
                1: index + 1,
              })}
              value={value}
              required={key !== "output_parameters"}
              onChange={(event) =>
                onChange({
                  ...rows,
                  [key]: rows[key].map((row, i) =>
                    i === index ? [name, event.target.value] : row,
                  ),
                })
              }
            />
          </Label>
          <Button
            type="button"
            aria-label={t("Remove {0} field {1}", {
              0: t(titles[key]),
              1: index + 1,
            })}
            onClick={() =>
              onChange({
                ...rows,
                [key]: rows[key].filter((_, i) => i !== index),
              })
            }
          >
            {t("Remove")}
          </Button>
        </div>
      ))}
      <Button
        type="button"
        disabled={rows[key].length >= 32}
        onClick={() => onChange({ ...rows, [key]: [...rows[key], ["", ""]] })}
      >
        {t("Add {0} field", { 0: t(titles[key]) })}
      </Button>
    </section>
  ));
}
