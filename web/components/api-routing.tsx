"use client";

import { useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import {
  canonicalJson,
  parseCapability,
  parseJson,
  type ActionNode,
  type ExperienceDefinition,
} from "@servinexa/contracts";
import { Button, Label, Select } from "./ui";
import { useLocale } from "../lib/i18n";
import { integrationLabel } from "../lib/menu";
import { orderExperienceNodes } from "../lib/canvas-layout";

export default function ApiRouting({
  node,
  definition,
  capabilities,
  names,
  onChange,
  onDirty,
}: {
  node: ActionNode;
  definition: ExperienceDefinition;
  capabilities: string;
  names: Record<string, string>;
  onChange: (routing: ActionNode["routing"]) => void;
  /** Reports whether the selections differ from the applied routing. */
  onDirty?: (dirty: boolean) => void;
}) {
  const { t } = useLocale();
  const raw = parseJson(capabilities);
  const ref = definition.capability_refs[node.capability]!;
  const cap = Array.isArray(raw)
    ? raw
        .map(parseCapability)
        .find(
          (value) =>
            value.id === ref.id && value.contract_version === ref.version,
        )
    : undefined;
  const outputs = Object.entries(cap?.outputs.properties ?? {}).filter(
    ([name, schema]) =>
      schema.type === "string" &&
      schema.enum &&
      cap!.outputs.required.includes(name),
  );
  const [output, setOutput] = useState(node.routing?.output ?? "");
  const [targets, setTargets] = useState(node.routing?.targets ?? {});
  const saved = canonicalJson(node.routing ?? null, false);
  useEffect(() => {
    const routing = parseJson(saved) as ActionNode["routing"] | null;
    setOutput(routing?.output ?? "");
    setTargets(routing?.targets ?? {});
  }, [saved]);
  const staged =
    canonicalJson(output ? { output, targets } : null, false) !== saved;
  const reportDirty = useRef(onDirty);
  reportDirty.current = onDirty;
  useEffect(() => {
    reportDirty.current?.(staged);
  }, [staged]);
  useEffect(() => () => reportDirty.current?.(false), []);
  const schema = cap?.outputs.properties[output];
  const values =
    schema?.type === "string"
      ? (schema.enum ?? []).filter(
          (value): value is string => typeof value === "string",
        )
      : [];
  return (
    <section className="api-routing" aria-label={t("API-selected next step")}>
      <h3>{t("API-selected next step")}</h3>
      <p className="muted small">
        {t(
          "The API returns a declared route value. Only the configured steps can be selected; invalid or uncertain results never choose an arbitrary step.",
        )}
      </p>
      <Label>
        {t("Routing output")}
        <Select
          aria-label={t("Routing output")}
          value={output}
          onChange={(event) => {
            const name = event.target.value,
              next = cap?.outputs.properties[name];
            setOutput(name);
            setTargets(
              Object.fromEntries(
                (next?.type === "string" ? (next.enum ?? []) : [])
                  .filter((value): value is string => typeof value === "string")
                  .map((value) => [
                    value,
                    node.routing?.targets[value] ?? node.success,
                  ]),
              ),
            );
          }}
        >
          <option value="">{t("Use the normal success path")}</option>
          {outputs.map(([name]) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </Select>
      </Label>
      {values.map((value) => (
        <Label key={value}>
          {t("Next step for {0}", { 0: value })}
          <Select
            aria-label={t("Next step for {0}", { 0: value })}
            value={targets[value] ?? node.success}
            onChange={(event) =>
              setTargets({ ...targets, [value]: event.target.value })
            }
          >
            {orderExperienceNodes(definition).map(({ id }) => (
              <option key={id} value={id}>
                {integrationLabel(id, names[id])}
              </option>
            ))}
          </Select>
        </Label>
      ))}
      {!outputs.length && (
        <p className="muted small">
          {t(
            "Declare a required string enum output on the API capability to configure its routes.",
          )}
        </p>
      )}
      <Button
        icon={<Check />}
        onClick={() => onChange(output ? { output, targets } : undefined)}
      >
        {t("Apply routing")}
      </Button>
    </section>
  );
}
