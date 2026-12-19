import {
  canonicalJson,
  channelContextFields,
  channelContextValue,
  isChannelContextField,
  cloneJson,
  collectScalar,
  codePointLength,
  ContractError,
  digest,
  equalScalar,
  navigationFor,
  supportsHistory,
  parseCapability,
  parseExperience,
  parseInput,
  parseInvocationResult,
  parseState,
  requireCondition,
  validateMapping,
  validatePayload,
  validateScalar,
  validateValue,
  variableScalar,
  variableValue,
  verifyResult,
  unsignedResult,
  type ActionNode,
  type CapabilityVersion,
  type ExecutionState,
  type ExperienceDefinition,
  type ExperienceNode,
  type InvocationRequest,
  type InvocationResult,
  type Scalar,
  type ScalarSchema,
  type ValueSchema,
  type ChannelContext,
} from "@servinexa/contracts";

export * from "./hybrid.js";
export * from "./hybrid-reconciliation.js";

export const MAX_AUTOMATIC_TRANSITIONS = 128;
export const MAX_TRANSITIONS = 1024;
export type ErrorCode =
  | "invalid_state"
  | "definition_mismatch"
  | "invalid_input"
  | "input_not_expected"
  | "invalid_choice"
  | "invalid_value"
  | "missing_variable"
  | "automatic_transition_limit"
  | "transition_limit"
  | "state_limit"
  | "invalid_action_inputs"
  | "invalid_result"
  | "unauthenticated_result"
  | "stale_result";
export type TransitionError = {
  category: "validation" | "execution";
  code: ErrorCode;
  message: string;
  node_id?: string;
  variable?: string;
};
type InteractionBase = { node_id: string; message: string; locale: string };
export type Interaction = InteractionBase &
  (
    | {
        type: "menu";
        choices: { id: string; label: string; enabled: boolean }[];
      }
    | { type: "collect"; variable: string; input_schema: ScalarSchema }
    | { type: "end"; data?: Record<string, Scalar> }
    | { type: "confirmation" | "pending"; capability: string }
  );
export type TransitionOutcome =
  | { status: "error"; error: TransitionError; state?: ExecutionState }
  | {
      status: "waiting" | "completed";
      state: ExecutionState;
      interaction: Interaction;
    }
  | {
      status: "pending";
      state: ExecutionState;
      interaction: Interaction;
      invocation: InvocationRequest;
    };

const has = (object: object, key: string) => Object.hasOwn(object, key);
const equivalent = (a: unknown, b: unknown) =>
  canonicalJson(a) === canonicalJson(b);
const executionErrors = new Set<ErrorCode>([
  "missing_variable",
  "automatic_transition_limit",
  "transition_limit",
  "state_limit",
  "invalid_action_inputs",
]);

export function safeStateSummary(state: ExecutionState): unknown {
  const result = cloneJson(state);
  for (const key of Object.keys(result.values))
    result.values[key] = "[redacted]";
  if (result.pending)
    for (const key of Object.keys(result.pending.request.inputs))
      result.pending.request.inputs[key] = "[redacted]";
  for (const snapshot of Object.values(result.menu_snapshots ?? {})) {
    snapshot.message = "[redacted]";
    for (const choice of snapshot.choices) {
      choice.label = "[redacted]";
      choice.value = "[redacted]";
    }
  }
  return result;
}

export class TransitionEngine {
  readonly #definition: ExperienceDefinition;
  readonly #digest: string;
  readonly #schemas = new Map<string, ValueSchema>();
  readonly #collectSchemas = new Map<string, ScalarSchema>();
  readonly #actions = new Map<string, CapabilityVersion>();
  readonly #resultKey: Uint8Array | undefined;

  constructor(
    experience: ExperienceDefinition,
    options: {
      capabilities?: readonly CapabilityVersion[];
      result_key?: Uint8Array;
    } = {},
  ) {
    this.#definition = parseExperience(experience);
    this.#digest = digest(this.#definition);
    this.#resultKey = options.result_key?.slice();
    for (const [key, variable] of Object.entries(this.#definition.variables))
      this.#schemas.set(key, variableValue(variable));
    for (const [key, node] of Object.entries(this.#definition.nodes))
      if (node.type === "collect")
        this.#collectSchemas.set(
          key,
          collectScalar(node, this.#definition.variables[node.variable]!),
        );
    const capabilities = options.capabilities ?? [];
    requireCondition(
      capabilities.length <= 64,
      "Capability catalog exceeds its bound",
    );
    const catalog = new Map<string, CapabilityVersion>();
    for (const source of capabilities) {
      const cap = parseCapability(source),
        key = `${cap.id}:${cap.contract_version}`;
      requireCondition(!catalog.has(key), "Duplicate exact capability version");
      catalog.set(key, cap);
    }
    for (const [key, node] of Object.entries(this.#definition.nodes)) {
      if (node.type !== "action") continue;
      const reference = this.#definition.capability_refs[node.capability]!;
      const cap = catalog.get(`${reference.id}:${reference.version}`);
      requireCondition(cap, "Action capability version is not registered");
      requireCondition(
        this.#resultKey && this.#resultKey.length >= 32,
        "Actions require a trusted mock result verification key",
      );
      requireCondition(
        !cap.policy.confirmation_required || node.confirmation_required,
        "Action cannot weaken capability confirmation policy",
      );
      requireCondition(
        Object.keys(node.inputs).every((name) =>
          has(cap.inputs.properties, name),
        ) && cap.inputs.required.every((name) => has(node.inputs, name)),
        "Action input mapping does not match capability",
      );
      requireCondition(
        Object.keys(node.outputs).every((name) =>
          has(cap.outputs.properties, name),
        ),
        "Action output mapping does not match capability",
      );
      if (node.routing) {
        const schema = cap.outputs.properties[node.routing.output];
        requireCondition(
          schema?.type === "string" &&
            schema.enum !== undefined &&
            schema.enum.length === Object.keys(node.routing.targets).length &&
            schema.enum.every(
              (value) =>
                typeof value === "string" && has(node.routing!.targets, value),
            ) &&
            cap.outputs.required.includes(node.routing.output),
          "API routing requires a required string enum matching its explicit routes",
        );
      }
      for (const [name, variable] of Object.entries(node.inputs))
        validateMapping(
          isChannelContextField(variable)
            ? channelContextFields[variable]
            : this.#schemas.get(variable)!,
          cap.inputs.properties[name]!,
        );
      for (const [name, variable] of Object.entries(node.outputs))
        validateMapping(
          cap.outputs.properties[name]!,
          this.#schemas.get(variable)!,
        );
      this.#actions.set(key, cap);
    }
  }

  initialize(
    options: { execution_id?: string; context?: ChannelContext } = {},
  ): TransitionOutcome {
    const definition = this.#definition,
      node = definition.nodes[definition.entry]!;
    const state: ExecutionState = {
      state_version: "1.0",
      experience_id: definition.id,
      schema_version: definition.schema_version,
      definition_digest: this.#digest,
      current_node: definition.entry,
      values: Object.create(null) as ExecutionState["values"],
      completed: node.type === "end",
      expected_input: this.#expectation(node),
      transition_count: 0,
    };
    if (definition.schema_version !== "1.0") {
      requireCondition(
        options.execution_id !== undefined,
        "Schema 1.1 requires a caller-owned unique execution ID",
      );
      state.state_version = "1.1";
      state.execution_id = options.execution_id;
      state.receipts = {};
    }
    if (supportsHistory(definition.schema_version)) state.history = [];
    if (definition.schema_version === "1.3") state.menu_snapshots = {};
    if (options.context) state.context = cloneJson(options.context);
    for (const [name, variable] of Object.entries(definition.variables))
      if (variable.default !== undefined) state.values[name] = variable.default;
    return this.#settle(parseState(state));
  }

  resume(state: unknown): TransitionOutcome {
    const checked = this.#checkState(state);
    return "status" in checked ? checked : this.#settle(checked);
  }

  advance(state: unknown, event: unknown): TransitionOutcome {
    const checked = this.#checkState(state);
    if ("status" in checked) return checked;
    const node = this.#definition.nodes[checked.current_node]!;
    if (!["menu", "collect", "action"].includes(node.type))
      return this.#error(
        "input_not_expected",
        "This node does not accept input.",
        checked,
      );
    let input;
    try {
      input = parseInput(event);
    } catch {
      return this.#error(
        "invalid_input",
        "Use a supported typed input.",
        checked,
      );
    }
    if (checked.transition_count === MAX_TRANSITIONS)
      return this.#error(
        "transition_limit",
        "Execution transition budget is exhausted.",
        checked,
      );
    const navigationInput =
      node.type === "menu" && input.type === "selection"
        ? input.choice_id
        : node.type === "collect" && input.type === "value"
          ? input.value
          : undefined;
    if (
      supportsHistory(this.#definition.schema_version) &&
      (node.type === "menu" || node.type === "collect")
    ) {
      const navigation = navigationFor(this.#definition, checked.current_node);
      const previous =
        navigation.history_return &&
        (navigationInput === "0" || navigationInput === 0);
      const main = navigation.main_menu_return && navigationInput === "00";
      if (
        navigation.goodbye_target &&
        (navigationInput === "99" || navigationInput === 99)
      )
        return this.#settle(
          this.#move(checked, navigation.goodbye_target),
          checked,
        );
      if (previous || main) {
        const history = checked.history ?? [];
        const candidate = this.#move(
          checked,
          main
            ? this.#definition.entry
            : (history.at(-1) ?? this.#definition.entry),
          false,
          !main && history.length > 0,
        );
        candidate.history = main ? [] : history.slice(0, -1);
        return this.#settle(candidate, checked);
      }
    }
    if (node.type === "action") {
      if (
        checked.expected_input !== "confirmation" ||
        input.type !== "confirmation"
      )
        return this.#error(
          "input_not_expected",
          "Action awaits confirmation or a verified result.",
          checked,
        );
      if (!input.confirmed)
        return this.#settle(this.#move(checked, node.failure), checked);
      const candidate = cloneJson(checked);
      candidate.pending!.request.confirmed = true;
      candidate.expected_input = "pending";
      return this.#settle(candidate, checked);
    }
    let candidate: ExecutionState;
    if (node.type === "menu") {
      if (input.type !== "selection")
        return this.#error(
          "invalid_input",
          "A menu requires a choice selection.",
          checked,
        );
      if (node.list) {
        const choice = checked.menu_snapshots?.[
          checked.current_node
        ]?.choices.find((item) => item.id === input.choice_id);
        if (!choice)
          return this.#error(
            "invalid_choice",
            "Select a displayed list choice.",
            checked,
          );
        candidate = this.#move(checked, node.list.target);
        candidate.values[node.list.selected_variable] = cloneJson(choice.value);
        return this.#settle(candidate, checked);
      }
      const choice = node.choices.find(
        (choice) =>
          choice.id === input.choice_id &&
          (!choice.when ||
            (has(checked.values, choice.when.variable) &&
              equalScalar(
                checked.values[choice.when.variable]! as Scalar,
                choice.when.equals,
              ))),
      );
      if (!choice?.enabled)
        return this.#error(
          "invalid_choice",
          "Select an enabled menu choice.",
          checked,
        );
      candidate = this.#move(checked, choice.target!);
      for (const [name, value] of Object.entries(choice.assign ?? {}))
        candidate.values[name] = cloneJson(value);
      try {
        for (const [target, source] of Object.entries(
          choice.assign_from ?? {},
        )) {
          requireCondition(has(checked.values, source));
          validateValue(this.#schemas.get(target)!, checked.values[source]);
          candidate.values[target] = cloneJson(checked.values[source]!);
        }
      } catch {
        return this.#error(
          "invalid_value",
          "Variable copy requires an initialized value within the target bounds.",
          checked,
        );
      }
    } else {
      requireCondition(node.type === "collect");
      if (input.type !== "value")
        return this.#error(
          "invalid_input",
          "Collection requires a typed value.",
          checked,
        );
      try {
        validateScalar(
          this.#collectSchemas.get(checked.current_node)!,
          input.value,
        );
      } catch {
        return this.#error(
          "invalid_value",
          "Value does not match the declared type or constraints.",
          checked,
          { variable: node.variable },
        );
      }
      candidate = this.#move(checked, node.next);
      candidate.values[node.variable] = input.value;
    }
    return this.#settle(candidate, checked);
  }

  acceptResult(state: unknown, source: unknown): TransitionOutcome {
    const checked = this.#checkState(state);
    if ("status" in checked) return checked;
    let result: InvocationResult;
    try {
      result = parseInvocationResult(source);
    } catch {
      return this.#error("invalid_result", "Result shape is invalid.", checked);
    }
    if (!this.#resultKey || !verifyResult(result, this.#resultKey))
      return this.#error(
        "unauthenticated_result",
        "Result proof is not trusted.",
        checked,
      );
    const receipt = digest(unsignedResult(result));
    if (checked.receipts && has(checked.receipts, result.invocation_id)) {
      if (checked.receipts[result.invocation_id] === receipt)
        return this.#settle(checked);
      return this.#error(
        "stale_result",
        "Conflicting terminal result.",
        checked,
      );
    }
    if (!checked.pending || checked.expected_input !== "pending")
      return this.#error(
        "stale_result",
        "No matching executable invocation is pending.",
        checked,
      );
    const request = checked.pending.request;
    if (
      result.invocation_id !== request.invocation_id ||
      result.input_digest !== request.input_digest ||
      result.capability_digest !== request.capability_digest
    )
      return this.#error(
        "stale_result",
        "Result correlation does not match pending intent.",
        checked,
      );
    if (result.status === "pending" || result.status === "unknown") {
      const candidate = cloneJson(checked);
      candidate.pending!.uncertain ||= result.status === "unknown";
      return this.#settle(candidate);
    }
    const node = this.#definition.nodes[checked.current_node]!;
    requireCondition(node.type === "action");
    const cap = this.#actions.get(checked.current_node)!;
    let target = node.failure;
    if (result.status === "succeeded") {
      try {
        validatePayload(cap.outputs, result.outputs);
        requireCondition(
          this.#definition.schema_version === "1.3" ||
            Object.keys(node.outputs).every((name) =>
              has(result.outputs, name),
            ),
          "Mapped outputs must be present before schema 1.3",
        );
        if (node.routing) {
          const route = result.outputs[node.routing.output];
          requireCondition(
            typeof route === "string" && has(node.routing.targets, route),
          );
          target = node.routing.targets[route]!;
        } else target = node.success;
      } catch {
        return this.#error(
          "invalid_result",
          "Result outputs do not match the pinned contract.",
          checked,
        );
      }
    }
    if (checked.transition_count === MAX_TRANSITIONS)
      return this.#error(
        "transition_limit",
        "No result transition budget remains.",
        checked,
      );
    const candidate = this.#move(checked, target);
    if (result.status === "succeeded")
      for (const [name, variable] of Object.entries(node.outputs))
        if (has(result.outputs, name))
          candidate.values[variable] = cloneJson(result.outputs[name]!);
        else delete candidate.values[variable];
    candidate.receipts![result.invocation_id] = receipt;
    return this.#settle(candidate, candidate);
  }

  #expectation(
    node: ExperienceNode | undefined,
  ): ExecutionState["expected_input"] {
    return node?.type === "menu"
      ? "menu"
      : node?.type === "collect"
        ? "collect"
        : "none";
  }

  #checkState(
    source: unknown,
  ): ExecutionState | Extract<TransitionOutcome, { status: "error" }> {
    try {
      const checked = parseState(source);
      if (
        checked.experience_id !== this.#definition.id ||
        checked.schema_version !== this.#definition.schema_version ||
        checked.definition_digest !== this.#digest
      )
        return this.#error(
          "definition_mismatch",
          "State belongs to a different definition.",
        );
      const node = has(this.#definition.nodes, checked.current_node)
        ? this.#definition.nodes[checked.current_node]
        : undefined;
      if (supportsHistory(checked.schema_version))
        requireCondition(
          checked.history !== undefined &&
            checked.history.every((id) =>
              ["menu", "collect"].includes(
                this.#definition.nodes[id]?.type ?? "",
              ),
            ),
        );
      else requireCondition(checked.history === undefined);
      if (checked.schema_version === "1.0")
        requireCondition(
          checked.state_version === "1.0" &&
            checked.execution_id === undefined &&
            checked.pending === undefined &&
            checked.receipts === undefined,
        );
      else
        requireCondition(
          checked.state_version === "1.1" &&
            checked.execution_id !== undefined &&
            checked.receipts !== undefined,
        );
      let expected = this.#expectation(node);
      if (node?.type === "action") {
        if (checked.pending) {
          const request = this.#request(
            checked,
            node,
            checked.pending.request.confirmed,
          );
          requireCondition(
            equivalent(request, checked.pending.request) &&
              !has(checked.receipts!, request.invocation_id),
          );
          expected =
            node.confirmation_required && !request.confirmed
              ? "confirmation"
              : "pending";
        } else expected = "none";
      } else requireCondition(checked.pending === undefined);
      requireCondition(
        node &&
          checked.expected_input === expected &&
          checked.completed === (node.type === "end"),
      );
      for (const [name, value] of Object.entries(checked.values)) {
        requireCondition(this.#schemas.has(name));
        validateValue(this.#schemas.get(name)!, value);
      }
      for (const [id, snapshot] of Object.entries(
        checked.menu_snapshots ?? {},
      )) {
        const menu = this.#definition.nodes[id];
        requireCondition(menu?.type === "menu" && menu.list);
        const source = this.#definition.variables[menu.list.variable]!;
        requireCondition(
          source.type === "array" &&
            snapshot.choices.length <= source.max_items &&
            (snapshot.choices.length === 0 ||
              snapshot.choices.length >= (source.min_items ?? 0)),
        );
        const valueSchema =
          source.items.type === "object"
            ? source.items.properties[menu.list.value_field!]!
            : source.items;
        const values: Scalar[] = [];
        for (const [index, choice] of snapshot.choices.entries()) {
          requireCondition(
            choice.id === `list.${index + 1}` &&
              !values.some((value) => equalScalar(value, choice.value)),
          );
          validateScalar(
            variableScalar(
              this.#definition.variables[menu.list.selected_variable]!,
            ),
            choice.value,
          );
          validateScalar(valueSchema, choice.value);
          values.push(choice.value);
        }
      }
      return checked;
    } catch {
      return this.#error(
        "invalid_state",
        "State is malformed or inconsistent.",
      );
    }
  }

  #move(
    state: ExecutionState,
    target: string,
    recordHistory = true,
    preserveSnapshot = false,
  ): ExecutionState {
    const moved = cloneJson(state),
      node = this.#definition.nodes[target]!;
    if (
      recordHistory &&
      supportsHistory(this.#definition.schema_version) &&
      ["menu", "collect"].includes(
        this.#definition.nodes[state.current_node]!.type,
      ) &&
      state.current_node !== target
    )
      moved.history = [...(state.history ?? []), state.current_node].slice(
        -128,
      );
    moved.current_node = target;
    moved.expected_input = this.#expectation(node);
    moved.completed = node.type === "end";
    moved.transition_count++;
    delete moved.pending;
    if (!preserveSnapshot && node.type === "menu" && node.list)
      delete moved.menu_snapshots?.[target];
    return moved;
  }

  #request(
    state: ExecutionState,
    node: ActionNode,
    confirmed: boolean,
  ): InvocationRequest {
    const cap = this.#actions.get(state.current_node)!;
    const inputs: Record<string, Scalar> = Object.create(null) as Record<
      string,
      Scalar
    >;
    for (const [name, variable] of Object.entries(node.inputs)) {
      if (isChannelContextField(variable)) {
        const value = channelContextValue(state.context, variable);
        requireCondition(
          value !== undefined,
          "Trusted channel context is unavailable",
        );
        inputs[name] = value;
      } else {
        requireCondition(has(state.values, variable));
        const schema = this.#schemas.get(variable)!;
        requireCondition(schema.type !== "array");
        validateScalar(schema, state.values[variable]);
        inputs[name] = state.values[variable] as Scalar;
      }
    }
    validatePayload(cap.inputs, inputs);
    const inputHash = digest(inputs),
      capHash = digest(cap);
    return {
      invocation_id: digest({
        execution: state.execution_id,
        definition: this.#digest,
        node: state.current_node,
        ordinal: state.transition_count,
        capability: capHash,
        input: inputHash,
      }),
      execution_id: state.execution_id!,
      definition_digest: this.#digest,
      node_id: state.current_node,
      ordinal: state.transition_count,
      capability: cloneJson(this.#definition.capability_refs[node.capability]!),
      capability_digest: capHash,
      inputs,
      input_digest: inputHash,
      permission: node.authorization.permission,
      policy: cloneJson(cap.policy),
      confirmed,
      max_attempts: 1,
    };
  }

  #settle(
    initial: ExecutionState,
    original?: ExecutionState,
  ): TransitionOutcome {
    let state = initial,
      automatic = 0;
    const checkpoint = original ?? initial;
    let node = this.#definition.nodes[state.current_node]!;
    while (node.type === "decision" || (node.type === "menu" && node.list)) {
      if (node.type === "menu") {
        const list = node.list!;
        try {
          if (!state.menu_snapshots?.[state.current_node]) {
            const items = state.values[list.variable];
            requireCondition(items === undefined || Array.isArray(items));
            const values: Scalar[] = [];
            const choices =
              items?.map((item, index) => {
                const value = list.value_field
                  ? (item as Record<string, Scalar>)[list.value_field]
                  : (item as Scalar);
                const rawLabel = list.label_field
                  ? (item as Record<string, Scalar>)[list.label_field]
                  : value;
                validateScalar(
                  variableScalar(
                    this.#definition.variables[list.selected_variable]!,
                  ),
                  value,
                );
                requireCondition(
                  !values.some((previous) => equalScalar(previous, value)),
                );
                values.push(value);
                const label =
                  typeof rawLabel === "string"
                    ? rawLabel
                    : canonicalJson(rawLabel, false);
                requireCondition(codePointLength(label) <= 120);
                return { id: `list.${index + 1}`, label, value };
              }) ?? [];
            state = cloneJson(state);
            state.menu_snapshots ??= {};
            state.menu_snapshots[state.current_node] = {
              message: choices.length
                ? this.#render(
                    this.#definition.messages[node.message]!,
                    state,
                    4096,
                  )
                : "",
              choices,
            };
          }
          if (state.menu_snapshots![state.current_node]!.choices.length) break;
        } catch {
          return this.#error(
            "invalid_value",
            "API list requires valid, unique bounded choices.",
            checkpoint,
          );
        }
      }
      if (automatic === MAX_AUTOMATIC_TRANSITIONS)
        return this.#error(
          "automatic_transition_limit",
          "Automatic transition budget is exhausted.",
          checkpoint,
          { node_id: state.current_node },
        );
      if (state.transition_count === MAX_TRANSITIONS)
        return this.#error(
          "transition_limit",
          "Execution transition budget is exhausted.",
          checkpoint,
          { node_id: state.current_node },
        );
      let target =
        node.type === "menu" ? node.list!.empty_target : node.default;
      for (const branch of node.type === "decision" ? node.cases : []) {
        if (!has(state.values, branch.variable))
          return this.#error(
            "missing_variable",
            "Decision requires a value for a declared variable.",
            checkpoint,
            { node_id: state.current_node, variable: branch.variable },
          );
        if (
          equalScalar(state.values[branch.variable]! as Scalar, branch.value)
        ) {
          target = branch.target;
          break;
        }
      }
      state = this.#move(state, target, node.type !== "menu");
      automatic++;
      node = this.#definition.nodes[state.current_node]!;
    }
    try {
      state = parseState(state);
    } catch {
      return this.#error(
        "state_limit",
        "Result exceeds the bounded state contract.",
        checkpoint,
        { node_id: state.current_node },
      );
    }
    const render = (text: string, limit: number) => {
      return this.#render(text, state, limit);
    };
    let message: string;
    let choices: Extract<Interaction, { type: "menu" }>["choices"] = [];
    try {
      message =
        node.type === "menu" && node.list
          ? state.menu_snapshots![state.current_node]!.message
          : render(this.#definition.messages[node.message]!, 4096);
      if (node.type === "menu" && node.list) {
        const snapshot = state.menu_snapshots![state.current_node]!;
        choices = snapshot.choices.map(({ id, label }) => ({
          id,
          label,
          enabled: true,
        }));
      } else if (node.type === "menu")
        choices = node.choices
          .filter(
            (choice) =>
              !choice.when ||
              (has(state.values, choice.when.variable) &&
                equalScalar(
                  state.values[choice.when.variable]! as Scalar,
                  choice.when.equals,
                )),
          )
          .map((choice) => ({
            id: choice.id,
            label: render(choice.label, 120),
            enabled: choice.enabled!,
          }));
      if (
        supportsHistory(this.#definition.schema_version) &&
        (node.type === "menu" || node.type === "collect")
      ) {
        const french = this.#definition.default_locale.startsWith("fr");
        const settings = navigationFor(this.#definition, state.current_node);
        const navigation = [
          ...(settings.history_return
            ? [{ id: "0", label: french ? "Retour" : "Return", enabled: true }]
            : []),
          ...(settings.main_menu_return
            ? [
                {
                  id: "00",
                  label: french ? "Menu principal" : "Main menu",
                  enabled: true,
                },
              ]
            : []),
          ...(settings.goodbye_target
            ? [
                {
                  id: "99",
                  label: french ? "Quitter" : "Goodbye",
                  enabled: true,
                  navigation: true,
                },
              ]
            : []),
        ];
        if (node.type === "menu") {
          choices = choices.filter(
            (choice) => !navigation.some((item) => item.id === choice.id),
          );
          choices.push(...navigation);
          requireCondition(choices.length <= 32);
        } else {
          message += navigation
            .map((item) => `\n${item.id}. ${item.label}`)
            .join("");
          requireCondition(codePointLength(message) <= 4096);
        }
      }
    } catch {
      return this.#error(
        node.type === "menu" && node.list
          ? "invalid_value"
          : "missing_variable",
        node.type === "menu" && node.list
          ? "API choices exceed the menu display or navigation limits."
          : "Text requires initialized public variables within display limits.",
        checkpoint,
        { node_id: state.current_node },
      );
    }
    const base = {
      node_id: state.current_node,
      message,
      locale: this.#definition.default_locale,
    };
    if (node.type === "action") {
      if (state.transition_count === MAX_TRANSITIONS)
        return this.#error(
          "transition_limit",
          "No budget remains to complete this action.",
          checkpoint,
        );
      try {
        state.pending ??= {
          request: this.#request(state, node, false),
          uncertain: false,
        };
        state.expected_input =
          node.confirmation_required && !state.pending.request.confirmed
            ? "confirmation"
            : "pending";
        state = parseState(state);
      } catch {
        return this.#error(
          "invalid_action_inputs",
          "Action requires valid mapped inputs and bounded state.",
          checkpoint,
        );
      }
      const interaction: Interaction = {
        ...base,
        type: state.expected_input as "confirmation" | "pending",
        capability: node.capability,
      };
      if (state.expected_input === "pending")
        return {
          status: "pending",
          state,
          interaction,
          invocation: cloneJson(state.pending!.request),
        };
      return { status: "waiting", state, interaction };
    }
    let interaction: Interaction;
    if (node.type === "menu")
      interaction = {
        ...base,
        type: "menu",
        choices,
      };
    else if (node.type === "collect")
      interaction = {
        ...base,
        type: "collect",
        variable: node.variable,
        input_schema: cloneJson(this.#collectSchemas.get(state.current_node)!),
      };
    else {
      interaction = { ...base, type: "end" };
      if (node.display !== undefined) {
        if (!node.display.every((key) => has(state.values, key)))
          return this.#error(
            "missing_variable",
            "Display requires collected output values.",
            checkpoint,
          );
        interaction.data = Object.fromEntries(
          node.display.map((key) => [key, state.values[key]!]),
        ) as Record<string, Scalar>;
      }
    }
    return {
      status: state.completed ? "completed" : "waiting",
      state,
      interaction,
    };
  }

  #error(
    code: ErrorCode,
    message: string,
    state?: ExecutionState,
    extra: { node_id?: string; variable?: string } = {},
  ): Extract<TransitionOutcome, { status: "error" }> {
    const error: TransitionError = {
      category: executionErrors.has(code) ? "execution" : "validation",
      code,
      message,
    };
    if (extra.node_id !== undefined || state)
      error.node_id = extra.node_id ?? state!.current_node;
    if (extra.variable !== undefined) error.variable = extra.variable;
    return state
      ? { status: "error", error, state: cloneJson(state) }
      : { status: "error", error };
  }
  #render(text: string, state: ExecutionState, limit: number): string {
    if (!supportsHistory(this.#definition.schema_version)) return text;
    const result = text.replace(
      /\{([A-Za-z0-9][A-Za-z0-9_.-]{0,63})\}/g,
      (_, name: string) => {
        requireCondition(
          has(state.values, name) && this.#schemas.get(name)?.type !== "array",
        );
        const value = state.values[name]!;
        return typeof value === "string" ? value : canonicalJson(value, false);
      },
    );
    requireCondition(codePointLength(result) <= limit);
    return result;
  }
}

export function requireState(outcome: TransitionOutcome): ExecutionState {
  if (outcome.status === "error" || !outcome.state)
    throw new ContractError(
      "Transition did not produce an executable checkpoint",
    );
  return outcome.state;
}
export * from "./hybrid-settlement.js";
export * from "./hybrid-web-chat.js";
export * from "./hybrid-offline.js";
export {
  validateHybridGatewayPolicy,
  type HybridGatewayPolicy,
} from "./hybrid-gateway.js";
