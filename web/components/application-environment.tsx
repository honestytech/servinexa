"use client";

import type { ApplicationEnvironment } from "@servinexa/contracts";
import { useLocale } from "../lib/i18n";
import { Badge, Label, Select } from "./ui";

export const appEnvironment = (app: { environment?: ApplicationEnvironment }) =>
  app.environment ?? "production";

export function EnvironmentBadge({
  environment,
}: {
  environment: ApplicationEnvironment;
}) {
  const { t } = useLocale();
  return (
    <Badge color={environment === "sandbox" ? "subtle" : "brand"}>
      {t(environment === "sandbox" ? "Sandbox" : "Production")}
    </Badge>
  );
}

export function EnvironmentSelect({
  value,
  disabled,
  onChange,
}: {
  value: ApplicationEnvironment;
  disabled?: boolean;
  onChange: (value: ApplicationEnvironment) => void;
}) {
  const { t } = useLocale();
  return (
    <Label>
      {t("Environment")}
      <Select
        aria-label={t("Environment")}
        value={value}
        disabled={disabled}
        onChange={(event) => {
          if (
            event.target.value === "sandbox" ||
            event.target.value === "production"
          )
            onChange(event.target.value);
        }}
      >
        <option value="sandbox">{t("Sandbox")}</option>
        <option value="production">{t("Production")}</option>
      </Select>
    </Label>
  );
}

export const sandboxGuidance =
  "No business documents required for sandbox testing";
export const sandboxScope =
  "Create, save and publish sandbox versions, then run mock Studio preview. No public channels, real providers or external API calls.";
export const productionGuidance =
  "Workspace business verification and separate Servinexa approval are required for production. Verify once per workspace, not per app, version or channel; current status is rechecked. Publication does not authorize execution.";
export const providerGuidance =
  "Complete provider onboarding and contracts directly with your channel provider. Servinexa validates technical connections and production authorization.";
