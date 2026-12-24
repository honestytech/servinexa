import {
  channelContextFields,
  isChannelContextField,
  parseCapability,
  parseExperienceDraft,
  parseJson,
  type ExperienceDocument,
  type ExperienceDefinition,
  type CapabilityVersion,
} from "@servinexa/contracts";

export const apiInputsMessage =
  "Collect and map every required API input on every route before validating, simulating or publishing.";
export interface ApiInputReadiness {
  node: string;
  field: string;
  variable: string;
  ready: boolean;
}

export function apiInputReadiness(
  document: ExperienceDocument,
  staged?: ExperienceDefinition,
): ApiInputReadiness[] {
  const definition =
    staged ?? parseExperienceDraft(parseJson(document.definition));
  const raw = parseJson(document.capabilities);
  if (!Array.isArray(raw)) throw new Error("INVALID_CAPABILITIES");
  const capabilities = raw.map(parseCapability);
  const capabilityFor = (alias: string): CapabilityVersion | undefined => {
    const ref = definition.capability_refs[alias];
    return (
      ref &&
      capabilities.find(
        (item) => item.id === ref.id && item.contract_version === ref.version,
      )
    );
  };
  type Edge = {
    from: string;
    to: string;
    add: string[];
    copy?: Record<string, string>;
    remove?: string[];
  };
  const edges: Edge[] = [];
  for (const [id, node] of Object.entries(definition.nodes)) {
    const edge = (
      to: string,
      add: string[] = [],
      copy?: Record<string, string>,
      remove?: string[],
    ) => edges.push({ from: id, to, add, copy, remove });
    if (node.type === "menu") {
      if (node.list) {
        edge(node.list.target, [node.list.selected_variable]);
        edge(node.list.empty_target);
      } else {
        for (const choice of node.choices)
          if (choice.enabled !== false && choice.target)
            edge(
              choice.target,
              Object.keys(choice.assign ?? {}),
              choice.assign_from,
            );
      }
    } else if (node.type === "collect") edge(node.next, [node.variable]);
    else if (node.type === "decision") {
      edge(node.default);
      for (const item of node.cases) edge(item.target);
    } else if (node.type === "action") {
      const required = capabilityFor(node.capability)?.outputs.required ?? [];
      const assigned = Object.entries(node.outputs)
        .filter(([field]) => required.includes(field))
        .map(([, variable]) => variable);
      const cleared =
        definition.schema_version === "1.3"
          ? Object.entries(node.outputs)
              .filter(([field]) => !required.includes(field))
              .map(([, variable]) => variable)
          : [];
      edge(node.success, assigned, undefined, cleared);
      for (const target of Object.values(node.routing?.targets ?? {}))
        edge(target, assigned, undefined, cleared);
      edge(node.failure);
    }
  }
  const reachable = new Set([definition.entry]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const edge of edges)
      if (reachable.has(edge.from) && !reachable.has(edge.to)) {
        reachable.add(edge.to);
        changed = true;
      }
  }
  const defaults = [
    ...Object.keys(channelContextFields),
    ...Object.keys(definition.variables).filter((name) =>
      Object.hasOwn(definition.variables[name]!, "default"),
    ),
  ];
  const incoming = new Map<string, Set<string>>(
    [...reachable].map((id) => [
      id,
      new Set(
        id === definition.entry
          ? defaults
          : [
              ...Object.keys(definition.variables),
              ...Object.keys(channelContextFields),
            ],
      ),
    ]),
  );
  changed = true;
  while (changed) {
    changed = false;
    for (const id of reachable) {
      const predecessors = edges.filter(
        (edge) => edge.to === id && reachable.has(edge.from),
      );
      const supplied = predecessors.map((edge) => {
        const values = new Set(incoming.get(edge.from));
        for (const name of edge.remove ?? []) values.delete(name);
        for (const name of edge.add) values.add(name);
        for (const [target, source] of Object.entries(edge.copy ?? {}))
          if (incoming.get(edge.from)?.has(source)) values.add(target);
        return values;
      });
      if (id === definition.entry) supplied.push(new Set(defaults));
      const next = new Set(
        (supplied[0] ? [...supplied[0]] : []).filter((name) =>
          supplied.every((values) => values.has(name)),
        ),
      );
      const previous = incoming.get(id)!;
      if (
        previous.size !== next.size ||
        [...previous].some((name) => !next.has(name))
      ) {
        incoming.set(id, next);
        changed = true;
      }
    }
  }
  const checks: ApiInputReadiness[] = [];
  for (const [id, node] of Object.entries(definition.nodes)) {
    if (node.type !== "action") continue;
    const capability = capabilityFor(node.capability);
    if (capability?.execution.kind !== "http") continue;
    for (const field of new Set([
      ...capability.inputs.required,
      ...Object.keys(node.inputs),
    ])) {
      const variable = Object.hasOwn(node.inputs, field)
        ? node.inputs[field]!
        : "";
      const actual = isChannelContextField(variable)
        ? channelContextFields[variable]
        : Object.hasOwn(definition.variables, variable)
          ? definition.variables[variable]
          : undefined;
      const expected = capability.inputs.properties[field];
      checks.push({
        node: id,
        field,
        variable,
        ready:
          !!actual &&
          reachable.has(id) &&
          !!incoming.get(id)?.has(variable) &&
          !!expected &&
          (actual.type === expected.type ||
            (expected.type === "number" && actual.type === "integer")),
      });
    }
  }
  return checks;
}

export function requireApiInputs(document: ExperienceDocument) {
  if (apiInputReadiness(document).some((item) => !item.ready))
    throw new Error(apiInputsMessage);
}
