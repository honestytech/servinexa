import { readFileSync } from "node:fs";
import {
  canonicalJson,
  parseJson,
  parseExperience,
  type StudioTemplate,
  type ControlIdentity,
  type JsonObject,
} from "@servinexa/contracts";
import { ControlPlane, requireRole } from "../application/control-plane.js";

export function legacy4308Template(): StudioTemplate {
  const document = parseJson(
    readFileSync("demos/job-alert-4308.studio.json", "utf8"),
  ) as unknown as StudioTemplate;
  return {
    ...document,
    name: parseExperience(parseJson(document.definition)).name + " (4308)",
    responses: {},
  };
}

export function sharedJobAlertTemplate(): StudioTemplate {
  const fixture = parseJson(
    readFileSync("demos/job-alert-shared.mock.json", "utf8"),
  ) as JsonObject;
  const definition = parseExperience(fixture.experience);
  definition.id = parseExperience(
    parseJson(legacy4308Template().definition),
  ).id;
  return {
    name: definition.name,
    definition: canonicalJson(definition),
    capabilities: "[]",
    responses: {},
    canvas: {
      positions: Object.fromEntries(
        Object.keys(definition.nodes).map((id, index) => [
          id,
          { x: index * 290, y: 40 },
        ]),
      ),
      names: Object.fromEntries(
        Object.keys(definition.nodes).map((id) => [id, id]),
      ),
    },
  };
}

export function apiDirectedProcessTemplate(): StudioTemplate {
  const fixture = parseJson(
    readFileSync("demos/api-directed-process.mock.json", "utf8"),
  ) as JsonObject;
  const definition = parseExperience(fixture.experience);
  const responses = Object.fromEntries(
    Object.entries(fixture.responses as JsonObject).map(([name, value]) => {
      const ref = definition.capability_refs[name]!;
      return [
        ref.id + ":" + ref.version,
        canonicalJson((value as JsonObject).outputs, false),
      ];
    }),
  );
  return {
    name: definition.name,
    definition: canonicalJson(definition),
    capabilities: canonicalJson(fixture.capabilities, false),
    responses,
    canvas: {
      positions: Object.fromEntries(
        Object.keys(definition.nodes).map((id, index) => [
          id,
          { x: (index % 3) * 290, y: Math.floor(index / 3) * 260 },
        ]),
      ),
      names: Object.fromEntries(
        Object.keys(definition.nodes).map((id) => [id, id]),
      ),
    },
  };
}

export async function seedLegacy4308(
  control: ControlPlane,
  actor: ControlIdentity,
) {
  const tenant = requireRole(actor, true, true),
    original = legacy4308Template(),
    template = sharedJobAlertTemplate(),
    definition = parseExperience(parseJson(template.definition)),
    previous = parseExperience(parseJson(original.definition));
  template.name = original.name;
  definition.id = previous.id;
  definition.name = previous.name;
  template.definition = canonicalJson(definition);
  const apps = await control.options.repository.applications(tenant);
  const app =
    apps.find((item) => item.name === template.name) ??
    (await control.createApplication(
      actor,
      template.name,
      "Local imported legacy menu; no provider or payment execution.",
    ));
  const occupied = await control.workspace(
    actor,
    app.id,
    (workspace) => workspace.drafts.length > 0 || workspace.versions.length > 0,
  );
  if (!occupied)
    await control.saveDraft(actor, app.id, {
      ...template,
      title: template.name,
      base_version: app.version,
    });
  return app;
}
