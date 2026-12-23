import type {
  MetaCommerceSettings,
  MetaCommerceSettingsInput,
  MetaCommerceSettingsView,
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
export function settingsConfirmation(
  value: unknown,
  write: boolean,
): MetaCommerceSettingsInput {
  const input = value as MetaCommerceSettingsInput;
  const keys = write
    ? "confirmProviderCalls,expected_revision,is_cart_enabled,is_catalog_visible,request_id"
    : "confirmProviderCalls";
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).sort().join(",") !== keys ||
    input.confirmProviderCalls !== true ||
    (write &&
      (!settingsValues(value) ||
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
    input: MetaCommerceSettings,
  ): Promise<NonNullable<MetaCommerceSettingsView["update"]>["state"]>;
}
