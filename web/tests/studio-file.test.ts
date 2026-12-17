import { describe, expect, it } from "vitest";
import {
  canonicalJson,
  importLegacyMenu,
  parseExperience,
  parseJson,
} from "@servinexa/contracts";
import { readStudioFile, writeStudioFile } from "../lib/studio-file";
import { fixtureMenu } from "./fixtures";

function document() {
  const menu = fixtureMenu();
  menu.invalid_choice_text = "";
  return importLegacyMenu(menu, "experience-file-fixture", "en");
}

describe("Studio file interchange", () => {
  it("round-trips authored IDs, exact canonical integers, canvas and public API metadata without exporting publication metadata", () => {
    const source = document();
    const definition = parseExperience(parseJson(source.definition));
    definition.schema_version = "1.2";
    definition.variables.exact_amount = {
      type: "integer",
      minimum: 0,
      maximum: 9223372036854775807n,
      default: 9007199254740993n,
      sensitivity: "public",
      persistence: "conversation",
    };
    const authored = {
      ...source,
      definition: canonicalJson(definition),
      canvas: {
        positions: { entry: { x: 123.5, y: -45 } },
        names: { entry: "An authored name" },
      },
      api_imports: {
        "status.lookup:1.0.0": {
          document: '{"openapi":"3.0.3"}',
          operation: "GET /status",
        },
      },
      api_connections: { "status.lookup:1.0.0": "a".repeat(32) },
    };
    const exported = writeStudioFile({
      ...authored,
      ...{ tenant_id: "not-an-export-field", version: 7, id: "publication" },
    });
    expect(readStudioFile(exported)).toEqual(authored);
    expect(readStudioFile(exported).definition).toContain("9007199254740993");
    expect(readStudioFile(exported).definition).toContain(
      "9223372036854775807",
    );
    expect(exported).not.toContain("not-an-export-field");
  });

  it.each([
    "{",
    "[]",
    JSON.stringify({ definition: {}, capabilities: [], canvas: {} }),
    JSON.stringify({ ...document(), tenant_id: "foreign-tenant" }),
    JSON.stringify({ ...document(), capabilities: "{}" }),
    JSON.stringify({ ...document(), canvas: { positions: [], names: {} } }),
    JSON.stringify({
      ...document(),
      definition: '{"schema_version":"future"}',
    }),
  ])("rejects malformed, ambiguous or unsupported file envelopes", (source) => {
    expect(() => readStudioFile(source)).toThrow(
      "Choose a valid .studio.json experience document.",
    );
  });

  it("bounds UTF-8 bytes, not just string length", () => {
    const source = JSON.stringify({
      ...document(),
      extra: "\u00e9".repeat(500_001),
    });
    expect(source.length).toBeLessThan(1_000_000);
    expect(() => readStudioFile(source)).toThrow(
      "The Studio file must be at most 1 MB.",
    );
  });
});
