import { canonicalJson, parseJson, type JsonObject } from "./json.js";
import { parseExperience } from "./validation.js";
import type { ExperienceDocument } from "./control-plane.js";

function object(value: unknown): JsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Expected a menu object");
  return value as JsonObject;
}
function empty(value: unknown) {
  return (
    value === undefined ||
    value === null ||
    (Array.isArray(value)
      ? value.length === 0
      : typeof value === "object" && Object.keys(value).length === 0)
  );
}
export function importLegacyMenu(
  source: unknown,
  id: string,
  locale = "en",
): ExperienceDocument {
  const menu = object(parseJson(canonicalJson(source)));
  if (
    Object.keys(menu).some(
      (key) =>
        ![
          "name",
          "start",
          "invalid_choice_text",
          "closing_text",
          "automatic_return",
          "return_label",
          "variables",
          "nodes",
          "connectors",
          "actions",
          "on_session_end",
        ].includes(key),
    )
  )
    throw new Error("Unsupported legacy menu field");
  const legacy = object(menu.nodes),
    variables = object(menu.variables ?? {});
  if (
    menu.automatic_return !== undefined &&
    typeof menu.automatic_return !== "boolean"
  )
    throw new Error("Automatic return must be boolean");
  if (Object.values(variables).some((value) => typeof value !== "string"))
    throw new Error("Legacy variables must be strings");
  if (menu.invalid_choice_text !== undefined && menu.invalid_choice_text !== "")
    throw new Error("Custom legacy error responses require explicit migration");
  for (const key of ["actions", "connectors", "on_session_end"])
    if (!empty(menu[key]))
      throw new Error(
        "Legacy execution configuration requires explicit capability migration",
      );
  const text = (value: unknown) => {
    if (typeof value !== "string")
      throw new Error("Menu text must be a string");
    return value.replace(/\{([a-z][a-z0-9_]*)\}/g, (_, key: string) => {
      if (typeof variables[key] !== "string")
        throw new Error("Unresolved menu variable");
      return variables[key] as string;
    });
  };
  const parents = new Map<string, Set<string>>();
  const nodes: JsonObject = {},
    messages: JsonObject = {},
    names: Record<string, string> = {};
  for (const [key, raw] of Object.entries(legacy)) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(key))
      throw new Error("Invalid node identifier");
    const node = object(raw);
    if (
      node.end_of_session !== undefined &&
      typeof node.end_of_session !== "boolean"
    )
      throw new Error("Terminal flag must be boolean");
    if (
      Object.keys(node).some(
        (key) =>
          ![
            "name",
            "title",
            "end_of_session",
            "choices",
            "on_enter",
            "on_end",
          ].includes(key),
      )
    )
      throw new Error("Unsupported legacy node field");
    for (const hook of ["on_enter", "on_end", "input", "actions"])
      if (!empty(node[hook]))
        throw new Error("Unsupported legacy node execution");
    if (!Array.isArray(node.choices)) throw new Error("Menu choices required");
    const choices = node.choices.map((rawChoice) => {
      const choice = object(rawChoice);
      if (choice.enabled !== undefined && typeof choice.enabled !== "boolean")
        throw new Error("Choice availability must be boolean");
      if (
        Object.keys(choice).some(
          (key) =>
            ![
              "input",
              "label",
              "target",
              "enabled",
              "actions",
              "branches",
            ].includes(key),
        )
      )
        throw new Error("Unsupported legacy choice field");
      if (!empty(choice.actions) || !empty(choice.branches))
        throw new Error(
          "Conditional legacy routes require explicit capability migration",
        );
      if (typeof choice.input !== "string" || !/^[0-9]+$/.test(choice.input))
        throw new Error("Explicit numeric menu keys required");
      const enabled = choice.enabled !== false;
      if (enabled && typeof choice.target !== "string")
        throw new Error("Enabled route requires a target");
      if (!enabled && choice.target != null)
        throw new Error("Disabled route must not have a target");
      if (enabled && choice.input !== "0") {
        const target = choice.target as string;
        if (!parents.has(target)) parents.set(target, new Set());
        parents.get(target)!.add(key);
      }
      return {
        id: choice.input,
        label: text(choice.label),
        enabled,
        ...(enabled ? { target: choice.target as string } : {}),
      };
    });
    messages[key] = text(node.title);
    names[key] = typeof node.name === "string" && node.name ? node.name : key;
    nodes[key] =
      node.end_of_session === true
        ? { type: "end", message: key }
        : { type: "menu", message: key, choices };
    if (node.end_of_session === true && choices.length)
      throw new Error("Terminal choices cannot be imported");
  }
  if (menu.automatic_return === true) {
    const visiting = new Set<string>(),
      visited = new Set<string>();
    const visit = (key: string) => {
      if (visiting.has(key))
        throw new Error(
          "History-dependent cycles require an explicit navigation redesign",
        );
      if (visited.has(key)) return;
      visiting.add(key);
      for (const [target, incoming] of parents)
        if (incoming.has(key)) visit(target);
      visiting.delete(key);
      visited.add(key);
    };
    Object.keys(nodes).forEach(visit);
    for (const [key, raw] of Object.entries(nodes)) {
      const node = object(raw);
      if (node.type !== "menu" || key === menu.start) continue;
      const choices = node.choices as JsonObject[];
      if (choices.some((choice) => choice.id === "0")) continue;
      const incoming = [...(parents.get(key) ?? [])];
      if (incoming.length !== 1)
        throw new Error(
          "Ambiguous automatic return requires explicit navigation",
        );
      choices.push({
        id: "0",
        label: text(menu.return_label ?? "Return"),
        enabled: true,
        target: incoming[0]!,
      });
    }
  }
  const definition = parseExperience({
    schema_version: "1.1",
    id,
    name: menu.name,
    entry: menu.start,
    default_locale: locale,
    messages,
    nodes,
    variables: {},
    capability_refs: {},
    navigation: { history_return: false },
  });
  return {
    definition: canonicalJson(definition),
    capabilities: "[]",
    canvas: { names, positions: {} },
  };
}
