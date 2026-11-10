import {
  canonicalJson,
  parseCapability,
  parseExperience,
  parseJson,
  type CanvasMetadata,
  type ExperienceDocument,
} from "@servinexa/contracts";
import { TransitionEngine } from "@servinexa/runtime";
import { ControlRejected } from "./control-policy.js";
import { assertPublicContent } from "./public-content.js";

export function normalizeExperienceDocument(
  source: ExperienceDocument,
  validationKey: Uint8Array,
  isCredential: (value: string) => boolean,
): ExperienceDocument {
  const definition = parseExperience(parseJson(source.definition)),
    raw = parseJson(source.capabilities);
  if (!Array.isArray(raw) || raw.length > 64)
    throw new ControlRejected(422, "INVALID_CAPABILITIES");
  const capabilities = raw.map(parseCapability);
  if (
    new Set(capabilities.map((cap) => cap.id + ":" + cap.contract_version))
      .size !== capabilities.length
  )
    throw new ControlRejected(422, "DUPLICATE_CAPABILITY");
  assertPublicContent(definition, isCredential);
  assertPublicContent(capabilities, isCredential);
  new TransitionEngine(definition, {
    capabilities,
    result_key: validationKey,
  });
  const canvas: CanvasMetadata = { positions: {}, names: {} };
  for (const [id, position] of Object.entries(source.canvas.positions)) {
    if (
      !(id in definition.nodes) ||
      !Number.isFinite(position.x) ||
      !Number.isFinite(position.y) ||
      Math.abs(position.x) > 100000 ||
      Math.abs(position.y) > 100000
    )
      throw new ControlRejected(422, "INVALID_CANVAS");
    Object.defineProperty(canvas.positions, id, {
      value: { ...position },
      enumerable: true,
    });
  }
  for (const [id, name] of Object.entries(source.canvas.names)) {
    if (!(id in definition.nodes) || !name.trim() || name.length > 120)
      throw new ControlRejected(422, "INVALID_CANVAS");
    assertPublicContent(name, isCredential);
    Object.defineProperty(canvas.names, id, {
      value: name,
      enumerable: true,
    });
  }
  return {
    definition: canonicalJson(definition),
    capabilities: canonicalJson(capabilities, false),
    canvas,
  };
}
