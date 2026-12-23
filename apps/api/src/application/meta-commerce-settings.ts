import type {
  MetaCommerceSettings,
  MetaCommerceSettingsInput,
  MetaCommerceSettingsView,
  MetaCommerceSettingsPatch,
  MetaCommerceSettingsContext,
} from "@servinexa/contracts";
import { ControlRejected } from "./control-policy.js";
import { stockReference } from "./meta-stock.js";

export function settingsValues(value: unknown): value is MetaCommerceSettings {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as MetaCommerceSettings;
  return (
    typeof item.is_cart_enabled === "boolean" &&
    typeof item.is_catalog_visible === "boolean"
  );
}
export function settingsContext(
  value: unknown,
): value is MetaCommerceSettingsContext {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const context = value as MetaCommerceSettingsContext;
  return (
    Object.keys(value).sort().join(",") ===
      "phone_number_id,provider_revision" &&
    typeof context.phone_number_id === "string" &&
    /^[1-9][0-9]{0,31}$(?![\s\S])/.test(context.phone_number_id) &&
    Number.isSafeInteger(context.provider_revision) &&
    context.provider_revision > 0
  );
}
export function settingsPatch(
  value: unknown,
): value is MetaCommerceSettingsPatch {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  return (
    keys.length > 0 &&
    keys.length <= 2 &&
    keys.every(
      (key) =>
        ["is_cart_enabled", "is_catalog_visible"].includes(key) &&
        typeof (value as Record<string, unknown>)[key] === "boolean",
    )
  );
}
export function settingsConfirmation(
  value: unknown,
  write: boolean,
): MetaCommerceSettingsInput {
  const input = value as MetaCommerceSettingsInput;
  const required = write
    ? ["confirmProviderCalls", "context", "expected_revision", "request_id"]
    : ["confirmProviderCalls"];
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    required.some((key) => !Object.hasOwn(value, key)) ||
    Object.keys(value).some(
      (key) =>
        ![
          ...required,
          ...(write ? ["is_cart_enabled", "is_catalog_visible"] : []),
        ].includes(key),
    ) ||
    input.confirmProviderCalls !== true ||
    (write &&
      (!settingsContext(input.context) ||
        !settingsPatch(
          Object.fromEntries(
            Object.entries(value).filter(([key]) =>
              ["is_cart_enabled", "is_catalog_visible"].includes(key),
            ),
          ),
        ) ||
        !stockReference(input.request_id) ||
        !Number.isSafeInteger(input.expected_revision) ||
        input.expected_revision < 0 ||
        input.expected_revision >= 2147483645))
  )
    throw new ControlRejected(422, "META_SETTINGS_CONFIRMATION_REQUIRED");
  return input;
}
export interface MetaCommerceSettingsPort {
  read(): Promise<MetaCommerceSettings>;
  update(
    input: MetaCommerceSettingsPatch,
  ): Promise<NonNullable<MetaCommerceSettingsView["update"]>["state"]>;
}
