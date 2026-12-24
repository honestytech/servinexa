import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import {
  canonicalJson,
  parseExperienceDraft,
  parseJson,
  type ExperienceDocument,
  validatePayload,
  type ObjectSchema,
} from "@servinexa/contracts";
import { apiTemplate } from "../lib/api-templates";
import { randomMockResponse } from "../lib/mock-values";
import {
  compileOpenApi,
  importOpenApiOperation,
  readOpenApi,
} from "../lib/openapi";
import {
  apiInputReadiness,
  requireApiInputs,
} from "../lib/api-input-readiness";

const yaml = readFileSync("../demos/external-request.openapi.yaml", "utf8");
const demo = JSON.parse(
  readFileSync("../demos/api-directed-process.mock.json", "utf8"),
);
const document = (): ExperienceDocument => ({
  definition: canonicalJson(parseExperienceDraft(demo.experience)),
  capabilities: canonicalJson(demo.capabilities, false),
  canvas: { positions: {}, names: {} },
});

it("validates request/response templates against their imported contract without changing it", () => {
  const source = readOpenApi(yaml);
  const { capability } = compileOpenApi(source, source.operations[0]!);
  const before = canonicalJson(capability);
  expect(apiTemplate('{"status":"accepted"}', capability.outputs)).toBe(
    '{"status":"accepted"}',
  );
  expect(
    apiTemplate('{"external_reference":"SYNTHETIC-001"}', capability.inputs),
  ).toContain("SYNTHETIC-001");
  expect(() =>
    apiTemplate('{"status":"unsupported"}', capability.outputs),
  ).toThrow();
  expect(() =>
    apiTemplate('{"unknown":"value"}', capability.outputs),
  ).toThrow();
  expect(() =>
    apiTemplate('{"status":{"nested":true}}', capability.outputs),
  ).toThrow();
  expect(() => apiTemplate("{}", capability.inputs)).toThrow();
  expect(canonicalJson(capability)).toBe(before);
});

it("generates valid mock outputs within enum, zero-length string, float and exact int64 constraints", () => {
  const schema: ObjectSchema = {
    type: "object",
    additionalProperties: false,
    required: ["status", "reference", "amount", "ratio", "enabled", "empty"],
    properties: {
      status: { type: "string", maxLength: 8, enum: ["accepted", "review"] },
      reference: { type: "string", minLength: 20, maxLength: 20 },
      empty: { type: "string", maxLength: 0 },
      amount: {
        type: "integer",
        minimum: 9223372036854775805n,
        maximum: 9223372036854775807n,
      },
      ratio: { type: "number", minimum: -0.5, maximum: 0.5 },
      enabled: { type: "boolean" },
    },
  };
  for (let attempt = 0; attempt < 8; attempt++) {
    const response = parseJson(randomMockResponse(schema));
    expect(() =>
      validatePayload(schema, response as Record<string, never>),
    ).not.toThrow();
    expect(response).toMatchObject({
      reference: expect.stringMatching(/^[A-Z2-9]{20}$/),
      empty: "",
    });
  }
});

it("imports an OpenAPI YAML operation, local response references, authentication and required variables without fabricated values", () => {
  const source = readOpenApi(yaml);
  const imported = compileOpenApi(source, source.operations[0]!);
  expect(imported.capability).toMatchObject({
    id: "getExternalRequest",
    contract_version: "1.0",
    inputs: {
      required: ["external_reference"],
      properties: { locale: { enum: ["en", "fr"] } },
    },
    outputs: {
      required: ["status"],
      properties: { status: { enum: ["accepted", "review"] } },
    },
    execution: {
      method: "GET",
      path: "/external-requests/{external_reference}",
    },
  });

  expect(imported.connection).toMatchObject({
    baseUrl: "https://provider.test/v1",
    auth: "bearer",
    locations: { external_reference: "path", locale: "query" },
  });
  const next = importOpenApiOperation(document(), imported.capability);
  const definition = parseExperienceDraft(parseJson(next.definition));
  expect(definition.variables.external_reference).toEqual({
    type: "string",
    sensitivity: "internal",
    persistence: "conversation",
    min_length: 1,
    max_length: 64,
  });
  expect(definition.variables.external_reference).not.toHaveProperty("default");
  expect(definition.capability_refs.getExternalRequest).toEqual({
    id: "getExternalRequest",
    version: "1.0",
  });
  expect(
    JSON.parse(importOpenApiOperation(next, imported.capability).capabilities),
  ).toHaveLength(2);
});

it("preserves public import evidence during reimport and rejects a connection for another capability", () => {
  const source = readOpenApi(yaml);
  const imported = compileOpenApi(source, source.operations[0]!);
  const next = importOpenApiOperation(
    document(),
    imported.capability,
    imported.connection,
  );
  expect(importOpenApiOperation(next, imported.capability).api_imports).toEqual(
    {
      [imported.connection.capabilityKey]: imported.connection.openapi,
    },
  );
  expect(() =>
    importOpenApiOperation(document(), imported.capability, {
      ...imported.connection,
      capabilityKey: "different:1.0",
    }),
  ).toThrow("does not match");
});

it.each(["version", "endpoint"])(
  "updates the same operation's %s while preserving nodes and replacing stale connection references",
  (change) => {
    const source = readOpenApi(yaml);
    const first = compileOpenApi(source, source.operations[0]!);
    const previous = importOpenApiOperation(
      document(),
      first.capability,
      first.connection,
    );
    const definition = parseExperienceDraft(parseJson(previous.definition));
    definition.capability_refs.external = {
      id: first.capability.id,
      version: first.capability.contract_version,
    };
    const node = definition.nodes.decide;
    if (node?.type !== "action") throw new Error("Action fixture");
    node.capability = "external";
    node.inputs = { external_reference: "reference" };
    node.outputs = { status: "status" };
    definition.variables.status = {
      type: "string",
      max_length: 32,
      sensitivity: "internal",
      persistence: "conversation",
    };
    previous.definition = canonicalJson(definition);
    previous.api_connections = {
      [first.connection.capabilityKey]: "a".repeat(32),
    };
    const updated = readOpenApi(
      change === "version"
        ? canonicalJson({
            ...source.specification,
            info: { title: "Updated public API", version: "2.0" },
          })
        : yaml.replaceAll("/external-requests/", "/updated-requests/"),
    );
    const next = compileOpenApi(updated, updated.operations[0]!);
    const result = importOpenApiOperation(
      previous,
      next.capability,
      next.connection,
    );
    const flow = parseExperienceDraft(parseJson(result.definition));
    expect(flow.nodes.decide).toEqual(node);
    expect(flow.capability_refs.external?.version).toBe(
      next.capability.contract_version,
    );
    expect(
      (parseJson(result.capabilities) as { id: string }[]).filter(
        (cap) => cap.id === next.capability.id,
      ),
    ).toHaveLength(1);
    expect(result.api_imports).toEqual({
      [next.connection.capabilityKey]: next.connection.openapi,
    });
    expect(result.api_connections).toEqual({});
    expect(previous.api_connections[first.connection.capabilityKey]).toBe(
      "a".repeat(32),
    );
  },
);

it("imports JSON request bodies with exact int64 limits and does not weaken safety on reimport", () => {
  const source = readOpenApi(`{
    "openapi":"3.1.0","info":{"title":"Payments","version":"2.1.4"},
    "paths":{"/payments":{"post":{"operationId":"createPayment",
      "requestBody":{"required":true,"content":{"application/json":{"schema":{"type":"object","required":["amount"],
        "properties":{"amount":{"type":"integer","format":"int64","minimum":1,"maximum":9223372036854775807}}}}}},
      "responses":{"201":{"description":"Payment created","content":{"application/json":{"schema":{"type":"object",
        "required":["reference"],"properties":{"reference":{"type":"string","maxLength":64}}}}}}}
    }}}
  }`);
  const imported = compileOpenApi(source, source.operations[0]!);
  expect(imported.capability.inputs.properties.amount!.maximum).toBe(
    9223372036854775807n,
  );
  expect(imported.connection.locations).toEqual({ amount: "body" });
  const strict = {
    ...imported.capability,
    policy: {
      effect: "write" as const,
      risk: "R3" as const,
      confirmation_required: true,
    },
  };
  const first = importOpenApiOperation(document(), strict);
  const next = importOpenApiOperation(first, imported.capability);
  expect(
    (parseJson(next.capabilities) as (typeof strict)[]).find(
      (item) => item.id === strict.id,
    )!.policy,
  ).toEqual(strict.policy);
});

it.each([
  [
    yaml.replace(
      "#/components/schemas/RequestStatus",
      "https://provider.test/schema.json",
    ),
    /references/,
  ],
  [
    yaml.replace(
      "type: string\n            minLength",
      "type: array\n            minLength",
    ),
    /scalar/,
  ],
  [yaml.replace("scheme: bearer", "scheme: digest"), /authentication/],
])(
  "reports unsupported contracts rather than silently dropping constraints",
  (text, error) => {
    const source = readOpenApi(text);
    expect(() => compileOpenApi(source, source.operations[0]!)).toThrow(error);
  },
);

it("rejects a route bypassing required collection even when a collect step exists elsewhere", () => {
  const value = document();
  const definition = parseExperienceDraft(parseJson(value.definition));
  definition.entry = "start";
  definition.nodes.start = {
    type: "menu",
    message: "request",
    choices: [
      { id: "1", label: "Collect", target: "request" },
      { id: "2", label: "Bypass", target: "decide" },
    ],
  };
  value.definition = canonicalJson(definition);
  expect(
    apiInputReadiness(value).find(
      (item) => item.node === "decide" && item.field === "reference",
    )?.ready,
  ).toBe(false);
  expect(() => requireApiInputs(value)).toThrow(/every route/);
  definition.nodes.start.choices.pop();
  value.definition = canonicalJson(definition);
  expect(apiInputReadiness(value).every((item) => item.ready)).toBe(true);
  expect(() => requireApiInputs(value)).not.toThrow();
});

it("does not mistake declarations, optional mapped inputs or incompatible defaults for collected values", () => {
  const value = document();
  const definition = parseExperienceDraft(parseJson(value.definition));
  definition.entry = "decide";
  value.definition = canonicalJson(definition);
  expect(() => requireApiInputs(value)).toThrow();
  definition.variables.reference!.default = "EXPLICIT-123";
  value.definition = canonicalJson(definition);
  expect(() => requireApiInputs(value)).not.toThrow();
  definition.variables.reference = {
    type: "boolean",
    sensitivity: "internal",
    persistence: "conversation",
    default: true,
  };
  value.definition = canonicalJson(definition);
  expect(() => requireApiInputs(value)).toThrow();
});

it("does not treat a failed or optional API output as guaranteed input to the next API", () => {
  const value = document();
  const definition = parseExperienceDraft(parseJson(value.definition));
  const next = definition.nodes.decide;
  if (next?.type !== "action") throw new Error("Missing action fixture");
  const capability = {
    ...demo.capabilities[0],
    id: "preload",
    inputs: {
      type: "object",
      properties: {},
      required: [],
      additionalProperties: false,
    },
  };
  definition.capability_refs.preload = {
    id: "preload",
    version: capability.contract_version,
  };
  definition.nodes.preload = {
    ...next,
    capability: "preload",
    inputs: {},
    outputs: { message: "reference" },
    success: "decide",
    failure: "decide",
  };
  delete definition.nodes.preload.routing;
  definition.entry = "preload";
  value.capabilities = canonicalJson([...demo.capabilities, capability], false);
  value.definition = canonicalJson(definition);
  expect(
    apiInputReadiness(value).find((item) => item.node === "decide")?.ready,
  ).toBe(false);
  definition.nodes.preload.failure = "failed";
  value.definition = canonicalJson(definition);
  expect(
    apiInputReadiness(value).find((item) => item.node === "decide")?.ready,
  ).toBe(true);
  capability.outputs = { ...capability.outputs, required: ["next_node"] };
  value.capabilities = canonicalJson([...demo.capabilities, capability], false);
  expect(
    apiInputReadiness(value).find((item) => item.node === "decide")?.ready,
  ).toBe(false);
});

it.each([
  { version: "1.3", initialized: "default", route: "success", ready: false },
  { version: "1.3", initialized: "collect", route: "routing", ready: false },
  { version: "1.1", initialized: "default", route: "success", ready: true },
  { version: "1.2", initialized: "collect", route: "routing", ready: true },
  { version: "1.3", initialized: "default", route: "failure", ready: true },
  { version: "1.3", initialized: "collect", route: "failure", ready: true },
] as const)(
  "checks previously $initialized input after a schema $version optional output's $route route",
  ({ version, initialized, route, ready }) => {
    const value = document();
    const definition = parseExperienceDraft(parseJson(value.definition));
    const next = definition.nodes.decide;
    const collect = definition.nodes.request;
    const reference = definition.variables.reference;
    if (
      next.type !== "action" ||
      collect.type !== "collect" ||
      !reference ||
      reference.type === "array"
    )
      throw new Error("Missing scalar HTTP fixture");
    definition.schema_version = version;
    if (version === "1.1") {
      definition.navigation = { history_return: false };
      delete next.routing;
    }
    const capability = {
      ...demo.capabilities[0],
      id: "preload",
      inputs: {
        type: "object",
        properties: {},
        required: [],
        additionalProperties: false,
      },
      outputs: { ...demo.capabilities[0].outputs, required: ["next_node"] },
    };
    definition.capability_refs.preload = {
      id: "preload",
      version: capability.contract_version,
    };
    const preload = (definition.nodes.preload = {
      ...next,
      capability: "preload",
      inputs: {},
      outputs: { message: "reference" },
      success: route === "success" ? "decide" : "failed",
      failure: route === "failure" ? "decide" : "failed",
    });
    delete preload.routing;
    if (route === "routing")
      preload.routing = {
        output: "next_node",
        targets: { accepted: "decide", review: "failed" },
      };
    if (initialized === "default") {
      reference.default = "PREVIOUS-REFERENCE";
      definition.entry = "preload";
    } else {
      collect.next = "preload";
    }
    value.capabilities = canonicalJson(
      [...demo.capabilities, capability],
      false,
    );
    value.definition = canonicalJson(definition);
    expect(
      apiInputReadiness(value).find((item) => item.node === "decide")?.ready,
    ).toBe(ready);
    if (ready) expect(() => requireApiInputs(value)).not.toThrow();
    else expect(() => requireApiInputs(value)).toThrow(/every route/);
  },
);

it.each([
  { version: "1.3", entry: "action", loop: "success", ready: false },
  { version: "1.3", entry: "menu", loop: "success", ready: false },
  { version: "1.3", entry: "menu", loop: "routing", ready: false },
  { version: "1.3", entry: "menu", loop: "collect", ready: true },
  { version: "1.2", entry: "menu", loop: "success", ready: true },
  { version: "1.3", entry: "action", loop: "none", ready: true },
] as const)(
  "checks initial defaults across a schema $version $loop loop into an $entry entry",
  ({ version, entry, loop, ready }) => {
    const value = document();
    const definition = parseExperienceDraft(parseJson(value.definition));
    const action = definition.nodes.decide;
    const collect = definition.nodes.request;
    const reference = definition.variables.reference;
    if (
      action.type !== "action" ||
      collect.type !== "collect" ||
      !reference ||
      reference.type === "array"
    )
      throw new Error("Missing scalar HTTP fixture");
    definition.schema_version = version;
    reference.default = "INITIAL-REFERENCE";
    definition.entry = entry === "action" ? "decide" : "start";
    definition.nodes.start = {
      type: "menu",
      message: "request",
      choices: [{ id: "1", label: "Continue", target: "decide" }],
    };
    action.outputs = { message: "reference" };
    action.failure = "failed";
    delete action.routing;
    action.success =
      loop === "none"
        ? "accepted"
        : loop === "collect"
          ? "request"
          : definition.entry;
    if (loop === "collect") collect.next = definition.entry;
    if (loop === "routing") {
      action.success = "failed";
      action.routing = {
        output: "next_node",
        targets: { accepted: definition.entry, review: "failed" },
      };
    }
    value.capabilities = canonicalJson(
      [
        {
          ...demo.capabilities[0],
          outputs: { ...demo.capabilities[0].outputs, required: ["next_node"] },
        },
      ],
      false,
    );
    value.definition = canonicalJson(definition);
    expect(apiInputReadiness(value)).toEqual([
      { node: "decide", field: "reference", variable: "reference", ready },
    ]);
    if (ready) expect(() => requireApiInputs(value)).not.toThrow();
    else expect(() => requireApiInputs(value)).toThrow(/every route/);
  },
);

function dynamicListDocument() {
  const value = document();
  const definition = parseExperienceDraft(parseJson(value.definition));
  const action = definition.nodes.decide;
  if (action.type !== "action") throw new Error("Missing action fixture");
  const reference = definition.variables.reference;
  if (!reference || reference.type === "array")
    throw new Error("Missing scalar reference fixture");
  definition.schema_version = "1.3";
  definition.entry = "choose";
  definition.variables.references = {
    type: "array",
    items: { type: "string", minLength: 1, maxLength: 32 },
    max_items: 3,
    sensitivity: "public",
    persistence: "conversation",
  };
  definition.variables.empty_reference = {
    ...reference,
    default: "EMPTY",
  };
  definition.nodes.choose = {
    type: "menu",
    message: "request",
    choices: [],
    list: {
      variable: "references",
      selected_variable: "reference",
      target: "decide",
      empty_target: "empty_action",
    },
  };
  definition.nodes.empty_action = {
    ...action,
    inputs: { reference: "empty_reference" },
  };
  value.definition = canonicalJson(definition);
  return value;
}

it("recognizes HTTP actions on both dynamic-list routes and the selection's assigned variable", () => {
  const value = dynamicListDocument();
  expect(apiInputReadiness(value)).toEqual([
    { node: "decide", field: "reference", variable: "reference", ready: true },
    {
      node: "empty_action",
      field: "reference",
      variable: "empty_reference",
      ready: true,
    },
  ]);
  expect(() => requireApiInputs(value)).not.toThrow();
});

it.each(["separate empty action", "merged action"])(
  "does not initialize the selected variable on the dynamic-list empty route with a %s",
  (route) => {
    const value = dynamicListDocument();
    const definition = parseExperienceDraft(parseJson(value.definition));
    const empty = definition.nodes.empty_action;
    if (empty.type !== "action") throw new Error("Missing empty action");
    empty.inputs.reference = "reference";
    if (route === "merged action") {
      const menu = definition.nodes.choose;
      if (menu.type !== "menu" || !menu.list)
        throw new Error("Missing list menu");
      menu.list.empty_target = "decide";
      delete definition.nodes.empty_action;
    }
    value.definition = canonicalJson(definition);
    const checks = apiInputReadiness(value);
    if (route === "separate empty action") {
      expect(checks.find((item) => item.node === "decide")?.ready).toBe(true);
      expect(checks.find((item) => item.node === "empty_action")?.ready).toBe(
        false,
      );
    } else {
      expect(checks.find((item) => item.node === "decide")?.ready).toBe(false);
    }
    expect(() => requireApiInputs(value)).toThrow(/every route/);
  },
);
