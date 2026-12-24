import {
  canonicalJson,
  cloneJson,
  codePointLength,
  isNumeric,
  PythonFloat,
  xmlName,
  type Json,
  type JsonObject,
} from "@servinexa/contracts";

export class ConnectorError extends Error {
  constructor(code = "ApplicationCallFailed") {
    super(code);
    this.name = "ConnectorError";
  }
}
export const safeMethods = new Set(["GET", "HEAD", "OPTIONS"]);
export const httpPathSlot = /\{([A-Za-z0-9][A-Za-z0-9_.-]{0,63})\}/g;
export function validateHttpPathParameters(path: string, mapping: Record<string, string>) {
  const slots = new Set([...path.matchAll(httpPathSlot)].map((match) => match[1]!));
  if (
    /[{}]/.test(path.replace(httpPathSlot, "")) ||
    slots.size !== Object.keys(mapping).length ||
    Object.keys(mapping).some((name) => !slots.has(name))
  )
    throw new ConnectorError("InvalidHttpIntegration");
}
export function validateXmlTransport(
  root: string,
  method: string,
  bodyFields: readonly string[],
) {
  if (
    typeof root !== "string" ||
    (root &&
      (!xmlName(root) ||
        safeMethods.has(method) ||
        bodyFields.some((name) => !xmlName(name))))
  )
    throw new ConnectorError("InvalidHttpIntegration");
}
const methods = new Set([...safeMethods, "POST", "PUT", "PATCH", "DELETE"]);
const reference = /^CONNECTOR_[A-Z0-9_]+$(?![\s\S])/;
const slot = /\{([a-z][a-z0-9_]*)\}/g;
const template = /\{([a-z][a-z0-9_]*)\}|\{secret:(CONNECTOR_[A-Z0-9_]+)\}/g;
const managed = new Set([
  "host",
  "content-length",
  "transfer-encoding",
  "connection",
  "upgrade",
  "te",
  "trailer",
  "idempotency-key",
]);
const sensitiveHeaders = new Set([
  "authorization",
  "proxy-authorization",
  "cookie",
  "x-api-key",
  "api-key",
  "x-auth-token",
]);
export type Parameters = Record<string, string | string[]>;
export interface Connector {
  name: string;
  base_url: string;
  auth_secret: string | null;
  auth_type: "none" | "header" | "bearer" | "basic" | "api_key";
  auth_username_secret: string | null;
  auth_header: string;
  auth_location: "header" | "query";
  headers: Record<string, string>;
  header_secrets: Record<string, string>;
  query_params: Parameters;
  timeout_seconds: number;
}
export interface RestRequest {
  method: string;
  path: string;
  headers?: Record<string, string>;
  header_secrets?: Record<string, string>;
  query_params?: Parameters;
  body?: Json;
  body_type?: "legacy" | "none" | "json" | "form" | "multipart" | "raw";
  form_fields?: Parameters;
  raw_body?: string;
  content_type?: string | null;
}
export interface PreparedRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: Uint8Array;
}
const bytes = (value: string) => new TextEncoder().encode(value);
export const isValidRequestHeaderValue = (value: string): boolean =>
  !/[^\x20-\x7e\t]/.test(value);
function asciiJson(value: string): string {
  return JSON.stringify(value).replace(
    /[^\x20-\x7e]/g,
    (char) => "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0"),
  );
}
const fail = (code = "InvalidConnectorConfiguration"): never => {
  throw new ConnectorError(code);
};
const validText = (value: unknown, max: number): value is string =>
  typeof value === "string" &&
  value.isWellFormed() &&
  codePointLength(value) <= max;
export function validateParameters(value: Parameters): void {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).length > 50
  )
    fail();
  for (const [name, source] of Object.entries(value)) {
    const values = Array.isArray(source) ? source : [source];
    if (
      !validText(name, 128) ||
      !name ||
      /[\r\n\0]/.test(name) ||
      values.length > 10 ||
      values.some((item) => !validText(item, 2048))
    )
      fail();
  }
  const configuration =
    "{" +
    Object.entries(value)
      .map(
        ([name, source]) =>
          asciiJson(name) +
          ": " +
          (Array.isArray(source)
            ? "[" + source.map(asciiJson).join(", ") + "]"
            : asciiJson(source)),
      )
      .join(", ") +
    "}";
  if (configuration.length > 8192) fail();
}
function validateHeaders(
  headers: Record<string, string>,
  secrets: Record<string, string>,
): void {
  const names = new Set<string>();
  for (const [fields, secret] of [
    [headers, false],
    [secrets, true],
  ] as const) {
    if (
      !fields ||
      typeof fields !== "object" ||
      Array.isArray(fields) ||
      Object.keys(fields).length > 30
    )
      fail();
    for (const [name, value] of Object.entries(fields)) {
      const lower = name.toLowerCase();
      if (
        !/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$(?![\s\S])/.test(name) ||
        name.length > 128 ||
        managed.has(lower) ||
        lower.startsWith("proxy-") ||
        names.has(lower)
      )
        fail();
      names.add(lower);
      if (
        secret
          ? typeof value !== "string" || !reference.test(value)
          : !validText(value, 2048) ||
            /[\r\n\0]/.test(value) ||
            sensitiveHeaders.has(lower)
      )
        fail();
    }
  }
}
export function secretReferences(connector: Connector): Set<string> {
  const result = new Set(
    [
      connector.auth_secret,
      connector.auth_username_secret,
      ...Object.values(connector.header_secrets),
    ].filter((value): value is string => value !== null),
  );
  for (const match of canonicalJson(
    [connector.headers, connector.query_params],
    false,
  ).matchAll(/\{secret:([^{}]+)\}/g)) {
    if (!reference.test(match[1]!)) fail();
    result.add(match[1]!);
  }
  return result;
}
export function parseConnector(source: unknown): Connector {
  if (!source || typeof source !== "object" || Array.isArray(source)) fail();
  const defaults: Connector = {
    name: "",
    base_url: "",
    auth_secret: null,
    auth_type: "header",
    auth_username_secret: null,
    auth_header: "Authorization",
    auth_location: "header",
    headers: {},
    header_secrets: {},
    query_params: {},
    timeout_seconds: 5,
  };
  if (
    Object.keys(source as object).some((key) => !Object.hasOwn(defaults, key))
  )
    fail();
  const value = { ...defaults, ...(cloneJson(source) as Partial<Connector>) };
  if ((value.timeout_seconds as unknown) instanceof PythonFloat)
    value.timeout_seconds = (
      value.timeout_seconds as unknown as PythonFloat
    ).value;
  if (
    !validText(value.name, 120) ||
    !validText(value.base_url, 2048) ||
    !value.base_url ||
    /[\s\\]/u.test(value.base_url)
  )
    fail();
  let url: URL;
  try {
    url = new URL(value.base_url);
  } catch {
    return fail();
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    !url.hostname ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    fail();
  if (
    !["none", "header", "bearer", "basic", "api_key"].includes(
      value.auth_type,
    ) ||
    !["header", "query"].includes(value.auth_location) ||
    !Number.isFinite(value.timeout_seconds) ||
    value.timeout_seconds <= 0 ||
    value.timeout_seconds > 10
  )
    fail();
  for (const ref of [value.auth_secret, value.auth_username_secret])
    if (ref !== null && (typeof ref !== "string" || !reference.test(ref)))
      fail();
  if (
    (["bearer", "basic", "api_key"].includes(value.auth_type) &&
      !value.auth_secret) ||
    (value.auth_type === "basic" && !value.auth_username_secret)
  )
    fail();
  validateHeaders(value.headers, value.header_secrets);
  validateParameters(value.query_params);
  if (!validText(value.auth_header, 128) || !value.auth_header) fail();
  if (["header", "api_key"].includes(value.auth_type)) {
    if (value.auth_location === "header")
      validateHeaders({}, { [value.auth_header]: "CONNECTOR_VALID_REFERENCE" });
    else if (value.auth_type !== "api_key") fail();
    else validateParameters({ [value.auth_header]: "" });
  }
  secretReferences(value);
  return value;
}
export function scalarText(value: Json): string {
  if (value === null) return "None";
  if (typeof value === "boolean") return value ? "True" : "False";
  if (typeof value === "string") return value;
  if (isNumeric(value)) return canonicalJson(value);
  return fail("ApplicationCallFailed");
}
export function pointer(
  data: Json,
  path: string,
  maxLength = 2048,
  strictIndexes = false,
): Json {
  let current = data;
  for (const encoded of path ? path.split("/").slice(1) : []) {
    const part = encoded.replaceAll("~1", "/").replaceAll("~0", "~");
    if (Array.isArray(current)) {
      if (
        !(
          strictIndexes ? /^(0|[1-9][0-9]*)$(?![\s\S])/ : /^[+-]?\d+$(?![\s\S])/
        ).test(part)
      )
        fail("InvalidPointer");
      let index = Number(part);
      if (!strictIndexes && index < 0) index += current.length;
      if (!Number.isSafeInteger(index) || index < 0 || index >= current.length)
        fail("MissingMapping");
      current = current[index]!;
    } else if (
      current &&
      typeof current === "object" &&
      !isNumeric(current) &&
      Object.hasOwn(current, part)
    )
      current = (current as JsonObject)[part]!;
    else fail("MissingMapping");
  }
  if (current !== null && typeof current === "object" && !isNumeric(current))
    fail("InvalidPointer");
  if (codePointLength(scalarText(current)) > maxLength) fail("InvalidPointer");
  return current;
}
export class ConnectorClient {
  constructor(
    private readonly allowedHosts: ReadonlySet<string>,
    private readonly resolve: (reference: string) => string,
  ) {}
  substituteText(value: string, variables: JsonObject): string {
    return value.replace(
      template,
      (_match, variable: string | undefined, secret: string | undefined) =>
        secret
          ? this.resolve(secret)
          : Object.hasOwn(variables, variable!)
            ? scalarText(variables[variable!]!)
            : fail("ApplicationCallFailed"),
    );
  }
  substitute(value: Json, variables: JsonObject): Json {
    if (Array.isArray(value))
      return value.map((item) => this.substitute(item, variables));
    if (value && typeof value === "object" && !isNumeric(value))
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [
          key,
          this.substitute(item, variables),
        ]),
      );
    if (typeof value === "string") {
      const exact = /^\{([a-z][a-z0-9_]*)\}$(?![\s\S])/.exec(value);
      return exact
        ? Object.hasOwn(variables, exact[1]!)
          ? cloneJson(variables[exact[1]!]!)
          : fail("ApplicationCallFailed")
        : this.substituteText(value, variables);
    }
    return value;
  }
  prepareRequest(
    connector: Connector,
    action: RestRequest,
    variables: JsonObject,
    requestKey: string,
    multipartBoundary?: string,
  ): PreparedRequest {
    try {
      if (
        !this.allowedHosts.has(
          new URL(connector.base_url).hostname.toLowerCase(),
        )
      )
        fail("UnapprovedHost");
      if (
        !methods.has(action.method) ||
        action.path.length > 1024 ||
        /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(action.path) ||
        /[\\#\r\n\0]/.test(action.path) ||
        action.path.split("/").includes("..") ||
        /\{secret:/.test(action.path)
      )
        fail();
      validateHeaders(action.headers ?? {}, action.header_secrets ?? {});
      validateParameters(action.query_params ?? {});
      validateParameters(action.form_fields ?? {});
      const headers: Record<string, string> = Object.create(null) as Record<
        string,
        string
      >;
      for (const config of [connector, action]) {
        for (const [name, value] of Object.entries(config.headers ?? {}))
          headers[name.toLowerCase()] = this.substituteText(value, variables);
        for (const [name, ref] of Object.entries(config.header_secrets ?? {}))
          headers[name.toLowerCase()] = this.resolve(ref);
      }
      const authQuery: Record<string, string> = {};
      if (connector.auth_type !== "none" && connector.auth_secret) {
        const secret = this.resolve(connector.auth_secret);
        if (connector.auth_type === "bearer")
          headers.authorization = "Bearer " + secret;
        else if (connector.auth_type === "basic") {
          const username = this.resolve(connector.auth_username_secret!);
          if (username.includes(":")) fail("InvalidAuthenticationReference");
          headers.authorization =
            "Basic " +
            btoa(String.fromCharCode(...bytes(username + ":" + secret)));
        } else if (
          connector.auth_type === "api_key" &&
          connector.auth_location === "query"
        )
          authQuery[connector.auth_header] = secret;
        else headers[connector.auth_header.toLowerCase()] = secret;
      }
      headers["idempotency-key"] = requestKey;
      if (
        Object.values(headers).some((value) => /[\r\n\0]/.test(value)) ||
        Object.entries(headers).reduce(
          (sum, [key, value]) => sum + bytes(key).length + bytes(value).length,
          0,
        ) > 8192
      )
        fail("InvalidRequestHeaders");
      const path = action.path.replace(slot, (_match, name: string) =>
        encodeURIComponent(scalarText(variables[name]!)).replace(
          /[!'()*]/g,
          (char) => "%" + char.charCodeAt(0).toString(16).toUpperCase(),
        ),
      );
      const url = new URL(
        connector.base_url.replace(/\/+$/, "") + "/" + path.replace(/^\/+/, ""),
      );
      let params = this.substitute(
        connector.query_params,
        variables,
      ) as JsonObject;
      let content = "",
        contentType: string | undefined;
      const kind = action.body_type ?? "legacy";
      if (kind === "legacy" || kind === "json") {
        const body = this.substitute(action.body ?? {}, variables);
        if (kind === "legacy" && safeMethods.has(action.method))
          params = { ...params, ...(body as JsonObject) };
        else {
          content = canonicalJson(body, false);
          contentType = "application/json";
        }
      } else if (kind === "form" || kind === "multipart") {
        const fields = Object.entries(action.form_fields ?? {}).flatMap(
          ([name, source]) =>
            (Array.isArray(source) ? source : [source]).map(
              (item) => [name, this.substituteText(item, variables)] as const,
            ),
        );
        if (kind === "form") {
          content = new URLSearchParams(
            fields.map(([key, value]) => [key, value]),
          ).toString();
          contentType = "application/x-www-form-urlencoded";
        } else {
          if (
            headers["content-type"] ||
            action.content_type ||
            !multipartBoundary ||
            !/^[a-zA-Z0-9-]{16,70}$/.test(multipartBoundary)
          )
            fail("InvalidMultipartContentType");
          contentType = "multipart/form-data; boundary=" + multipartBoundary;
          content =
            fields
              .map(
                ([name, value]) =>
                  `--${multipartBoundary}\r\nContent-Disposition: form-data; name="${name.replaceAll('"', "%22")}"\r\n\r\n${value}\r\n`,
              )
              .join("") + `--${multipartBoundary}--\r\n`;
        }
      } else if (kind === "raw") {
        content = this.substituteText(action.raw_body ?? "", variables);
        contentType = "text/plain; charset=utf-8";
      } else if (kind !== "none") fail();
      if (contentType) headers["content-type"] ??= contentType;
      if (action.content_type && kind !== "none") {
        if (
          !validText(action.content_type, 128) ||
          /[\r\n\0]/.test(action.content_type)
        )
          fail();
        headers["content-type"] = action.content_type;
      }
      params = {
        ...params,
        ...(this.substitute(
          action.query_params ?? {},
          variables,
        ) as JsonObject),
        ...authQuery,
      };
      for (const [name, source] of Object.entries(params)) {
        url.searchParams.delete(name);
        for (const value of Array.isArray(source) ? source : [source])
          url.searchParams.append(
            name,
            value === null
              ? ""
              : typeof value === "boolean"
                ? String(value).toLowerCase()
                : scalarText(value),
          );
      }
      const body = bytes(content);
      if (bytes(url.toString()).length + body.length > 65536)
        fail("RequestTooLarge");
      if (Object.values(headers).some((value) => !isValidRequestHeaderValue(value)))
        fail("InvalidRequestHeaders");
      return { url: url.toString(), method: action.method, headers, body };
    } catch (error) {
      if (error instanceof ConnectorError) throw error;
      return fail("ApplicationCallFailed");
    }
  }
}
