import { describe, expect, it } from "vitest";
import { canonicalJson, digest, parseExperience } from "@servinexa/contracts";
import { validateChannelPresentation, type ChannelPublication } from "../../apps/api/src/application/channels.js";
import { approvedMenuOperations, menuIntegrations, menuSensitiveInputs, mergeMenuSensitiveInputs } from "../../apps/api/src/application/channel-menu-authority.js";
import { renderUssd } from "../../apps/api/src/application/ussd.js";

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

const menuWriteDefinition = (kind: "list" | "assign" | "assign_from") => {
  const definition = JSON.parse(publication([]).version.definition);
  definition.schema_version = "1.3";
  definition.entry = "start";
  definition.variables = {
    private_value: {type: "string", max_length: 64, sensitivity: "sensitive", persistence: "conversation"},
    source: {type: "string", max_length: 64, sensitivity: "public", persistence: "conversation", default: "Synthetic value"},
    entries: {type: "array", items: {type: "string", maxLength: 64}, max_items: 4,
      sensitivity: "public", persistence: "conversation", default: ["Synthetic value"]},
  };
  definition.nodes.start = {type: "menu", message: "end", choices: kind === "list" ? [] : [{
    id: "choose", label: "Choose", target: "end",
    [kind]: {private_value: kind === "assign" ? "Synthetic value" : "source"},
  }], ...(kind === "list" ? {list: {
    variable: "entries", selected_variable: "private_value", target: "end", empty_target: "end",
  }} : {})};
  return definition;
};

describe("customer menu operation authority", () => {
  it("allows tighter approved public list counts without allowing broader counts or changed sources", () => {
    const definition = menuWriteDefinition("list");
    definition.variables.private_value.sensitivity = "public";
    const previous = parseExperience(definition);
    const menu = publication([]);
    const policy = [{publication_digest: "a".repeat(64), fields: ["unrelated_private_value"]}];
    definition.variables.entries.max_items = 3;
    menu.version.definition = canonicalJson(definition);
    expect(approvedMenuOperations(menu, [], [], policy, [previous])).toBe(true);
    definition.variables.entries.max_items = 5;
    menu.version.definition = canonicalJson(definition);
    expect(approvedMenuOperations(menu, [], [], policy, [previous])).toBe(false);
    definition.variables.entries.max_items = 3;
    definition.variables.entries.items.maxLength = 32;
    menu.version.definition = canonicalJson(definition);
    expect(approvedMenuOperations(menu, [], [], policy, [previous])).toBe(false);
  });
  it.each(["list", "assign", "assign_from"] as const)(
    "rejects same-name and renamed public %s destinations under retained privacy", kind => {
      const definition = menuWriteDefinition(kind);
      const previous = parseExperience(definition);
      const policy = [{publication_digest: digest(definition), fields: ["private_value"]}];
      const menu = publication([]);
      for (const variable of ["private_value", "renamed_value"]) {
        const successor = structuredClone(definition);
        successor.variables[variable] = {...successor.variables.private_value, sensitivity: "public"};
        if (kind === "list") successor.nodes.start.list.selected_variable = variable;
        else successor.nodes.start.choices[0][kind] = {[variable]: kind === "assign" ? "Synthetic value" : "source"};
        menu.version.definition = canonicalJson(successor);
        expect(approvedMenuOperations(menu, [], [], policy, [previous])).toBe(false);
        successor.variables[variable].sensitivity = "sensitive";
        menu.version.definition = canonicalJson(successor);
        expect(approvedMenuOperations(menu, [], [], policy, [previous])).toBe(true);
      }
    },
  );
  it.each(["list", "assign", "assign_from"] as const)(
    "preserves approved public %s mappings while rejecting new mappings", kind => {
      const definition = menuWriteDefinition(kind);
      definition.variables.private_value.sensitivity = "public";
      const previous = parseExperience(definition);
      const policy = [{publication_digest: "a".repeat(64), fields: ["unrelated_private_value"]}];
      const menu = publication([]);
      definition.messages.end = "Updated presentation";
      menu.version.definition = canonicalJson(definition);
      expect(approvedMenuOperations(menu, [], [], policy, [previous])).toBe(true);
      definition.variables.renamed_value = {...definition.variables.private_value};
      if (kind === "list") definition.nodes.start.list.selected_variable = "renamed_value";
      else definition.nodes.start.choices[0][kind] = {renamed_value: kind === "assign" ? "Synthetic value" : "source"};
      menu.version.definition = canonicalJson(definition);
      expect(approvedMenuOperations(menu, [], [], policy, [previous])).toBe(false);
      expect(approvedMenuOperations(menu, [])).toBe(true);
    },
  );
  it("preserves previously approved public collects while rejecting renamed or weakened mappings", () => {
    const menu = publication([]);
    const definition = JSON.parse(menu.version.definition);
    definition.entry = "collect";
    definition.variables = {
      contact: {type: "string", max_length: 64, sensitivity: "public", persistence: "conversation"},
      private_value: {type: "string", max_length: 64, sensitivity: "sensitive", persistence: "conversation"},
    };
    definition.nodes.collect = {type: "collect", message: "end", variable: "contact", next: "end"};
    const previous = parseExperience(definition);
    const policy = [{publication_digest: digest(definition), fields: ["private_value"]}];
    definition.messages.end = "Updated end message";
    menu.version.definition = canonicalJson(definition);
    expect(approvedMenuOperations(menu, [], [], policy, [previous])).toBe(true);
    definition.variables.contact.max_length = 128;
    menu.version.definition = canonicalJson(definition);
    expect(approvedMenuOperations(menu, [], [], policy, [previous])).toBe(false);
    definition.variables.renamed = definition.variables.contact;
    definition.nodes.collect.variable = "renamed";
    menu.version.definition = canonicalJson(definition);
    expect(approvedMenuOperations(menu, [], [], policy, [previous])).toBe(false);
  });
  it.each(["pin", "renamed_input"])("rejects a public %s collect under retained PIN privacy even without actions", variable => {
    const menu = publication([]);
    const definition = JSON.parse(menu.version.definition);
    definition.entry = "collect";
    definition.variables = {[variable]: {type: "string", max_length: 64, sensitivity: "public", persistence: "conversation"}};
    definition.nodes.collect = {type: "collect", message: "end", variable, next: "end"};
    menu.version.definition = canonicalJson(definition);
    const protectedIntegrations = integrations.map(item => ({...item, sensitive_inputs: ["pin"]}));
    expect(approvedMenuOperations(menu, protectedIntegrations)).toBe(false);
    expect(approvedMenuOperations(menu, protectedIntegrations.map(item => ({...item, tenant_id: "other"})))).toBe(true);
    expect(approvedMenuOperations(menu, integrations)).toBe(true);
    definition.variables[variable].sensitivity = "sensitive";
    menu.version.definition = canonicalJson(definition);
    expect(approvedMenuOperations(menu, protectedIntegrations)).toBe(true);
  });
  it("requires previously approved public collects, not mappings introduced by a successor", () => {
    const protectedCapability = {...capability, inputs: {...capability.inputs,
      properties: {pin: {type: "string", maxLength: 64}, contact: {type: "string", maxLength: 64}}, required: ["pin"]}};
    const menu = publication([protectedCapability]);
    const definition = JSON.parse(menu.version.definition);
    definition.entry = "collect";
    definition.variables = {
      contact: {type: "string", max_length: 64, sensitivity: "public", persistence: "conversation"},
      private_pin: {type: "string", max_length: 64, sensitivity: "sensitive", persistence: "conversation", default: ""},
    };
    definition.capability_refs = {read: {id: capability.id, version: capability.contract_version}};
    definition.nodes.collect = {type: "collect", message: "end", variable: "contact", next: "read"};
    definition.nodes.read = {type: "action", message: "end", capability: "read", inputs: {pin: "private_pin"}, outputs: {},
      authorization: {permission: "business.read"}, confirmation_required: false, success: "end", failure: "end"};
    menu.version.definition = canonicalJson(definition);
    const protectedIntegrations = integrations.map(item => ({...item,
      capability_digest: digest(protectedCapability), sensitive_inputs: ["pin"]}));
    const grants = [{
      capability_id: capability.id, version: capability.contract_version, permission: "business.read", risks: ["R0" as const],
    }];
    expect(approvedMenuOperations(menu, protectedIntegrations, grants)).toBe(false);
    definition.nodes.read.inputs.contact = "contact";
    menu.version.definition = canonicalJson(definition);
    expect(approvedMenuOperations(menu, protectedIntegrations, grants)).toBe(false);
    expect(approvedMenuOperations(menu, protectedIntegrations, grants, [], [parseExperience(definition)])).toBe(true);
    const previouslyPrivate = structuredClone(definition);
    previouslyPrivate.nodes.collect.variable = "private_pin";
    expect(approvedMenuOperations(menu, protectedIntegrations, grants, [], [parseExperience(previouslyPrivate)])).toBe(false);
    expect(approvedMenuOperations(menu, protectedIntegrations, grants, [{
      publication_digest: "b".repeat(64), fields: ["contact"],
    }])).toBe(false);
  });
  it.each(["same", "renamed", "removed"])("rejects a %s sensitive action-output downgrade", kind => {
    const approvedCapability = {...capability, outputs: {...capability.outputs,
      properties: {result: {type: "string", maxLength: 64}}, required: ["result"]}};
    const menu = publication([approvedCapability]);
    const definition = JSON.parse(menu.version.definition);
    definition.entry = "read";
    definition.variables = {private_result: {
      type: "string", max_length: 64, sensitivity: "sensitive", persistence: "conversation",
    }};
    definition.capability_refs = {read: {id: capability.id, version: capability.contract_version}};
    definition.nodes.read = {type: "action", message: "end", capability: "read", inputs: {},
      outputs: {result: "private_result"}, authorization: {permission: "business.read"},
      confirmation_required: false, success: "end", failure: "end"};
    const previous = parseExperience(definition);
    const variable = kind === "renamed" ? "public_result" : "private_result";
    definition.variables[variable] = {...definition.variables.private_result, sensitivity: "public"};
    definition.nodes.read.outputs = kind === "removed" ? {} : {result: variable};
    menu.version.definition = canonicalJson(definition);
    const registrations = integrations.map(item => ({...item, capability_digest: digest(approvedCapability)}));
    const grants = [{
      capability_id: capability.id, version: capability.contract_version, permission: "business.read", risks: ["R0" as const],
    }];
    expect(approvedMenuOperations(menu, registrations, grants, [{
      publication_digest: "a".repeat(64), fields: ["private_result"],
    }], [previous])).toBe(false);
    if (kind !== "removed") {
      definition.variables[variable].sensitivity = "sensitive";
      menu.version.definition = canonicalJson(definition);
      expect(approvedMenuOperations(menu, registrations, grants, [], [previous])).toBe(true);
    }
  });
  it.each(["capability_digest", "publication_digest"] as const)(
    "rejects aliased public collects under retained %s privacy without an integration", key => {
      const menu = publication([]);
      const definition = JSON.parse(menu.version.definition);
      definition.entry = "collect";
      definition.variables = {renamed_input: {type: "string", max_length: 64, sensitivity: "public", persistence: "conversation"}};
      definition.nodes.collect = {type: "collect", message: "end", variable: "renamed_input", next: "end"};
      menu.version.definition = canonicalJson(definition);
      const policy = key === "capability_digest" ? {capability_digest: "a".repeat(64), fields: ["previous_input"]}
        : {publication_digest: "a".repeat(64), fields: ["previous_input"]};
      expect(approvedMenuOperations(menu, [], [], [policy])).toBe(false);
      definition.variables.renamed_input.sensitivity = "sensitive";
      menu.version.definition = canonicalJson(definition);
      expect(approvedMenuOperations(menu, [], [], [policy])).toBe(true);
  });
  it("budgets visible ordinals rather than hidden alphabetic choice IDs", () => {
    const menu = publication([]);
    const definition = JSON.parse(menu.version.definition);
    definition.entry = "start";
    definition.messages.start = "x".repeat(3000);
    definition.nodes.start = {type: "menu", message: "start", choices: Array.from({length: 16}, (_, index) => ({
      id: "a".repeat(62) + String(index).padStart(2, "0"), label: "x", target: "end",
    }))};
    menu.version.definition = canonicalJson(definition);
    expect(() => validateChannelPresentation(menu.version, {}, {start: 4096, end: 4096}, 256)).not.toThrow();
    expect(renderUssd({type: "menu", node_id: "start", message: definition.messages.start, locale: "en",
      choices: definition.nodes.start.choices.map((choice: {id: string; label: string}) => ({...choice, enabled: true}))})
      .USSD_BODY).toHaveLength(3087);
    definition.schema_version = "1.2";
    definition.variables = {gate: {type: "boolean", default: false, sensitivity: "public", persistence: "conversation"}};
    definition.messages.start = "x".repeat(3800);
    definition.nodes.start.choices = [
      ...Array.from({length: 5}, (_, index) => ({id: "1".repeat(63) + index, label: "x", target: "end"})),
      {id: "hidden", label: "Hidden", target: "end", when: {variable: "gate", equals: true}},
    ];
    menu.version.definition = canonicalJson(definition);
    expect(() => validateChannelPresentation(menu.version, {}, {start: 4096, end: 4096}, 256))
      .toThrow("CHANNEL_RENDER_LIMIT");
  });
  it.each([["scalar", 120], ["object", 120], ["scalar", 10], ["object", 10]] as const)(
    "budgets generated %s list labels from their %s-character schema", (kind, width) => {
      const menu = publication([]);
      const definition = JSON.parse(menu.version.definition);
      definition.schema_version = "1.3";
      definition.entry = "start";
      definition.messages.start = "x".repeat(400);
      definition.variables = {
        selected: {type: "string", max_length: 120, sensitivity: "public", persistence: "conversation"},
        entries: {type: "array", max_items: 30, sensitivity: "public", persistence: "conversation",
          items: kind === "scalar" ? {type: "string", maxLength: width} : {
            type: "object", properties: {code: {type: "string", maxLength: 2}, title: {type: "string", maxLength: width}},
            required: ["code", "title"], additionalProperties: false,
          },
          default: Array.from({length: 30}, (_, index) => kind === "scalar" ? String(index).padEnd(width, "x")
            : {code: String(index), title: String(index).padEnd(width, "x")}),
        },
      };
      definition.nodes.start = {type: "menu", message: "start", choices: [], list: {
        variable: "entries", selected_variable: "selected", target: "end", empty_target: "end",
        ...(kind === "object" ? {label_field: "title", value_field: "code"} : {}),
      }};
      menu.version.definition = canonicalJson(definition);
      const validate = () => validateChannelPresentation(menu.version, {}, {start: 4096, end: 4096}, 256);
      if (width === 120) expect(validate).toThrow("CHANNEL_RENDER_LIMIT");
      else expect(validate).not.toThrow();
    },
  );
  it("excludes all confirmation arguments only when the transport omits them", () => {
    const menu = publication([capability]);
    const definition = JSON.parse(menu.version.definition);
    definition.entry = "collect";
    definition.variables = {
      first: {type: "string", max_length: 4096, sensitivity: "sensitive", persistence: "conversation"},
      second: {type: "string", max_length: 4096, default: "Public argument", sensitivity: "public", persistence: "conversation"},
    };
    definition.capability_refs = {read: {id: capability.id, version: capability.contract_version}};
    definition.nodes.collect = {type: "collect", message: "end", variable: "first", next: "action"};
    definition.nodes.action = {type: "action", message: "end", capability: "read",
      inputs: {first: "first", second: "second"}, outputs: {}, authorization: {permission: "business.read"},
      confirmation_required: true, success: "end", failure: "end"};
    menu.version.definition = canonicalJson(definition);
    const limits = {collect: 4096, action: 4096, end: 4096};
    expect(() => validateChannelPresentation(menu.version, {}, limits, 256, {confirmationInputs: false})).not.toThrow();
    expect(() => validateChannelPresentation(menu.version, {}, limits, 256, {confirmationInputs: true}))
      .toThrow("CHANNEL_RENDER_LIMIT");
  });
  it.each(["numeric choice IDs", "confirmation inputs", "schema 1.3 interpolation"])("rejects oversized bounded presentation including %s", kind => {
    const menu = publication([capability]);
    const definition = JSON.parse(menu.version.definition);
    definition.entry = "start";
    if (kind === "numeric choice IDs") {
      definition.messages.end = "x".repeat(3800);
      definition.nodes.start = {type: "menu", message: "end", choices: Array.from({length: 5}, (_, index) => ({
        id: "1".repeat(63) + index, label: "x", target: "end",
      }))};
    } else if (kind === "confirmation inputs") {
      definition.variables = Object.fromEntries(["first", "second"].map(name => [name, {
        type: "string", sensitivity: "public", persistence: "conversation",
        max_length: 2048, default: "x".repeat(2048),
      }]));
      definition.capability_refs = {read: {id: capability.id, version: capability.contract_version}};
      definition.nodes.start = {type: "action", message: "end", capability: "read",
        inputs: {first: "first", second: "second"}, outputs: {}, authorization: {permission: "business.read"},
        confirmation_required: true, success: "end", failure: "end"};
      menu.version.capabilities = canonicalJson([{...capability, inputs: {
        type: "object", properties: {first: {type: "string", maxLength: 2048}, second: {type: "string", maxLength: 2048}},
        required: ["first", "second"], additionalProperties: false,
      }}]);
    } else {
      definition.schema_version = "1.3";
      definition.variables = {body: {type: "string", sensitivity: "public", persistence: "conversation",
        max_length: 300, default: "x".repeat(300)}};
      definition.messages.end = "{body}".repeat(16);
      definition.nodes.start = {type: "menu", message: "end", choices: [{id: "1", label: "Finish", target: "end"}]};
    }
    menu.version.definition = canonicalJson(definition);
    expect(() => validateChannelPresentation(menu.version, {}, {start: 4096, end: 4096}, 256))
      .toThrow("CHANNEL_RENDER_LIMIT");
  });
  it("merges privacy policies by digest and retains the union of distinct fields", () => {
    const capability_digest = "a".repeat(64), publication_digest = "b".repeat(64);
    expect(mergeMenuSensitiveInputs([{capability_digest, fields: ["first", "shared"]}],
      [{capability_digest, fields: ["shared", "second"]}, {publication_digest, fields: ["declared"]}])).toEqual([
      {capability_digest, fields: ["first", "shared", "second"]}, {publication_digest, fields: ["declared"]},
    ]);
  });
  it.each([{value: "private default"}, {value: 0}, {value: false}, {value: []}])(
    "rejects unsupported sensitive default %j before activation", ({value}) => {
    const menu = publication([]);
    const definition = JSON.parse(menu.version.definition);
    definition.schema_version = Array.isArray(value) ? "1.3" : "1.1";
    definition.variables = {private_value: {
      type: Array.isArray(value) ? "array" : typeof value === "number" ? "integer" : typeof value,
      ...(Array.isArray(value) ? {items: {type: "string", maxLength: 64}, max_items: 4}
        : typeof value === "string" ? {max_length: 64}
        : typeof value === "number" ? {minimum: 0, maximum: 10} : {}),
      sensitivity: "sensitive", persistence: "conversation", default: value,
    }};
    menu.version.definition = canonicalJson(definition);
    expect(approvedMenuOperations(menu, [])).toBe(false);
    if (typeof value === "string") {
      definition.variables.private_value.default = "";
      menu.version.definition = canonicalJson(definition);
      expect(approvedMenuOperations(menu, [])).toBe(true);
    }
    delete definition.variables.private_value.default;
    menu.version.definition = canonicalJson(definition);
    expect(approvedMenuOperations(menu, [])).toBe(true);
  });
  it("protects sensitive defaults, choice assignments and list selections in a capability-free menu", () => {
    const menu = publication([]);
    const definition = JSON.parse(menu.version.definition);
    definition.schema_version = "1.3";
    const variable = {type: "string", sensitivity: "sensitive", persistence: "conversation", max_length: 64};
    definition.variables = {
      choice_value: variable, list_value: variable,
      default_value: {...variable, default: "Synthetic private default"},
      public_value: {...variable, sensitivity: "public"},
      entries: {type: "array", items: {type: "string", maxLength: 64},
        max_items: 4, sensitivity: "public", persistence: "conversation", default: ["Synthetic selection"]},
    };
    definition.entry = "choice";
    definition.nodes.choice = {type: "menu", message: "end", choices: [{
      id: "choose", label: "Choose", target: "list", assign: {choice_value: "Synthetic assignment"},
    }]};
    definition.nodes.list = {type: "menu", message: "end", choices: [],
      list: {variable: "entries", selected_variable: "list_value", target: "end", empty_target: "end"}};
    menu.version.definition = canonicalJson(definition);
    expect(menuSensitiveInputs(menu, [])).toEqual([{
      publication_digest: digest(definition), fields: ["choice_value", "default_value", "list_value"],
    }]);
  });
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
    }, {
      publication_digest: digest(JSON.parse(menu.version.definition)), fields: ["renamed-pin"],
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
    definition.nodes.read.authorization.permission = "business.read";
    menu.version.definition = canonicalJson(definition);
    const protectedCapability = {...capability,
      inputs: {...capability.inputs, properties: {query: {type: "string", maxLength: 64}}, required: ["query"]},
      outputs: {...capability.outputs, properties: {reply: {type: "string", maxLength: 64}}, required: ["reply"]}};
    menu.version.capabilities = canonicalJson([protectedCapability]);
    const protectedIntegrations = integrations.map(item => ({...item,
      capability_digest: digest(protectedCapability), sensitive_inputs: ["query"]}));
    expect(approvedMenuOperations(menu, protectedIntegrations, grants)).toBe(false);
    definition.variables = {entry_value: {type: "string", sensitivity: "public", persistence: "conversation", max_length: 64}};
    definition.nodes.read.inputs = {query: "entry_value"};
    menu.version.definition = canonicalJson(definition);
    expect(approvedMenuOperations(menu, protectedIntegrations, grants)).toBe(false);
    definition.variables.entry_value.sensitivity = "sensitive";
    menu.version.definition = canonicalJson(definition);
    expect(approvedMenuOperations(menu, protectedIntegrations, grants)).toBe(true);
    definition.nodes.read.outputs = {reply: "entry_value"};
    menu.version.definition = canonicalJson(definition);
    expect(menuSensitiveInputs(menu, integrations)).toEqual([{
      publication_digest: digest(JSON.parse(menu.version.definition)), fields: ["entry_value"],
    }]);
  });
});
