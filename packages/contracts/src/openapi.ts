import { canonicalJson, parseJson, PythonFloat } from "./json.js";
import { digest } from "./invocations.js";
import { parseFlatXml, xmlName } from "./xml.js";
import { parseCapability, parseExperienceDraft } from "./validation.js";
import type {
  CapabilityVersion,
  ExperienceDefinition,
  ObjectSchema,
  ScalarSchema,
  ValueSchema,
  ResponseObjectSchema,
} from "./models.js";
import type { ExperienceDocument } from "./control-plane.js";

type RecordValue = Record<string, unknown>;
const object = (value: unknown): RecordValue => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Expected an OpenAPI object.");
  return value as RecordValue;
};
const own = (value: RecordValue, key: string) =>
  Object.hasOwn(value, key) ? value[key] : undefined;
const identifier = (value: string) =>
  /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(value);
const empty = (): ObjectSchema => ({
  type: "object",
  properties: {},
  required: [],
  additionalProperties: false,
});

export interface OpenApiOperation {
  key: string;
  method: string;
  path: string;
  title: string;
}
export interface OpenApiConnection {
  capabilityKey: string;
  baseUrl: string;
  auth: "none" | "bearer" | "api_key" | "basic";
  header: string;
  headers?: Record<string, string>;
  xmlRoot?: string;
  locations: Record<string, string>;
  success: string;
  successStatuses: number[];
  openapi: { document: string; operation: string };
}

export function readOpenApi(text: string) {
  if (new TextEncoder().encode(text).length > 2_097_152)
    throw new Error("The specification must be at most 2 MB.");
  const specification = object(parseJson(text));
  if (
    typeof specification.openapi !== "string" ||
    !/^3\.(0|1)\.\d+$/.test(specification.openapi)
  )
    throw new Error("Use an OpenAPI 3.0 or 3.1 specification.");
  const info = object(specification.info);
  if (
    typeof info.title !== "string" ||
    !info.title ||
    typeof info.version !== "string" ||
    !info.version
  )
    throw new Error("The specification needs an API title and version.");
  const resolve = (initial: unknown): RecordValue => {
    let current = object(initial);
    for (let depth = 0; typeof current.$ref === "string"; depth++) {
      if (depth >= 32 || !current.$ref.startsWith("#/"))
        throw new Error(
          "Only non-circular references within the uploaded specification are supported.",
        );
      if (
        Object.keys(current).some(
          (key) => !["$ref", "description", "summary"].includes(key),
        )
      )
        throw new Error(
          "Reference siblings with additional constraints are not supported.",
        );
      let target: unknown = specification;
      for (const token of decodeURIComponent(current.$ref.slice(2)).split("/"))
        target = own(
          object(target),
          token.replaceAll("~1", "/").replaceAll("~0", "~"),
        );
      current = object(target);
    }
    return current;
  };
  const operations: OpenApiOperation[] = [];
  for (const [path, rawPath] of Object.entries(object(specification.paths))) {
    if (!path.startsWith("/")) continue;
    const item = resolve(rawPath);
    for (const method of [
      "get",
      "post",
      "put",
      "patch",
      "delete",
      "head",
      "options",
    ]) {
      const rawOperation = own(item, method);
      if (!rawOperation) continue;
      const operation = resolve(rawOperation);
      operations.push({
        key: `${method.toUpperCase()} ${path}`,
        method: method.toUpperCase(),
        path,
        title:
          typeof operation.summary === "string"
            ? operation.summary.slice(0, 120)
            : "",
      });
    }
  }
  if (!operations.length || operations.length > 128)
    throw new Error(
      "The specification must contain between 1 and 128 operations.",
    );
  return { specification, operations, resolve };
}
export type OpenApiSource = ReturnType<typeof readOpenApi>;

export function compileOpenApi(
  source: OpenApiSource,
  selected: OpenApiOperation,
) {
  const { specification, resolve } = source;
  const pathItem = resolve(own(object(specification.paths), selected.path));
  const operation = resolve(own(pathItem, selected.method.toLowerCase()));
  const scalar = (raw: unknown): ScalarSchema => {
    const schema = resolve(raw);
    const supported = new Set([
      "type",
      "enum",
      "minLength",
      "maxLength",
      "minimum",
      "maximum",
      "description",
      "title",
      "default",
      "example",
      "examples",
      "format",
      "deprecated",
      "readOnly",
      "writeOnly",
    ]);
    if (
      Object.keys(schema).some(
        (key) => !supported.has(key) && !key.startsWith("x-"),
      )
    )
      throw new Error(
        "This field uses unsupported constraints. Nested objects, arrays, nullable fields, patterns and composed schemas are not supported.",
      );
    const type = schema.type;
    if (!["string", "integer", "number", "boolean"].includes(String(type)))
      throw new Error(
        "Request and response fields must be scalar strings, integers, numbers or booleans.",
      );
    const converted: RecordValue = { type };
    for (const key of ["enum", "minLength", "maxLength", "minimum", "maximum"])
      if (Object.hasOwn(schema, key)) converted[key] = schema[key];
    if (type === "string") converted.maxLength ??= 4096;
    if (type === "integer") {
      converted.minimum ??=
        schema.format === "int64"
          ? -9223372036854775808n
          : -Number.MAX_SAFE_INTEGER;
      converted.maximum ??=
        schema.format === "int64"
          ? 9223372036854775807n
          : Number.MAX_SAFE_INTEGER;
    }
    if (type === "number") {
      converted.minimum ??= new PythonFloat(-Number.MAX_VALUE);
      converted.maximum ??= new PythonFloat(Number.MAX_VALUE);
    }
    return converted as ScalarSchema;
  };
  const fields = (
    raw: unknown,
    direction: "request" | "response" | "record",
  ): ResponseObjectSchema => {
    const schema = resolve(raw);
    if (
      schema.type !== "object" ||
      Object.keys(schema).some(
        (key) =>
          ![
            "type",
            "properties",
            "required",
            "additionalProperties",
            "description",
            "title",
            "example",
            "examples",
            "deprecated",
          ].includes(key) && !key.startsWith("x-"),
      ) ||
      typeof schema.additionalProperties === "object"
    )
      throw new Error(
        "Use a flat object request or response schema with declared fields.",
      );
    const required = schema.required ?? [];
    if (
      !Array.isArray(required) ||
      required.some((name) => typeof name !== "string")
    )
      throw new Error("Invalid required field list.");
    const properties: Record<string, ValueSchema> = Object.create(null);
    if (
      required.some(
        (name) => !Object.hasOwn(object(schema.properties ?? {}), String(name)),
      )
    )
      throw new Error("Every required field must have a declared schema.");
    for (const [name, rawField] of Object.entries(
      object(schema.properties ?? {}),
    )) {
      const field = resolve(rawField);
      if (
        (direction === "request" && field.readOnly === true) ||
        (direction !== "request" && field.writeOnly === true)
      )
        continue;
      if (!identifier(name))
        throw new Error(
          "Field names must use letters, numbers, dots, underscores or hyphens and be at most 64 characters.",
        );
      if (direction === "response" && field.type === "array") {
        if (
          Object.keys(field).some(
            (key) =>
              ![
                "type",
                "items",
                "minItems",
                "maxItems",
                "description",
                "title",
                "example",
                "examples",
                "readOnly",
                "writeOnly",
                "deprecated",
              ].includes(key) && !key.startsWith("x-"),
          )
        )
          throw new Error(
            "Use bounded homogeneous response arrays without additional constraints.",
          );
        const items = resolve(field.items);
        properties[name] = {
          type: "array",
          items:
            items.type === "object"
              ? (fields(items, "record") as ObjectSchema)
              : scalar(items),
          maxItems:
            field.maxItems === undefined ? 32 : (field.maxItems as number),
          ...(field.minItems === undefined
            ? {}
            : { minItems: field.minItems as number }),
        };
      } else properties[name] = scalar(field);
    }
    return {
      ...empty(),
      properties,
      required: required.filter((name) =>
        Object.hasOwn(properties, name),
      ) as string[],
    };
  };
  const jsonSchema = (raw: unknown) => {
    const content = object(raw);
    const media = own(content, "application/json");
    if (!media)
      throw new Error(
        "Only application/json request and response bodies are supported.",
      );
    return own(object(media), "schema");
  };
  const inputs = empty();
  let xmlRoot: string | undefined;
  const locations: Record<string, string> = Object.create(null);
  const parameters = new Map<string, RecordValue>();
  for (const list of [pathItem.parameters ?? [], operation.parameters ?? []]) {
    if (!Array.isArray(list)) throw new Error("Invalid parameter list.");
    for (const rawParameter of list) {
      const parameter = resolve(rawParameter);
      parameters.set(`${parameter.in}:${parameter.name}`, parameter);
    }
  }
  for (const parameter of parameters.values()) {
    const name = parameter.name;
    if (
      typeof name !== "string" ||
      !identifier(name) ||
      !["path", "query"].includes(String(parameter.in)) ||
      parameter.content ||
      parameter.allowReserved === true
    )
      throw new Error(
        "Only named scalar path and query parameters are supported. Authentication is configured separately.",
      );
    if (Object.hasOwn(inputs.properties, name))
      throw new Error(
        "Duplicate request names across parameter locations are not supported.",
      );
    inputs.properties[name] = scalar(parameter.schema);
    locations[name] = String(parameter.in);
    if (parameter.in === "path" || parameter.required === true)
      inputs.required.push(name);
  }
  if (operation.requestBody) {
    const body = resolve(operation.requestBody);
    if (body.required !== true)
      throw new Error(
        "Optional request bodies are not supported; choose an operation with a required JSON body.",
      );
    const xml = own(object(body.content), "application/xml");
    let bodySchema: unknown;
    if (xml) {
      if (Object.keys(object(body.content)).length !== 1)
        throw new Error("Choose one JSON or XML request body format.");
      const media = object(xml);
      const schema = resolve(media.schema);
      const root = object(schema.xml ?? {}).name;
      if (typeof root !== "string" || !xmlName(root))
        throw new Error("XML request schemas need a valid xml.name root.");
      xmlRoot = root;
      for (const [name, raw] of Object.entries(
        object(schema.properties ?? {}),
      )) {
        const field = resolve(raw);
        const metadata = object(field.xml ?? {});
        if (
          !xmlName(name) ||
          Object.keys(metadata).some((key) => key !== "name") ||
          (metadata.name !== undefined && metadata.name !== name)
        )
          throw new Error(
            "XML fields must be flat elements named after their inputs.",
          );
      }
      if (Object.keys(object(schema.xml)).some((key) => key !== "name"))
        throw new Error("XML attributes and namespaces are not supported.");
      if (media.example !== undefined) {
        if (typeof media.example !== "string")
          throw new Error("XML examples must be strings.");
        const example = parseFlatXml(media.example);
        if (
          example.root !== root ||
          Object.keys(example.fields).some(
            (name) => !Object.hasOwn(object(schema.properties ?? {}), name),
          )
        )
          throw new Error("XML example does not match its request schema.");
      }
      const converted = {
        ...schema,
        properties: Object.fromEntries(
          Object.entries(object(schema.properties ?? {})).map(([name, raw]) => {
            const field = { ...resolve(raw) };
            delete field.xml;
            return [name, field];
          }),
        ),
      } as RecordValue;
      delete converted.xml;
      bodySchema = converted;
    } else bodySchema = jsonSchema(body.content);
    const bodyFields = fields(bodySchema, "request") as ObjectSchema;
    for (const [name, schema] of Object.entries(bodyFields.properties)) {
      if (Object.hasOwn(inputs.properties, name))
        throw new Error(
          "Duplicate request names across parameter locations are not supported.",
        );
      inputs.properties[name] = schema;
      locations[name] = "body";
    }
    inputs.required.push(...bodyFields.required);
  }
  const responses = Object.entries(object(operation.responses)).filter(
    ([status]) => /^2\d\d$/.test(status),
  );
  if (!responses.length)
    throw new Error("Declare at least one explicit successful 2xx response.");
  const compiled = responses.map(([, raw]) => {
    const response = resolve(raw);
    return {
      schema: response.content
        ? fields(jsonSchema(response.content), "response")
        : empty(),
      description:
        typeof response.description === "string"
          ? response.description
          : "Successful API response.",
    };
  });
  if (
    compiled.some(
      (item) =>
        canonicalJson(item.schema, false) !==
        canonicalJson(compiled[0]!.schema, false),
    )
  )
    throw new Error(
      "Successful responses with different shapes are not supported by this endpoint.",
    );
  const info = object(specification.info);
  const rawId =
    typeof operation.operationId === "string"
      ? operation.operationId
      : `${selected.method}.${selected.path}`;
  const id = rawId
    .replace(/[^A-Za-z0-9_.-]+/g, "_")
    .replace(/^[^A-Za-z0-9]+/, "")
    .slice(0, 64);
  if (!identifier(id))
    throw new Error("The operation needs a usable operationId.");
  const sourceVersion = typeof info.version === "string" ? info.version : "1.0";
  const version =
    /^(\d+)\.(\d+)/.exec(sourceVersion)?.slice(1).map(Number).join(".") ??
    "1.0";
  const capability = parseCapability({
    id,
    contract_version: version,
    inputs,
    outputs: compiled[0]!.schema,
    description: String(
      operation.summary ??
        operation.description ??
        `${selected.method} ${selected.path}`,
    ).slice(0, 500),
    execution: {
      kind: "http",
      method: selected.method,
      path: selected.path,
      integration_revision: `${id.slice(0, 32)}.openapi.${sourceVersion.replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 20)}`,
    },
    policy: {
      effect: ["GET", "HEAD", "OPTIONS"].includes(selected.method)
        ? "read"
        : "write",
      risk: ["GET", "HEAD", "OPTIONS"].includes(selected.method) ? "R0" : "R1",
      confirmation_required: !["GET", "HEAD", "OPTIONS"].includes(
        selected.method,
      ),
    },
  });
  const security = operation.security ?? specification.security ?? [];
  if (!Array.isArray(security) || security.length > 1)
    throw new Error(
      "Choose an API with one supported authentication requirement.",
    );
  const schemes = security.length ? Object.keys(object(security[0])) : [];
  if (schemes.length > 1)
    throw new Error("Combined authentication schemes are not supported.");
  let auth: OpenApiConnection["auth"] = "none",
    header = "X-API-Key";
  if (schemes.length) {
    const scheme = resolve(
      own(
        object(object(specification.components).securitySchemes),
        schemes[0]!,
      ),
    );
    if (
      scheme.type === "http" &&
      ["basic", "bearer"].includes(String(scheme.scheme).toLowerCase())
    )
      auth = String(scheme.scheme).toLowerCase() as "basic" | "bearer";
    else if (
      scheme.type === "apiKey" &&
      scheme.in === "header" &&
      typeof scheme.name === "string"
    ) {
      auth = "api_key";
      header = scheme.name;
    } else
      throw new Error(
        "This authentication scheme is unsupported. Use bearer, HTTP Basic or a header API key.",
      );
  }
  const rawHeaders = own(operation, "x-servinexa-headers");
  let headers: Record<string, string> | undefined;
  if (rawHeaders !== undefined) {
    headers = Object.create(null) as Record<string, string>;
    const names = new Set<string>();
    for (const [name, value] of Object.entries(object(rawHeaders))) {
      const lower = name.toLowerCase();
      if (
        names.size >= 20 ||
        !/^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,128}$/.test(name) ||
        names.has(lower) ||
        [
          "authorization",
          "proxy-authorization",
          "cookie",
          "set-cookie",
          "host",
          "content-length",
          "accept-encoding",
          "x-servinexa-invocation-id",
          "idempotency-key",
        ].includes(lower) ||
        /secret|token|api[-_]?key/i.test(name) ||
        (auth !== "none" && lower === header.toLowerCase()) ||
        typeof value !== "string" ||
        value.length > 4096 ||
        /[^\x20-\x7e\t]|[{}]/.test(value) ||
        /^(?:Bearer|Basic)\s/i.test(value)
      )
        throw new Error(
          "Use unique public constant headers. Configure authorization separately; reserved headers and secret templates are not allowed.",
        );
      names.add(lower);
      if (
        lower === "content-type" &&
        operation.requestBody &&
        !(
          xmlRoot
            ? /^application\/xml(?:\s*;\s*charset=utf-8)?$/i
            : /^application\/json(?:\s*;\s*charset=utf-8)?$/i
        ).test(value.trim())
      )
        throw new Error(
          xmlRoot
            ? "XML request bodies require an application/xml Content-Type."
            : "JSON request bodies require an application/json Content-Type.",
        );
      headers[name] = value;
    }
  }
  const servers =
    operation.servers ?? pathItem.servers ?? specification.servers ?? [];
  if (!Array.isArray(servers) || servers.length > 1)
    throw new Error("Declare one API server for this operation.");
  let baseUrl = servers.length ? String(object(servers[0]).url ?? "") : "";
  if (baseUrl) {
    baseUrl = baseUrl.replace(/\{([^{}]+)\}/g, (_match, name: string) => {
      const variable = own(object(object(servers[0]).variables), name);
      const value = object(variable).default;
      if (typeof value !== "string")
        throw new Error("Server variables need explicit defaults.");
      return value;
    });
    const url = new URL(baseUrl);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw new Error(
        "The API server must be HTTPS without credentials, query parameters or fragments.",
      );
  }
  if (
    operation["x-servinexa-request-editor"] === true ||
    Object.keys(headers ?? {}).length ||
    xmlRoot
  ) {
    if (capability.execution.kind === "http")
      capability.execution.integration_revision =
        capability.execution.integration_revision.slice(0, 32) +
        "." +
        digest({
          baseUrl,
          auth,
          header,
          headers: headers ?? {},
          ...(xmlRoot ? { xmlRoot } : {}),
          locations,
          inputs: capability.inputs,
          outputs: capability.outputs,
          method: selected.method,
          path: selected.path,
          version: sourceVersion,
          successStatuses: responses.map(([status]) => Number(status)),
        }).slice(0, 16);
  }
  return {
    capability,
    connection: {
      capabilityKey: `${id}:${version}`,
      baseUrl,
      auth,
      header,
      ...(headers ? { headers } : {}),
      ...(xmlRoot ? { xmlRoot } : {}),
      locations,
      success: compiled[0]!.description.slice(0, 2048),
      successStatuses: responses.map(([status]) => Number(status)),
      openapi: {
        document: canonicalJson(specification, false),
        operation: selected.key,
      },
    } satisfies OpenApiConnection,
  };
}

export function importOpenApiOperation(
  document: ExperienceDocument,
  capability: CapabilityVersion,
  connection?: OpenApiConnection,
): ExperienceDocument {
  if (
    connection &&
    connection.capabilityKey !==
      `${capability.id}:${capability.contract_version}`
  )
    throw new Error(
      "The imported connection does not match this API operation.",
    );
  const raw = parseJson(document.capabilities);
  if (!Array.isArray(raw)) throw new Error("Invalid capabilities.");
  const capabilities = raw.map(parseCapability);
  const existingIndex = capabilities.findIndex(
    (item) => item.id === capability.id,
  );
  const previous = capabilities[existingIndex];
  if (
    previous &&
    (previous.execution.kind !== "http" || capability.execution.kind !== "http")
  )
    throw new Error(
      "This operation name already belongs to a non-HTTP capability.",
    );
  if (previous)
    capability = parseCapability({
      ...capability,
      policy: {
        effect:
          previous.policy.effect === "write"
            ? "write"
            : capability.policy.effect,
        risk:
          previous.policy.risk > capability.policy.risk
            ? previous.policy.risk
            : capability.policy.risk,
        confirmation_required:
          previous.policy.confirmation_required ||
          capability.policy.confirmation_required,
      },
    });
  const definition = parseExperienceDraft(parseJson(document.definition));
  if (
    (definition.schema_version === "1.0" ||
      definition.schema_version === "1.1") &&
    Object.values(capability.outputs.properties).some(
      (field) => field.type === "array",
    )
  )
    throw new Error(
      "Convert this flow to schema 1.2 explicitly before importing array outputs.",
    );
  const reference = definition.capability_refs[capability.id];
  if (
    Object.hasOwn(definition.capability_refs, capability.id) &&
    reference?.id !== capability.id
  )
    throw new Error("This operation name is already used by a step reference.");
  definition.capability_refs[capability.id] = {
    id: capability.id,
    version: capability.contract_version,
  };
  for (const reference of Object.values(definition.capability_refs))
    if (reference.id === capability.id)
      reference.version = capability.contract_version;
  for (const node of Object.values(definition.nodes))
    if (
      node.type === "action" &&
      capability.policy.confirmation_required &&
      definition.capability_refs[node.capability]?.id === capability.id &&
      definition.capability_refs[node.capability]?.version ===
        capability.contract_version
    )
      node.confirmation_required = true;
  if (definition.schema_version === "1.0") definition.schema_version = "1.1";
  addInputVariables(definition, capability);
  addVariables(definition, capability.outputs);
  const retained = <T>(values: Record<string, T> | undefined) =>
    Object.fromEntries(
      Object.entries(values ?? {}).filter(
        ([key]) => !key.startsWith(capability.id + ":"),
      ),
    );
  const apiImports = connection
    ? {
        ...retained(document.api_imports),
        [connection.capabilityKey]: connection.openapi,
      }
    : previous && previous.contract_version !== capability.contract_version
      ? retained(document.api_imports)
      : document.api_imports;
  const apiConnections = retained(document.api_connections);
  if (
    previous &&
    canonicalJson(previous) === canonicalJson(capability) &&
    (!connection ||
      canonicalJson(
        document.api_imports?.[connection.capabilityKey] ?? null,
      ) === canonicalJson(connection.openapi))
  ) {
    const key = `${capability.id}:${capability.contract_version}`;
    if (document.api_connections?.[key])
      apiConnections[key] = document.api_connections[key];
  }
  if (
    apiImports &&
    new TextEncoder().encode(canonicalJson(apiImports, false)).length > 262144
  )
    throw new Error("Use a smaller OpenAPI file for this connection.");
  return {
    ...document,
    definition: canonicalJson(parseExperienceDraft(definition)),
    capabilities: canonicalJson(
      [...capabilities.filter((item) => item.id !== capability.id), capability],
      false,
    ),
    ...(apiImports ? { api_imports: apiImports } : {}),
    ...(document.api_connections ? { api_connections: apiConnections } : {}),
  };
}

export function addInputVariables(
  definition: ExperienceDefinition,
  capability: CapabilityVersion,
) {
  addVariables(definition, capability.inputs);
}
function addVariables(
  definition: ExperienceDefinition,
  fields: ResponseObjectSchema,
) {
  for (const [name, field] of Object.entries(fields.properties)) {
    if (Object.hasOwn(definition.variables, name)) continue;
    if (field.type === "array") {
      definition.schema_version = "1.3";
      definition.variables[name] = {
        type: "array",
        items: field.items,
        max_items: field.maxItems,
        ...(field.minItems === undefined ? {} : { min_items: field.minItems }),
        sensitivity: "internal",
        persistence: "conversation",
      };
      continue;
    }
    const { minLength, maxLength, ...schema } = field;
    definition.variables[name] = {
      ...schema,
      sensitivity: "internal",
      persistence: "conversation",
      ...(minLength === undefined ? {} : { min_length: minLength }),
      ...(maxLength === undefined ? {} : { max_length: maxLength }),
    };
  }
}
