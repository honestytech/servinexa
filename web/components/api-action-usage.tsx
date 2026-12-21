"use client";

import {
  parseExperienceDraft,
  parseJson,
  type CapabilityVersion,
  type ExperienceDocument,
} from "@servinexa/contracts";
import { useLocale } from "../lib/i18n";
import { integrationLabel } from "../lib/menu";

export default function ApiActionUsage({
  document,
  capability,
}: {
  document: ExperienceDocument;
  capability: CapabilityVersion;
}) {
  const { t, number } = useLocale();
  const definition = parseExperienceDraft(parseJson(document.definition));
  const usage = Object.entries(definition.nodes).filter(([, node]) => {
    if (node.type !== "action") return false;
    const ref = definition.capability_refs[node.capability];
    return (
      ref?.id === capability.id && ref.version === capability.contract_version
    );
  });
  return (
    <details className="api-action-usage" aria-label={t("Usage in this flow")}>
      <summary>
        {t(usage.length === 1 ? "Used in 1 step" : "Used in {0} steps", {
          0: number(usage.length),
        })}
      </summary>
      {usage.length > 0 && (
        <ul>
          {usage.map(([id]) => (
            <li key={id}>
              {integrationLabel(
                id,
                document.canvas.names[id],
                t("Unnamed node"),
              )}
            </li>
          ))}
        </ul>
      )}
      <p>
        {t(
          "Use Connect on a node to select this action and configure its input, output and routing mappings. Editing requires permission and changes only the working copy; saving never publishes.",
        )}
      </p>
    </details>
  );
}
