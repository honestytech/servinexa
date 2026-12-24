import {
  canonicalJson,
  cloneJson,
  parseExperienceDraft,
  parseJson,
  type ExperienceDocument,
  type ExperienceNode,
} from "@servinexa/contracts";

export function canvasDefinition(document: ExperienceDocument) {
  return parseExperienceDraft(parseJson(document.definition));
}

export function editCanvas(
  document: ExperienceDocument,
  edit: (definition: ReturnType<typeof canvasDefinition>) => void,
): ExperienceDocument {
  const definition = canvasDefinition(document);
  edit(definition);
  return {
    ...document,
    definition: canonicalJson(parseExperienceDraft(definition)),
  };
}

export function stepRoutes(node: ExperienceNode) {
  switch (node.type) {
    case "menu":
      if (node.list)
        return [
          {
            key: "list:selection",
            label: "Item selected",
            target: node.list.target,
          },
          {
            key: "list:empty",
            label: "Empty list",
            target: node.list.empty_target,
          },
        ];
      return node.choices.map((choice, index) => ({
        key: `choice:${index}`,
        label: choice.id,
        target: choice.enabled === false ? undefined : choice.target,
      }));
    case "collect":
      return [{ key: "next", label: "Next", target: node.next }];
    case "decision":
      return [
        ...node.cases.map((branch, index) => ({
          key: `case:${index}`,
          label: `${branch.variable} = ${String(branch.value)}`,
          target: branch.target,
        })),
        { key: "default", label: "Otherwise", target: node.default },
      ];
    case "action":
      return [
        ...(node.routing
          ? Object.entries(node.routing.targets).map(([value, target]) => ({
              key: `route:${value}`,
              label: value,
              target,
            }))
          : [{ key: "success", label: "Success", target: node.success }]),
        { key: "failure", label: "Failure", target: node.failure },
      ];
    default:
      return [];
  }
}

export function connectStep(
  document: ExperienceDocument,
  source: string,
  route: string,
  target: string | null,
) {
  return editCanvas(document, (definition) => {
    const node = definition.nodes[source];
    if (!node || (target && !definition.nodes[target]))
      throw new Error("Choose an existing step.");
    if (!stepRoutes(node).some((item) => item.key === route))
      throw new Error("Choose an existing connection point.");
    if (node.type === "menu") {
      if (node.list) {
        if (!target)
          throw new Error(
            "Redirect this required route instead of removing it.",
          );
        if (route === "list:selection") node.list.target = target;
        else node.list.empty_target = target;
        return;
      }
      const choice = node.choices[Number(route.slice(7))]!;
      choice.enabled = target !== null;
      if (target) choice.target = target;
      else delete choice.target;
    } else {
      if (!target)
        throw new Error("Redirect this required route instead of removing it.");
      if (node.type === "collect") node.next = target;
      if (node.type === "decision") {
        if (route === "default") node.default = target;
        else node.cases[Number(route.slice(5))]!.target = target;
      }
      if (node.type === "action") {
        if (route === "failure") node.failure = target;
        else if (node.routing) {
          const value = route.slice(6);
          const previous = node.routing.targets[value];
          node.routing.targets[value] = target;
          if (node.success === previous)
            node.success = Object.values(node.routing.targets)[0]!;
        } else node.success = target;
      }
    }
  });
}

function uniqueId(prefix: string, values: object) {
  let index = 1;
  while (Object.hasOwn(values, `${prefix}_${index}`)) index++;
  return `${prefix}_${index}`;
}

function createCanvasNode(
  definition: ReturnType<typeof canvasDefinition>,
  kind: ExperienceNode["type"],
  message: string,
  target: string | undefined,
  continueLabel: string,
): ExperienceNode {
  if (kind === "menu")
    return {
      type: kind,
      message,
      choices: [{ id: "1", label: continueLabel, enabled: false }],
    };
  if (kind === "end") return { type: kind, message };
  if (!target)
    throw new Error("Add another End step before changing to a routed type.");
  if (kind === "collect") {
    const variable = uniqueId("answer", definition.variables);
    definition.variables[variable] = {
      type: "string",
      sensitivity: "public",
      persistence: "conversation",
      max_length: 4096,
    };
    return {
      type: kind,
      message,
      variable,
      next: target,
    };
  }
  if (kind === "decision") return { type: kind, cases: [], default: target };
  const capability = Object.keys(definition.capability_refs)[0];
  if (!capability)
    throw new Error("Configure an API capability before adding an API step.");
  if (definition.schema_version === "1.0") definition.schema_version = "1.1";
  return {
    type: kind,
    message,
    capability,
    inputs: {},
    outputs: {},
    success: target,
    failure: target,
    authorization: { permission: "invoke" },
    confirmation_required: true,
  };
}

export function addCanvasStep(
  document: ExperienceDocument,
  kind: ExperienceNode["type"],
  position: { x: number; y: number },
  label: string,
  continueLabel = "Continue",
) {
  const definition = canvasDefinition(document);
  const id = uniqueId(kind, definition.nodes);
  const message = uniqueId("message", definition.messages);
  const terminal = Object.keys(definition.nodes).find(
    (key) => definition.nodes[key]!.type === "end",
  );
  const node = createCanvasNode(
    definition,
    kind,
    message,
    terminal ?? definition.entry,
    continueLabel,
  );
  definition.nodes[id] = node;
  if (kind !== "decision") definition.messages[message] = label;
  return {
    id,
    document: {
      ...document,
      definition: canonicalJson(parseExperienceDraft(definition)),
      canvas: {
        ...document.canvas,
        names: { ...document.canvas.names, [id]: label },
        positions: { ...document.canvas.positions, [id]: position },
      },
    },
  };
}

export function changeCanvasStepType(
  document: ExperienceDocument,
  id: string,
  kind: ExperienceNode["type"],
  continueLabel = "Continue",
): ExperienceDocument {
  return editCanvas(document, (definition) => {
    const original = definition.nodes[id];
    if (!original) throw new Error("Choose an existing step.");
    if (original.type === kind) return;
    if (definition.navigation.goodbye_target === id)
      throw new Error(
        "Choose another shared Goodbye step before changing its type.",
      );
    const routes = [
      ...new Set(
        stepRoutes(original)
          .map((route) => route.target)
          .filter((target): target is string => !!target && target !== id),
      ),
    ];
    const target =
      routes.length === 1
        ? routes[0]
        : Object.keys(definition.nodes).find(
            (key) => key !== id && definition.nodes[key]!.type === "end",
          );
    const message =
      "message" in original
        ? original.message
        : uniqueId("message", definition.messages);
    const replacement = createCanvasNode(
      definition,
      kind,
      message,
      target,
      continueLabel,
    );
    if ("message" in replacement && !("message" in original))
      definition.messages[message] = document.canvas.names[id] || id;
    if (replacement.type === "menu" && routes.length === 1)
      replacement.choices[0] = {
        id: "1",
        label: continueLabel,
        enabled: true,
        target: routes[0],
      };
    if (
      (original.type === "menu" || original.type === "collect") &&
      (replacement.type === "menu" || replacement.type === "collect") &&
      original.navigation
    )
      replacement.navigation = cloneJson(original.navigation);
    definition.nodes[id] = replacement;
  });
}

export function duplicateCanvasSteps(
  document: ExperienceDocument,
  ids: string[],
  positions: Record<string, { x: number; y: number }>,
  suffix: string,
  source: ExperienceDocument = document,
) {
  const definition = canvasDefinition(document);
  const originalDefinition = canvasDefinition(source);
  const names = { ...document.canvas.names };
  const nextPositions = { ...document.canvas.positions };
  const mapping = new Map<string, string>();
  for (const id of new Set(ids)) {
    const original = originalDefinition.nodes[id];
    if (!original) continue;
    const copy = uniqueId(original.type, definition.nodes);
    const node = cloneJson(original);
    if ("message" in node) {
      const message = uniqueId("message", definition.messages);
      definition.messages[message] = originalDefinition.messages[node.message]!;
      node.message = message;
    }
    definition.nodes[copy] = node;
    names[copy] = `${source.canvas.names[id] || id} ${suffix}`.slice(0, 120);
    const position = positions[id] ?? { x: 0, y: 0 };
    nextPositions[copy] = { x: position.x + 48, y: position.y + 48 };
    mapping.set(id, copy);
  }
  for (const copy of mapping.values()) {
    const node = definition.nodes[copy]!;
    const target = (id: string) => mapping.get(id) ?? id;
    if (node.type === "menu") {
      if (node.list) {
        node.list.target = target(node.list.target);
        node.list.empty_target = target(node.list.empty_target);
      } else
        node.choices.forEach((choice) => {
          if (choice.target) choice.target = target(choice.target);
        });
    }
    if (node.type === "collect") node.next = target(node.next);
    if (node.type === "decision") {
      node.default = target(node.default);
      node.cases.forEach((branch) => {
        branch.target = target(branch.target);
      });
    }
    if (node.type === "action") {
      node.success = target(node.success);
      node.failure = target(node.failure);
      if (node.routing)
        node.routing.targets = Object.fromEntries(
          Object.entries(node.routing.targets).map(([key, id]) => [
            key,
            target(id),
          ]),
        );
    }
  }
  const next = {
    ...document,
    definition: canonicalJson(parseExperienceDraft(definition)),
    canvas: { ...document.canvas, names, positions: nextPositions },
  };
  return { document: next, ids: [...mapping.values()] };
}

export function deleteCanvasSteps(document: ExperienceDocument, ids: string[]) {
  const remove = new Set(ids);
  const next = editCanvas(document, (definition) => {
    if (
      remove.has(definition.entry) ||
      (definition.navigation.goodbye_target &&
        remove.has(definition.navigation.goodbye_target))
    )
      throw new Error("The entry and shared Goodbye steps cannot be deleted.");
    for (const [id, node] of Object.entries(definition.nodes)) {
      if (remove.has(id)) continue;
      for (const route of stepRoutes(node)) {
        if (!route.target || !remove.has(route.target)) continue;
        if (node.type !== "menu" || node.list)
          throw new Error(
            "Redirect incoming routes before deleting this step.",
          );
        const choice = node.choices[Number(route.key.slice(7))]!;
        choice.enabled = false;
        delete choice.target;
      }
    }
    const messages = new Set<string>();
    for (const id of remove) {
      const node = definition.nodes[id];
      if (node && "message" in node) messages.add(node.message);
      delete definition.nodes[id];
    }
    for (const message of messages)
      if (
        !Object.values(definition.nodes).some(
          (node) => "message" in node && node.message === message,
        )
      )
        delete definition.messages[message];
  });
  return {
    ...next,
    canvas: {
      ...next.canvas,
      positions: Object.fromEntries(
        Object.entries(next.canvas.positions).filter(([id]) => !remove.has(id)),
      ),
      names: Object.fromEntries(
        Object.entries(next.canvas.names).filter(([id]) => !remove.has(id)),
      ),
    },
  };
}
