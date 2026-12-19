import { expect, it } from "vitest";
import {
  canonicalJson,
  cloneJson,
  parseCapability,
  parseExperience,
  parseJson,
  parseState,
  safeResultSummary,
  signResult,
  type ArraySchema,
  type FlowValue,
  type InvocationRequest,
  type ScalarSchema,
  type Scalar,
} from "@servinexa/contracts";
import {
  requireState,
  safeStateSummary,
  TransitionEngine,
} from "../../packages/runtime/src/index.js";

const key = new Uint8Array(32).fill(7);
const text: ScalarSchema = { type: "string", maxLength: 120 };
const integer: ScalarSchema = {
  type: "integer",
  minimum: -9223372036854775808n,
  maximum: 9223372036854775807n,
};
const records: ArraySchema = {
  type: "array",
  maxItems: 30,
  items: {
    type: "object",
    properties: { id: integer, name: text },
    required: ["id", "name"],
    additionalProperties: false,
  },
};
function fixture(array: ArraySchema = records) {
  const capability = parseCapability({
    id: "lookup",
    contract_version: "1.0",
    inputs: {
      type: "object",
      properties: {},
      required: [],
      additionalProperties: false,
    },
    outputs: {
      type: "object",
      properties: { items: array, note: text },
      required: ["items"],
      additionalProperties: false,
    },
    execution: {
      kind: "http",
      integration_revision: "lookup.rev",
      method: "GET",
      path: "/items",
    },
    policy: { effect: "read", risk: "R0", confirmation_required: false },
  });
  const selected =
    array.items.type === "object" ? array.items.properties.id! : array.items;
  const definition = parseExperience({
    schema_version: "1.3",
    id: "list.flow",
    name: "API list",
    entry: "lookup",
    default_locale: "en",
    messages: {
      loading: "Loading",
      list: "Choose",
      review: "Selected {selected}",
      end: "Done",
      empty: "No choices",
      failed: "Failed",
    },
    variables: {
      items: {
        type: "array",
        items: array.items,
        max_items: array.maxItems,
        sensitivity: "public",
        persistence: "conversation",
      },
      selected: {
        ...(selected.type === "string"
          ? { type: "string", max_length: 120 }
          : selected),
        sensitivity: "public",
        persistence: "conversation",
      },
      note: {
        type: "string",
        max_length: 120,
        sensitivity: "internal",
        persistence: "conversation",
        default: "previous",
      },
    },
    capability_refs: { lookup: { id: "lookup", version: "1.0" } },
    nodes: {
      lookup: {
        type: "action",
        message: "loading",
        capability: "lookup",
        inputs: {},
        outputs: { items: "items", note: "note" },
        success: "list",
        failure: "failed",
        authorization: { permission: "lookup" },
        confirmation_required: false,
      },
      list: {
        type: "menu",
        message: "list",
        choices: [],
        list: {
          variable: "items",
          selected_variable: "selected",
          target: "review",
          empty_target: "empty",
          ...(array.items.type === "object"
            ? { label_field: "name", value_field: "id" }
            : {}),
        },
      },
      review: {
        type: "menu",
        message: "review",
        choices: [{ id: "done", label: "Done", target: "end" }],
      },
      end: { type: "end", message: "end" },
      empty: { type: "end", message: "empty" },
      failed: { type: "end", message: "failed" },
    },
  });
  const engine = new TransitionEngine(definition, {
    capabilities: [capability],
    result_key: key,
  });
  const pending = engine.initialize({ execution_id: "list.execution" });
  if (pending.status !== "pending") throw new Error("Expected lookup");
  return { capability, definition, engine, pending };
}
function result(
  request: InvocationRequest,
  outputs: Record<string, FlowValue>,
  status = "succeeded",
) {
  return signResult(
    {
      invocation_id: request.invocation_id,
      input_digest: request.input_digest,
      capability_digest: request.capability_digest,
      status,
      outputs,
    },
    key,
  );
}
const items = () =>
  parseJson(
    '[{"id":9223372036854775806,"name":"Second"},{"id":9007199254740993,"name":"First"}]',
  ) as Record<string, Scalar>[];

it("maps lossless record arrays, clears absent optional outputs and selects a typed scalar in API ordering", () => {
  const { engine, pending } = fixture();
  const receipt = result(pending.invocation, { items: items() });
  const menu = engine.acceptResult(pending.state, receipt);
  expect(menu).toMatchObject({
    status: "waiting",
    interaction: {
      type: "menu",
      choices: [
        { id: "list.1", label: "Second" },
        { id: "list.2", label: "First" },
        { id: "0" },
        { id: "00" },
      ],
    },
  });
  const state = requireState(menu);
  expect(state.values.note).toBeUndefined();
  expect(canonicalJson(state.values.items)).toContain("9007199254740993");
  const selected = engine.advance(state, {
    type: "selection",
    choice_id: "list.2",
  });
  expect(selected).toMatchObject({
    status: "waiting",
    state: { current_node: "review", values: { selected: 9007199254740993n } },
  });
  expect(engine.acceptResult(requireState(selected), receipt)).toEqual(
    selected,
  );
  expect(safeResultSummary(receipt).outputs.items).toBe("[redacted]");
  expect(canonicalJson(safeStateSummary(state))).not.toContain("Second");
});

it("restores the displayed snapshot on history Return despite subsequent source updates", () => {
  const { engine, pending } = fixture();
  const receipt = result(pending.invocation, { items: items() });
  const menu = engine.acceptResult(pending.state, receipt);
  const review = engine.advance(requireState(menu), {
    type: "selection",
    choice_id: "list.1",
  });
  const updated = cloneJson(requireState(review));
  updated.values.items = [{ id: 1, name: "Changed" }];
  const returned = engine.advance(updated, {
    type: "selection",
    choice_id: "0",
  });
  expect(returned).toMatchObject({
    status: "waiting",
    state: { current_node: "list" },
    interaction: {
      choices: [
        { id: "list.1", label: "Second" },
        { id: "list.2", label: "First" },
        { id: "0" },
        { id: "00" },
      ],
    },
  });
  const selected = engine.advance(requireState(returned), {
    type: "selection",
    choice_id: "list.2",
  });
  expect(requireState(selected).values.selected).toBe(9007199254740993n);
  expect(engine.resume(requireState(returned))).toEqual(returned);
  expect(engine.acceptResult(requireState(returned), receipt)).toEqual(
    returned,
  );
});

it("rebuilds an API menu after a new forward API result instead of retaining the previous list", () => {
  const source = fixture();
  const definition = cloneJson(source.definition);
  definition.variables.note!.sensitivity = "public";
  definition.messages.list = "Choose {note}";
  if (definition.nodes.review!.type !== "menu")
    throw new Error("Expected menu");
  definition.nodes.review!.choices.push({
    id: "refresh",
    label: "Refresh",
    target: "lookup",
  });
  const engine = new TransitionEngine(parseExperience(definition), {
    capabilities: [source.capability],
    result_key: key,
  });
  const pending = engine.initialize({ execution_id: "refresh.list" });
  if (pending.status !== "pending") throw new Error("Expected lookup");
  const menuA = engine.acceptResult(
    pending.state,
    result(pending.invocation, { items: items(), note: "A" }),
  );
  const review = engine.advance(requireState(menuA), {
    type: "selection",
    choice_id: "list.1",
  });
  const refresh = engine.advance(requireState(review), {
    type: "selection",
    choice_id: "refresh",
  });
  if (refresh.status !== "pending")
    throw new Error("Expected refreshed lookup");
  const receiptB = result(refresh.invocation, {
    items: [{ id: 42, name: "Refreshed B" }],
    note: "B",
  });
  const menuB = engine.acceptResult(refresh.state, receiptB);
  expect(menuB).toMatchObject({
    status: "waiting",
    interaction: {
      message: "Choose B",
      choices: [
        { id: "list.1", label: "Refreshed B" },
        { id: "0" },
        { id: "00" },
      ],
    },
  });
  expect(engine.resume(requireState(menuB))).toEqual(menuB);
  expect(engine.acceptResult(requireState(menuB), receiptB)).toEqual(menuB);
  const selectedB = engine.advance(requireState(menuB), {
    type: "selection",
    choice_id: "list.1",
  });
  expect(requireState(selectedB).values.selected).toBe(42);
  const changed = cloneJson(requireState(selectedB));
  changed.values.items = [{ id: 43, name: "Later C" }];
  delete changed.values.note;
  const returned = engine.advance(changed, {
    type: "selection",
    choice_id: "0",
  });
  expect(returned).toMatchObject({
    status: "waiting",
    interaction: {
      message: "Choose B",
      choices: [
        { id: "list.1", label: "Refreshed B" },
        { id: "0" },
        { id: "00" },
      ],
    },
  });
});

it.each(["empty", "missing"])(
  "rebuilds a %s list snapshot after an ordinary retry",
  (mode) => {
    const source = fixture();
    const capability = cloneJson(source.capability);
    if (mode === "missing") capability.outputs.required = [];
    const definition = cloneJson(source.definition);
    definition.nodes.empty = {
      type: "menu",
      message: "empty",
      choices: [
        { id: "retry", label: "Retry", target: "lookup" },
        { id: "finish", label: "Finish", target: "end" },
      ],
    };
    const engine = new TransitionEngine(parseExperience(definition), {
      capabilities: [capability],
      result_key: key,
    });
    const initial = engine.initialize({ execution_id: "retry." + mode });
    if (initial.status !== "pending") throw new Error("Expected lookup");
    const empty = engine.acceptResult(
      initial.state,
      result(initial.invocation, mode === "missing" ? {} : { items: [] }),
    );
    expect(empty).toMatchObject({
      status: "waiting",
      state: { current_node: "empty" },
    });
    const retry = engine.advance(requireState(empty), {
      type: "selection",
      choice_id: "retry",
    });
    if (retry.status !== "pending") throw new Error("Expected retry lookup");
    const fresh = engine.acceptResult(
      retry.state,
      result(retry.invocation, { items: [{ id: 42, name: "Fresh" }] }),
    );
    expect(fresh).toMatchObject({
      status: "waiting",
      state: { current_node: "list" },
      interaction: {
        choices: [{ id: "list.1", label: "Fresh" }, { id: "0" }, { id: "00" }],
      },
    });
    expect(
      requireState(
        engine.advance(requireState(fresh), {
          type: "selection",
          choice_id: "list.1",
        }),
      ).values.selected,
    ).toBe(42);
  },
);

it("rebuilds a dynamic entry menu on main-menu reset or an ordinary authored route", () => {
  const source = fixture();
  const definition = cloneJson(source.definition);
  definition.entry = "list";
  if (
    definition.variables.items!.type !== "array" ||
    definition.nodes.review!.type !== "menu"
  )
    throw new Error("Expected list fixture");
  definition.variables.items!.default = items();
  definition.nodes.review!.choices.push(
    { id: "again", label: "Again", target: "list" },
    { id: "fetch", label: "Fetch", target: "lookup" },
  );
  const engine = new TransitionEngine(parseExperience(definition), {
    capabilities: [source.capability],
    result_key: key,
  });
  const initial = engine.initialize({ execution_id: "reset.list" });
  const review = engine.advance(requireState(initial), {
    type: "selection",
    choice_id: "list.1",
  });
  const updated = cloneJson(requireState(review));
  updated.values.items = [{ id: 42, name: "New entry list" }];
  for (const choice_id of ["00", "again"]) {
    const fresh = engine.advance(updated, { type: "selection", choice_id });
    expect(fresh).toMatchObject({
      status: "waiting",
      interaction: { choices: [{ id: "list.1", label: "New entry list" }] },
    });
    expect(requireState(fresh).menu_snapshots?.list?.choices[0]?.value).toBe(
      42,
    );
  }
});
it.each([
  {
    items: [
      { id: 1, name: "Same" },
      { id: 1, name: "Duplicate" },
    ],
    code: "invalid_value",
  },
  { items: [{ id: "wrong", name: "Wrong type" }], code: "invalid_result" },
  { items: [{ id: 1, name: "x".repeat(121) }], code: "invalid_result" },
])(
  "rejects malformed/ambiguous/oversized arrays without truncation ($code)",
  ({ items, code }) => {
    const { engine, pending } = fixture();
    const response = engine.acceptResult(
      pending.state,
      result(pending.invocation, { items } as Record<string, FlowValue>),
    );
    expect(response).toMatchObject({ status: "error", error: { code } });
    expect(pending.state.values.items).toBeUndefined();
  },
);

it.each([
  { items: Array.from({ length: 33 }, (_, id) => ({ id, name: "Too many" })) },
  { items: [[1]] },
])(
  "rejects an oversized or nested list at the signed result boundary",
  ({ items }) => {
    const { engine, pending } = fixture();
    const data = {
      invocation_id: pending.invocation.invocation_id,
      input_digest: pending.invocation.input_digest,
      capability_digest: pending.invocation.capability_digest,
      status: "succeeded",
      outputs: { items },
      signature: "0".repeat(64),
    };
    expect(() => signResult(data, key)).toThrow();
    expect(engine.acceptResult(pending.state, data)).toMatchObject({
      status: "error",
      error: { code: "invalid_result" },
      state: pending.state,
    });
  },
);

it("uses the configured empty fallback and rejects API values as destination node IDs", () => {
  const { engine, pending } = fixture({
    type: "array",
    maxItems: 30,
    items: text,
  });
  const empty = engine.acceptResult(
    pending.state,
    result(pending.invocation, { items: [] }),
  );
  expect(empty).toMatchObject({
    status: "completed",
    state: { current_node: "empty" },
    interaction: { message: "No choices" },
  });
  const menu = engine.acceptResult(
    pending.state,
    result(pending.invocation, { items: ["failed"] }),
  );
  expect(
    engine.advance(requireState(menu), {
      type: "selection",
      choice_id: "failed",
    }),
  ).toMatchObject({ status: "error", error: { code: "invalid_choice" } });
  const selected = engine.advance(requireState(menu), {
    type: "selection",
    choice_id: "list.1",
  });
  expect(selected).toMatchObject({
    status: "waiting",
    state: { current_node: "review", values: { selected: "failed" } },
  });
});

it("retains unknown-write fencing, signature correlation and conflicting receipt protection", () => {
  const { engine, pending } = fixture();
  const unknown = engine.acceptResult(
    pending.state,
    result(pending.invocation, {}, "unknown"),
  );
  expect(unknown).toMatchObject({
    status: "pending",
    state: { pending: { uncertain: true } },
  });
  expect(engine.resume(requireState(unknown))).toEqual(unknown);
  const receipt = result(pending.invocation, { items: items() });
  const menu = engine.acceptResult(requireState(unknown), receipt);
  expect(
    engine.acceptResult(
      requireState(menu),
      result(pending.invocation, { items: [] }),
    ),
  ).toMatchObject({ status: "error", error: { code: "stale_result" } });
  const invalid = cloneJson(receipt);
  invalid.signature = "0".repeat(64);
  expect(engine.acceptResult(pending.state, invalid)).toMatchObject({
    status: "error",
    error: { code: "unauthenticated_result" },
  });
  expect(
    engine.acceptResult(pending.state, result(pending.invocation, {})),
  ).toMatchObject({
    status: "error",
    error: { code: "invalid_result" },
    state: pending.state,
  });
});

it("clears both scalar and array optional mappings, including prior defaults, without fabricating replacement values", () => {
  const fixtureSource = fixture();
  const capability = cloneJson(fixtureSource.capability);
  capability.outputs.required = [];
  const definition = cloneJson(fixtureSource.definition);
  definition.nodes = {
    lookup: cloneJson(definition.nodes.lookup!),
    end: cloneJson(definition.nodes.end!),
    failed: cloneJson(definition.nodes.failed!),
  };
  if (
    definition.nodes.lookup!.type !== "action" ||
    definition.variables.items!.type !== "array"
  )
    throw new Error("Expected typed fixture");
  definition.nodes.lookup!.success = "end";
  definition.variables.items!.default = items();
  const engine = new TransitionEngine(parseExperience(definition), {
    capabilities: [capability],
    result_key: key,
  });
  const pending = engine.initialize({ execution_id: "optional.execution" });
  if (pending.status !== "pending") throw new Error("Expected lookup");
  const completed = engine.acceptResult(
    pending.state,
    result(pending.invocation, {}),
  );
  expect(completed).toMatchObject({
    status: "completed",
    state: { current_node: "end", values: {} },
  });
  expect(requireState(completed).values.items).toBeUndefined();
  expect(requireState(completed).values.note).toBeUndefined();
  expect(
    engine.acceptResult(pending.state, result(pending.invocation, { note: 1 })),
  ).toMatchObject({ status: "error", error: { code: "invalid_result" } });
  definition.variables.note!.sensitivity = "public";
  definition.messages.end = "{note}";
  const missingEngine = new TransitionEngine(parseExperience(definition), {
    capabilities: [capability],
    result_key: key,
  });
  const missingPending = missingEngine.initialize({
    execution_id: "optional.missing",
  });
  if (missingPending.status !== "pending") throw new Error("Expected lookup");
  const missing = missingEngine.acceptResult(
    missingPending.state,
    result(missingPending.invocation, {}),
  );
  expect(missing).toMatchObject({
    status: "error",
    error: { code: "missing_variable" },
    state: { values: {}, current_node: "end" },
  });
  expect(missing.state?.pending).toBeUndefined();
});

it.each(["1.0", "1.1", "1.2", "1.3"] as const)(
  "preserves schema %s semantics for omitted optional mapped outputs",
  (version) => {
    const source = fixture();
    const capability = cloneJson(source.capability);
    capability.outputs = {
      ...capability.outputs,
      properties: { note: text },
      required: [],
    };
    const definition = cloneJson(source.definition);
    definition.schema_version = version;
    definition.navigation = { history_return: false };
    delete definition.variables.items;
    if (definition.nodes.lookup!.type !== "action")
      throw new Error("Expected lookup");
    definition.nodes = {
      lookup: {
        ...definition.nodes.lookup!,
        outputs: { note: "note" },
        success: "end",
      },
      end: definition.nodes.end!,
      failed: definition.nodes.failed!,
    };
    const options = { capabilities: [capability], result_key: key };
    if (version === "1.0") {
      expect(() => new TransitionEngine(definition, options)).toThrow();
      return;
    }
    const engine = new TransitionEngine(parseExperience(definition), options);
    const pending = engine.initialize({ execution_id: `optional.${version}` });
    if (pending.status !== "pending") throw new Error("Expected lookup");
    const omitted = engine.acceptResult(
      pending.state,
      result(pending.invocation, {}),
    );
    if (version === "1.3") {
      expect(omitted).toMatchObject({
        status: "completed",
        state: { values: {} },
      });
      expect(requireState(omitted).values.note).toBeUndefined();
    } else {
      expect(omitted).toMatchObject({
        status: "error",
        error: { code: "invalid_result" },
        state: pending.state,
      });
      expect(omitted.state?.values.note).toBe("previous");
    }
    expect(
      engine.acceptResult(
        pending.state,
        result(pending.invocation, { note: "updated" }),
      ),
    ).toMatchObject({
      status: "completed",
      state: { values: { note: "updated" } },
    });
    expect(pending.state.values.note).toBe("previous");
  },
);

it.each([
  { entry: false, history: true, main: true, goodbye: false, capacity: 30 },
  { entry: false, history: true, main: true, goodbye: true, capacity: 29 },
  { entry: false, history: false, main: true, goodbye: false, capacity: 31 },
  { entry: false, history: false, main: false, goodbye: false, capacity: 32 },
  { entry: true, history: true, main: true, goodbye: false, capacity: 32 },
  { entry: true, history: true, main: true, goodbye: true, capacity: 31 },
])(
  "reserves enabled list navigation slots at capacity $capacity (entry=$entry, goodbye=$goodbye)",
  ({ entry, history, main, goodbye, capacity }) => {
    const { definition, capability } = fixture();
    if (
      definition.nodes.list!.type !== "menu" ||
      definition.nodes.review!.type !== "menu" ||
      definition.variables.items!.type !== "array"
    )
      throw new Error("Expected list fixture");
    capability.outputs.properties.items = { ...records, maxItems: capacity };
    definition.variables.items!.max_items = capacity;
    definition.nodes.list!.navigation = {
      history_return: history,
      main_menu_return: main,
    };
    if (goodbye) definition.navigation.goodbye_target = "end";
    const rows = Array.from({ length: capacity }, (_, id) => ({
      id,
      name: `Item ${id}`,
    }));
    if (entry) {
      definition.entry = "list";
      definition.variables.items!.default = rows;
      definition.nodes.review!.choices.push({
        id: "refresh",
        label: "Refresh",
        target: "lookup",
      });
    }
    const engine = new TransitionEngine(parseExperience(definition), {
      capabilities: [capability],
      result_key: key,
    });
    const initial = engine.initialize({ execution_id: "navigation.capacity" });
    const menu =
      initial.status === "pending"
        ? engine.acceptResult(
            initial.state,
            result(initial.invocation, { items: rows }),
          )
        : initial;
    expect(menu).toMatchObject({ status: "waiting" });
    if (menu.status !== "waiting" || menu.interaction.type !== "menu")
      throw new Error("Expected menu");
    expect(menu.interaction.choices).toHaveLength(32);
    expect(menu.interaction.choices[capacity - 1]).toMatchObject({
      id: `list.${capacity}`,
      label: `Item ${capacity - 1}`,
    });
    if (capacity < 32) {
      definition.variables.items!.max_items++;
      expect(() => parseExperience(definition)).toThrow(
        "Leave room for built-in navigation choices",
      );
    }
  },
);

it("routes an unavailable optional list to its empty fallback without fabricating values or adding an undisplayed menu to history", () => {
  const source = fixture({ ...records, minItems: 1 });
  const capability = cloneJson(source.capability);
  capability.outputs.required = [];
  const definition = cloneJson(source.definition);
  definition.entry = "root";
  definition.messages.list = "Choose for {selected}";
  definition.nodes.root = {
    type: "menu",
    message: "loading",
    choices: [{ id: "load", label: "Load", target: "lookup" }],
  };
  definition.nodes.empty = {
    type: "menu",
    message: "empty",
    choices: [{ id: "finish", label: "Finish", target: "end" }],
  };
  if (definition.variables.items!.type !== "array")
    throw new Error("Expected array");
  definition.variables.items!.min_items = 1;
  definition.variables.items!.default = items();
  const engine = new TransitionEngine(parseExperience(definition), {
    capabilities: [capability],
    result_key: key,
  });
  const root = engine.initialize({ execution_id: "optional.list" });
  const pending = engine.advance(requireState(root), {
    type: "selection",
    choice_id: "load",
  });
  if (pending.status !== "pending") throw new Error("Expected lookup");
  const receipt = result(pending.invocation, {});
  const fallback = engine.acceptResult(pending.state, receipt);
  expect(fallback).toMatchObject({
    status: "waiting",
    state: {
      current_node: "empty",
      values: {},
      history: ["root"],
      menu_snapshots: { list: { message: "", choices: [] } },
    },
    interaction: { message: "No choices" },
  });
  const fallbackState = requireState(fallback);
  expect(fallbackState.values.items).toBeUndefined();
  expect(fallbackState.values.selected).toBeUndefined();
  expect(engine.resume(fallbackState)).toEqual(fallback);
  expect(engine.acceptResult(fallbackState, receipt)).toEqual(fallback);
  const returned = engine.advance(fallbackState, {
    type: "selection",
    choice_id: "0",
  });
  expect(returned).toMatchObject({
    status: "waiting",
    state: { current_node: "root" },
  });
  expect(requireState(returned).pending).toBeUndefined();
  expect(
    engine.acceptResult(
      pending.state,
      result(pending.invocation, { items: [] }),
    ),
  ).toMatchObject({
    status: "error",
    error: { code: "invalid_result" },
    state: pending.state,
  });
});

it("rejects array inputs, old-version arrays, nested item schemas and scalar interpolation/collection of arrays", () => {
  const { capability, definition, pending } = fixture();
  const old = cloneJson(definition);
  old.schema_version = "1.2";
  expect(() => parseExperience(old)).toThrow();
  const input = cloneJson(definition);
  if (input.nodes.lookup!.type !== "action") throw new Error("Expected action");
  input.nodes.lookup!.inputs = { items: "items" };
  expect(() => parseExperience(input)).toThrow();
  expect(() =>
    parseCapability({ ...capability, inputs: capability.outputs }),
  ).toThrow();
  expect(() =>
    parseCapability({
      ...capability,
      outputs: {
        ...capability.outputs,
        properties: { items: { type: "array", maxItems: 32, items: records } },
      },
    }),
  ).toThrow();
  const template = cloneJson(definition);
  template.messages.list = "{items}";
  expect(() => parseExperience(template)).toThrow();
  const collect = cloneJson(definition);
  collect.nodes.review = {
    type: "collect",
    message: "review",
    variable: "items",
    next: "end",
  };
  expect(() => parseExperience(collect)).toThrow();
  const sensitive = cloneJson(definition);
  sensitive.variables.items!.sensitivity = "sensitive";
  expect(() => parseExperience(sensitive)).toThrow();
  expect(parseState(pending.state).schema_version).toBe("1.3");
});

it.each(["id", "name"])(
  "rejects record-list authoring when configured %s is only optional",
  (field) => {
    const { definition } = fixture();
    const optional = cloneJson(definition);
    const source = optional.variables.items!;
    if (source.type !== "array" || source.items.type !== "object")
      throw new Error("Expected record array");
    source.items.required = source.items.required.filter(
      (name) => name !== field,
    );
    expect(() => parseExperience(optional)).toThrow();
  },
);
