import { readFileSync } from "node:fs";
import { sharedJobAlertTemplate, apiDirectedProcessTemplate } from "../../apps/api/dist/infrastructure/legacy-studio.js";
import { customerExperienceTemplates } from "../../apps/api/dist/application/experience-templates.js";
import { createHmac } from "node:crypto";
import { canonicalJson, parseExperience, parseJson, type ControlIdentity, type JsonObject, type StudioTemplate } from "@servinexa/contracts";

export const CONTROL_TOKENS = {
  admin: "fixture-studio-admin-" + "a".repeat(40), editor: "fixture-studio-editor-" + "e".repeat(40),
  viewer: "fixture-studio-viewer-" + "v".repeat(40), outsider: "fixture-studio-outsider-" + "o".repeat(40),
  colleague: "fixture-studio-colleague-" + "c".repeat(40), operator: "fixture-studio-operator-" + "p".repeat(40),
};
export const CARRIER_TOKEN = "fixture-canonical-carrier-" + "s".repeat(40);
export const CHAT_CUSTOMER_TOKEN = "fixture-chat-customer-" + "h".repeat(40);
export function chatCredentials() {
  return new Map([...controlCredentials(), [CHAT_CUSTOMER_TOKEN, {
    actor_id: "chat.customer", tenant_id: "default", role: "viewer" as const,
  }] as const]);
}
export const WHATSAPP_ACCOUNT = "fixture-business-account";
export const WHATSAPP_KEY = Buffer.from("fixture-whatsapp-webhook-key-" + "w".repeat(32));
export function whatsappAccounts() {
  return new Map([
    [WHATSAPP_ACCOUNT, { id: WHATSAPP_ACCOUNT, tenant_id: "default", mode: "business_owned" as const,
      credential_ref: "LOCAL_WA_BUSINESS", resume_template: { en: "fixture_resume_en", fr: "fixture_resume_fr" } }],
    ["fixture-managed-account", { id: "fixture-managed-account", tenant_id: "default", mode: "platform_managed" as const,
      credential_ref: "LOCAL_WA_MANAGED", resume_template: { en: "fixture_resume_en", fr: "fixture_resume_fr" } }],
    ["fixture-other-account", { id: "fixture-other-account", tenant_id: "other", mode: "business_owned" as const,
      credential_ref: "LOCAL_WA_OTHER", resume_template: { en: "fixture_resume_en", fr: "fixture_resume_fr" } }],
  ]);
}
export function whatsappKeys() {
  return new Map([...whatsappAccounts().keys()].map((id) =>
    [id, createHmac("sha256", WHATSAPP_KEY).update(id).digest()]));
}
export function controlCredentials() {
  return new Map<string, Omit<ControlIdentity, "development" | "production_allowed">>([
    [CONTROL_TOKENS.admin, { actor_id: "admin", tenant_id: "default", role: "admin" }],
    [CONTROL_TOKENS.editor, { actor_id: "editor", tenant_id: "default", role: "editor" }],
    [CONTROL_TOKENS.viewer, { actor_id: "viewer", tenant_id: "default", role: "viewer" }],
    [CONTROL_TOKENS.outsider, { actor_id: "outsider", tenant_id: "other", role: "admin" }],
    [CONTROL_TOKENS.colleague, { actor_id: "colleague", tenant_id: "default", role: "admin" }],
    [CONTROL_TOKENS.operator, { actor_id: "operator", tenant_id: null, role: "operator" }],
  ]);
}
export function studioTemplates(): StudioTemplate[] {
  const imported = parseJson(readFileSync("demos/job-alert-4308.studio.json", "utf8")) as unknown as StudioTemplate;
  return [...["status-inquiry", "service-request"].map(name => {
    const fixture = parseJson(readFileSync(`demos/${name}.mock.json`, "utf8")) as JsonObject, definition = parseExperience(fixture.experience);
    const responses = Object.fromEntries(Object.entries(fixture.responses as JsonObject).map(([alias, response]) => {
      const ref = definition.capability_refs[alias]!;
      return [ref.id + ":" + ref.version, canonicalJson((response as JsonObject).outputs, false)];
    }));
    return { name: definition.name, definition: canonicalJson(definition), capabilities: canonicalJson(fixture.capabilities, false),
      canvas: { positions: Object.fromEntries(Object.keys(definition.nodes).map((id, index) => [id, { x: index * 290, y: id === "failed" ? 250 : 40 }])),
        names: Object.fromEntries(Object.keys(definition.nodes).map(id => [id, id === "identifier" ? "Identifier" : id === "lookup" ? "Status lookup" : id === "done" ? "Result" : id === "failed" ? "Failure" : id === "category" ? "Category" : id === "description" ? "Description" : "Mock submission"])) },
      responses };
  }), { ...imported, name: parseExperience(parseJson(imported.definition)).name + " (4308)", responses: {} }, sharedJobAlertTemplate(), apiDirectedProcessTemplate(), ...customerExperienceTemplates()];
}
