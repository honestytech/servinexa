import {
  parseCapability,
  parseExperience,
  parseJson,
  type ExperienceDocument,
} from "@servinexa/contracts";

export const studioFileLimit = 1_000_000;

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function readStudioFile(source: string): ExperienceDocument {
  if (new TextEncoder().encode(source).length > studioFileLimit)
    throw new Error("The Studio file must be at most 1 MB.");
  try {
    const value: unknown = JSON.parse(source);
    if (
      !record(value) ||
      Object.keys(value).some(
        (key) =>
          ![
            "definition",
            "capabilities",
            "canvas",
            "api_imports",
            "api_connections",
          ].includes(key),
      ) ||
      typeof value.definition !== "string" ||
      typeof value.capabilities !== "string" ||
      !record(value.canvas) ||
      !record(value.canvas.positions) ||
      !record(value.canvas.names) ||
      (value.api_imports !== undefined && !record(value.api_imports)) ||
      (value.api_connections !== undefined && !record(value.api_connections))
    )
      throw new Error();
    parseExperience(parseJson(value.definition));
    const capabilities = parseJson(value.capabilities);
    if (!Array.isArray(capabilities) || capabilities.length > 64)
      throw new Error();
    capabilities.forEach(parseCapability);
    return value as unknown as ExperienceDocument;
  } catch {
    throw new Error("Choose a valid .studio.json experience document.");
  }
}

export function writeStudioFile(document: ExperienceDocument): string {
  const source =
    JSON.stringify(
      {
        definition: document.definition,
        capabilities: document.capabilities,
        canvas: document.canvas,
        ...(document.api_imports ? { api_imports: document.api_imports } : {}),
        ...(document.api_connections
          ? { api_connections: document.api_connections }
          : {}),
      },
      null,
      2,
    ) + "\n";
  readStudioFile(source);
  return source;
}

export function downloadStudioFile(source: string, name: string): void {
  const filename =
    name
      .replace(/[^A-Za-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "menu";
  const url = URL.createObjectURL(
    new Blob([source], { type: "application/json" }),
  );
  const link = document.createElement("a");
  try {
    link.href = url;
    link.download = filename + ".studio.json";
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
