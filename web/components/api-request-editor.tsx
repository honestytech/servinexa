"use client";

import { useId, useRef, useState } from "react";
import {
  ArrowDownToLine,
  Braces,
  Download,
  FileJson2,
  KeyRound,
  ListFilter,
  Plus,
  RotateCcw,
  Save,
  Send,
  SlidersHorizontal,
  SquareTerminal,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import {
  canonicalJson,
  isNumeric,
  numeric,
  parseJson,
  parseFlatXml,
  serializeFlatXml,
  type CapabilityVersion,
  type ExperienceDocument,
} from "@servinexa/contracts";
import {
  compileOpenApi,
  importOpenApiOperation,
  readOpenApi,
} from "../lib/openapi";
import { Button, Input, Label, MessageBar, Select, Textarea } from "./ui";
import { useLocale } from "../lib/i18n";

type ObjectValue = Record<string, unknown>;
export type ApiDraftCredentials = { secret: string; username: string };
type Field = {
  name: string;
  location: string;
  required: boolean;
  schema: ObjectValue;
};
const methods = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];
const object = (value: unknown) => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Expected a JSON object.");
  return value as ObjectValue;
};
const emptySchema = () => ({
  type: "object",
  properties: {},
  required: [],
  additionalProperties: false,
});
const prettyJson = (value: unknown) => {
  let depth = 0;
  // Format canonical tokens without coercing large integers or floats.
  return canonicalJson(value).replace(
    /"(?:\\.|[^"\\])*"|[{}[\],:]/g,
    (token, offset, text: string) => {
      if (token === "{" || token === "[") {
        depth++;
        return text[offset + 1] === (token === "{" ? "}" : "]")
          ? token
          : `${token}\n${"  ".repeat(depth)}`;
      }
      if (token === "}" || token === "]") {
        depth--;
        return text[offset - 1] === (token === "}" ? "{" : "[")
          ? token
          : `\n${"  ".repeat(depth)}${token}`;
      }
      if (token === ",") return `,\n${"  ".repeat(depth)}`;
      return token === ":" ? ": " : token;
    },
  );
};
const bodyFields = (schema: ObjectValue): Field[] =>
  Object.entries(object(schema.properties ?? {})).map(([name, field]) => ({
    name,
    location: "body",
    required:
      (schema.required as string[] | undefined)?.includes(name) ?? false,
    schema: object(field),
  }));
const schemaFor = (fields: Field[]) => {
  const names = new Set<string>();
  for (const field of fields) {
    if (
      !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(field.name) ||
      names.has(field.name)
    )
      throw new Error(
        "Use unique field names with letters, numbers, dots, underscores or hyphens.",
      );
    names.add(field.name);
  }
  return {
    ...emptySchema(),
    properties: Object.fromEntries(
      fields.map((field) => [field.name, field.schema]),
    ),
    required: fields
      .filter((field) => field.required)
      .map((field) => field.name),
  };
};

export default function ApiRequestEditor({
  document,
  capability,
  editable,
  onSave,
  onDirtyChange,
  onTest,
  credentials,
  onCredentialsChange,
  newId = "new_api",
}: {
  document: ExperienceDocument;
  capability?: CapabilityVersion;
  editable: boolean;
  onSave: (document: ExperienceDocument, key: string) => void;
  onDirtyChange: (dirty: boolean) => void;
  onTest?: () => void;
  credentials?: ApiDraftCredentials;
  onCredentialsChange?: (credentials: ApiDraftCredentials) => void;
  newId?: string;
}) {
  const { t } = useLocale();
  const id = useId();
  const bodyLines = useRef<HTMLPreElement>(null);
  const [localCredentials, setLocalCredentials] = useState<ApiDraftCredentials>(
    {
      secret: "",
      username: "",
    },
  );
  const privateValues = credentials ?? localCredentials;
  const setPrivateValues = onCredentialsChange ?? setLocalCredentials;
  const initial = () => {
    const key = capability
      ? `${capability.id}:${capability.contract_version}`
      : "";
    const evidence = document.api_imports?.[key];
    const fallback = {
      openapi: "3.0.3",
      info: {
        title: capability?.id ?? newId,
        version: capability?.contract_version ?? "1.0.0",
      },
      paths: {
        [capability?.execution.kind === "http"
          ? capability.execution.path
          : "/endpoint"]: {
          [capability?.execution.kind === "http"
            ? capability.execution.method.toLowerCase()
            : "get"]: {
            operationId: capability?.id ?? newId,
            parameters: Object.entries(capability?.inputs.properties ?? {}).map(
              ([name, schema]) => ({
                name,
                in:
                  capability?.execution.kind === "http" &&
                  capability.execution.path.includes(`{${name}}`)
                    ? "path"
                    : "query",
                required: capability?.inputs.required.includes(name) ?? false,
                schema,
              }),
            ),
            responses: {
              "200": {
                description: "Successful API response.",
                ...(capability &&
                Object.keys(capability.outputs.properties).length
                  ? {
                      content: {
                        "application/json": { schema: capability.outputs },
                      },
                    }
                  : {}),
              },
            },
          },
        },
      },
    };
    const source = readOpenApi(
      evidence?.document ?? canonicalJson(fallback, false),
    );
    const selected =
      source.operations.find((item) => item.key === evidence?.operation) ??
      source.operations[0]!;
    const compiled = compileOpenApi(source, selected);
    const path = source.resolve(
      object(source.specification.paths)[selected.path],
    );
    const operation = source.resolve(path[selected.method.toLowerCase()]);
    const params = new Map<string, ObjectValue>();
    for (const list of [path.parameters ?? [], operation.parameters ?? []])
      for (const parameter of list as unknown[]) {
        const item = source.resolve(parameter);
        params.set(`${item.in}:${item.name}`, item);
      }
    const body = operation.requestBody
      ? source.resolve(operation.requestBody)
      : undefined;
    const response = source.resolve(
      object(operation.responses)[
        String(compiled.connection.successStatuses[0])
      ],
    );
    const jsonFields = (content: unknown) =>
      content
        ? bodyFields(
            source.resolve(object(object(content)["application/json"]).schema),
          ).map((field) => ({ ...field, schema: source.resolve(field.schema) }))
        : [];
    const bodyLanguage = compiled.connection.xmlRoot ? "xml" : "json";
    const requestMedia = body?.content
      ? object(object(body.content)[`application/${bodyLanguage}`])
      : undefined;
    const importedBody = requestMedia
      ? bodyFields(source.resolve(requestMedia.schema)).map((field) => ({
          ...field,
          schema: source.resolve(field.schema),
        }))
      : [];
    const bodyExample = requestMedia ? requestMedia.example : undefined;
    const bodySample =
      bodyExample ??
      Object.fromEntries(
        importedBody.map((field) => [
          field.name,
          (field.schema.enum as unknown[] | undefined)?.[0] ??
            (field.schema.type === "string"
              ? ""
              : field.schema.type === "boolean"
                ? false
                : (field.schema.minimum ?? 0)),
        ]),
      );
    let rawBody = prettyJson(bodySample);
    if (bodyLanguage === "xml") {
      const xml =
        typeof bodyExample === "string"
          ? parseFlatXml(bodyExample)
          : {
              root: compiled.connection.xmlRoot!,
              fields: Object.fromEntries(
                Object.entries(object(bodySample)).map(([name, value]) => [
                  name,
                  String(value),
                ]),
              ),
            };
      rawBody = serializeFlatXml(xml.root, xml.fields, true);
    }
    return {
      source,
      selected,
      operation,
      name: capability?.id ?? newId,
      version: String(object(source.specification.info).version),
      method: selected.method,
      endpoint: compiled.connection.baseUrl + selected.path,
      auth: compiled.connection.auth,
      authHeader: compiled.connection.header,
      params: [...params.values()].map((item) => ({
        name: String(item.name),
        location: String(item.in),
        required: item.in === "path" || item.required === true,
        schema: source.resolve(item.schema),
      })),
      headers: Object.entries(compiled.connection.headers ?? {}).map(
        ([name, value]) => ({ name, value }),
      ),
      body: importedBody,
      bodyMode: importedBody.length ? "raw" : "none",
      bodyLanguage,
      bodyDrafts: { json: "", xml: "" },
      bodyRaw: rawBody,
      response: jsonFields(response.content),
    };
  };
  const [original] = useState(initial);
  const [model, setModel] = useState(original);
  const [tab, setTab] = useState("params");
  const [specification, setSpecification] = useState(
    canonicalJson(original.source.specification),
  );
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const tabs: [string, string, LucideIcon][] = [
    ["params", "Params", ListFilter],
    ["authorization", "Authorization", KeyRound],
    ["headers", "Headers", SlidersHorizontal],
    ["body", "Body", Braces],
    ["response", "Response", ArrowDownToLine],
    ["specification", "Specification", FileJson2],
  ];
  const update = (patch: Partial<typeof model>) => {
    setModel((current) => ({ ...current, ...patch }));
    setDirty(true);
    onDirtyChange(true);
    setNotice("");
    setError("");
  };
  const build = () => {
    const source = readOpenApi(
      canonicalJson(model.source.specification, false),
    );
    const spec = source.specification;
    const paths = object(spec.paths);
    const oldPath = { ...source.resolve(paths[model.selected.path]) };
    const operation = {
      ...source.resolve(oldPath[model.selected.method.toLowerCase()]),
    };
    const url = new URL(model.endpoint);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw new Error(
        "Use an HTTPS endpoint without credentials, query values or fragments. Configure query fields in Params.",
      );
    const oldBase = compileOpenApi(
      model.source,
      model.selected,
    ).connection.baseUrl.replace(/\/$/, "");
    const base =
      oldBase && model.endpoint.startsWith(oldBase + "/")
        ? oldBase
        : url.origin;
    const path = decodeURI(model.endpoint.slice(base.length));
    if (!path.startsWith("/") || path.includes("?") || path.includes("#"))
      throw new Error("Enter a valid endpoint path.");
    schemaFor(model.params);
    const slots = [...path.matchAll(/\{([^{}]+)\}/g)].map((match) => match[1]!);
    if (
      slots.some(
        (slot) =>
          !model.params.some(
            (field) => field.location === "path" && field.name === slot,
          ),
      ) ||
      model.params.some(
        (field) => field.location === "path" && !slots.includes(field.name),
      )
    )
      throw new Error("Declare every endpoint path parameter in Params.");
    // Materialize inherited parameters so removing one does not change sibling operations.
    const materialize = (item: ObjectValue) => {
      for (const method of methods) {
        if (!item[method.toLowerCase()]) continue;
        const child = { ...source.resolve(item[method.toLowerCase()]) };
        const merged = new Map<string, unknown>();
        for (const list of [item.parameters ?? [], child.parameters ?? []])
          for (const raw of list as unknown[]) {
            const parameter = source.resolve(raw);
            merged.set(`${parameter.in}:${parameter.name}`, parameter);
          }
        child.parameters = [...merged.values()];
        item[method.toLowerCase()] = child;
      }
      delete item.parameters;
    };
    materialize(oldPath);
    delete oldPath[model.selected.method.toLowerCase()];
    paths[model.selected.path] = oldPath;
    const target =
      path === model.selected.path
        ? oldPath
        : { ...(paths[path] ? source.resolve(paths[path]) : {}) };
    if (target[model.method.toLowerCase()])
      throw new Error(
        "This method and endpoint already belong to another operation.",
      );
    materialize(target);
    operation.operationId = capability
      ? (original.operation.operationId ?? capability.id)
      : model.name;
    operation.parameters = model.params.map((field) => ({
      name: field.name,
      in: field.location,
      required: field.location === "path" || field.required,
      schema: field.schema,
    }));
    operation.servers = [{ url: base }];
    const components = object(spec.components ?? {});
    spec.components = components;
    const schemes = { ...object(components.securitySchemes ?? {}) };
    const scheme =
      model.auth === "api_key"
        ? { type: "apiKey", in: "header", name: model.authHeader }
        : { type: "http", scheme: model.auth };
    const prefix = `servinexa_request_auth_${capability?.id ?? model.name}`;
    let authKey = prefix;
    for (
      let index = 1;
      Object.hasOwn(schemes, authKey) &&
      canonicalJson(schemes[authKey], false) !== canonicalJson(scheme, false);
      index++
    )
      authKey = `${prefix}_${index}`;
    if (model.auth !== "none") schemes[authKey] = scheme;
    components.securitySchemes = schemes;
    operation.security = model.auth === "none" ? [] : [{ [authKey]: [] }];
    operation["x-servinexa-headers"] = Object.fromEntries(
      model.headers.map((header) => [header.name, header.value]),
    );
    operation["x-servinexa-request-editor"] = true;
    if (
      new Set(model.headers.map((header) => header.name.toLowerCase())).size !==
      model.headers.length
    )
      throw new Error("Use unique header names.");
    let requestBody: Field[];
    let example: ObjectValue | string | undefined;
    let xmlRoot: string | undefined;
    if (model.bodyMode === "none") requestBody = [];
    else if (model.bodyLanguage === "xml") {
      const xml = parseFlatXml(model.bodyRaw);
      xmlRoot = xml.root;
      example = serializeFlatXml(xml.root, xml.fields);
      requestBody = Object.keys(xml.fields).map((name) => {
        const previous = model.body.find((field) => field.name === name);
        return {
          name,
          location: "body",
          required: previous?.required ?? true,
          schema: previous?.schema ?? { type: "string" },
        };
      });
    } else {
      example = object(parseJson(model.bodyRaw));
      if (!Object.keys(example).length)
        throw new Error("Add at least one JSON body field, or select None.");
      requestBody = Object.entries(example).map(([name, value]) => {
        if (
          value === null ||
          (!isNumeric(value) &&
            typeof value !== "string" &&
            typeof value !== "boolean")
        )
          throw new Error(
            "Use a flat JSON object with string, number or boolean values. Nested objects, arrays and null are not supported.",
          );
        const type = isNumeric(value)
          ? typeof numeric(value) === "bigint" ||
            Number.isInteger(numeric(value))
            ? "integer"
            : "number"
          : typeof value;
        const previous = model.body.find((field) => field.name === name);
        const compatible =
          previous &&
          (previous.schema.type === type ||
            (previous.schema.type === "number" && type === "integer"));
        return {
          name,
          location: "body",
          required: previous?.required ?? true,
          schema: compatible ? previous.schema : { type },
        };
      });
    }
    if (requestBody.length && ["GET", "HEAD", "OPTIONS"].includes(model.method))
      throw new Error("GET, HEAD and OPTIONS do not support body fields.");
    if (requestBody.length)
      operation.requestBody = {
        required: true,
        content: {
          [`application/${model.bodyLanguage}`]: {
            schema: {
              ...schemaFor(requestBody),
              ...(xmlRoot ? { xml: { name: xmlRoot } } : {}),
            },
            example,
          },
        },
      };
    else delete operation.requestBody;
    const responses = object(operation.responses);
    for (const status of Object.keys(responses).filter((status) =>
      /^2\d\d$/.test(status),
    )) {
      const response = { ...source.resolve(responses[status]) };
      if (model.response.length)
        response.content = {
          "application/json": { schema: schemaFor(model.response) },
        };
      else delete response.content;
      responses[status] = response;
    }
    operation.responses = responses;
    target[model.method.toLowerCase()] = operation;
    paths[path] = target;
    spec.info = {
      ...object(spec.info),
      title: capability ? object(spec.info).title : model.name,
      version: model.version,
    };
    return { text: canonicalJson(spec), operation: `${model.method} ${path}` };
  };
  const current = () => {
    if (!capability && !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(model.name))
      throw new Error(
        "Use an API action ID with letters, numbers, dots, underscores or hyphens (at most 64 characters).",
      );
    const built =
      tab === "specification"
        ? { text: specification, operation: "" }
        : build();
    const source = readOpenApi(built.text);
    const candidates = source.operations.filter((operation) => {
      try {
        return (
          compileOpenApi(source, operation).capability.id ===
          (capability?.id ?? model.name)
        );
      } catch {
        return false;
      }
    });
    const selected =
      source.operations.find(
        (item) => item.key === (built.operation || original.selected.key),
      ) ?? (candidates.length === 1 ? candidates[0] : undefined);
    if (!selected)
      throw new Error(
        "Keep this API's operation ID when editing its specification.",
      );
    source.resolve(
      source.resolve(object(source.specification.paths)[selected.path])[
        selected.method.toLowerCase()
      ],
    )["x-servinexa-request-editor"] = true;
    const compiled = compileOpenApi(source, selected);
    if (compiled.capability.id !== (capability?.id ?? model.name))
      throw new Error(
        "Keep this API's operation ID when editing its specification.",
      );
    if (!compiled.connection.baseUrl)
      throw new Error("Declare an HTTPS server before saving this API.");
    return compiled;
  };
  const attempt = (action: () => void) => {
    setError("");
    setNotice("");
    try {
      action();
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "Check the request configuration.",
      );
    }
  };
  const chooseTab = (next: string) => {
    if (next === "specification" && tab !== next && dirty)
      return attempt(() => {
        setSpecification(build().text);
        setTab(next);
      });
    if (tab === "specification" && dirty && next !== tab) {
      setError(
        "Save or discard specification edits before returning to request fields.",
      );
      return;
    }
    setTab(next);
  };
  const fields = (kind: "params" | "body" | "response") => (
    <div className="api-request-fields" data-kind={kind}>
      <div className="api-request-field api-request-columns" aria-hidden="true">
        <span>{t("Key")}</span>
        {kind === "params" && <span>{t("Location")}</span>}
        <span>{t("Type")}</span>
        <span>{t("Required")}</span>
        <span />
      </div>
      {model[kind].length === 0 && (
        <div className="api-request-empty">
          <Braces aria-hidden="true" />
          <span>{t("No fields declared.")}</span>
        </div>
      )}
      {model[kind].map((field, index) => (
        <div className="api-request-field" key={index}>
          <Input
            aria-label={t("Field name {0}", { 0: index + 1 })}
            value={field.name}
            placeholder={t("Field name")}
            onChange={(event) =>
              update({
                [kind]: model[kind].map((item, at) =>
                  at === index ? { ...item, name: event.target.value } : item,
                ),
              })
            }
          />
          {kind === "params" && (
            <Select
              aria-label={t("Parameter location {0}", { 0: index + 1 })}
              value={field.location}
              onChange={(event) =>
                update({
                  params: model.params.map((item, at) =>
                    at === index
                      ? {
                          ...item,
                          location: event.target.value,
                          required:
                            event.target.value === "path" || item.required,
                        }
                      : item,
                  ),
                })
              }
            >
              <option value="query">{t("Query")}</option>
              <option value="path">{t("Path")}</option>
            </Select>
          )}
          <Select
            aria-label={t("Field type {0}", { 0: index + 1 })}
            value={String(field.schema.type)}
            onChange={(event) =>
              update({
                [kind]: model[kind].map((item, at) =>
                  at === index
                    ? { ...item, schema: { type: event.target.value } }
                    : item,
                ),
              })
            }
          >
            {["string", "integer", "number", "boolean"].map((type) => (
              <option key={type}>{type}</option>
            ))}
          </Select>
          <Label className="api-request-required checkbox-label">
            <Input
              type="checkbox"
              checked={field.required}
              disabled={kind === "params" && field.location === "path"}
              aria-label={t("Required field {0}", { 0: index + 1 })}
              onChange={(event) =>
                update({
                  [kind]: model[kind].map((item, at) =>
                    at === index
                      ? { ...item, required: event.target.checked }
                      : item,
                  ),
                })
              }
            />
            {t("Required")}
          </Label>
          <Button
            type="button"
            className="icon-button"
            icon={<Trash2 />}
            aria-label={t("Remove field {0}", { 0: index + 1 })}
            onClick={() =>
              update({ [kind]: model[kind].filter((_, at) => at !== index) })
            }
          />
        </div>
      ))}
      <Button
        type="button"
        icon={<Plus />}
        className="api-request-add"
        onClick={() =>
          update({
            [kind]: [
              ...model[kind],
              {
                name: "",
                location: "query",
                required: false,
                schema: { type: "string" },
              },
            ],
          })
        }
      >
        {t("Add field")}
      </Button>
    </div>
  );
  return (
    <section
      className="api-request-editor"
      aria-label={t("API request editor")}
    >
      {!capability && (
        <header className="api-request-heading">
          <div className="api-request-heading-title">
            <span className="api-request-heading-icon">
              <SquareTerminal aria-hidden="true" />
            </span>
            <div>
              <h4>{t("New HTTP request")}</h4>
            </div>
          </div>
        </header>
      )}
      {error && (
        <MessageBar role="alert">
          {t("Request configuration error: {0}", { 0: t(error) })}
        </MessageBar>
      )}
      {notice && <MessageBar role="status">{t(notice)}</MessageBar>}
      <fieldset className="api-request-definition" disabled={!editable}>
        {!capability && (
          <Label className="api-request-identity">
            {t("API action ID")}
            <Input
              aria-label={t("API action ID")}
              value={model.name}
              maxLength={64}
              disabled={tab === "specification"}
              onChange={(event) => update({ name: event.target.value })}
            />
          </Label>
        )}
        <div className="api-request-address">
          <Label className="api-request-method" data-method={model.method}>
            {t("Request method")}
            <Select
              aria-label={t("Request method")}
              value={model.method}
              disabled={tab === "specification"}
              onChange={(event) => update({ method: event.target.value })}
            >
              {methods.map((method) => (
                <option key={method}>{method}</option>
              ))}
            </Select>
          </Label>
          <Label className="api-request-url">
            {t("Request endpoint")}
            <Input
              aria-label={t("Request endpoint")}
              value={model.endpoint}
              maxLength={4096}
              disabled={tab === "specification"}
              placeholder="https://api.example.com/endpoint"
              onChange={(event) => {
                update({ endpoint: event.target.value });
                setPrivateValues({ secret: "", username: "" });
              }}
            />
          </Label>
          <Button
            type="button"
            icon={<Save />}
            className="api-request-save"
            disabled={!editable}
            onClick={() =>
              attempt(() => {
                const compiled = current();
                onSave(
                  importOpenApiOperation(
                    document,
                    compiled.capability,
                    compiled.connection,
                  ),
                  compiled.connection.capabilityKey,
                );
                setDirty(false);
                onDirtyChange(false);
                setNotice(
                  "Request saved to the working copy. Save the flow draft to keep it permanently.",
                );
              })
            }
          >
            {t("Save request")}
          </Button>
          <Button
            type="button"
            icon={<Send />}
            className="primary api-request-send"
            disabled={!editable || dirty || !onTest}
            onClick={onTest}
          >
            {t("Send")}
          </Button>
        </div>
      </fieldset>
      <div
        className="api-request-tabs"
        role="tablist"
        aria-label={t("Request sections")}
      >
        {tabs.map(([key, label, Icon], index) => (
          <Button
            type="button"
            key={key}
            className="api-request-tab"
            icon={<Icon />}
            role="tab"
            aria-label={t(label!)}
            id={`${id}-${key}-tab`}
            aria-controls={`${id}-${key}-panel`}
            aria-selected={tab === key}
            tabIndex={tab === key ? 0 : -1}
            onClick={() => chooseTab(key!)}
            onKeyDown={(event) => {
              if (
                !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)
              )
                return;
              event.preventDefault();
              const at =
                event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? tabs.length - 1
                    : (index +
                        (event.key === "ArrowRight" ? 1 : -1) +
                        tabs.length) %
                      tabs.length;
              chooseTab(tabs[at]![0]!);
              window.document
                .getElementById(`${id}-${tabs[at]![0]}-tab`)
                ?.focus();
            }}
          >
            {`${t(label!)}${
              (key === "params" || key === "headers") && model[key].length > 0
                ? ` ${model[key].length}`
                : ""
            }`}
          </Button>
        ))}
      </div>
      <div
        role="tabpanel"
        id={`${id}-${tab}-panel`}
        aria-labelledby={`${id}-${tab}-tab`}
        className="api-request-panel"
      >
        <fieldset disabled={!editable}>
          {tab === "params" && (
            <>
              <p className="muted small">
                {t("Inputs for tests and flow mappings.")}
              </p>
              {fields("params")}
            </>
          )}
          {tab === "authorization" && (
            <>
              <Label>
                {t("Authorization type")}
                <Select
                  aria-label={t("Authorization type")}
                  value={model.auth}
                  onChange={(event) => {
                    update({ auth: event.target.value as typeof model.auth });
                    setPrivateValues({ secret: "", username: "" });
                  }}
                >
                  <option value="none">{t("None")}</option>
                  <option value="bearer">Bearer</option>
                  <option value="basic">HTTP Basic</option>
                  <option value="api_key">API key</option>
                </Select>
              </Label>
              {model.auth === "api_key" && (
                <Label>
                  {t("API key header")}
                  <Input
                    aria-label={t("API key header")}
                    value={model.authHeader}
                    maxLength={128}
                    onChange={(event) =>
                      update({ authHeader: event.target.value })
                    }
                  />
                </Label>
              )}
              <p className="muted small">
                {t("Private values. Never included in the specification.")}
              </p>
              {model.auth !== "none" && (
                <div className="api-request-auth-values">
                  {model.auth === "basic" && (
                    <Label>
                      {t("Username")}
                      <Input
                        aria-label={t("Username")}
                        value={privateValues.username}
                        autoComplete="off"
                        maxLength={4096}
                        onChange={(event) =>
                          setPrivateValues({
                            ...privateValues,
                            username: event.target.value,
                          })
                        }
                      />
                    </Label>
                  )}
                  <Label>
                    {t(
                      model.auth === "basic"
                        ? "Password"
                        : model.auth === "bearer"
                          ? "Token"
                          : "API key value",
                    )}
                    <Input
                      aria-label={t(
                        model.auth === "basic"
                          ? "Password"
                          : model.auth === "bearer"
                            ? "Token"
                            : "API key value",
                      )}
                      type="password"
                      autoComplete="new-password"
                      value={privateValues.secret}
                      maxLength={4096}
                      onChange={(event) =>
                        setPrivateValues({
                          ...privateValues,
                          secret: event.target.value,
                        })
                      }
                    />
                  </Label>
                </div>
              )}
            </>
          )}
          {tab === "headers" && (
            <>
              <p className="muted small">
                {t("Public headers. Auth and Content-Type are automatic.")}
              </p>
              <div
                className="api-request-header api-request-columns"
                aria-hidden="true"
              >
                <span>{t("Key")}</span>
                <span>{t("Value")}</span>
                <span />
              </div>
              {model.headers.map((header, index) => (
                <div className="api-request-header" key={index}>
                  <Input
                    aria-label={t("Header name {0}", { 0: index + 1 })}
                    value={header.name}
                    maxLength={128}
                    placeholder={t("Header name")}
                    onChange={(event) =>
                      update({
                        headers: model.headers.map((item, at) =>
                          at === index
                            ? { ...item, name: event.target.value }
                            : item,
                        ),
                      })
                    }
                  />
                  <Input
                    aria-label={t("Header value {0}", { 0: index + 1 })}
                    value={header.value}
                    maxLength={4096}
                    placeholder={t("Header value")}
                    onChange={(event) =>
                      update({
                        headers: model.headers.map((item, at) =>
                          at === index
                            ? { ...item, value: event.target.value }
                            : item,
                        ),
                      })
                    }
                  />
                  <Button
                    type="button"
                    icon={<Trash2 />}
                    aria-label={t("Remove header {0}", { 0: index + 1 })}
                    onClick={() =>
                      update({
                        headers: model.headers.filter((_, at) => at !== index),
                      })
                    }
                  />
                </div>
              ))}
              <Button
                type="button"
                icon={<Plus />}
                onClick={() =>
                  update({
                    headers: [...model.headers, { name: "", value: "" }],
                  })
                }
              >
                {t("Add header")}
              </Button>
            </>
          )}
          {tab === "body" && (
            <>
              <div className="api-body-toolbar">
                <div
                  role="radiogroup"
                  aria-label={t("Body format")}
                  className="api-body-modes"
                >
                  {(["none", "raw"] as const).map((mode) => (
                    <label key={mode}>
                      <input
                        type="radio"
                        name={`${id}-body-mode`}
                        value={mode}
                        checked={model.bodyMode === mode}
                        onChange={() => update({ bodyMode: mode })}
                      />
                      {t(mode === "none" ? "None" : "Raw")}
                    </label>
                  ))}
                </div>
                {model.bodyMode === "raw" && (
                  <Select
                    aria-label={t("Raw body language")}
                    value={model.bodyLanguage}
                    onChange={(event) => {
                      const language = event.target.value as "json" | "xml";
                      update({
                        bodyLanguage: language,
                        bodyDrafts: {
                          ...model.bodyDrafts,
                          [model.bodyLanguage]: model.bodyRaw,
                        },
                        bodyRaw:
                          model.bodyDrafts[language] ||
                          (language === "xml"
                            ? "<request>\n  <value></value>\n</request>"
                            : "{}"),
                      });
                    }}
                  >
                    <option value="json">JSON</option>
                    <option value="xml">XML</option>
                  </Select>
                )}
                {model.bodyMode === "raw" && (
                  <Button
                    type="button"
                    className="api-body-beautify"
                    icon={<Braces />}
                    aria-label={t(
                      model.bodyLanguage === "xml"
                        ? "Format XML"
                        : "Format JSON",
                    )}
                    onClick={() =>
                      attempt(() =>
                        update({
                          bodyRaw:
                            model.bodyLanguage === "xml"
                              ? (() => {
                                  const xml = parseFlatXml(model.bodyRaw);
                                  return serializeFlatXml(
                                    xml.root,
                                    xml.fields,
                                    true,
                                  );
                                })()
                              : prettyJson(parseJson(model.bodyRaw)),
                        }),
                      )
                    }
                  >
                    {t("Beautify")}
                  </Button>
                )}
              </div>
              {model.bodyMode === "raw" && (
                <>
                  <p className="muted small">
                    {t("Example only. Values come from tests or flow nodes.")}
                  </p>
                  <div className="api-body-code">
                    <pre ref={bodyLines} aria-hidden="true">
                      {model.bodyRaw
                        .split("\n")
                        .map((_, index) => index + 1)
                        .join("\n")}
                    </pre>
                    <Textarea
                      aria-label={t(
                        model.bodyLanguage === "xml"
                          ? "Raw XML body"
                          : "Raw JSON body",
                      )}
                      rows={8}
                      value={model.bodyRaw}
                      maxLength={262144}
                      spellCheck={false}
                      wrap="off"
                      onKeyDown={(event) => {
                        if (
                          event.key !== "Enter" ||
                          event.nativeEvent.isComposing ||
                          event.ctrlKey ||
                          event.metaKey ||
                          event.altKey ||
                          !(event.target instanceof HTMLTextAreaElement)
                        )
                          return;
                        const input = event.target;
                        const before = input.value.slice(
                          0,
                          input.selectionStart,
                        );
                        const after = input.value.slice(input.selectionEnd);
                        const line = before.slice(before.lastIndexOf("\n") + 1);
                        const base = line.match(/^[\t ]*/)?.[0] ?? "";
                        let quoted = false,
                          escaped = false;
                        if (model.bodyLanguage === "json")
                          for (const char of before) {
                            if (escaped) escaped = false;
                            else if (quoted && char === "\\") escaped = true;
                            else if (char === '"') quoted = !quoted;
                          }
                        const opener =
                          model.bodyLanguage === "xml"
                            ? line
                                .trimEnd()
                                .match(
                                  /<([A-Za-z_][A-Za-z0-9_.-]*)(?:\s[^<>]*)?>$/,
                                )
                            : !quoted &&
                              (line.trimEnd().endsWith("{") ||
                                line.trimEnd().endsWith("["));
                        const opens = !!opener && !/\/>$/.test(line.trimEnd());
                        const closes =
                          model.bodyLanguage === "xml"
                            ? !!opener &&
                              after
                                .trimStart()
                                .startsWith(
                                  `</${(opener as RegExpMatchArray)[1]}>`,
                                )
                            : opens &&
                              after
                                .trimStart()
                                .startsWith(
                                  line.trimEnd().endsWith("{") ? "}" : "]",
                                );
                        const indent = base + (opens ? "  " : "");
                        const insertion = `\n${indent}${closes ? `\n${base}` : ""}`;
                        if (
                          before.length + after.length + insertion.length >
                          262144
                        )
                          return;
                        event.preventDefault();
                        update({ bodyRaw: before + insertion + after });
                        const cursor = before.length + 1 + indent.length;
                        requestAnimationFrame(() =>
                          input.setSelectionRange(cursor, cursor),
                        );
                      }}
                      onScrollCapture={(event) => {
                        if (
                          bodyLines.current &&
                          event.target instanceof HTMLTextAreaElement
                        )
                          bodyLines.current.scrollTop = event.target.scrollTop;
                      }}
                      onChange={(event) =>
                        update({ bodyRaw: event.target.value })
                      }
                    />
                  </div>
                </>
              )}
            </>
          )}
          {tab === "response" && (
            <>
              <p className="muted small">
                {t("Declare outputs here; map them to variables on the node.")}
              </p>
              {fields("response")}
            </>
          )}
          {tab === "specification" && (
            <Label>
              {t("OpenAPI specification")}
              <Textarea
                aria-label={t("OpenAPI specification")}
                rows={12}
                value={specification}
                maxLength={2_097_152}
                onChange={(event) => {
                  setSpecification(event.target.value);
                  setDirty(true);
                  onDirtyChange(true);
                  setNotice("");
                }}
              />
            </Label>
          )}
        </fieldset>
      </div>
      {dirty && (
        <p role="status" className="muted small">
          {t(
            "Unsaved request edits. Save or discard them before testing or switching APIs.",
          )}{" "}
          {capability &&
            t(
              "Review affected node mappings after saving. Request changes require a new API connection.",
            )}
        </p>
      )}
      <div className="api-workspace-actions api-request-actions">
        {dirty && (
          <Button
            type="button"
            disabled={!editable || !dirty}
            icon={<RotateCcw />}
            onClick={() => {
              setModel(original);
              setPrivateValues({ secret: "", username: "" });
              setSpecification(canonicalJson(original.source.specification));
              setDirty(false);
              onDirtyChange(false);
              setError("");
              setNotice("");
            }}
          >
            {t("Discard request edits")}
          </Button>
        )}
        <Button
          type="button"
          icon={<Download />}
          className="api-request-download"
          onClick={() =>
            attempt(() => {
              const text = dirty
                ? current().connection.openapi.document
                : original.source
                  ? canonicalJson(original.source.specification)
                  : specification;
              const url = URL.createObjectURL(
                new Blob([text], { type: "application/json" }),
              );
              const link = window.document.createElement("a");
              link.href = url;
              link.download = `${capability?.id ?? model.name}.openapi.json`;
              window.document.body.appendChild(link);
              link.click();
              link.remove();
              setTimeout(() => URL.revokeObjectURL(url), 0);
            })
          }
        >
          {t("Download specification")}
        </Button>
      </div>
      {capability && (
        <section
          className="api-response-preview"
          aria-label={t("Response schema")}
        >
          <header>
            <div>
              <ArrowDownToLine aria-hidden="true" />
              <h4>{t("Response")}</h4>
              <span>{t("Saved contract")}</span>
            </div>
          </header>
          {Object.keys(capability.outputs.properties).length ? (
            <pre>
              <code>{canonicalJson(capability.outputs)}</code>
            </pre>
          ) : (
            <p>{t("No response fields declared.")}</p>
          )}
        </section>
      )}
    </section>
  );
}
