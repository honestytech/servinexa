import { readFileSync } from "node:fs";
import { createHmac } from "node:crypto";
import {
  canonicalJson,
  parseExperience,
  parseJson,
  type ControlIdentity,
  type JsonObject,
  type StudioTemplate,
} from "@servinexa/contracts";
import { DevelopmentControlIdentity } from "../infrastructure/control-identity.js";
import { customerExperienceTemplates } from "../application/experience-templates.js";
import type { SimulationCredentials } from "./config.js";
import type { WhatsAppProvider } from "../application/channels.js";
import {
  legacy4308Template,
  sharedJobAlertTemplate,
  apiDirectedProcessTemplate,
} from "../infrastructure/legacy-studio.js";

export const SIMULATION_WHATSAPP_ACCOUNT = "demo-business-account";

export function simulationTemplates(): StudioTemplate[] {
  return [
    ...["status-inquiry", "service-request"].map((name) => {
      const fixture = parseJson(
        readFileSync(`demos/${name}.mock.json`, "utf8"),
      ) as JsonObject;
      const definition = parseExperience(fixture.experience);
      return {
        name: definition.name,
        definition: canonicalJson(definition),
        capabilities: canonicalJson(fixture.capabilities, false),
        canvas: {
          positions: Object.fromEntries(
            Object.keys(definition.nodes).map((id, index) => [
              id,
              { x: index * 290, y: id === "failed" ? 250 : 40 },
            ]),
          ),
          names: Object.fromEntries(
            Object.keys(definition.nodes).map((id) => [id, id]),
          ),
        },
        responses: Object.fromEntries(
          Object.entries(fixture.responses as JsonObject).map(
            ([alias, response]) => {
              const ref = definition.capability_refs[alias]!;
              return [
                ref.id + ":" + ref.version,
                canonicalJson((response as JsonObject).outputs, false),
              ];
            },
          ),
        ),
      };
    }),
    legacy4308Template(),
    sharedJobAlertTemplate(),
    apiDirectedProcessTemplate(),
    ...customerExperienceTemplates(),
  ];
}

export function simulationAdapters(config: SimulationCredentials) {
  const credentials = new Map<
    string,
    Omit<ControlIdentity, "development" | "production_allowed">
  >([
    [
      config.adminToken,
      { actor_id: "demo.admin", tenant_id: "default", role: "admin" },
    ],
    [
      config.operatorToken,
      { actor_id: "demo.operator", tenant_id: null, role: "operator" },
    ],
  ]);
  const identity = new DevelopmentControlIdentity(credentials, "development");
  const key = createHmac("sha256", config.whatsappKey)
    .update(SIMULATION_WHATSAPP_ACCOUNT)
    .digest();
  const provider: WhatsAppProvider = {
    localOnly: true,
    send: async (_account, _message, idempotency) => "demo-" + idempotency,
  };
  return {
    identity,
    templates: simulationTemplates(),
    carriers: new Map([[config.carrierToken, "default"]]),
    accounts: new Map([
      [
        SIMULATION_WHATSAPP_ACCOUNT,
        {
          id: SIMULATION_WHATSAPP_ACCOUNT,
          tenant_id: "default",
          mode: "business_owned" as const,
          credential_ref: "DEMO_DISABLED_PROVIDER",
          resume_template: { en: "demo_resume_en", fr: "demo_resume_fr" },
        },
      ],
    ]),
    whatsappKeys: new Map([[SIMULATION_WHATSAPP_ACCOUNT, key]]),
    chatCredentials: new Map<
      string,
      Omit<ControlIdentity, "development" | "production_allowed">
    >([
      ...credentials,
      [
        config.chatToken,
        { actor_id: "demo.chat", tenant_id: "default", role: "viewer" },
      ],
    ]),
    provider,
  };
}
