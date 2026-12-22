"use client";

import { useState } from "react";
import { Tooltip } from "@fluentui/react-components";
import { Asterisk, CircleDashed } from "lucide-react";
import type { ControlClient } from "@servinexa/api-client";
import {
  canonicalJson,
  type CapabilityVersion,
  type ExperienceDocument,
} from "@servinexa/contracts";
import { useLocale } from "../lib/i18n";
import { Badge, Button, MessageBar } from "./ui";
import RuntimePhone from "./runtime-phone";
import TechnicalDetails from "./technical-details";
import ManagedConnectionEditor from "./managed-connection-editor";

function ContractFields({
  title,
  schema,
}: {
  title: string;
  schema: CapabilityVersion["outputs"];
}) {
  const { t } = useLocale();
  const fields = Object.entries(schema.properties);
  return (
    <section aria-label={title}>
      <h4>{title}</h4>
      {fields.length ? (
        <dl className="api-contract-fields">
          {fields.map(([name, field]) => (
            <div key={name}>
              <dt>
                <code>{name}</code>
              </dt>
              <dd>
                <code>{field.type}</code>
                <Tooltip
                  content={t(
                    schema.required.includes(name) ? "Required" : "Optional",
                  )}
                  relationship="description"
                >
                  <Badge
                    className="api-contract-requirement"
                    size="medium"
                    role="img"
                    aria-label={t(
                      schema.required.includes(name) ? "Required" : "Optional",
                    )}
                    tabIndex={0}
                  >
                    {schema.required.includes(name) ? (
                      <Asterisk size={14} aria-hidden="true" />
                    ) : (
                      <CircleDashed size={14} aria-hidden="true" />
                    )}
                  </Badge>
                </Tooltip>
              </dd>
              {"enum" in field && field.enum && (
                <dd className="api-contract-values">
                  {t("Allowed values: {0}", {
                    0: field.enum
                      .map((value) => canonicalJson(value, false))
                      .join(", "),
                  })}
                </dd>
              )}
            </div>
          ))}
        </dl>
      ) : (
        <p className="muted small">{t("No fields.")}</p>
      )}
    </section>
  );
}

export default function ManagedApiAction({
  document,
  capability,
  name,
  editable,
  client,
  appId,
  environment,
  onDirtyChange,
  onActivityChange,
  onMockDirtyChange,
  onMockActivityChange,
}: {
  document: ExperienceDocument;
  capability: CapabilityVersion;
  name: string;
  editable: boolean;
  client?: ControlClient;
  appId?: string;
  environment?: "sandbox" | "production";
  onDirtyChange?: (dirty: boolean) => void;
  onActivityChange?: (pending: boolean) => void;
  onMockDirtyChange?: (dirty: boolean) => void;
  onMockActivityChange?: (pending: boolean) => void;
}) {
  const { t } = useLocale();
  const [mocksOpen, setMocksOpen] = useState(false);
  const [mocksVisited, setMocksVisited] = useState(false);
  if (capability.execution.kind !== "generic_operation") return null;
  return (
    <section
      className="managed-api-action"
      aria-label={t("Managed action details")}
    >
      <div className="api-contracts">
        <ContractFields title={t("Inputs")} schema={capability.inputs} />
        <ContractFields title={t("Outputs")} schema={capability.outputs} />
      </div>
      {client && appId ? (
        <ManagedConnectionEditor
          client={client}
          appId={appId}
          capability={capability}
          editable={editable}
          onDirtyChange={onDirtyChange}
          onActivityChange={onActivityChange}
        />
      ) : (
        <p>
          {t(
            "Connection settings require a connected workspace. Binding status is not verified here.",
          )}
        </p>
      )}
      {!editable && !(client && appId) && (
        <MessageBar intent="info">
          {t(
            "Read-only access. You can inspect this action; editing requires permission.",
          )}
        </MessageBar>
      )}
      <TechnicalDetails
        id={capability.id}
        label={t("Action ID")}
        name={name}
        references={[
          {
            id: capability.execution.operation_id,
            label: t("Operation ID"),
            name,
          },
        ]}
      >
        <p>
          {t("Operation version {0}", {
            0: capability.execution.operation_version,
          })}
        </p>
        <details>
          <summary>{t("Input and output contracts (read-only)")}</summary>
          <p>
            {t(
              "Changing inputs or outputs requires a new contract version and matching deployment bindings; published versions stay unchanged.",
            )}
          </p>
          <h4>{t("Inputs")}</h4>
          <pre>{canonicalJson(capability.inputs, false)}</pre>
          <h4>{t("Outputs")}</h4>
          <pre>{canonicalJson(capability.outputs, false)}</pre>
        </details>
        {client && appId && (
          <>
            <Button
              type="button"
              onClick={() => {
                setMocksVisited(true);
                setMocksOpen(!mocksOpen);
              }}
            >
              {t(
                mocksOpen
                  ? "Hide mock response settings"
                  : "Mock response settings",
              )}
            </Button>
            {mocksVisited && (
              <div hidden={!mocksOpen}>
                <RuntimePhone
                  key={`${appId}:${capability.id}:${capability.contract_version}`}
                  client={client}
                  appId={appId}
                  document={document}
                  editable={editable}
                  variant="settings"
                  mockCapabilities={canonicalJson([capability], false)}
                  allowRandomMocks={environment === "sandbox"}
                  onDirtyChange={onMockDirtyChange}
                  onActivityChange={onMockActivityChange}
                />
              </div>
            )}
          </>
        )}
      </TechnicalDetails>
    </section>
  );
}
