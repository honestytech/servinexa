import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";
import {
  canonicalJson,
  digest,
  parseCapability,
  parseExperience,
  parseJson,
  validatePayload,
  type CapabilityVersion,
  type ConnectIntegration,
  type ControlIdentity,
  type JsonObject,
  type SandboxHttpTestRequest,
  type SandboxHttpTestResult,
  type Scalar,
  type SandboxWorkflowRequest,
} from "@servinexa/contracts";
import { ControlRejected, requireRole } from "../application/control-policy.js";
import {
  ExecutionRejected,
  type TrustedPrincipal,
} from "../application/authorization.js";
import { TrustedExecutionService } from "../application/execution.js";
import type { InvocationJournal } from "../application/journal.js";
import { claimProofs, randomIdentifier } from "./development-auth.js";
import {
  HttpCapabilityExecutor,
  type HttpIntegration,
} from "./http-capabilities.js";
import { EgressPolicy, type EgressConfiguration } from "./http-egress.js";
import { parseConnector } from "../application/connectors.js";
import {
  PostgresSandboxHttpStore,
  type SandboxHttpScope,
} from "./sandbox-http-store.js";
import { SandboxWorkflow } from "./sandbox-workflow.js";
import type { SandboxChannelHttp } from "../application/channels.js";
import type { StudioRuntime } from "../application/control-plane.js";
import type { ConversationView } from "../application/execution.js";
import { resolveSandboxOrigin } from "./sandbox-origin.js";

export interface SandboxHttpOptions {
  store: PostgresSandboxHttpStore;
  journal: InvocationJournal;
  key: Uint8Array;
  clock: () => number;
  origins: readonly EgressConfiguration[];
  selfService?: boolean;
  fixtureCertificate?: string;
}

export class SandboxHttp {
  readonly #key: Uint8Array;
  readonly #policies: readonly EgressPolicy[];
  readonly channel: SandboxChannelHttp = {
    reserveTurn: async (actor, pinned) => {
      const scope = {
        actor,
        app: pinned.application_id,
        integration: pinned.integration_id,
      };
      const id = digest([
        "sandbox.channel.turn",
        pinned.run_id,
        pinned.turn_id,
      ]).slice(0, 32);
      await this.options.store.reserve(
        scope,
        id,
        digest({ actor: actor.actor_id, ...pinned }),
        65536,
      );
      return () => this.options.store.finish(scope, id, "succeeded");
    },
    authorize: async (actor, app, integration, version) => {
      const scope = { actor, app, integration };
      const stored = await this.options.store.workflow(scope, version);
      for (const item of stored.integrations)
        this.executor({ ...scope, integration: item.id }, item);
    },
    runtime: (actor, pinned) => {
      const scoped = {
        actor,
        app: pinned.application_id,
        integration: pinned.integration_id,
      };
      const run: StudioRuntime["run"] = async (
        current,
        simulation,
        operation,
        payload,
      ) => {
        if (
          current.actor_id !== actor.actor_id ||
          simulation.actor_id !== actor.actor_id ||
          simulation.id !== pinned.run_id
        )
          throw new ControlRejected(403, "SANDBOX_ONLY");
        let view: ConversationView | undefined;
        const workflow = new SandboxWorkflow({
          ...this.options,
          key: this.#key,
          executor: (scope, integration) => this.executor(scope, integration),
          channel: {
            context: pinned.context,
            view: (value) => {
              view = value;
            },
          },
        });
        const inspect = () =>
          workflow.run(scoped, pinned.version_id, pinned.run_id);
        const identifier = (value: unknown) =>
          digest(["sandbox.channel.operation", pinned.run_id, value]).slice(
            0,
            32,
          );
        if (operation === "create")
          await workflow.run(scoped, pinned.version_id, pinned.run_id, {
            operation: "create",
            operation_id: identifier("create"),
          });
        else if (operation === "input")
          await workflow.run(scoped, pinned.version_id, pinned.run_id, {
            operation: "input",
            operation_id: identifier(payload?.turn_id),
            revision: payload?.revision ?? 0,
            event: payload?.event ?? "",
          });
        else if (operation === "confirm" || operation === "execute") {
          await inspect();
          const pending = view?.outcome.state.pending?.request;
          if (!pending || !view)
            throw new ControlRejected(409, "NO_PENDING_INVOCATION");
          if (operation === "execute") await pinned.beforeExecute(pending);
          await workflow.run(scoped, pinned.version_id, pinned.run_id, {
            operation,
            operation_id: identifier([operation, pending.invocation_id]),
            revision: view.revision,
            invocation_id: pending.invocation_id,
            input_digest:
              operation === "confirm"
                ? (payload?.input_digest ?? "")
                : pending.input_digest,
            confirmed: true,
          });
        } else await inspect();
        if (!view)
          throw new ControlRejected(409, "SANDBOX_WORKFLOW_UNAVAILABLE");
        return {
          id: simulation.id,
          view: canonicalJson(view, false),
          mode: "sandbox_http",
        };
      };
      return { run };
    },
  };
  constructor(private readonly options: SandboxHttpOptions) {
    if (options.key.length !== 32)
      throw new Error("Independent Sandbox-only result key required");
    if (options.fixtureCertificate && process.env.NODE_ENV !== "test")
      throw new Error("Owned test fixture only");
    this.#policies = options.origins.map((source) => {
      const policy = new EgressPolicy(source);
      if (policy.local_fixture && !options.fixtureCertificate)
        throw new Error("Public Sandbox HTTPS pins required");
      return policy;
    });
    if (
      (!this.#policies.length && !options.selfService) ||
      this.#policies.length > 32 ||
      (options.selfService && options.fixtureCertificate)
    )
      throw new Error("Bounded Sandbox test-origin allowlist required");
    this.#key = Buffer.from(
      hkdfSync(
        "sha256",
        options.key,
        Buffer.alloc(0),
        "servinexa.sandbox-http.v1",
        32,
      ),
    );
  }
  policy() {
    return {
      enabled: true,
      self_service: this.options.selfService === true,
      origins: this.#policies.map((policy) => policy.origin),
      egress: this.#policies.map((policy) => ({
        origin: policy.origin,
        addresses: [...policy.addresses],
      })),
      limits: { ...this.options.store.limits },
    };
  }
  async prepareIntegration(
    actor: ControlIdentity,
    app: string,
    capability: string,
    configuration: string,
    authorized?: true,
  ) {
    if (!this.options.selfService) return configuration;
    requireRole(actor, true);
    if (actor.development || authorized !== true)
      throw new ControlRejected(403, "SANDBOX_API_AUTHORIZATION_REQUIRED");
    const value = parseJson(configuration) as JsonObject;
    if (!value || Array.isArray(value) || typeof value !== "object")
      throw new ControlRejected(422, "INVALID_HTTP_CONFIGURATION");
    const connector = parseConnector(value.connector);
    await this.options.store.admitOrigin(actor, app);
    const egress = await resolveSandboxOrigin(connector.base_url);
    const approval = { actor_id: actor.actor_id, signature: "" };
    approval.signature = this.originSignature(
      actor,
      app,
      capability,
      egress,
      approval.actor_id,
    );
    return canonicalJson({ ...value, egress, sandbox_origin: approval }, false);
  }
  private originSignature(
    actor: ControlIdentity,
    app: string,
    capability: string,
    egress: EgressConfiguration,
    author: string,
  ) {
    return createHmac("sha256", this.#key)
      .update(
        canonicalJson([
          "servinexa.sandbox-origin.v1",
          requireRole(actor, true),
          app,
          digest(parseCapability(parseJson(capability))),
          egress,
          author,
        ]),
      )
      .digest("hex");
  }
  credential(scope: SandboxHttpScope, reference: string, value: string | null) {
    return this.options.store.credential(scope, reference, value);
  }
  revokeApplicationCredentials(actor: ControlIdentity, app: string) {
    return this.options.store.revokeApplicationCredentials(actor, app);
  }
  result(scope: SandboxHttpScope, test: string) {
    return this.options.store.result(scope, test);
  }
  workflow(
    scope: SandboxHttpScope,
    version: string,
    run: string,
    source?: SandboxWorkflowRequest,
  ) {
    return new SandboxWorkflow({
      ...this.options,
      key: this.#key,
      executor: (scoped, integration) => this.executor(scoped, integration),
    }).run(scope, version, run, source);
  }
  private definition(cap: CapabilityVersion, inputs: JsonObject) {
    return parseExperience({
      schema_version: "1.1",
      id: "sandbox.http-test",
      name: "Explicit Sandbox HTTP test",
      entry: "test",
      default_locale: "en",
      messages: {
        test: "Confirm the real Sandbox API test.",
        done: "Test completed.",
        failed: "Test did not succeed.",
      },
      variables: Object.fromEntries(
        Object.entries(inputs).map(([name, value]) => {
          const schema = cap.inputs.properties[name]!;
          return [
            name,
            {
              type: schema.type,
              default: value,
              ...(schema.minLength !== undefined
                ? { min_length: schema.minLength }
                : {}),
              ...(schema.maxLength !== undefined
                ? { max_length: schema.maxLength }
                : {}),
              ...(schema.minimum !== undefined
                ? { minimum: schema.minimum }
                : {}),
              ...(schema.maximum !== undefined
                ? { maximum: schema.maximum }
                : {}),
              ...(schema.enum !== undefined ? { enum: schema.enum } : {}),
              sensitivity: "internal",
              persistence: "conversation",
            },
          ];
        }),
      ),
      capability_refs: { test: { id: cap.id, version: cap.contract_version } },
      nodes: {
        test: {
          type: "action",
          message: "test",
          capability: "test",
          inputs: Object.fromEntries(
            Object.keys(inputs).map((name) => [name, name]),
          ),
          outputs: {},
          success: "done",
          failure: "failed",
          authorization: { permission: "sandbox.http.test" },
          confirmation_required: true,
        },
        done: { type: "end", message: "done" },
        failed: { type: "end", message: "failed" },
      },
    });
  }
  private executor(scope: SandboxHttpScope, stored: ConnectIntegration) {
    const cap = parseCapability(parseJson(stored.capability));
    if (cap.execution.kind !== "http")
      throw new ControlRejected(422, "HTTP_INTEGRATION_REQUIRED");
    const revision = cap.execution.integration_revision;
    const configuration = parseJson(stored.configuration) as JsonObject;
    const egress = new EgressPolicy(
      configuration.egress as unknown as EgressConfiguration,
    );
    const allowed = this.#policies.find(
      (policy) =>
        policy.origin === egress.origin &&
        canonicalJson(policy.addresses) === canonicalJson(egress.addresses) &&
        policy.local_fixture === egress.local_fixture,
    );
    if (!allowed) {
      const approval = configuration.sandbox_origin as JsonObject | undefined;
      const signature = approval?.signature;
      if (
        !this.options.selfService ||
        egress.local_fixture ||
        new URL(egress.origin).port ||
        typeof approval?.actor_id !== "string" ||
        typeof signature !== "string" ||
        !/^[a-f0-9]{64}$/.test(signature) ||
        !timingSafeEqual(
          Buffer.from(signature, "hex"),
          Buffer.from(
            this.originSignature(
              scope.actor,
              scope.app,
              stored.capability,
              {
                origin: egress.origin,
                addresses: [...egress.addresses],
              },
              approval.actor_id,
            ),
            "hex",
          ),
        )
      )
        throw new ControlRejected(403, "SANDBOX_TEST_ORIGIN_DENIED");
    }
    const tenant = requireRole(scope.actor, true);
    const registry: HttpIntegration = {
      ...configuration,
      connector: parseConnector(configuration.connector),
      tenant_id: tenant,
      capability_id: cap.id,
      version: cap.contract_version,
      integration_revision: cap.execution.integration_revision,
      capability_digest: digest(cap),
      // Sandbox bounds cannot be raised through authored registry fields.
      request_limit: Math.min(
        Number(configuration.request_limit ?? 16384),
        16384,
      ),
      response_limit: Math.min(
        Number(configuration.response_limit ?? 16384),
        16384,
      ),
    } as unknown as HttpIntegration;
    const executor = new HttpCapabilityExecutor({
      capabilities: [cap],
      integrations: [registry],
      resultKey: this.#key,
      enableNonproduction: true,
      ...(this.options.fixtureCertificate
        ? { fixtureCertificate: this.options.fixtureCertificate }
        : {}),
      secrets: {
        resolve: (scopedTenant, scopedRevision, reference) => {
          if (scopedRevision !== revision)
            throw new ExecutionRejected("INTEGRATION_INVALID");
          return this.options.store.resolve(scope, scopedTenant, reference);
        },
      },
    });
    if (registry.connector.timeout_seconds > 10)
      throw new ControlRejected(422, "SANDBOX_TEST_TIMEOUT_LIMIT");
    return executor;
  }
  async test(
    scope: SandboxHttpScope,
    source: SandboxHttpTestRequest,
  ): Promise<SandboxHttpTestResult> {
    if (
      source.confirmed !== true ||
      !/^[a-f0-9]{32}$/.test(source.test_id) ||
      typeof source.inputs !== "string" ||
      Buffer.byteLength(source.inputs) > 16384
    )
      throw new ControlRejected(422, "SANDBOX_TEST_CONSENT_REQUIRED");
    const stored = await this.options.store.integration(scope);
    const executor = this.executor(scope, stored);
    const cap = parseCapability(parseJson(stored.capability));
    const inputs = parseJson(source.inputs) as Record<string, Scalar>;
    validatePayload(cap.inputs, inputs);
    const definition = this.definition(cap, inputs);
    const tenant = requireRole(scope.actor, true);
    const fingerprint = digest({
      actor: scope.actor.actor_id,
      app: scope.app,
      integration: stored,
      inputs,
    });
    // Reserve conservatively for journal/confirmation/result records as well as inputs.
    // Failed or uncertain attempts retain their storage and dispatch allowance.
    const bytes =
      65536 + 8 * Buffer.byteLength(canonicalJson([definition, cap]));
    const reserved = await this.options.store.reserve(
      scope,
      source.test_id,
      fingerprint,
      bytes,
    );
    if (reserved.replay) return reserved;
    let status: SandboxHttpTestResult["status"];
    try {
      const customer = Object.freeze({}),
        worker = Object.freeze({});
      const principal: TrustedPrincipal = {
        tenant_id: tenant,
        actor_id: scope.actor.actor_id,
        roles: ["customer"],
        expires_at: scope.actor.session_expires_at ?? 0,
        grants: [
          {
            capability_id: cap.id,
            version: cap.contract_version,
            permission: "sandbox.http.test",
            risks: [cap.policy.risk],
          },
        ],
      };
      const current = () => {
        if ((principal.expires_at ?? 0) <= this.options.clock())
          throw new ExecutionRejected("AUTH_REQUIRED");
        return principal;
      };
      const service = new TrustedExecutionService({
        journal: this.options.journal,
        capabilities: [cap],
        resultKey: this.#key,
        clock: this.options.clock,
        newId: randomIdentifier,
        proofs: claimProofs,
        authenticator: {
          verify: (token, role) => {
            current();
            if (token === customer && role === "customer") return principal;
            if (token === worker && role === "executor")
              return {
                ...principal,
                actor_id: "sandbox.http.worker",
                roles: ["executor"],
              };
            throw new ExecutionRejected("AUTH_REQUIRED");
          },
          actor: (scopedTenant, actor) => {
            if (scopedTenant !== tenant || actor !== principal.actor_id)
              throw new ExecutionRejected("ACCESS_DENIED");
            return current();
          },
          isCredential: () => false,
        },
      });
      const conversation =
        "sandbox.http." +
        digest([tenant, scope.app, source.test_id]).slice(0, 40);
      const initial = await service.create(customer, conversation, definition);
      const request = initial.outcome.state.pending?.request;
      if (!request) throw new ExecutionRejected("NO_PENDING_INVOCATION");
      const evidence = await service.issueConfirmation(
        customer,
        conversation,
        request.invocation_id,
        {
          input_digest: request.input_digest,
        },
      );
      await service.authorize(
        customer,
        conversation,
        request.invocation_id,
        evidence,
      );
      await this.options.store.integration(scope);
      const view = await service.executeHttp(
        worker,
        conversation,
        request.invocation_id,
        executor,
      );
      const result =
        view.invocation_status ??
        (view.outcome.state.current_node === "done"
          ? "succeeded"
          : view.outcome.state.current_node === "failed"
            ? "failed"
            : "unknown");
      status =
        result === "succeeded" || result === "failed" || result === "pending"
          ? result
          : "unknown";
    } catch {
      // Never return provider bodies, secret-resolution errors or the internal journal view.
      // A new HTTP request with this test ID only reads the durable reservation.
      status = "unknown";
    }
    await this.options.store.finish(scope, source.test_id, status);
    return { ...reserved, status };
  }
}
