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
  compact = false,
}: {
  value: ApplicationEnvironment;
  disabled?: boolean;
  onChange: (value: ApplicationEnvironment) => void;
  compact?: boolean;
}) {
  const { t } = useLocale();
  return (
    <Label>
      <span className={compact ? "sr-only" : undefined}>
        {t("Environment")}
      </span>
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

export const sandboxGuidance = "Build and test your apps in Sandbox";
export const sandboxScope =
  "Build, save and publish Sandbox workflows. Use the phone simulator for simulated runs, or Real API testing for authorized API calls with isolated test credentials and bounded usage. Channels and Production need separate approval.";
export const productionGuidance =
  "Only a Servinexa operator can make an app live in Production.";
export const providerGuidance =
  "Complete provider onboarding and contracts directly with your channel provider. Servinexa validates technical connections and production authorization.";
