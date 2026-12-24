import type {
  AvailabilityRecord,
  ExperienceDocument,
  StudioAudit,
  ApplicationEnvironment,
  StudioApplication,
} from "@servinexa/contracts";

export type Role = "admin" | "editor" | "viewer";
export interface Identity {
  actor_id?: string;
  session_expires_at?: number;
  role: Role;
  can_edit: boolean;
  can_publish: boolean;
  ai_configured: boolean;
  ai_provider?: "ollama" | "openai";
  ai_credits?: number;
  production_allowed?: boolean;
  production_configured?: boolean;
  native_ussd_configured?: true;
  native_whatsapp_configured?: true;
  native_meta_whatsapp_configured?: true;
  scoped_production_configured?: true;
  meta_onboarding_configured?: true;
  customer: { id: string; name: string };
}
export interface Application {
  id: string;
  customer_id: string;
  name: string;
  short_code: string;
  description: string;
  status: "draft" | "active" | "paused" | "unpublished";
  availability?: AvailabilityRecord;
  created_at: number;
  updated_at: number;
  published_version: number;
  environment?: ApplicationEnvironment;
  source_application_id?: string;
  offboarding?: StudioApplication["offboarding"];
}
export type RequestParameters = Record<string, string | string[]>;
export type RequestBodyType =
  "legacy" | "none" | "json" | "form" | "multipart" | "raw";
export interface Connector {
  name?: string;
  base_url: string;
  auth_secret: string | null;
  timeout_seconds: number;
  auth_type?: "none" | "header" | "bearer" | "basic" | "api_key";
  auth_username_secret?: string | null;
  auth_header?: string;
  auth_location?: "header" | "query";
  headers?: Record<string, string>;
  header_secrets?: Record<string, string>;
  query_params?: RequestParameters;
}
export interface Action {
  name?: string;
  connector: string;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS";
  path: string;
  body: unknown;
  result_variables: Record<string, string>;
  headers?: Record<string, string>;
  header_secrets?: Record<string, string>;
  query_params?: RequestParameters;
  body_type?: RequestBodyType;
  form_fields?: RequestParameters;
  raw_body?: string;
  content_type?: string | null;
  on_error_target: string | null;
  idempotent: boolean;
}
export interface Branch {
  variable: string;
  equals: string | number | boolean | null;
  target: string;
}
export interface Choice {
  input: string;
  label: string;
  target: string | null;
  enabled: boolean;
  actions?: string[];
  branches?: Branch[];
}
export interface MenuNode {
  name?: string;
  title: string;
  end_of_session: boolean;
  choices: Choice[];
  on_enter?: string[];
  on_end?: string[];
}
export interface MenuConfig {
  name: string;
  start: string;
  invalid_choice_text: string;
  closing_text: string;
  automatic_return?: boolean;
  return_label?: string;
  variables: Record<string, string>;
  nodes: Record<string, MenuNode>;
  connectors?: Record<string, Connector>;
  actions?: Record<string, Action>;
  on_session_end?: string[];
}
export interface Publication {
  version: number;
  menu: MenuConfig;
  experience?: ExperienceDocument;
  generic?: boolean;
}
export interface Draft {
  id: string;
  title: string;
  base_version: number;
  menu: MenuConfig;
  created_by: string;
  created_at: number;
  status: "draft" | "published";
  experience?: ExperienceDocument;
  generic?: boolean;
  revision?: number;
}
export interface Version {
  id?: string;
  version: number;
  published_at: number;
  actor: string;
}
export interface Audit {
  id: number | string;
  action: string;
  actor: string;
  version: number | null;
  created_at: number;
  details?: StudioAudit["details"];
  promotion?: StudioAudit["promotion"];
}
export interface Overview {
  requests_total?: number;
  errors_total?: number;
  active_sessions?: number;
  sessions_total?: number;
  ussd_configured?: false;
  published_version: number;
  redis_enabled?: boolean;
  database_kind?: string;
  counter_scope?: "current_worker_all_apps" | "selected_app_local_ussd";
}
export interface Proposal {
  draft_id: string;
  menu: MenuConfig;
  explanation: string;
}
export interface Delivery {
  id: string | number;
  status: string;
  attempts: number;
  next_attempt_at: number | null;
  last_error: string | null;
}

export const validId = /^[a-z][a-z0-9_]*$/;

export function integrationLabel(
  id: string,
  name?: string,
  unnamedLabel = "Unnamed item",
): string {
  if (
    (typeof name !== "string" || !name.trim() || name.trim() === id) &&
    /^(?:node|menu)_[a-f0-9]{32}$/.test(id)
  )
    return unnamedLabel;
  const generatedNode = /^(?:node|menu)_(.+)_[a-f0-9]{32}$/.exec(
    typeof name === "string" && name.trim() ? name.trim() : id,
  );
  if (generatedNode) return generatedNode[1];
  if (typeof name === "string" && name.trim()) return name.trim();
  const label = id
    .replace(/^(node|menu|connector|action)_/, "")
    .replace(/(^|_)[a-f0-9]{32}$/, "")
    .replace(/_/g, " ")
    .trim();
  return label ? label[0].toUpperCase() + label.slice(1) : unnamedLabel;
}

export function resourceLabels(
  items: Record<string, { name?: string }>,
  unnamedLabel: string,
): Record<string, string> {
  const names = Object.entries(items).map(
    ([id, item]) =>
      [id, integrationLabel(id, item.name, unnamedLabel)] as const,
  );
  const counts = new Map<string, number>();
  const seen = new Map<string, number>();
  const reserved = new Set(names.map(([, name]) => name));
  const used = new Set<string>();
  for (const [, name] of names) counts.set(name, (counts.get(name) || 0) + 1);
  return Object.fromEntries(
    names.map(([id, name]) => {
      let label = name;
      if (counts.get(name)! > 1) {
        let index = seen.get(name) || 1;
        do {
          label = `${name} · ${index++}`;
        } while (reserved.has(label) || used.has(label));
        seen.set(name, index);
      }
      used.add(label);
      return [id, label];
    }),
  );
}

export function nodeName(
  node: MenuNode,
  id: string,
  unnamedLabel = "Unnamed node",
): string {
  return integrationLabel(id, node.name, unnamedLabel);
}

export function generateId(
  kind: "node" | "variable" | "connector" | "action",
  existing: Record<string, unknown> = {},
): string {
  let id: string;
  do {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    id = `${kind}_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
  } while (Object.hasOwn(existing, id));
  return id;
}
export function canEdit(identity: Identity) {
  return (
    identity.can_edit &&
    (identity.role === "admin" || identity.role === "editor")
  );
}
export function canPublish(identity: Identity) {
  return identity.can_publish && identity.role === "admin";
}
export function resolveText(
  text: string,
  variables: Record<string, string>,
): string {
  return text.replace(/\{([a-z][a-z0-9_]*)\}/g, (match, key: string) =>
    Object.hasOwn(variables, key) ? variables[key] : match,
  );
}

export function hasAutomaticReturn(menu: MenuConfig, nodeId: string): boolean {
  const node = menu.nodes[nodeId];
  return (
    !!menu.automatic_return &&
    nodeId !== menu.start &&
    !!node &&
    !node.end_of_session &&
    !node.choices.some((choice) => choice.input === "0")
  );
}

export function validateMenu(value: unknown): string[] {
  const errors: string[] = [];
  if (!value || typeof value !== "object" || Array.isArray(value))
    return ["Menu must be an object."];
  const menu = value as MenuConfig;
  for (const key of [
    "name",
    "start",
    "invalid_choice_text",
    "closing_text",
  ] as const) {
    if (typeof menu[key] !== "string") errors.push(`${key} must be text.`);
  }
  if (
    menu.automatic_return !== undefined &&
    typeof menu.automatic_return !== "boolean"
  )
    errors.push("Automatic return must be boolean.");
  if (
    menu.return_label !== undefined &&
    (typeof menu.return_label !== "string" ||
      !menu.return_label.length ||
      menu.return_label.length > 256)
  )
    errors.push("Return label must be text of 1 to 256 characters.");
  if (
    !menu.variables ||
    typeof menu.variables !== "object" ||
    Array.isArray(menu.variables)
  ) {
    errors.push("Variables must be an object.");
  } else {
    for (const [key, text] of Object.entries(menu.variables)) {
      if (!validId.test(key)) errors.push(`Invalid variable ID: ${key}.`);
      if (typeof text !== "string")
        errors.push(`Variable ${key} must be text.`);
    }
  }
  if (
    !menu.nodes ||
    typeof menu.nodes !== "object" ||
    Array.isArray(menu.nodes)
  )
    return [...errors, "Nodes must be an object."];
  const ids = Object.keys(menu.nodes);
  const isRecord = (item: unknown): item is Record<string, unknown> =>
    !!item && typeof item === "object" && !Array.isArray(item);
  const connectors = isRecord(menu.connectors) ? menu.connectors : {};
  const actions = isRecord(menu.actions) ? menu.actions : {};
  if (menu.connectors !== undefined && !isRecord(menu.connectors))
    errors.push("Connectors must be an object.");
  if (menu.actions !== undefined && !isRecord(menu.actions))
    errors.push("Actions must be an object.");
  const checkActionList = (list: unknown, field: string) => {
    if (list === undefined) return;
    if (
      !Array.isArray(list) ||
      list.some((id) => typeof id !== "string" || !Object.hasOwn(actions, id))
    )
      errors.push(`${field}: select existing action IDs.`);
  };
  const secretReference = /^CONNECTOR_[A-Z0-9_]+$/;
  const safeMethods = ["GET", "HEAD", "OPTIONS"];
  const checkHeaders = (item: Record<string, unknown>, id: string) => {
    const names = new Set<string>();
    for (const field of ["headers", "header_secrets"] as const) {
      if (item[field] === undefined) continue;
      if (!isRecord(item[field])) {
        errors.push(`${id}: request headers must be an object.`);
        continue;
      }
      if (Object.keys(item[field]).length > 30)
        errors.push(`${id}: too many request headers.`);
      for (const [name, value] of Object.entries(item[field])) {
        const lower = name.toLowerCase();
        if (
          !/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(name) ||
          name.length > 128 ||
          names.has(lower) ||
          [
            "host",
            "content-length",
            "transfer-encoding",
            "connection",
            "upgrade",
            "te",
            "trailer",
            "idempotency-key",
          ].includes(lower) ||
          lower.startsWith("proxy-")
        )
          errors.push(
            `${id}: use unique, valid headers; transport headers are managed.`,
          );
        names.add(lower);
        if (field === "header_secrets") {
          if (typeof value !== "string" || !secretReference.test(value))
            errors.push(
              `${id}: header secrets must be CONNECTOR_ environment references.`,
            );
        } else if (
          typeof value !== "string" ||
          /[\r\n\0]/.test(value) ||
          value.length > 2048 ||
          [
            "authorization",
            "cookie",
            "x-api-key",
            "api-key",
            "x-auth-token",
          ].includes(lower)
        )
          errors.push(
            `${id}: use safe header values and secret references for credentials.`,
          );
      }
    }
  };
  const checkParameters = (value: unknown, id: string) => {
    if (value === undefined) return;
    if (!isRecord(value)) {
      errors.push(`${id}: request parameters must be an object.`);
      return;
    }
    if (Object.keys(value).length > 50 || JSON.stringify(value).length > 8192)
      errors.push(`${id}: request parameters exceed configuration limits.`);
    for (const [name, entry] of Object.entries(value)) {
      const values = Array.isArray(entry) ? entry : [entry];
      if (
        !name ||
        name.length > 128 ||
        /[\r\n\0]/.test(name) ||
        values.length > 10 ||
        values.some((text) => typeof text !== "string" || text.length > 2048)
      )
        errors.push(
          `${id}: request parameters need names and bounded text values.`,
        );
    }
  };
  const checkRequestTemplates = (value: unknown, id: string) => {
    const text = JSON.stringify(value);
    for (const match of text.matchAll(/\{([a-z][a-z0-9_]*)\}/g)) {
      if (
        !["session_id", "mobile_number", "input"].includes(match[1]) &&
        (!menu.variables || !Object.hasOwn(menu.variables, match[1]))
      )
        errors.push(`${id}: undeclared request variable {${match[1]}}.`);
    }
    for (const match of text.matchAll(/\{secret:([^{}]+)\}/g)) {
      if (!secretReference.test(match[1]))
        errors.push(
          `${id}: secret templates require CONNECTOR_ environment references.`,
        );
    }
  };
  checkActionList(menu.on_session_end, "Session completion");
  for (const [id, connector] of Object.entries(connectors)) {
    if (!validId.test(id)) errors.push(`Invalid connector ID: ${id}.`);
    if (!isRecord(connector)) {
      errors.push(`${id}: invalid connector.`);
      continue;
    }
    if (
      connector.name !== undefined &&
      (typeof connector.name !== "string" || connector.name.length > 120)
    )
      errors.push(
        `${id}: friendly name must be text of at most 120 characters.`,
      );
    try {
      const url = new URL(connector.base_url as string);
      if (
        !["http:", "https:"].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.search ||
        url.hash
      )
        throw new Error();
    } catch {
      errors.push(
        `${id}: use an HTTP(S) base URL without credentials, query or fragment.`,
      );
    }
    if (
      connector.auth_secret !== null &&
      connector.auth_secret !== undefined &&
      (typeof connector.auth_secret !== "string" ||
        !secretReference.test(connector.auth_secret))
    )
      errors.push(
        `${id}: auth secret must be an environment reference, not a credential.`,
      );
    if (
      typeof connector.timeout_seconds !== "number" ||
      !Number.isFinite(connector.timeout_seconds) ||
      connector.timeout_seconds <= 0 ||
      connector.timeout_seconds > 10
    )
      errors.push(
        `${id}: timeout must be greater than 0 and at most 10 seconds.`,
      );
    const authType = connector.auth_type ?? "header";
    if (
      !["none", "header", "bearer", "basic", "api_key"].includes(
        authType as string,
      )
    )
      errors.push(`${id}: unsupported authentication type.`);
    if (
      ["bearer", "basic", "api_key"].includes(authType as string) &&
      !connector.auth_secret
    )
      errors.push(
        `${id}: authentication requires a secret environment reference.`,
      );
    if (
      connector.auth_username_secret !== undefined &&
      connector.auth_username_secret !== null &&
      (typeof connector.auth_username_secret !== "string" ||
        !secretReference.test(connector.auth_username_secret))
    )
      errors.push(`${id}: username must be a secret environment reference.`);
    if (authType === "basic" && !connector.auth_username_secret)
      errors.push(
        `${id}: basic authentication requires a username environment reference.`,
      );
    if (
      connector.auth_location !== undefined &&
      !["header", "query"].includes(connector.auth_location as string)
    )
      errors.push(`${id}: authentication location must be header or query.`);
    if (authType === "header" || authType === "api_key") {
      const name = connector.auth_header ?? "Authorization";
      if (connector.auth_location === "query") {
        if (authType !== "api_key")
          errors.push(`${id}: only API keys support query authentication.`);
        checkParameters({ [String(name)]: "" }, id);
      } else
        checkHeaders(
          { header_secrets: { [String(name)]: "CONNECTOR_VALID_REFERENCE" } },
          id,
        );
    }
    checkHeaders(connector, id);
    checkParameters(connector.query_params, id);
    checkRequestTemplates([connector.headers, connector.query_params], id);
  }
  for (const [id, action] of Object.entries(actions)) {
    if (!validId.test(id)) errors.push(`Invalid action ID: ${id}.`);
    if (!isRecord(action)) {
      errors.push(`${id}: invalid action.`);
      continue;
    }
    if (
      action.name !== undefined &&
      (typeof action.name !== "string" || action.name.length > 120)
    )
      errors.push(
        `${id}: friendly name must be text of at most 120 characters.`,
      );
    if (
      typeof action.connector !== "string" ||
      !Object.hasOwn(connectors, action.connector)
    )
      errors.push(`${id}: select an existing connector.`);
    if (
      !["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"].includes(
        action.method as string,
      )
    )
      errors.push(`${id}: unsupported HTTP method.`);
    if (
      typeof action.path !== "string" ||
      !action.path.startsWith("/") ||
      action.path.startsWith("//")
    )
      errors.push(`${id}: path must start with one slash.`);
    if (
      typeof action.path === "string" &&
      /\{secret:[^{}]+\}/.test(action.path)
    )
      errors.push(`${id}: secret templates cannot be used in request paths.`);
    const bodyType = action.body_type ?? "legacy";
    if (
      !["legacy", "none", "json", "form", "multipart", "raw"].includes(
        bodyType as string,
      )
    )
      errors.push(`${id}: unsupported request body format.`);
    if (bodyType === "legacy" && !isRecord(action.body))
      errors.push(`${id}: body must be a JSON object.`);
    if (action.body === undefined || JSON.stringify(action.body).length > 8192)
      errors.push(`${id}: JSON body exceeds configuration limits.`);
    JSON.stringify(action.body, (_, value) => {
      if (typeof value === "number" && !Number.isFinite(value))
        errors.push(`${id}: JSON numbers must be finite.`);
      return value;
    });
    if (
      action.raw_body !== undefined &&
      (typeof action.raw_body !== "string" || action.raw_body.length > 8192)
    )
      errors.push(`${id}: raw body must be text within configuration limits.`);
    checkHeaders(action, id);
    checkParameters(action.query_params, id);
    checkParameters(action.form_fields, id);
    if (
      action.content_type !== undefined &&
      action.content_type !== null &&
      (typeof action.content_type !== "string" ||
        !action.content_type ||
        action.content_type.length > 128 ||
        /[\r\n\0]/.test(action.content_type))
    )
      errors.push(`${id}: content type must be a safe header value.`);
    if (bodyType === "multipart") {
      const connector = connectors[action.connector as string];
      if (
        action.content_type ||
        !isRecord(action.form_fields) ||
        !Object.keys(action.form_fields).length
      )
        errors.push(
          `${id}: multipart requires text fields and an automatically generated content type.`,
        );
      for (const item of [connector, action])
        if (
          isRecord(item) &&
          ["headers", "header_secrets"].some(
            (field) =>
              isRecord(item[field]) &&
              Object.keys(item[field]).some(
                (name) => name.toLowerCase() === "content-type",
              ),
          )
        )
          errors.push(
            `${id}: multipart content type is generated with its boundary.`,
          );
    }
    if (!isRecord(action.result_variables))
      errors.push(`${id}: response mappings must be an object.`);
    else
      for (const [variable, pointer] of Object.entries(
        action.result_variables,
      )) {
        if (!menu.variables || !Object.hasOwn(menu.variables, variable))
          errors.push(`${id}: result variable ${variable} is not declared.`);
        if (
          typeof pointer !== "string" ||
          (pointer !== "" && !/^(\/([^~]|~[01])*)+$/.test(pointer))
        )
          errors.push(`${id}: ${variable} needs a JSON pointer.`);
      }
    if (
      action.on_error_target !== null &&
      (typeof action.on_error_target !== "string" ||
        !Object.hasOwn(menu.nodes, action.on_error_target))
    )
      errors.push(`${id}: error destination must be an existing node or null.`);
    if (
      typeof action.idempotent !== "boolean" ||
      (!safeMethods.includes(action.method as string) && !action.idempotent)
    )
      errors.push(`${id}: mutating actions require idempotent delivery.`);
    checkRequestTemplates(
      [
        action.path,
        action.body,
        action.headers,
        action.query_params,
        action.form_fields,
        action.raw_body,
      ],
      id,
    );
  }
  if (!ids.length) errors.push("Add at least one customer-defined node.");
  if (!Object.hasOwn(menu.nodes, menu.start))
    errors.push("Entry node does not exist.");
  const adjacency = new Map<string, string[]>();
  const terminals = new Set<string>();
  const checkText = (text: unknown, field: string) => {
    if (typeof text !== "string") {
      errors.push(`${field} must be text.`);
      return;
    }
    for (const match of text.matchAll(/\{([^{}]+)\}/g)) {
      if (!menu.variables || !Object.hasOwn(menu.variables, match[1]))
        errors.push(`${field}: unknown variable {${match[1]}}.`);
    }
  };
  checkText(menu.invalid_choice_text, "Invalid-choice text");
  checkText(menu.closing_text, "Closing text");
  if (menu.return_label !== undefined)
    checkText(menu.return_label, "Return label");
  for (const [id, node] of Object.entries(menu.nodes)) {
    if (!validId.test(id)) errors.push(`Invalid node ID: ${id}.`);
    if (!node || typeof node !== "object") {
      errors.push(`${id}: invalid node.`);
      continue;
    }
    if (
      node.name !== undefined &&
      (typeof node.name !== "string" || node.name.length > 120)
    )
      errors.push(
        `${id}: friendly name must be text of at most 120 characters.`,
      );
    checkText(node.title, `${id} title`);
    checkActionList(node.on_enter, `${id} on enter`);
    checkActionList(node.on_end, `${id} on end`);
    if (typeof node.end_of_session !== "boolean")
      errors.push(`${id}: terminal flag must be boolean.`);
    if (!Array.isArray(node.choices)) {
      errors.push(`${id}: choices must be an array.`);
      continue;
    }
    if (node.end_of_session && node.choices.length)
      errors.push(`${id}: terminal nodes cannot have choices.`);
    if (node.end_of_session) terminals.add(id);
    const targets: string[] = [];
    const inputs = new Set<string>();
    for (const [index, choice] of node.choices.entries()) {
      const field = `${id} choice ${index + 1}`;
      if (!choice || typeof choice !== "object") {
        errors.push(`${field}: invalid choice.`);
        continue;
      }
      checkText(choice.label, `${field} label`);
      checkActionList(choice.actions, `${field} actions`);
      if (typeof choice.input !== "string" || !choice.input.length)
        errors.push(`${field}: input is required.`);
      if (inputs.has(choice.input))
        errors.push(`${id}: duplicate input "${choice.input}".`);
      inputs.add(choice.input);
      if (typeof choice.enabled !== "boolean")
        errors.push(`${field}: enabled must be boolean.`);
      if (!choice.enabled && choice.target !== null)
        errors.push(`${field}: disabled choices must have a null target.`);
      if (choice.enabled) {
        if (
          typeof choice.target !== "string" ||
          !Object.hasOwn(menu.nodes, choice.target)
        ) {
          errors.push(`${field}: enabled choices need an existing target.`);
        } else targets.push(choice.target);
      }
      if (choice.branches !== undefined) {
        if (!Array.isArray(choice.branches))
          errors.push(`${field}: branches must be an array.`);
        else
          for (const branch of choice.branches) {
            if (!branch || typeof branch !== "object") {
              errors.push(`${field}: invalid branch.`);
              continue;
            }
            if (
              typeof branch.variable !== "string" ||
              !menu.variables ||
              !Object.hasOwn(menu.variables, branch.variable)
            )
              errors.push(`${field}: branch variable must be declared.`);
            if (
              branch.equals !== null &&
              !["string", "number", "boolean"].includes(typeof branch.equals)
            )
              errors.push(`${field}: branch equality must be a JSON scalar.`);
            if (
              typeof branch.target !== "string" ||
              !Object.hasOwn(menu.nodes, branch.target)
            )
              errors.push(`${field}: branch destination must exist.`);
            else if (choice.enabled) targets.push(branch.target);
          }
      }
    }
    for (const actionId of [
      ...(Array.isArray(node.on_enter) ? node.on_enter : []),
      ...node.choices
        .filter((choice) => choice?.enabled)
        .flatMap((choice) =>
          Array.isArray(choice?.actions) ? choice.actions : [],
        ),
    ]) {
      const action = actions[actionId];
      if (
        isRecord(action) &&
        typeof action.on_error_target === "string" &&
        Object.hasOwn(menu.nodes, action.on_error_target)
      )
        targets.push(action.on_error_target);
    }
    adjacency.set(id, targets);
  }
  const reachable = new Set<string>();
  const visit = (id: string) => {
    if (reachable.has(id)) return;
    reachable.add(id);
    for (const target of adjacency.get(id) || []) visit(target);
  };
  if (typeof menu.start === "string" && Object.hasOwn(menu.nodes, menu.start))
    visit(menu.start);
  for (const id of ids)
    if (!reachable.has(id)) errors.push(`${id}: unreachable from entry.`);
  const exitTargets = new Map(
    [...adjacency].map(([id, targets]) => [id, [...targets]]),
  );
  for (const [source, targets] of adjacency) {
    for (const target of targets) {
      if (
        source !== target &&
        Array.isArray(menu.nodes[target]?.choices) &&
        hasAutomaticReturn(menu, target)
      )
        exitTargets.get(target)?.push(source);
    }
  }
  const canEnd = new Set(terminals);
  let changed = true;
  while (changed) {
    changed = false;
    for (const [id, targets] of exitTargets) {
      if (!canEnd.has(id) && targets.some((target) => canEnd.has(target))) {
        canEnd.add(id);
        changed = true;
      }
    }
  }
  for (const id of ids)
    if (!canEnd.has(id)) errors.push(`${id}: no path to a terminal node.`);
  return [...new Set(errors)];
}

export interface Simulation {
  nodeId: string | null;
  status: "idle" | "active" | "terminal" | "invalid" | "unsupported";
  history?: string[];
}
export const idleSimulation: Simulation = { nodeId: null, status: "idle" };
export function simulate(
  menu: MenuConfig,
  state: Simulation,
  input: string,
): Simulation {
  if (state.status === "terminal") return state;
  if (input === "") {
    const node = menu.nodes[menu.start];
    return node
      ? {
          nodeId: menu.start,
          status: node.on_enter?.length
            ? "unsupported"
            : node.end_of_session
              ? "terminal"
              : "active",
          ...(menu.automatic_return ? { history: [] } : {}),
        }
      : { ...state, status: "unsupported" };
  }
  const node = state.nodeId ? menu.nodes[state.nodeId] : null;
  if (!node) return { ...state, status: "unsupported" };
  if (input === "0" && hasAutomaticReturn(menu, state.nodeId!)) {
    const history = [...(state.history || [])];
    const target = history.pop() || menu.start;
    return { nodeId: target, status: "active", history };
  }
  if (node.on_enter?.length) return { ...state, status: "unsupported" };
  const choice = node.choices.find((item) => item.input === input);
  if (!choice) return { ...state, status: "invalid" };
  if (!choice.enabled || !choice.target || !menu.nodes[choice.target])
    return { ...state, status: "unsupported" };
  if (
    choice.actions?.length ||
    choice.branches?.length ||
    menu.nodes[choice.target].on_enter?.length
  )
    return { ...state, status: "unsupported" };
  const next = menu.nodes[choice.target];
  let history = state.history || [];
  if (choice.target === menu.start || next.end_of_session) history = [];
  else if (choice.target !== state.nodeId) {
    history =
      input === "0" && history.includes(choice.target)
        ? history.slice(0, history.lastIndexOf(choice.target))
        : [...history, state.nodeId!].slice(-256);
  }
  return {
    nodeId: choice.target,
    status: next.end_of_session ? "terminal" : "active",
    ...(menu.automatic_return ? { history } : {}),
  };
}

export interface Change {
  field: string;
  before: unknown;
  after: unknown;
}
export function compareMenus(before: MenuConfig, after: MenuConfig): Change[] {
  const changes: Change[] = [];
  const compare = (a: unknown, b: unknown, field: string) => {
    if (JSON.stringify(a) === JSON.stringify(b)) return;
    if (
      a &&
      b &&
      typeof a === "object" &&
      typeof b === "object" &&
      !Array.isArray(a) &&
      !Array.isArray(b)
    ) {
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        compare(
          (a as Record<string, unknown>)[key],
          (b as Record<string, unknown>)[key],
          field ? `${field}.${key}` : key,
        );
      }
    } else changes.push({ field, before: a, after: b });
  };
  compare(before, after, "");
  return changes;
}
