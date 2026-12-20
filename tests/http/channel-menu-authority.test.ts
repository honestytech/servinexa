import { describe, expect, it } from "vitest";
import { canonicalJson, digest } from "@servinexa/contracts";
import type { ChannelPublication } from "../../apps/api/src/application/channels.js";
import { approvedMenuOperations, menuIntegrations, menuSensitiveInputs } from "../../apps/api/src/application/channel-menu-authority.js";

const capability = {
  id: "business.read", contract_version: "1.0",
  inputs: {type: "object", properties: {}, required: [], additionalProperties: false},
  outputs: {type: "object", properties: {}, required: [], additionalProperties: false},
  execution: {kind: "generic_operation", operation_id: "business.read", operation_version: "1.0"},
  policy: {effect: "read", risk: "R0", confirmation_required: false},
};
const publication = (caps: unknown[], tenant = "owner") => ({
  tenant_id: tenant, version: {capabilities: canonicalJson(caps), definition: canonicalJson({
    schema_version: "1.1", id: "owned-menu", name: "Owned menu", default_locale: "en",
    entry: "end", messages: {end: "Finished"}, nodes: {end: {type: "end", message: "end"}},
  })},
}) as ChannelPublication;
const integrations = [{
  tenant_id: "owner", capability_id: capability.id, version: "1.0",
  capability_digest: digest(capability),
}];

describe("customer menu operation authority", () => {
  it("keeps collect privacy after removing its executor integration, without protecting an unrelated capability-free menu", () => {
    const sensitive = integrations.map(item => ({...item, sensitive_inputs: ["pin"]}));
    const menu = publication([]);
    expect(menuSensitiveInputs(menu, sensitive)).toEqual([]);
    const definition = JSON.parse(menu.version.definition);
    definition.variables = {"renamed-pin": {type: "string", sensitivity: "sensitive", persistence: "conversation", max_length: 64}};
    definition.entry = "collect";
    definition.nodes.collect = {type: "collect", message: "end", variable: "renamed-pin", next: "end"};
    menu.version.definition = canonicalJson(definition);
    expect(menuIntegrations(menu, sensitive)).toEqual([]);
    expect(menuSensitiveInputs(menu, sensitive)).toEqual([{
      capability_digest: integrations[0]!.capability_digest, fields: ["pin"],
    }]);
    expect(menuSensitiveInputs(menu, [])).toEqual([{
      publication_digest: digest(JSON.parse(menu.version.definition)),
      fields: ["renamed-pin"],
    }]);
    const other = {...menu, tenant_id: "another-owner"};
    expect(menuSensitiveInputs(other, sensitive)).toEqual(menuSensitiveInputs(other, []));
  });
  it("removes unused integrations when a publication narrows its approved capabilities", () => {
    const second = {...capability, id: "other.read"};
    const unused = {...integrations[0]!, capability_id: second.id, capability_digest: digest(second)};
    expect(menuIntegrations(publication([capability]), [...integrations, unused])).toEqual(integrations);
    expect(menuIntegrations(publication([]), [...integrations, unused])).toEqual([]);
  });
  it("reuses approved operations across menu edits without granting new contracts or payment authority", () => {
    expect(approvedMenuOperations(publication([capability]), integrations)).toBe(true);
    expect(approvedMenuOperations(publication([]), integrations)).toBe(true);
    expect(approvedMenuOperations(publication([{...capability, id: "payments.collect"}]), integrations)).toBe(false);
    expect(approvedMenuOperations(publication([{...capability, policy: {
      effect: "write", risk: "R1", confirmation_required: true,
    }}]), integrations)).toBe(false);
    expect(approvedMenuOperations(publication([{...capability, execution: {
      ...capability.execution, operation_id: "another.destination",
    }}]), integrations)).toBe(false);
    expect(approvedMenuOperations(publication([capability], "another-owner"), integrations)).toBe(false);
  });
  it("requires existing permission and risk grants for every action, not just a registered endpoint", () => {
    const menu = publication([capability]);
    const definition = JSON.parse(menu.version.definition);
    definition.entry = "read";
    definition.capability_refs = {read: {id: capability.id, version: capability.contract_version}};
    definition.nodes.read = {
      type: "action", message: "end", capability: "read", inputs: {}, outputs: {}, success: "end", failure: "end",
      authorization: {permission: "business.read"}, confirmation_required: false,
    };
    menu.version.definition = canonicalJson(definition);
    const grants = [{capability_id: capability.id, version: capability.contract_version,
      permission: "business.read", risks: ["R0"]}];
    expect(approvedMenuOperations(menu, integrations, grants)).toBe(true);
    expect(approvedMenuOperations(menu, integrations, [])).toBe(false);
    expect(approvedMenuOperations(menu, integrations, [{...grants[0]!, risks: ["R1"]}])).toBe(false);
    definition.nodes.read.authorization.permission = "payments.collect";
    menu.version.definition = canonicalJson(definition);
    expect(approvedMenuOperations(menu, integrations, grants)).toBe(false);
  });
});
