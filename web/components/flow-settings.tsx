"use client";

import { useId, useState } from "react";
import { Braces, SlidersHorizontal, Webhook } from "lucide-react";
import {
  canonicalJson,
  parseCapability,
  parseExperienceDraft,
  parseJson,
  type ExperienceDocument,
} from "@servinexa/contracts";
import type { ControlClient } from "@servinexa/api-client";
import { Button, Input, Label, MessageBar } from "./ui";
import SharedVariables from "./shared-variables";
import RuntimePhone from "./runtime-phone";
import JsonEditor from "./json-editor";
import { useLocale } from "../lib/i18n";

export default function FlowSettings({
  document,
  editable,
  onChange,
  onValidity,
  client,
  appId,
}: {
  document: ExperienceDocument;
  editable: boolean;
  onChange: (value: ExperienceDocument) => void;
  onValidity: (field: string, valid: boolean) => void;
  client?: ControlClient;
  appId?: string;
}) {
  const { t } = useLocale();
  const id = useId();
  const [tab, setTab] = useState<"general" | "variables" | "integrations">(
    "general",
  );
  const [error, setError] = useState("");
  const definition = parseExperienceDraft(parseJson(document.definition));
  const tabs = [
    { key: "general", label: "General", icon: SlidersHorizontal },
    { key: "variables", label: "Variables", icon: Braces },
    { key: "integrations", label: "Integrations", icon: Webhook },
  ] as const;
  const update = (work: (value: typeof definition) => void) => {
    try {
      const next = parseExperienceDraft(parseJson(document.definition));
      work(next);
      onChange({
        ...document,
        definition: canonicalJson(parseExperienceDraft(next)),
      });
      setError("");
    } catch {
      setError("Check the shared flow configuration before applying.");
    }
  };
  return (
    <div className="flow-settings-content">
      <div
        className="flow-settings-tabs"
        role="tablist"
        aria-label={t("Flow settings sections")}
      >
        {tabs.map(({ key, label, icon: Icon }, index) => (
          <Button
            key={key}
            type="button"
            icon={<Icon />}
            id={`${id}-${key}-tab`}
            role="tab"
            aria-label={t(label)}
            aria-selected={tab === key}
            aria-controls={`${id}-${key}-panel`}
            tabIndex={tab === key ? 0 : -1}
            onClick={() => setTab(key)}
            onKeyDown={(event) => {
              if (
                !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)
              )
                return;
              event.preventDefault();
              const next =
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? tabs.length - 1
                    : (index +
                        (event.key === "ArrowRight" ? 1 : -1) +
                        tabs.length) %
                      tabs.length;
              setTab(tabs[next]!.key);
              window.document
                .getElementById(`${id}-${tabs[next]!.key}-tab`)
                ?.focus();
            }}
          >
            {t(label)}
          </Button>
        ))}
      </div>
      {tabs.map(({ key }) => (
        <div
          key={key}
          role="tabpanel"
          className="flow-settings-section"
          id={`${id}-${key}-panel`}
          aria-labelledby={`${id}-${key}-tab`}
          hidden={tab !== key}
        >
          {tab === key && (
            <>
              {error && <MessageBar role="alert">{t(error)}</MessageBar>}
              {key === "general" && (
                <>
                  <fieldset disabled={!editable}>
                    <Label>
                      {t("Flow name")}
                      <Input
                        aria-label={t("Flow name")}
                        value={definition.name}
                        maxLength={120}
                        onChange={(event) =>
                          update((value) => {
                            value.name = event.target.value;
                          })
                        }
                      />
                    </Label>
                  </fieldset>
                  <SharedVariables
                    document={document}
                    editable={editable}
                    onChange={onChange}
                    section="navigation"
                  />
                </>
              )}
              {key === "variables" && (
                <SharedVariables
                  document={document}
                  editable={editable}
                  onChange={onChange}
                  client={client}
                  appId={appId}
                  section="variables"
                />
              )}
              {key === "integrations" && (
                <>
                  <h3>{t("API capabilities")}</h3>
                  <p className="muted small">
                    {t(
                      "Configure reusable API capabilities here. Set each step's routes and mappings on the canvas.",
                    )}
                  </p>
                  <fieldset disabled={!editable}>
                    <details>
                      <summary>{t("Capability configuration")}</summary>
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
                      <JsonEditor
                        label={t("Capability references")}
                        value={definition.capability_refs}
                        onValidityChange={(valid) =>
                          onValidity("experience-capability-refs", valid)
                        }
                        onChange={(value) => {
                          const next = parseExperienceDraft(
                            parseJson(document.definition),
                          );
                          next.capability_refs =
                            value as typeof next.capability_refs;
                          onChange({
                            ...document,
                            definition: canonicalJson(
                              parseExperienceDraft(next),
                            ),
                          });
                        }}
                      />
                    </details>
                  </fieldset>
                  {client &&
                  appId &&
                  Object.keys(definition.capability_refs).length > 0 ? (
                    <RuntimePhone
                      client={client}
                      appId={appId}
                      document={document}
                      editable={editable}
                      variant="settings"
                    />
                  ) : (
                    <p className="muted small">
                      {t("No API capabilities are configured for this flow.")}
                    </p>
                  )}
                </>
              )}
            </>
          )}
        </div>
      ))}
    </div>
  );
}
