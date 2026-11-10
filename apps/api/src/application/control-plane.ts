import {
  canonicalJson,
  digest,
  parseCapability,
  parseExperience,
  parseJson,
  validatePayload,
  type CanvasMetadata,
  type ChannelBinding,
  type ConnectIntegration,
  type ControlIdentity,
  type ExperienceDocument,
  type Page,
  type Scalar,
  type SimulationResponse,
  type StudioApplication,
  type StudioAudit,
  type StudioDraft,
  type StudioSimulation,
  type StudioTemplate,
  type StudioVersion,
} from "@servinexa/contracts";
import { TransitionEngine } from "@servinexa/runtime";
import { ApplicationLifecycle } from "./application-lifecycle.js";

export class ControlRejected extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}
export interface ControlVerifier {
  readonly development: boolean;
  verify(token: unknown): Promise<ControlIdentity>;
  isCredential(value: string): boolean;
  configuration?(portal?: "customer" | "operator"): Promise<Record<string, unknown>>;
  start?(source: { portal: "customer" | "operator"; state: string; nonce: string; challenge: string }): Promise<{ authorization_url: string }>;
  exchange?(source: AuthExchange): Promise<{ token: string; expires_at?: number }>;
  revoke?(token: unknown): Promise<void>;
}
export interface AuthExchange {
  code: string;
  verifier: string;
  nonce: string;
  state?: string;
  portal?: "customer" | "operator";
}
export interface Workspace {
  app: StudioApplication;
  drafts: StudioDraft[];
  versions: StudioVersion[];
  integrations: ConnectIntegration[];
  bindings: ChannelBinding[];
  simulations: StudioSimulation[];
  audit: StudioAudit[];
}
export interface ControlRepository {
  application(
    tenant: string,
    id: string,
  ): Promise<StudioApplication | undefined>;
  applications(tenant: string): Promise<StudioApplication[]>;
  createApplication(app: StudioApplication, audit: StudioAudit): Promise<void>;
  workspace<T>(
    tenant: string,
    id: string,
    work: (workspace: Workspace) => T | Promise<T>,
  ): Promise<T>;
  tenants(): Promise<{ id: string; name: string }[]>;
  createTenant(id: string, name: string): Promise<void>;
}
export interface StudioRuntime {
  run(
    actor: ControlIdentity,
    simulation: StudioSimulation,
    operation: "create" | "get" | "input" | "confirm" | "execute" | "recover",
    payload?: {
      event?: string;
      revision?: number;
      turn_id?: string;
      input_digest?: string;
    },
  ): Promise<SimulationResponse>;
}
export interface IntegrationValidator {
  validate(capability: unknown, configuration: unknown): void;
}
export interface ControlOptions {
  repository: ControlRepository;
  identity: ControlVerifier;
  runtime: StudioRuntime;
  integrations: IntegrationValidator;
  validationKey: Uint8Array;
  templates: readonly StudioTemplate[];
  clock: () => number;
  newId: () => string;
  publicationValidator?: (document: ExperienceDocument) => void;
}
export function requireRole(
  actor: ControlIdentity,
  edit = false,
  publish = false,
): string {
  if (
    !actor.tenant_id ||
    actor.role === "operator" ||
    (publish && actor.role !== "admin") ||
    (edit && actor.role === "viewer")
  )
    throw new ControlRejected(403, "FORBIDDEN");
  return actor.tenant_id;
}
export function page<T>(items: T[], offset: number, limit: number): Page<T> {
  return {
    items: items.slice(offset, offset + limit),
    total: items.length,
    offset,
    limit,
  };
}
export class ControlPlane {
  readonly #validationKey: Uint8Array;
  readonly lifecycle: ApplicationLifecycle;
  constructor(readonly options: ControlOptions) {
    if (options.validationKey.length < 32)
      throw new Error("Explicit sandbox validation key required");
    this.#validationKey = options.validationKey.slice();
    this.lifecycle = new ApplicationLifecycle(options);
  }
  #public(value: unknown, configuration = false): void {
    if (
      typeof value === "string" &&
      (this.options.identity.isCredential(value) ||
        /(?:^Bearer\s|-----BEGIN .*PRIVATE KEY-----)/i.test(value))
    )
      throw new ControlRejected(422, "SECRET_PAYLOAD");
    if (Array.isArray(value))
      value.forEach((item) => this.#public(item, configuration));
    else if (value !== null && typeof value === "object")
      for (const [key, item] of Object.entries(value)) {
        if (
          configuration &&
          ["auth_secret", "auth_username_secret"].includes(key)
        ) {
          if (
            item !== null &&
            (typeof item !== "string" || !/^CONNECTOR_[A-Z0-9_]+$/.test(item))
          )
            throw new ControlRejected(422, "SECRET_PAYLOAD");
          continue;
        }
        if (configuration && key === "header_secrets") {
          if (
            !item ||
            typeof item !== "object" ||
            Array.isArray(item) ||
            Object.values(item).some(
              (ref) =>
                typeof ref !== "string" || !/^CONNECTOR_[A-Z0-9_]+$/.test(ref),
            )
          )
            throw new ControlRejected(422, "SECRET_PAYLOAD");
          continue;
        }
        if (
          /(?:^|[_.-])(?:password|secret|credential|credentials|token|pin|api_key)(?:$|[_.-])/i.test(
            key,
          )
        )
          throw new ControlRejected(422, "SECRET_PAYLOAD");
        this.#public(item, configuration);
      }
  }
  document(source: ExperienceDocument): ExperienceDocument {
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
    this.#public(definition);
    this.#public(capabilities);
    new TransitionEngine(definition, {
      capabilities,
      result_key: this.#validationKey,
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
      this.#public(name);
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
  audit(actor: ControlIdentity, action: string, resource: string): StudioAudit {
    return {
      id: this.options.newId(),
      action,
      actor_id: actor.actor_id,
      resource_id: resource,
      created_at: this.options.clock(),
    };
  }
  async createApplication(
    actor: ControlIdentity,
    name: string,
    description: string,
  ) {
    const tenant = requireRole(actor, false, true);
    this.#public(name);
    this.#public(description);
    const app: StudioApplication = {
      id: this.options.newId(),
      tenant_id: tenant,
      name: name.trim(),
      description,
      status: "active",
      version: 0,
      created_at: this.options.clock(),
    };
    if (!app.name) throw new ControlRejected(422, "NAME_REQUIRED");
    await this.options.repository.createApplication(
      app,
      this.audit(actor, "application.created", app.id),
    );
    return app;
  }
  workspace<T>(
    actor: ControlIdentity,
    appId: string,
    work: (workspace: Workspace) => T | Promise<T>,
    edit = false,
    publish = false,
  ) {
    const tenant = requireRole(actor, edit, publish);
    return this.options.repository.workspace(
      tenant,
      appId,
      async (workspace) => {
        if (edit && workspace.app.status !== "active")
          throw new ControlRejected(409, "APPLICATION_ARCHIVED");
        return work(workspace);
      },
    );
  }
  async saveDraft(
    actor: ControlIdentity,
    appId: string,
    source: ExperienceDocument & {
      title: string;
      base_version: number;
      id?: string;
      revision?: number;
    },
  ) {
    return this.workspace(
      actor,
      appId,
      (workspace) => {
        const document = this.document(source);
        this.#public(source.title);
        if (!source.title.trim())
          throw new ControlRejected(422, "TITLE_REQUIRED");
        if (source.base_version !== workspace.app.version)
          throw new ControlRejected(409, "VERSION_CONFLICT");
        let draft: StudioDraft;
        if (source.id) {
          const current = workspace.drafts.find(
            (item) => item.id === source.id,
          );
          if (!current) throw new ControlRejected(404, "NOT_FOUND");
          if (
            current.status !== "draft" ||
            current.revision !== source.revision
          )
            throw new ControlRejected(409, "DRAFT_CONFLICT");
          Object.assign(current, document, {
            title: source.title,
            revision: current.revision + 1,
          });
          draft = current;
        } else {
          draft = {
            ...document,
            id: this.options.newId(),
            title: source.title,
            base_version: source.base_version,
            revision: 1,
            status: "draft",
            created_at: this.options.clock(),
          };
          workspace.drafts.unshift(draft);
        }
        workspace.audit.unshift(this.audit(actor, "draft.saved", draft.id));
        return draft;
      },
      true,
    );
  }
  async publish(
    actor: ControlIdentity,
    appId: string,
    draftId: string,
    revision: number,
  ) {
    return this.workspace(
      actor,
      appId,
      (workspace) => {
        const draft = workspace.drafts.find((item) => item.id === draftId);
        if (!draft) throw new ControlRejected(404, "NOT_FOUND");
        if (draft.revision !== revision)
          throw new ControlRejected(409, "DRAFT_CONFLICT");
        if (draft.status === "published")
          return workspace.versions.find((item) => item.draft_id === draftId)!;
        if (workspace.app.version !== draft.base_version)
          throw new ControlRejected(409, "VERSION_CONFLICT");
        const document = this.document(draft);
        this.options.publicationValidator?.(document);
        const version: StudioVersion = {
          ...document,
          id: this.options.newId(),
          draft_id: draft.id,
          version: workspace.app.version + 1,
          fingerprint: digest(parseJson(document.definition)),
          published_by: actor.actor_id,
          published_at: this.options.clock(),
        };
        workspace.versions.unshift(version);
        workspace.app.version = version.version;
        draft.status = "published";
        workspace.audit.unshift(this.audit(actor, "draft.published", draft.id));
        return version;
      },
      true,
      true,
    );
  }
  async integration(
    actor: ControlIdentity,
    appId: string,
    source: Omit<
      ConnectIntegration,
      "id" | "revision" | "approved" | "execution_enabled"
    >,
  ) {
    return this.workspace(
      actor,
      appId,
      (workspace) => {
        const capability = parseCapability(parseJson(source.capability));
        this.#public(source.name);
        this.#public(capability);
        if (!source.name.trim())
          throw new ControlRejected(422, "NAME_REQUIRED");
        if (source.mode === "mock") {
          const response = parseJson(source.response);
          if (
            response === null ||
            typeof response !== "object" ||
            Array.isArray(response)
          )
            throw new ControlRejected(422, "INVALID_MOCK_OUTPUT");
          validatePayload(
            capability.outputs,
            response as Record<string, Scalar>,
          );
          this.#public(response);
          if (source.configuration !== "{}")
            throw new ControlRejected(422, "MOCK_CONFIGURATION_FORBIDDEN");
        } else {
          const configuration = parseJson(source.configuration);
          this.#public(configuration, true);
          this.options.integrations.validate(capability, configuration);
          if (source.response !== "{}")
            throw new ControlRejected(422, "HTTP_MOCK_RESPONSE_FORBIDDEN");
        }
        const item: ConnectIntegration = {
          ...source,
          capability: canonicalJson(capability),
          id: this.options.newId(),
          revision: workspace.integrations.length + 1,
          approved: false,
          execution_enabled: false,
        };
        workspace.integrations.unshift(item);
        workspace.audit.unshift(
          this.audit(actor, "integration.configured", item.id),
        );
        return item;
      },
      true,
    );
  }
  async simulate(
    actor: ControlIdentity,
    appId: string,
    source: ExperienceDocument,
  ) {
    const simulation = await this.workspace(
      actor,
      appId,
      (workspace) => {
        const document = this.document(source),
          capabilities = parseJson(document.capabilities);
        if (!Array.isArray(capabilities))
          throw new ControlRejected(422, "INVALID_CAPABILITIES");
        const responses: Record<string, string> = {};
        for (const raw of capabilities) {
          const capability = parseCapability(raw),
            configured = workspace.integrations.find(
              (item) =>
                item.mode === "mock" &&
                item.capability === canonicalJson(capability),
            );
          if (!configured)
            throw new ControlRejected(409, "CONFIGURE_EXACT_MOCK_CAPABILITY");
          responses[capability.id + ":" + capability.contract_version] =
            configured.response;
        }
        const record: StudioSimulation = {
          ...document,
          id: this.options.newId(),
          actor_id: actor.actor_id,
          responses,
        };
        workspace.simulations.unshift(record);
        workspace.audit.unshift(
          this.audit(actor, "simulation.created", record.id),
        );
        return record;
      },
      true,
    );
    // Commit the recoverable preparation first. Retrying create uses the same journal identity.
    return this.options.runtime.run(actor, simulation, "create");
  }
  async simulation(
    actor: ControlIdentity,
    appId: string,
    id: string,
    operation: "get" | "input" | "confirm" | "execute",
    payload?: Parameters<StudioRuntime["run"]>[3],
  ) {
    const simulation = await this.workspace(
      actor,
      appId,
      (workspace) => {
        const item = workspace.simulations.find(
          (record) => record.id === id && record.actor_id === actor.actor_id,
        );
        if (!item) throw new ControlRejected(404, "NOT_FOUND");
        return item;
      },
      operation !== "get",
    );
    // Idempotent create also recovers interruption between preparation and journal creation.
    await this.options.runtime.run(actor, simulation, "create");
    return this.options.runtime.run(actor, simulation, operation, payload);
  }
}
