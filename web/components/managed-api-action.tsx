"use client";

import { useState } from "react";
import type { ControlClient } from "@servinexa/api-client";
import {
  canonicalJson,
  type CapabilityVersion,
  type ExperienceDocument,
} from "@servinexa/contracts";
import { useLocale } from "../lib/i18n";
import { integrationLabel } from "../lib/menu";
import { Button, MessageBar } from "./ui";
import RuntimePhone from "./runtime-phone";
import TechnicalDetails from "./technical-details";

export default function ManagedApiAction({
  document,
  capability,
  editable,
  client,
  appId,
  environment,
}: {
  document: ExperienceDocument;
  capability: CapabilityVersion;
  editable: boolean;
  client?: ControlClient;
  appId?: string;
  environment?: "sandbox" | "production";
}) {
  const { t } = useLocale();
  const [mocksOpen, setMocksOpen] = useState(false);
  if (capability.execution.kind !== "generic_operation") return null;
  return (
    <section
      className="managed-api-action"
      aria-label={t("Managed action details")}
    >
      <h4>{t("Managed action")}</h4>
      <p>{capability.description || t("No description provided.")}</p>
      <p>
        {t("Operation version {0}", {
          0: capability.execution.operation_version,
        })}
      </p>
      <TechnicalDetails
        id={capability.execution.operation_id}
        label={t("Operation ID")}
        name={integrationLabel(capability.id)}
      />
      {!editable && (
        <MessageBar intent="info">
          {t(
            "Read-only access. You can inspect this action; editing requires permission.",
          )}
        </MessageBar>
      )}
      <MessageBar intent="info">
        {t(
          "Deployment-managed connection: endpoints, credentials, permissions and tenant/app bindings are configured by the deployment operator in the protected operation configuration or native-channel workflow configuration. Studio cannot edit these settings. This listing does not prove that a binding is installed or authorized in this environment.",
        )}
      </MessageBar>
      <p>
        {t(
          "Contract changes require a new version through the existing versioned contract workflow and matching deployment bindings. Existing published versions are unchanged.",
        )}
      </p>
      <details>
        <summary>{t("Input and output contracts (read-only)")}</summary>
        <h4>{t("Inputs")}</h4>
        <pre>{canonicalJson(capability.inputs, false)}</pre>
        <h4>{t("Outputs")}</h4>
        <pre>{canonicalJson(capability.outputs, false)}</pre>
      </details>
      {client && appId && (
        <>
          <Button type="button" onClick={() => setMocksOpen(!mocksOpen)}>
            {t(
              mocksOpen
                ? "Hide mock response settings"
                : "Mock response settings",
            )}
          </Button>
          {mocksOpen && (
            <RuntimePhone
              key={`${appId}:${capability.id}:${capability.contract_version}`}
              client={client}
              appId={appId}
              document={document}
              editable={editable}
              variant="settings"
              mockCapabilities={canonicalJson([capability], false)}
              allowRandomMocks={environment === "sandbox"}
            />
          )}
        </>
      )}
    </section>
  );
}
