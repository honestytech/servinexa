import { isScalar, parseDocument, visit } from "yaml";
import {
  canonicalJson,
  parseJson,
  readOpenApi as readCanonicalOpenApi,
} from "@servinexa/contracts";

export {
  compileOpenApi,
  importOpenApiOperation,
  type OpenApiConnection,
  type OpenApiOperation,
  type OpenApiSource,
} from "@servinexa/contracts";

export function readOpenApi(text: string) {
  if (new TextEncoder().encode(text).length > 2_097_152)
    throw new Error("The specification must be at most 2 MB.");
  if (text.trimStart().startsWith("{")) return readCanonicalOpenApi(text);
  const yaml = parseDocument(text, { intAsBigInt: true, uniqueKeys: true });
  if (yaml.errors.length || yaml.warnings.length)
    throw new Error("Invalid OpenAPI YAML.");
  visit(yaml, {
    Scalar(_key, node) {
      if (isScalar(node) && typeof node.value === "number") {
        if (!Number.isFinite(node.value))
          throw new Error("Non-finite numbers are not supported.");
        node.value = parseJson(node.source!);
      }
    },
  });
  return readCanonicalOpenApi(
    canonicalJson(yaml.toJS({ maxAliasCount: 50 }), false),
  );
}
