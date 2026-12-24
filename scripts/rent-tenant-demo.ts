import { readFileSync } from "node:fs";
import type { ExperienceDocument } from "@servinexa/contracts";

export function loadRentTenantDemo(
  connection: {
    support_enabled?: boolean;
    contract_mode?: "native_http" | "legacy_raw_api";
  } = {},
): ExperienceDocument {
  const support =
    connection.support_enabled === true &&
    connection.contract_mode !== "legacy_raw_api";
  return JSON.parse(
    readFileSync(
      support
        ? "demos/rent-service.studio.json"
        : "demos/rent-service.baseline.studio.json",
      "utf8",
    ),
  ) as ExperienceDocument;
}
