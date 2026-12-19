import { Ajv2020 } from "ajv/dist/2020.js";
import type { ValidateFunction } from "ajv";
import type { TSchema } from "@sinclair/typebox";
import {
  canonicalJson,
  cloneJson,
  codePointLength,
  ContractError,
  equalScalar,
  isNumeric,
  numeric,
  PythonFloat,
  shapeValue,
  type Numeric,
  type Scalar,
} from "./json.js";
import {
  CapabilitySchema,
  ChannelContextSchema,
  ExperienceSchema,
  InputSchema,
  InvocationRequestSchema,
  InvocationResultSchema,
  StateSchema,
  ScalarSchemaModel,
  InteractionSchema,
  OutcomeSchema,
  supportsHistory,
  type CapabilityVersion,
  type CollectNode,
  type ExecutionState,
  type ExperienceDefinition,
  type InputEvent,
  type InvocationRequest,
  type InvocationResult,
  type ResponseObjectSchema,
  type ValueSchema,
  type FlowValue,
  type ScalarSchema,
  type VariableDefinition,
  type Interaction,
  type ContractOutcome,
  type ChannelContext,
} from "./models.js";
import { isChannelContextField } from "./context.js";

const validator = new Ajv2020({
  strict: true,
  coerceTypes: false,
  useDefaults: false,
  removeAdditional: false,
});
const schemas = [
  ChannelContextSchema,
  CapabilitySchema,
  ExperienceSchema,
  InputSchema,
  InvocationRequestSchema,
  InvocationResultSchema,
  StateSchema,
  ScalarSchemaModel,
  InteractionSchema,
  OutcomeSchema,
];
const validators = new Map<TSchema, ValidateFunction>(
  schemas.map((schema) => [schema, validator.compile(schema)]),
);

export function requireCondition(
  condition: unknown,
  message = "Invalid canonical contract",
): asserts condition {
  if (!condition) throw new ContractError(message);
}
export function strictInteger(
  value: unknown,
  minimum = 0,
  maximum = Number.MAX_SAFE_INTEGER,
): asserts value is number {
  requireCondition(
    typeof value === "number" &&
      Number.isSafeInteger(value) &&
      value >= minimum &&
      value <= maximum,
    "Strict integer outside bounds",
  );
}
export function validateShape(schema: TSchema, value: unknown): void {
  const check = validators.get(schema);
  requireCondition(check, "Only application-owned schemas may be compiled");
  requireCondition(check(shapeValue(value)), "Contract structure is invalid");
}
function copied<T>(schema: TSchema, value: unknown): T {
  const snapshot = cloneJson(value);
  validateShape(schema, snapshot);
  return snapshot as T;
}
function unique(values: readonly string[]): boolean {
  return new Set(values).size === values.length;
}
function has(object: object, key: string): boolean {
  return Object.hasOwn(object, key);
}

export function validateScalar(
  schema: ScalarSchema,
  value: unknown,
  checkEnum = true,
): asserts value is Scalar {
  if (schema.type === "string") {
    requireCondition(
      typeof value === "string" &&
        codePointLength(value) >= (schema.minLength ?? 0) &&
        codePointLength(value) <= schema.maxLength!,
    );
  } else if (schema.type === "boolean")
    requireCondition(typeof value === "boolean");
  else {
    requireCondition(
      isNumeric(value) &&
        (schema.type !== "integer" ||
          (!(value instanceof PythonFloat) &&
            (typeof value === "bigint" || Number.isSafeInteger(value)))),
    );
    requireCondition(
      numeric(value) >= numeric(schema.minimum!) &&
        numeric(value) <= numeric(schema.maximum!),
    );
  }
  if (checkEnum && schema.enum)
    requireCondition(
      schema.enum.some((member) => equalScalar(member, value as Scalar)),
    );
}

export function validateScalarSchema(schema: ScalarSchema): void {
  if (schema.type === "string") {
    requireCondition(
      schema.minimum === undefined &&
        schema.maximum === undefined &&
        schema.maxLength !== undefined,
    );
    strictInteger(schema.maxLength, 0, 4096);
    if (schema.minLength !== undefined) strictInteger(schema.minLength);
    requireCondition((schema.minLength ?? 0) <= schema.maxLength);
  } else if (schema.type === "boolean") {
    requireCondition(
      schema.minLength === undefined &&
        schema.maxLength === undefined &&
        schema.minimum === undefined &&
        schema.maximum === undefined,
    );
  } else {
    requireCondition(
      schema.minLength === undefined &&
        schema.maxLength === undefined &&
        schema.minimum !== undefined &&
        schema.maximum !== undefined,
    );
    for (const bound of [schema.minimum, schema.maximum]) {
      requireCondition(isNumeric(bound));
      if (schema.type === "integer")
        requireCondition(
          !(bound instanceof PythonFloat) &&
            (typeof bound === "bigint" || Number.isSafeInteger(bound)),
        );
    }

    requireCondition(numeric(schema.minimum) <= numeric(schema.maximum));
  }
  schema.enum?.forEach((value, index, values) => {
    validateScalar(schema, value, false);
    requireCondition(
      !values.slice(0, index).some((previous) => equalScalar(previous, value)),
    );
  });
}

export function parseScalarSchema(value: unknown): ScalarSchema {
  const schema = copied<ScalarSchema>(ScalarSchemaModel, value);
  validateScalarSchema(schema);
  return schema;
}

export function validateObjectSchema(schema: ResponseObjectSchema): void {
  requireCondition(
    unique(schema.required) &&
      schema.required.every((key) => has(schema.properties, key)),
  );
  Object.values(schema.properties).forEach(validateValueSchema);
}
export function validateValueSchema(schema: ValueSchema): void {
  if (schema.type !== "array") return validateScalarSchema(schema);
  strictInteger(schema.maxItems, 0, 32);
  if (schema.minItems !== undefined)
    strictInteger(schema.minItems, 0, schema.maxItems);
  if (schema.items.type === "object") validateObjectSchema(schema.items);
  else validateScalarSchema(schema.items);
}
export function validateValue(
  schema: ValueSchema,
  value: unknown,
): asserts value is FlowValue {
  if (schema.type !== "array") return validateScalar(schema, value);
  requireCondition(
    Array.isArray(value) &&
      value.length >= (schema.minItems ?? 0) &&
      value.length <= schema.maxItems,
  );
  for (const item of value)
    if (schema.items.type === "object") validatePayload(schema.items, item);
    else validateScalar(schema.items, item);
}
export function validatePayload(
  schema: ResponseObjectSchema,
  payload: Record<string, FlowValue>,
): void {
  requireCondition(
    payload !== null && typeof payload === "object" && !Array.isArray(payload),
  );
  requireCondition(
    Object.keys(payload).every((key) => has(schema.properties, key)) &&
      schema.required.every((key) => has(payload, key)),
  );
  for (const [key, value] of Object.entries(payload))
    validateValue(schema.properties[key]!, value);
}
export function validateMapping(
  producer: ValueSchema,
  consumer: ValueSchema,
): void {
  if (producer.type === "array" || consumer.type === "array") {
    requireCondition(producer.type === "array" && consumer.type === "array");
    requireCondition(
      producer.maxItems <= consumer.maxItems &&
        (producer.minItems ?? 0) >= (consumer.minItems ?? 0),
    );
    if (producer.items.type === "object" || consumer.items.type === "object") {
      requireCondition(
        producer.items.type === "object" && consumer.items.type === "object",
      );
      const from = producer.items,
        to = consumer.items;
      requireCondition(
        Object.keys(from.properties).every((key) => has(to.properties, key)) &&
          to.required.every((key) => from.required.includes(key)),
      );
      for (const [key, field] of Object.entries(from.properties))
        validateMapping(field, to.properties[key]!);
    } else validateMapping(producer.items, consumer.items);
    return;
  }
  requireCondition(
    producer.type === consumer.type ||
      (producer.type === "integer" && consumer.type === "number"),
  );
  if (producer.enum) {
    producer.enum.forEach((value) => validateScalar(consumer, value));
    return;
  }
  requireCondition(consumer.enum === undefined);
  if (producer.type === "string")
    requireCondition(
      (producer.minLength ?? 0) >= (consumer.minLength ?? 0) &&
        producer.maxLength! <= consumer.maxLength!,
    );
  else if (producer.type === "number" || producer.type === "integer")
    requireCondition(
      numeric(producer.minimum!) >= numeric(consumer.minimum!) &&
        numeric(producer.maximum!) <= numeric(consumer.maximum!),
    );
}

function unquote(path: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < path.length;) {
    const token = path.slice(i, i + 3);
    if (/^%[0-9a-f]{2}$/i.test(token)) {
      bytes.push(Number.parseInt(token.slice(1), 16));
      i += 3;
    } else {
      const char = String.fromCodePoint(path.codePointAt(i)!);
      bytes.push(...new TextEncoder().encode(char));
      i += char.length;
    }
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(
      new Uint8Array(bytes),
    );
  } catch {
    throw new ContractError("Invalid encoded path");
  }
}
export function parseCapability(value: unknown): CapabilityVersion {
  const cap = copied<CapabilityVersion>(CapabilitySchema, value);
  validateObjectSchema(cap.inputs);
  validateObjectSchema(cap.outputs);
  const policy = cap.policy;
  requireCondition(policy.risk !== "R0" || policy.effect === "read");
  requireCondition(
    (policy.effect === "read" && policy.risk === "R0") ||
      policy.confirmation_required,
  );
  if (cap.execution.kind === "http") {
    let path = cap.execution.path,
      settled = false;
    for (let i = 0; i < 8; i++) {
      const expanded = unquote(path);
      if (expanded === path) {
        settled = true;
        break;
      }
      path = expanded;
    }
    requireCondition(
      settled &&
        path.startsWith("/") &&
        !path.startsWith("//") &&
        !/[\\?#]/.test(path) &&
        ![...path].some(
          (char) => char.codePointAt(0)! < 32 || char.codePointAt(0) === 127,
        ) &&
        !path.split("/").some((part) => part === "." || part === ".."),
    );
    requireCondition(
      !/[{}]/.test(path.replace(/\{[A-Za-z0-9][A-Za-z0-9_.-]{0,63}\}/g, "")),
    );
  }
  canonicalJson(cap);
  return cap;
}

export function variableScalar(variable: VariableDefinition): ScalarSchema {
  requireCondition(variable.type !== "array", "A scalar variable is required");
  const result: ScalarSchema = { type: variable.type };
  if (variable.enum !== undefined) result.enum = variable.enum;
  if (variable.min_length !== undefined) result.minLength = variable.min_length;
  if (variable.max_length !== undefined) result.maxLength = variable.max_length;
  if (variable.minimum !== undefined) result.minimum = variable.minimum;
  if (variable.maximum !== undefined) result.maximum = variable.maximum;
  return result;
}
export function variableValue(variable: VariableDefinition): ValueSchema {
  return variable.type === "array"
    ? {
        type: "array",
        items: variable.items,
        maxItems: variable.max_items,
        ...(variable.min_items === undefined
          ? {}
          : { minItems: variable.min_items }),
      }
    : variableScalar(variable);
}
export function collectScalar(
  node: CollectNode,
  variable: VariableDefinition,
): ScalarSchema {
  requireCondition(
    variable.type !== "array",
    "Arrays cannot be collected as scalar input",
  );
  const result = cloneJson(variableScalar(variable));
  delete result.enum;
  const overrides = node.validation ?? {};
  for (const [key, value] of Object.entries(overrides)) {
    if (key === "min_length" || key === "max_length") {
      requireCondition(variable.type === "string");
      strictInteger(value);
      if (key === "min_length") {
        requireCondition(value >= (variable.min_length ?? 0));
        result.minLength = value;
      } else {
        requireCondition(value <= variable.max_length!);
        result.maxLength = value;
      }
    } else {
      requireCondition(
        variable.type === "integer" || variable.type === "number",
      );
      requireCondition(isNumeric(value));
      if (key === "minimum") {
        requireCondition(numeric(value) >= numeric(variable.minimum!));
        result.minimum = value;
      } else {
        requireCondition(numeric(value) <= numeric(variable.maximum!));
        result.maximum = value;
      }
    }
  }
  validateScalarSchema(result);
  if (variable.enum) {
    result.enum = variable.enum.filter((value) => {
      try {
        validateScalar(result, value, false);
        return true;
      } catch {
        return false;
      }
    });
    requireCondition(result.enum.length > 0);
  }
  return result;
}

export function isNavigationChoice(choice: {
  id: string;
  navigation?: boolean;
}) {
  return ["0", "00"].includes(choice.id) || choice.navigation === true;
}

export function navigationFor(experience: ExperienceDefinition, id: string) {
  const node = experience.nodes[id];
  const interactive =
    supportsHistory(experience.schema_version) &&
    (node?.type === "menu" || node?.type === "collect");
  return {
    history_return: !!(
      interactive &&
      id !== experience.entry &&
      (node.navigation?.history_return ?? experience.navigation.history_return)
    ),
    main_menu_return: !!(
      interactive &&
      id !== experience.entry &&
      (node.navigation?.main_menu_return ??
        experience.navigation.main_menu_return)
    ),
    goodbye_target:
      interactive &&
      (node.navigation?.goodbye ??
        experience.navigation.goodbye_enabled ??
        true)
        ? experience.navigation.goodbye_target
        : undefined,
  };
}

export function parseExperience(value: unknown): ExperienceDefinition {
  return readExperience(value, true);
}

export function parseExperienceDraft(value: unknown): ExperienceDefinition {
  return readExperience(value, false);
}

function readExperience(
  value: unknown,
  complete: boolean,
): ExperienceDefinition {
  const experience = copied<ExperienceDefinition>(ExperienceSchema, value);
  experience.variables ??= Object.create(null) as Record<
    string,
    VariableDefinition
  >;
  experience.capability_refs ??= Object.create(
    null,
  ) as ExperienceDefinition["capability_refs"];
  experience.navigation ??= {
    history_return: supportsHistory(experience.schema_version),
  };
  if (supportsHistory(experience.schema_version)) {
    experience.navigation.history_return ??= true;
    experience.navigation.main_menu_return ??= true;
  } else {
    experience.navigation.history_return ??= false;
    requireCondition(
      experience.navigation.history_return === false &&
        experience.navigation.main_menu_return === undefined &&
        experience.navigation.goodbye_target === undefined &&
        experience.navigation.goodbye_enabled === undefined,
      "Built-in navigation requires schema 1.2",
    );
  }
  requireCondition(has(experience.nodes, experience.entry));
  if (experience.navigation.goodbye_target)
    requireCondition(
      experience.nodes[experience.navigation.goodbye_target]?.type === "end",
      "Goodbye must target a terminal step",
    );
  requireCondition(
    Object.keys(experience.variables).every(
      (name) => !isChannelContextField(name),
    ),
    "Channel context is read-only and cannot be declared as a variable",
  );
  for (const variable of Object.values(experience.variables)) {
    requireCondition(
      variable.type !== "array" || experience.schema_version === "1.3",
      "Array variables require schema 1.3",
    );
    const schema = variableValue(variable);
    validateValueSchema(schema);
    if (variable.default !== undefined) validateValue(schema, variable.default);
  }
  const validateText = (text: string) => {
    if (!supportsHistory(experience.schema_version)) return;
    for (const match of text.matchAll(/\{([A-Za-z0-9][A-Za-z0-9_.-]{0,63})\}/g))
      requireCondition(
        has(experience.variables, match[1]!) &&
          experience.variables[match[1]!]!.sensitivity === "public" &&
          experience.variables[match[1]!]!.type !== "array",
        "Text templates require declared public variables",
      );
  };
  Object.values(experience.messages).forEach(validateText);
  const edges = new Map<string, string[]>();
  for (const [id, node] of Object.entries(experience.nodes)) {
    const navigation = navigationFor(experience, id);
    if (node.type === "menu" || node.type === "collect")
      requireCondition(
        supportsHistory(experience.schema_version) ||
          node.navigation === undefined,
        "Node navigation requires schema 1.2",
      );
    if (node.type !== "decision")
      requireCondition(has(experience.messages, node.message));
    let targets: string[] = [];
    if (node.type === "menu") {
      let listCapacity: number | undefined;
      if (node.list) {
        requireCondition(
          experience.schema_version === "1.3" && node.choices.length === 0,
          "List menus require schema 1.3 and no authored choices",
        );
        const list = node.list,
          source = experience.variables[list.variable],
          selected = experience.variables[list.selected_variable];
        requireCondition(
          source?.type === "array" &&
            selected &&
            selected.type !== "array" &&
            source.sensitivity === "public",
          "List menus require a public array and scalar selection",
        );
        listCapacity = source.max_items;
        const items = source.items;
        let value: ScalarSchema;
        if (items.type === "object") {
          requireCondition(
            list.label_field &&
              list.value_field &&
              items.required.includes(list.label_field) &&
              items.required.includes(list.value_field),
          );
          const label = items.properties[list.label_field];
          requireCondition(label?.type === "string" && label.maxLength! <= 120);
          value = items.properties[list.value_field]!;
          requireCondition(value);
        } else {
          requireCondition(
            list.label_field === undefined && list.value_field === undefined,
          );
          requireCondition(items.type !== "string" || items.maxLength! <= 120);
          value = items;
        }
        validateMapping(value, variableScalar(selected));
        targets = [list.target, list.empty_target];
      }
      if (supportsHistory(experience.schema_version)) {
        const reserved = [
          ...(navigation.history_return ? ["0"] : []),
          ...(navigation.main_menu_return ? ["00"] : []),
          ...(navigation.goodbye_target ? ["99"] : []),
        ];
        requireCondition(
          (listCapacity ??
            new Set(
              node.choices
                .map((choice) => choice.id)
                .filter((key) => !reserved.includes(key)),
            ).size) +
            reserved.length <=
            32,
          "Leave room for built-in navigation choices",
        );
      }
      for (const [index, choice] of node.choices.entries()) {
        validateText(choice.label);
        requireCondition(
          supportsHistory(experience.schema_version) ||
            (choice.assign === undefined &&
              choice.assign_from === undefined &&
              choice.when === undefined),
          "Choice variables require schema 1.2",
        );
        if (choice.when) {
          requireCondition(has(experience.variables, choice.when.variable));
          validateScalar(
            variableScalar(experience.variables[choice.when.variable]!),
            choice.when.equals,
          );
        }
        for (const previous of node.choices.slice(0, index))
          if (previous.id === choice.id)
            requireCondition(
              previous.when !== undefined &&
                choice.when !== undefined &&
                previous.when.variable === choice.when.variable &&
                !equalScalar(previous.when.equals, choice.when.equals),
              "Duplicate choices must have mutually exclusive conditions",
            );
        for (const [key, value] of Object.entries(choice.assign ?? {})) {
          requireCondition(has(experience.variables, key));
          validateScalar(variableScalar(experience.variables[key]!), value);
        }
        for (const [target, source] of Object.entries(
          choice.assign_from ?? {},
        )) {
          requireCondition(
            has(experience.variables, target) &&
              has(experience.variables, source) &&
              !has(choice.assign ?? {}, target),
            "Variable copies require declared, distinct assignment targets",
          );
          const from = experience.variables[source]!,
            to = experience.variables[target]!;
          requireCondition(
            from.type !== "array" &&
              to.type !== "array" &&
              from.type === to.type &&
              (from.sensitivity !== "sensitive" ||
                to.sensitivity === "sensitive"),
            "Variable copies must preserve type and sensitivity",
          );
        }
        choice.enabled ??= true;
        requireCondition(
          choice.enabled
            ? choice.target !== undefined
            : choice.target === undefined,
        );
        if (choice.enabled) targets.push(choice.target!);
      }
    } else if (node.type === "collect") {
      requireCondition(has(experience.variables, node.variable));
      collectScalar(node, experience.variables[node.variable]!);
      targets = [node.next];
    } else if (node.type === "decision") {
      for (const branch of node.cases) {
        requireCondition(has(experience.variables, branch.variable));
        validateScalar(
          variableScalar(experience.variables[branch.variable]!),
          branch.value,
        );
      }
      targets = [...node.cases.map((branch) => branch.target), node.default];
    } else if (node.type === "action") {
      requireCondition(
        experience.schema_version !== "1.0" &&
          has(experience.capability_refs, node.capability),
      );
      requireCondition(
        Object.values(node.inputs).every(
          (key) => has(experience.variables, key) || isChannelContextField(key),
        ) &&
          Object.values(node.outputs).every((key) =>
            has(experience.variables, key),
          ) &&
          unique(Object.values(node.outputs)),
      );
      requireCondition(
        Object.values(node.inputs).every(
          (key) =>
            isChannelContextField(key) ||
            experience.variables[key]!.type !== "array",
        ),
        "Arrays cannot become HTTP request inputs",
      );
      if (node.routing) {
        requireCondition(
          supportsHistory(experience.schema_version),
          "API-directed routing requires schema 1.2",
        );
        const routes = Object.values(node.routing.targets);
        requireCondition(
          routes.includes(node.success),
          "Success must be one of the configured API routes",
        );
        targets = [...routes, node.failure];
      } else targets = [node.success, node.failure];
    } else if (node.display !== undefined) {
      requireCondition(
        experience.schema_version !== "1.0" && unique(node.display),
      );
      requireCondition(
        node.display.every(
          (key) =>
            has(experience.variables, key) &&
            experience.variables[key]!.sensitivity !== "sensitive" &&
            experience.variables[key]!.type !== "array",
        ),
      );
    }
    if (navigation.goodbye_target) targets.push(navigation.goodbye_target);
    requireCondition(targets.every((target) => has(experience.nodes, target)));
    edges.set(id, targets);
  }
  if (!complete) {
    canonicalJson(experience);
    return experience;
  }
  const visit = (starts: string[], neighbors: (key: string) => string[]) => {
    const found = new Set(starts),
      pending = [...starts];
    while (pending.length)
      for (const target of neighbors(pending.pop()!))
        if (!found.has(target)) {
          found.add(target);
          pending.push(target);
        }
    return found;
  };
  requireCondition(
    visit(
      [
        experience.entry,
        ...(experience.navigation.goodbye_target
          ? [experience.navigation.goodbye_target]
          : []),
      ],
      (key) => edges.get(key)!,
    ).size === edges.size,
  );
  const reverse = new Map(
    [...edges.keys()].map((key) => [key, [] as string[]]),
  );
  for (const [source, targets] of edges)
    for (const target of targets) reverse.get(target)!.push(source);
  requireCondition(
    visit(
      Object.keys(experience.nodes).filter(
        (key) => experience.nodes[key]!.type === "end",
      ),
      (key) => reverse.get(key)!,
    ).size === edges.size,
  );
  canonicalJson(experience);
  return experience;
}

export function parseInvocationRequest(value: unknown): InvocationRequest {
  const request = copied<InvocationRequest>(InvocationRequestSchema, value);
  strictInteger(request.ordinal, 0, 1024);
  request.max_attempts ??= 1;
  strictInteger(request.max_attempts, 1, 1);
  requireCondition(
    request.policy.risk !== "R0" || request.policy.effect === "read",
  );
  requireCondition(
    (request.policy.effect === "read" && request.policy.risk === "R0") ||
      request.policy.confirmation_required,
  );
  canonicalJson(request);
  return request;
}
export function parseInvocationResult(value: unknown): InvocationResult {
  const result = copied<InvocationResult>(InvocationResultSchema, value);
  result.outputs ??= Object.create(null) as Record<string, FlowValue>;
  requireCondition(
    result.status === "succeeded" || Object.keys(result.outputs).length === 0,
  );
  requireCondition(
    result.status !== "succeeded" || result.error_code === undefined,
  );
  canonicalJson(result);
  return result;
}
export function parseChannelContext(value: unknown): ChannelContext {
  return copied<ChannelContext>(ChannelContextSchema, value);
}
export function parseState(value: unknown): ExecutionState {
  const state = copied<ExecutionState>(StateSchema, value);
  state.state_version ??= "1.0";
  state.values ??= Object.create(null) as Record<string, FlowValue>;
  state.completed ??= false;
  requireCondition(
    supportsHistory(state.schema_version)
      ? state.history !== undefined
      : state.history === undefined,
  );
  requireCondition(
    state.schema_version === "1.3" || state.menu_snapshots === undefined,
  );
  requireCondition(
    state.schema_version === "1.3" ||
      Object.values(state.values).every((value) => !Array.isArray(value)),
    "Array state values require schema 1.3",
  );
  state.transition_count ??= 0;
  strictInteger(state.transition_count, 0, 1024);
  if (state.pending) {
    state.pending.request = parseInvocationRequest(state.pending.request);
    state.pending.uncertain ??= false;
  }
  canonicalJson(state);
  return state;
}
export function parseInput(value: unknown): InputEvent {
  const event = copied<Record<string, unknown>>(InputSchema, value);
  // Raw dictionary events require the discriminator, unlike typed constructors.
  requireCondition(
    event.type !== undefined &&
      ["selection", "value", "confirmation"].includes(event.type as string),
  );
  requireCondition(
    typeof event.value !== "string" || event.value.isWellFormed(),
    "Input must contain valid Unicode",
  );
  return event as InputEvent;
}

export function parseInteraction(value: unknown): Interaction {
  const interaction = copied<Interaction>(InteractionSchema, value);
  if (interaction.type === "collect")
    validateScalarSchema(interaction.input_schema);
  return interaction;
}

export function parseOutcome(value: unknown): ContractOutcome {
  const outcome = copied<ContractOutcome>(OutcomeSchema, value);
  if (outcome.state) outcome.state = parseState(outcome.state);
  if (outcome.interaction)
    outcome.interaction = parseInteraction(outcome.interaction);
  if (outcome.invocation)
    outcome.invocation = parseInvocationRequest(outcome.invocation);
  if (outcome.status === "error") {
    requireCondition(
      outcome.error && !outcome.interaction && !outcome.invocation,
    );
    return outcome;
  }
  const state = outcome.state,
    interaction = outcome.interaction;
  requireCondition(
    state &&
      interaction &&
      !outcome.error &&
      state.current_node === interaction.node_id,
  );
  if (outcome.status === "pending") {
    requireCondition(
      state.pending &&
        outcome.invocation &&
        canonicalJson(state.pending.request) ===
          canonicalJson(outcome.invocation) &&
        state.expected_input === "pending" &&
        interaction.type === "pending",
    );
  } else requireCondition(!outcome.invocation);
  if (outcome.status === "completed")
    requireCondition(
      state.completed &&
        state.expected_input === "none" &&
        interaction.type === "end",
    );
  else
    requireCondition(
      !state.completed && state.expected_input === interaction.type,
    );
  return outcome;
}

export function compareNumeric(a: Numeric, b: Numeric): number {
  return numeric(a) < numeric(b) ? -1 : numeric(a) > numeric(b) ? 1 : 0;
}
