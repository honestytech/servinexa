import {
  canonicalJson,
  parseExperience,
  parseExperienceDraft,
  parseJson,
  type ExperienceDocument,
  type ExperienceDefinition,
  type CanvasMetadata,
} from "@servinexa/contracts";
import type { MenuConfig } from "./menu";

export function visualMenu(
  definition: ExperienceDefinition,
  canvas: CanvasMetadata,
): MenuConfig | null {
  if (
    definition.schema_version === "1.2" ||
    Object.keys(definition.variables).length ||
    Object.keys(definition.capability_refs).length ||
    Object.values(definition.nodes).some((node) =>
      node.type === "menu"
        ? node.choices.some((choice) => !/^[0-9]+$/.test(choice.id))
        : node.type !== "end" || !!node.display?.length,
    )
  )
    return null;
  return {
    name: definition.name,
    start: definition.entry,
    invalid_choice_text: "",
    closing_text: "",
    variables: {},
    nodes: Object.fromEntries(
      Object.entries(definition.nodes).map(([id, node]) => [
        id,
        {
          name: canvas.names[id] ?? id,
          title: "message" in node ? definition.messages[node.message]! : "",
          end_of_session: node.type === "end",
          choices:
            node.type === "menu"
              ? node.choices.map((choice) => ({
                  input: choice.id,
                  label: choice.label,
                  enabled: choice.enabled !== false,
                  target: choice.target ?? null,
                }))
              : [],
        },
      ]),
    ),
  };
}

export function reuseTemplateNodes(
  current: ExperienceDocument,
  original: ExperienceDocument,
  shared: ExperienceDocument,
): ExperienceDocument | null {
  const source = parseExperienceDraft(parseJson(current.definition));
  const baseline = parseExperience(parseJson(original.definition));
  const content = (definition: ExperienceDefinition) =>
    canonicalJson({
      nodes: definition.nodes,
      messages: definition.messages,
      variables: definition.variables,
      capability_refs: definition.capability_refs,
      default_locale: definition.default_locale,
    });
  if (
    content(source) !== content(baseline) ||
    canonicalJson(parseJson(current.capabilities)) !==
      canonicalJson(parseJson(original.capabilities))
  )
    return null;
  const target = parseExperience(parseJson(shared.definition));
  target.id = source.id;
  target.name = source.name;
  if (source.schema_version === "1.2")
    target.navigation = { ...target.navigation, ...source.navigation };
  return {
    ...current,
    definition: canonicalJson(parseExperience(target)),
    canvas: shared.canvas,
  };
}
