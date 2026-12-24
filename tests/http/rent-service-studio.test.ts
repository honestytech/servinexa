import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import type { ExperienceDocument } from "@servinexa/contracts";
import { normalizeExperienceDocument } from "../../apps/api/src/application/experience-document.js";

it("accepts the rental menu as an editable Studio document without weakening credential protection", () => {
  const document = JSON.parse(
    readFileSync(
      new URL("../../demos/rent-service.studio.json", import.meta.url),
      "utf8",
    ),
  ) as ExperienceDocument;
  const normalized = normalizeExperienceDocument(
    document,
    new Uint8Array(32).fill(1),
    () => false,
  );
  expect(JSON.parse(normalized.definition)).toMatchObject(
    JSON.parse(document.definition),
  );
  expect(JSON.parse(normalized.capabilities)).toMatchObject(
    JSON.parse(document.capabilities),
  );
});
