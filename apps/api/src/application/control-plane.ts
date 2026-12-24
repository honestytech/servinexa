import {
  canonicalJson,
  digest,
  parseCapability,
  parseJson,
  validatePayload,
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
  type ApplicationEnvironment,
  type SandboxUsage,
} from "@servinexa/contracts";
import { ApplicationLifecycle } from "./application-lifecycle.js";
import { ApplicationEnvironments } from "./application-environments.js";
import { ChannelTesterRouting } from "./channel-tester-routing.js";
import { ControlRejected, requireRole } from "./control-policy.js";
import { normalizeExperienceDocument } from "./experience-document.js";
import { assertPublicContent } from "./public-content.js";
import type { ManagedConnectionWorkspace } from "./managed-connections.js";

export { ControlRejected, requireRole } from "./control-policy.js";
export interface ControlVerifier {
  readonly development: boolean;
  verify(token: unknown): Promise<ControlIdentity>;
  isCredential(value: string): boolean;
  configuration?(
    portal?: "customer" | "operator",
  ): Promise<Record<string, unknown>>;
  start?(source: {
    portal: "customer" | "operator";
    state: string;
    nonce: string;
    challenge: string;
  }): Promise<{ authorization_url: string }>;
  exchange?(
    source: AuthExchange,
  ): Promise<{ token: string; expires_at?: number }>;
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
  verifySchema?(): Promise<void>;
  latestMockResponse?(tenant: string, appId: string, capabilityDigest: string): Promise<ConnectIntegration | null>;
  managedConnection?(
    tenant: string, appId: string, capability: string, version: string, expectedDigest: string,
  ): Promise<ManagedConnectionWorkspace>;
  managedRevision?(tenant: string, appId: string, id: string): Promise<ConnectIntegration | undefined>;
  collection<K extends ControlCollection>(
    tenant: string,
    appId: string,
    kind: K,
    offset: number,
    limit: number,
    options?: {cursor?: string; summary?: boolean; mode?: "http" | "mock"},
  ): Promise<Page<Workspace[K][number]>>;
  application(
    tenant: string,
    id: string,
  ): Promise<StudioApplication | undefined>;
  applications(tenant: string): Promise<StudioApplication[]>;
  integrationReferences(
    tenant: string,
    appId: string,
    ids: string[],
  ): Promise<Pick<ConnectIntegration, "id" | "mode" | "capability">[]>;
  sandboxUsage(tenant: string): Promise<SandboxUsage | null>;
  createApplication(
    app: StudioApplication,
    audit: StudioAudit,
    draft?: StudioDraft,
  ): Promise<void>;
  workspace<T>(
    tenant: string,
    id: string,
    work: (workspace: Workspace) => T | Promise<T>,
  ): Promise<T>;
  tenants(): Promise<{ id: string; name: string }[]>;
  createTenant(id: string, name: string): Promise<void>;
}
export type ControlCollection = "drafts" | "versions" | "audit" | "integrations" | "bindings";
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
  productionEligibility?: (actor: ControlIdentity) => Promise<void>;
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
  readonly environments: ApplicationEnvironments;
  readonly testerRouting: ChannelTesterRouting;
  constructor(readonly options: ControlOptions) {
    if (options.validationKey.length < 32)
      throw new Error("Explicit sandbox validation key required");
    this.#validationKey = options.validationKey.slice();
    this.lifecycle = new ApplicationLifecycle(options);
    this.environments = new ApplicationEnvironments(this);
    this.testerRouting = new ChannelTesterRouting(this);
  }
  #public(value: unknown, configuration = false): void {
    assertPublicContent(
      value,
      (item) => this.options.identity.isCredential(item),
      configuration,
    );
  }
  document(source: ExperienceDocument): ExperienceDocument {
    return normalizeExperienceDocument(source, this.#validationKey, (value) =>
      this.options.identity.isCredential(value),
    );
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
    environment: ApplicationEnvironment = "sandbox",
  ) {
    const tenant = requireRole(actor, false, true);
    if (!["sandbox", "production"].includes(environment))
      throw new ControlRejected(422, "ENVIRONMENT_MISMATCH");
    if (environment === "production")
      await this.environments.assertProduction(actor);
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
      environment,
    };
    if (!app.name) throw new ControlRejected(422, "NAME_REQUIRED");
    await this.options.repository.createApplication(
      app,
      this.audit(actor, "application.created", app.id),
    );
    return app;
  }
  async integrationReferences(
    actor: ControlIdentity,
    appId: string,
    ids: string[],
  ) {
    const tenant = requireRole(actor);
    if (!(await this.options.repository.application(tenant, appId)))
      throw new ControlRejected(404, "NOT_FOUND");
    return this.options.repository.integrationReferences(tenant, appId, ids);
  }
  async latestMockResponse(actor: ControlIdentity, appId: string, capabilityDigest: string) {
    const tenant = requireRole(actor);
    if (!/^[a-f0-9]{64}$/.test(capabilityDigest))
      throw new ControlRejected(422, "INVALID_CAPABILITY_DIGEST");
    const lookup = this.options.repository.latestMockResponse;
    if (!lookup) throw new ControlRejected(503, "MOCK_RESPONSE_READ_UNAVAILABLE");
    const record = await lookup.call(this.options.repository, tenant, appId, capabilityDigest);
    if (record && (record.mode !== "mock" || digest(parseCapability(parseJson(record.capability))) !== capabilityDigest))
      throw new ControlRejected(503, "MOCK_RESPONSE_READ_UNAVAILABLE");
    return record;
  }
  async collection<K extends ControlCollection>(
    actor: ControlIdentity, appId: string, kind: K, offset: number, limit: number,
    options?: {cursor?: string; summary?: boolean; mode?: "http" | "mock"},
  ) {
    const result = await this.options.repository.collection(requireRole(actor), appId, kind, offset, limit, options);
    if (kind !== "integrations") return result;
    return {
      ...result,
      items: result.items.map((record) =>
        "mode" in record && record.mode === "managed"
          ? { ...record, configuration: "{}" }
          : record,
      ),
    };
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
        if ((edit || publish) && workspace.app.offboarding)
          throw new ControlRejected(409, "APPLICATION_OFFBOARDED");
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
      /** Insert only if the app has no draft yet, checked under the app lock. */
      first_draft?: boolean;
    },
  ) {
    return this.workspace(
      actor,
      appId,
      (workspace) => {
        // A first draft requires an app that never held one. Durable deletion
        // audit counts too, so deleting a draft cannot reopen the claim.
        if (
          source.first_draft === true &&
          (source.id ||
            workspace.drafts.length ||
            workspace.audit.some((entry) => entry.action === "draft.deleted"))
        )
          throw new ControlRejected(409, "FIRST_DRAFT_CONFLICT");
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
          ...(draft.promoted_from
            ? { promoted_from: draft.promoted_from }
            : {}),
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
        const id = this.options.newId();
        const record: StudioSimulation = {
          ...document,
          id,
          actor_id: actor.actor_id,
          context: {
            channel: "simulator",
            user_id: "preview_" + digest([actor.tenant_id, actor.actor_id]),
            conversation_id: id,
          },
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
        if (operation !== "get")
          workspace.audit.unshift(
            this.audit(actor, "simulation.requested", item.id),
          );
        return item;
      },
      operation !== "get",
    );
    // Idempotent create also recovers interruption between preparation and journal creation.
    await this.options.runtime.run(actor, simulation, "create");
    return this.options.runtime.run(actor, simulation, operation, payload);
  }
}
