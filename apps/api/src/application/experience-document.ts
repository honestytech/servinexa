import {
  canonicalJson,
  compileOpenApi,
  readOpenApi,
  parseCapability,
  parseExperience,
  parseJson,
  type CanvasMetadata,
  type ExperienceDocument,
} from "@servinexa/contracts";
import { TransitionEngine } from "@servinexa/runtime";
import { ControlRejected } from "./control-policy.js";
import { assertPublicContent } from "./public-content.js";

function assertPublicSpecification(
  value: unknown,
  isCredential: (value: string) => boolean,
  path: string[] = [],
): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) =>
      assertPublicSpecification(item, isCredential, [...path, String(index)]),
    );
  } else if (value !== null && typeof value === "object") {
    // Authentication scheme names are identifiers, not credential fields.
    const authNames =
      (path.length === 2 &&
        path[0] === "components" &&
        path[1] === "securitySchemes") ||
      (path.at(-2) === "security" &&
        (path.length === 2 ||
          (path.length === 5 &&
            path[0] === "paths" &&
            [
              "get",
              "post",
              "put",
              "patch",
              "delete",
              "head",
              "options",
            ].includes(path[2]!))));
    for (const [key, item] of Object.entries(value)) {
      if (!authNames) assertPublicContent({ [key]: null }, isCredential);
      assertPublicSpecification(item, isCredential, [...path, key]);
    }
  } else {
    assertPublicContent(value, isCredential);
  }
}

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
  let apiImports: ExperienceDocument["api_imports"];
  let apiConnections: ExperienceDocument["api_connections"];
  if (source.api_connections !== undefined) {
    if (
      !source.api_connections ||
      typeof source.api_connections !== "object" ||
      Array.isArray(source.api_connections) ||
      Object.keys(source.api_connections).length > 64
    )
      throw new ControlRejected(422, "INVALID_API_CONNECTION");
    apiConnections = Object.fromEntries(
      Object.entries(source.api_connections).map(([key, id]) => {
        if (
          typeof id !== "string" ||
          !/^[a-f0-9]{32}$/.test(id) ||
          !capabilities.some(
            (cap) =>
              cap.execution.kind === "http" &&
              `${cap.id}:${cap.contract_version}` === key,
          )
        )
          throw new ControlRejected(422, "INVALID_API_CONNECTION");
        return [key, id];
      }),
    );
  }
  if (source.api_imports !== undefined) {
    try {
      if (
        !source.api_imports ||
        typeof source.api_imports !== "object" ||
        Array.isArray(source.api_imports) ||
        Object.keys(source.api_imports).length > 64 ||
        new TextEncoder().encode(canonicalJson(source.api_imports, false))
          .length > 262144
      )
        throw new Error("Invalid API import metadata");
      assertPublicContent(source.api_imports, isCredential);
      apiImports = Object.fromEntries(
        Object.entries(source.api_imports).map(([key, evidence]) => {
          if (
            !evidence ||
            Object.keys(evidence).length !== 2 ||
            typeof evidence.document !== "string" ||
            typeof evidence.operation !== "string"
          )
            throw new Error("Invalid API import evidence");
          const capability = capabilities.find(
            (cap) => `${cap.id}:${cap.contract_version}` === key,
          );
          const specification = readOpenApi(evidence.document);
          assertPublicSpecification(specification.specification, isCredential);
          const operation = specification.operations.find(
            (item) => item.key === evidence.operation,
          );
          if (!capability || !operation)
            throw new Error("Missing imported API capability");
          const compiled = compileOpenApi(specification, operation);
          if (
            canonicalJson({
              ...compiled.capability,
              policy: capability.policy,
              description: capability.description,
            }) !== canonicalJson(capability)
          )
            throw new Error("Mismatched imported API capability");
          return [
            key,
            {
              document: compiled.connection.openapi.document,
              operation: evidence.operation,
            },
          ];
        }),
      );
    } catch (error) {
      if (error instanceof ControlRejected) throw error;
      throw new ControlRejected(422, "INVALID_OPENAPI_CONTRACT");
    }
  }
  return {
    definition: canonicalJson(definition),
    capabilities: canonicalJson(capabilities, false),
    canvas,
    ...(apiImports ? { api_imports: apiImports } : {}),
    ...(apiConnections ? { api_connections: apiConnections } : {}),
  };
}
