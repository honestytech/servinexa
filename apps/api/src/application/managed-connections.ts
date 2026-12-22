import {
  applicationEnvironment,
  canonicalJson,
  digest,
  parseCapability,
  parseJson,
  type CapabilityVersion,
  type ConnectIntegration,
  type ControlIdentity,
  type ManagedConnectionChange,
  type ManagedConnectionSettings,
  type ManagedConnectionView,
} from "@servinexa/contracts";
import {
  isValidRequestHeaderValue,
  parseConnector,
  safeMethods,
  validateHttpPathParameters,
  validateParameters,
  validateXmlTransport,
} from "./connectors.js";
import {
  ControlPlane,
  ControlRejected,
  type Workspace,
} from "./control-plane.js";
import { requireRole } from "./control-policy.js";
import { assertPublicContent } from "./public-content.js";
import {
  validateManagedHttpHeaderOwnership,
  type ProtectedHttpHeaderPolicy,
} from "./protected-http-headers.js";

type Slot = "secret" | "username";
export type ManagedConnectionWorkspace = Pick<
  Workspace,
  "app" | "drafts" | "versions" | "integrations"
> & {
  saved_capability?: CapabilityVersion;
  conflicting_contract?: boolean;
};
export type ManagedCredential =
  { sealed: string } | { reference: string; revision: string };
export interface ManagedConnectionDocument {
  schema_version: 1;
  configuration: ManagedConnectionSettings;
  credentials: Partial<Record<Slot, ManagedCredential>>;
  capability_digest: string;
  registered_revision: string | null;
  created_at: number;
  created_by: string;
}
export interface ManagedConnectionRegistration {
  capability: CapabilityVersion;
  configuration: ManagedConnectionSettings;
  revision: string;
  credentials: Partial<Record<Slot, { reference: string; revision: string }>>;
  tenant_revision_id?: string;
  read_only_post?: boolean;
  xml_root?: string;
  header_policy?: ProtectedHttpHeaderPolicy;
  resolveCredential?(reference: string): string | Promise<string>;
  isCredential?(value: string): boolean;
}
export type ManagedConnectionSource = (
  tenant: string,
  app: string,
  capability: string,
  version: string,
) => ManagedConnectionRegistration | undefined;
export type ManagedCredentialClassifier = (
  value: string,
  tenant: string,
  app: string,
) => boolean;
export interface ManagedCredentialStorage {
  seal(
    tenant: string,
    app: string,
    environment: "sandbox" | "production",
    id: string,
    slot: Slot,
    value: string,
  ): string;
  open(
    tenant: string,
    app: string,
    environment: "sandbox" | "production",
    id: string,
    slot: Slot,
    sealed: string,
  ): string;
}

const invalid = (): never => {
  throw new ControlRejected(422, "INVALID_MANAGED_CONNECTION");
};
const hasControlCharacter = (value: string) =>
  [...value].some((character) => character.charCodeAt(0) < 32);
export function validateManagedCredential(
  auth: ManagedConnectionSettings["auth_type"],
  slot: Slot,
  value: string,
) {
  if (
    typeof value !== "string" ||
    !value ||
    !value.isWellFormed() ||
    value.length < 8 ||
    Buffer.byteLength(JSON.stringify({ value })) > 4096 ||
    (auth === "basic" && slot === "username" && value.includes(":")) ||
    (auth !== "basic" && !isValidRequestHeaderValue(value))
  )
    invalid();
}
const mappingKinds = [
  "path_parameters",
  "query_parameters",
  "body_parameters",
  "output_parameters",
] as const;
export function validateManagedConnection(
  capability: CapabilityVersion,
  source: ManagedConnectionSettings,
  readOnlyPost = false,
  headerPolicy: ProtectedHttpHeaderPolicy = {},
  xmlRoot = "",
): ManagedConnectionSettings {
  if (
    !source ||
    typeof source !== "object" ||
    Array.isArray(source) ||
    Object.keys(source).sort().join(",") !==
      [
        "name",
        "base_url",
        "method",
        "path",
        "auth_type",
        "auth_header",
        "auth_location",
        "timeout_seconds",
        ...mappingKinds,
      ]
        .sort()
        .join(",") ||
    typeof source.name !== "string" ||
    !source.name.trim() ||
    source.name.length > 120 ||
    typeof source.path !== "string" ||
    source.path.length > 1024 ||
    !source.path.startsWith("/") ||
    source.path.startsWith("//") ||
    /[\s\\?#]/.test(source.path) ||
    hasControlCharacter(source.path) ||
    !["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"].includes(
      source.method,
    ) ||
    !["none", "header", "bearer", "basic", "api_key"].includes(
      source.auth_type,
    ) ||
    source.auth_location !== "header" ||
    !Number.isFinite(source.timeout_seconds) ||
    source.timeout_seconds <= 0 ||
    source.timeout_seconds > 5
  )
    invalid();
  try {
    parseCapability({
      ...capability,
      execution: {
        kind: "http",
        method:
          source.method === "POST" &&
          readOnlyPost &&
          capability.policy.effect === "read"
            ? "GET"
            : source.method,
        path: source.path,
        integration_revision: "managed",
      },
    });
  } catch {
    return invalid();
  }
  if (
    safeMethods.has(source.method)
      ? Object.keys(source.body_parameters ?? {}).length > 0
      : !capability.policy.confirmation_required &&
        !(
          source.method === "POST" &&
          readOnlyPost &&
          capability.policy.effect === "read"
        )
  )
    invalid();
  let connector: ReturnType<typeof parseConnector>;
  try {
    connector = parseConnector({
      name: source.name.trim(),
      base_url: source.base_url,
      auth_type: source.auth_type,
      auth_header: source.auth_header,
      auth_location: source.auth_location,
      auth_secret:
        source.auth_type === "none" ? null : "CONNECTOR_MANAGED_AUTH",
      auth_username_secret:
        source.auth_type === "basic" ? "CONNECTOR_MANAGED_USERNAME" : null,
      timeout_seconds: source.timeout_seconds,
    });
    validateManagedHttpHeaderOwnership(connector, headerPolicy);
  } catch {
    return invalid();
  }
  if (new URL(connector.base_url).protocol !== "https:") invalid();
  for (const kind of mappingKinds) {
    const mapping = source[kind];
    if (
      !mapping ||
      typeof mapping !== "object" ||
      Array.isArray(mapping) ||
      Object.keys(mapping).length > 32
    )
      invalid();
    for (const [name, value] of Object.entries(mapping)) {
      if (
        !name ||
        name.length > 128 ||
        hasControlCharacter(name) ||
        name.includes("\x7f") ||
        typeof value !== "string" ||
        value.length > 1024
      )
        invalid();
      if (kind === "output_parameters") {
        if (
          !Object.hasOwn(capability.outputs.properties, name) ||
          (value !== "" && !value.startsWith("/")) ||
          /~(?![01])/.test(value)
        )
          invalid();
      } else if (!value || !Object.hasOwn(capability.inputs.properties, value))
        invalid();
    }
  }
  const mappedInputs = new Set([
    ...Object.values(source.path_parameters),
    ...Object.values(source.query_parameters),
    ...Object.values(source.body_parameters),
  ]);
  if (
    capability.inputs.required.some((name) => !mappedInputs.has(name)) ||
    capability.outputs.required.some(
      (name) => !Object.hasOwn(source.output_parameters, name),
    )
  )
    invalid();
  try {
    validateHttpPathParameters(source.path, source.path_parameters);
    validateXmlTransport(xmlRoot, source.method, Object.keys(source.body_parameters));
    validateParameters(
      Object.fromEntries(
        Object.keys(source.query_parameters).map((name) => [name, "mapped"]),
      ),
    );
  } catch {
    return invalid();
  }
  return {
    ...source,
    name: source.name.trim(),
    base_url: connector.base_url,
    path_parameters: { ...source.path_parameters },
    query_parameters: { ...source.query_parameters },
    body_parameters: { ...source.body_parameters },
    output_parameters: { ...source.output_parameters },
  };
}

export function managedConnectionDocument(
  record: ConnectIntegration,
): ManagedConnectionDocument {
  if (record.mode !== "managed") invalid();
  // These are bounded transport settings, not the lossless authored contract.
  const document = JSON.parse(
    record.configuration,
  ) as ManagedConnectionDocument;
  if (document.schema_version !== 1) invalid();
  return document;
}

export class ManagedConnections {
  constructor(
    private readonly control: ControlPlane,
    private readonly cipher: ManagedCredentialStorage,
    private readonly registered?: ManagedConnectionSource,
    private readonly isCredential?: ManagedCredentialClassifier,
  ) {}
  #assertPublicConfiguration(
    workspace: ManagedConnectionWorkspace,
    configuration: ManagedConnectionSettings,
    registration?: ManagedConnectionRegistration,
    credentials: readonly unknown[] = [],
  ) {
    assertPublicContent(
      [
        configuration.name,
        configuration.base_url,
        configuration.path,
        // Decode URL fields once for screening; retain the bounded authored values.
        ...[configuration.base_url, configuration.path].map((value) => {
          try {
            return decodeURIComponent(value);
          } catch {
            return invalid();
          }
        }),
        configuration.auth_header,
        ...mappingKinds.flatMap((kind) =>
          Object.entries(configuration[kind]).flat(),
        ),
      ],
      (value) =>
        this.control.options.identity.isCredential(value) ||
        this.isCredential?.(value, workspace.app.tenant_id, workspace.app.id) === true ||
        registration?.isCredential?.(value) === true ||
        credentials.some(
          (credential) =>
            typeof credential === "string" &&
            (value === credential ||
              (credential.length >= 8 && value.includes(credential))),
        ),
    );
  }
  #scope(
    workspace: ManagedConnectionWorkspace,
    id: string,
    version: string,
    expectedDigest: string,
  ) {
    const registration = this.registered?.(
      workspace.app.tenant_id,
      workspace.app.id,
      id,
      version,
    );
    const capabilities = [
      ...(workspace.saved_capability ? [workspace.saved_capability] : []),
      ...(registration ? [registration.capability] : []),
      ...[...workspace.drafts, ...workspace.versions].flatMap((record) => {
        if (record.capabilities === undefined) return [];
        const collection = parseJson(record.capabilities);
        if (!Array.isArray(collection)) return invalid();
        return collection.map(parseCapability);
      }),
    ].filter(
      (capability) =>
        capability.id === id && capability.contract_version === version,
    );
    const capability = capabilities.find(
      (item) => digest(item) === expectedDigest,
    );
    if (!capability || capability.execution.kind !== "generic_operation")
      throw new ControlRejected(409, "MANAGED_CONNECTION_CAPABILITY_NOT_SAVED");
    if (workspace.conflicting_contract)
      throw new ControlRejected(409, "MANAGED_CONNECTION_VERSION_REQUIRED");
    const records = workspace.integrations
      .filter((record) => record.mode === "managed")
      .filter((record) => {
        const contract = parseCapability(parseJson(record.capability));
        if (contract.id !== id || contract.contract_version !== version)
          return false;
        if (digest(contract) !== expectedDigest)
          throw new ControlRejected(409, "MANAGED_CONNECTION_VERSION_REQUIRED");
        return true;
      })
      .sort((a, b) => b.revision - a.revision);
    if (registration && digest(registration.capability) !== expectedDigest)
      throw new ControlRejected(409, "MANAGED_CONNECTION_VERSION_REQUIRED");
    return { capability, registration, records };
  }
  #view(
    actor: ControlIdentity,
    workspace: ManagedConnectionWorkspace,
    id: string,
    version: string,
    expectedDigest: string,
  ): ManagedConnectionView {
    const { registration, records } = this.#scope(
      workspace,
      id,
      version,
      expectedDigest,
    );
    const latest = records[0];
    const document = latest ? managedConnectionDocument(latest) : undefined;
    const credentials =
      document?.credentials ?? registration?.credentials ?? {};
    const configuration = document?.configuration ?? registration?.configuration ?? null;
    if (configuration)
      this.#assertPublicConfiguration(workspace, configuration, registration);
    if (registration && registration.configuration !== configuration)
      this.#assertPublicConfiguration(workspace, registration.configuration, registration);
    return {
      capability_id: id,
      contract_version: version,
      capability_digest: expectedDigest,
      environment: applicationEnvironment(workspace.app),
      editable:
        actor.role === "admin" &&
        workspace.app.status === "active" &&
        !workspace.app.offboarding,
      revision: latest?.revision ?? 0,
      state:
        latest && registration?.tenant_revision_id !== latest.id
          ? "pending_activation"
          : registration
            ? "registered"
            : "unconfigured",
      configuration,
      active_configuration: registration?.configuration ?? null,
      registered_revision: registration?.revision ?? null,
      credentials: {
        secret: !!credentials.secret,
        username: !!credentials.username,
      },
      history: records.slice(0, 10).map((record) => {
        const item = managedConnectionDocument(record);
        return {
          id: record.id,
          revision: record.revision,
          created_at: item.created_at,
          created_by: item.created_by,
        };
      }),
    };
  }
  async get(
    actor: ControlIdentity,
    app: string,
    id: string,
    version: string,
    expectedDigest: string,
  ) {
    const tenant = requireRole(actor);
    const read = this.control.options.repository.managedConnection;
    if (!read)
      throw new ControlRejected(503, "MANAGED_CONNECTION_READ_UNAVAILABLE");
    const workspace = await read.call(
      this.control.options.repository,
      tenant,
      app,
      id,
      version,
      expectedDigest,
    );
    return this.#view(actor, workspace, id, version, expectedDigest);
  }
  save(
    actor: ControlIdentity,
    app: string,
    id: string,
    version: string,
    change: ManagedConnectionChange,
  ) {
    requireRole(actor, true, true);
    return this.control.workspace(
      actor,
      app,
      async (workspace) => {
        const { capability, registration, records } = this.#scope(
          workspace,
          id,
          version,
          change.capability_digest,
        );
        if (change.environment !== applicationEnvironment(workspace.app))
          throw new ControlRejected(409, "ENVIRONMENT_MISMATCH");
        if (change.expected_revision !== (records[0]?.revision ?? 0))
          throw new ControlRejected(409, "MANAGED_CONNECTION_CONFLICT");
        if (change.registered_revision !== (registration?.revision ?? null))
          throw new ControlRejected(409, "MANAGED_CONNECTION_BASE_CHANGED");
        const managedRecords = workspace.integrations.filter(
          (record) => record.mode === "managed",
        );
        if (records.length >= 64 || managedRecords.length >= 1024)
          throw new ControlRejected(429, "MANAGED_CONNECTION_HISTORY_LIMIT");
        const configuration = validateManagedConnection(
          capability,
          change.configuration,
          registration?.read_only_post,
          registration?.header_policy,
          registration?.xml_root,
        );
        const storedCredentials = managedRecords.flatMap((record) =>
          Object.entries(managedConnectionDocument(record).credentials).flatMap(
            ([slot, credential]) =>
              credential && "sealed" in credential
                ? [
                    this.cipher.open(
                      workspace.app.tenant_id,
                      app,
                      change.environment,
                      record.id,
                      slot as Slot,
                      credential.sealed,
                    ),
                  ]
                : [],
          ),
        );
        this.#assertPublicConfiguration(
          workspace, configuration, registration,
          [...storedCredentials, ...Object.values(change.credentials ?? {})],
        );
        const recordId = this.control.options.newId();
        const previous = records[0];
        const previousDocument = previous
          ? managedConnectionDocument(previous)
          : undefined;
        const previousCredentials =
          previousDocument?.credentials ?? registration?.credentials ?? {};
        const credentials: ManagedConnectionDocument["credentials"] = {};
        for (const slot of ["secret", "username"] as const) {
          if (
            configuration.auth_type === "none" ||
            (slot === "username" && configuration.auth_type !== "basic")
          )
            continue;
          const value = change.credentials?.[slot];
          if (typeof value === "string") {
            validateManagedCredential(configuration.auth_type, slot, value);
            if (this.control.options.identity.isCredential(value)) invalid();
            credentials[slot] = {
              sealed: this.cipher.seal(
                workspace.app.tenant_id,
                app,
                change.environment,
                recordId,
                slot,
                value,
              ),
            };
          } else if (value !== null && previousCredentials[slot]) {
            const retained = previousCredentials[slot]!;
            let plain: string;
            if ("reference" in retained) {
              if (!registration?.resolveCredential) invalid();
              try {
                plain = await registration!.resolveCredential!(
                  retained.reference,
                );
              } catch {
                return invalid();
              }
            } else {
              plain = this.cipher.open(
                workspace.app.tenant_id,
                app,
                change.environment,
                previous!.id,
                slot,
                retained.sealed,
              );
            }
            validateManagedCredential(configuration.auth_type, slot, plain);
            if (this.control.options.identity.isCredential(plain)) invalid();
            credentials[slot] =
              "reference" in retained
                ? retained
                : {
                    sealed: this.cipher.seal(
                      workspace.app.tenant_id,
                      app,
                      change.environment,
                      recordId,
                      slot,
                      plain,
                    ),
                  };
          }
          if (!credentials[slot])
            throw new ControlRejected(
              422,
              "MANAGED_CONNECTION_CREDENTIAL_REQUIRED",
            );
        }
        const revision =
          Math.max(0, ...workspace.integrations.map((item) => item.revision)) +
          1;
        const document: ManagedConnectionDocument = {
          schema_version: 1,
          configuration,
          credentials,
          capability_digest: change.capability_digest,
          registered_revision: change.registered_revision,
          created_at: this.control.options.clock(),
          created_by: actor.actor_id,
        };
        workspace.integrations.unshift({
          id: recordId,
          revision,
          name: configuration.name,
          mode: "managed",
          capability: canonicalJson(capability, false),
          response: "{}",
          configuration: canonicalJson(document, false),
          approved: false,
          execution_enabled: false,
        });
        workspace.audit.unshift(
          this.control.audit(actor, "connection.revision.saved", recordId),
        );
        return this.#view(
          actor,
          workspace,
          id,
          version,
          change.capability_digest,
        );
      },
      true,
      true,
    );
  }
}
