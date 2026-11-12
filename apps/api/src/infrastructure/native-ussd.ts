import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { Pool } from "pg";
import {
  canonicalJson,
  digest,
  parseCapability,
  parseExperience,
  parseJson,
  applicationEnvironment,
  type ControlIdentity,
  type StudioApplication,
  type StudioSimulation,
} from "@servinexa/contracts";
import {
  ControlRejected,
  type ControlPlane,
  type StudioRuntime,
} from "../application/control-plane.js";
import {
  ExecutionRejected,
  type CapabilityGrant,
  type TrustedPrincipal,
} from "../application/authorization.js";
import { TrustedExecutionService } from "../application/execution.js";
import {
  CanonicalUssd,
  UssdFault,
  type UssdPublication,
} from "../application/ussd.js";
import type { ProductionService } from "../application/production.js";
import { productionPublication } from "../application/production.js";
import type {
  NativeUssdConfiguration,
  NativeUssdConnection,
} from "../config/native-ussd.js";
import type { CarrierIdentity } from "../http/ussd.js";
import { PostgresProviderSecrets } from "./provider-secrets.js";
import { PostgresUssdStore } from "./ussd-store.js";
import { PostgresInvocationJournal } from "./postgres-journal.js";
import {
  HttpCapabilityExecutor,
  EnvironmentSecrets,
} from "./http-capabilities.js";
import { claimProofs, randomIdentifier } from "./development-auth.js";
import type { InvocationJournal } from "../application/journal.js";
import type { HttpExecutor } from "../application/execution.js";
import type { MeterConversation } from "./runtime-meter.js";
import type { CommercialMarketPolicyCatalog } from "../application/commercial-market-catalog.js";

class NativeUssdRuntime implements StudioRuntime {
  constructor(
    private readonly options: {
      journal: InvocationJournal;
      key: Uint8Array;
      clock: () => number;
      publication: () => Promise<UssdPublication>;
      executor: HttpExecutor;
      grants: readonly CapabilityGrant[];
    },
  ) {}
  async run(
    actor: ControlIdentity,
    simulation: StudioSimulation,
    operation: Parameters<StudioRuntime["run"]>[2],
    payload?: Parameters<StudioRuntime["run"]>[3],
  ) {
    const publication = await this.options.publication();
    if (
      actor.development ||
      !actor.production_allowed ||
      actor.tenant_id !== publication.tenant_id ||
      actor.actor_id !== simulation.actor_id ||
      actor.role !== "editor" ||
      simulation.definition !== publication.version.definition ||
      simulation.capabilities !== publication.version.capabilities ||
      Object.keys(simulation.responses).length ||
      simulation.context?.channel !== "ussd" ||
      (actor.session_expires_at ?? 0) <= this.options.clock()
    )
      throw new ControlRejected(403, "NATIVE_EXECUTION_DENIED");
    const definition = parseExperience(parseJson(simulation.definition));
    const raw = parseJson(simulation.capabilities);
    if (!Array.isArray(raw))
      throw new ControlRejected(422, "INVALID_CAPABILITIES");
    const capabilities = raw.map(parseCapability);
    for (const node of Object.values(definition.nodes)) {
      if (node.type !== "action") continue;
      const ref = definition.capability_refs[node.capability]!;
      const cap = capabilities.find(
        (cap) => cap.id === ref.id && cap.contract_version === ref.version,
      );
      if (!cap || cap.execution.kind !== "http" || !node.confirmation_required)
        throw new ControlRejected(403, "NATIVE_CAPABILITY_NOT_APPROVED");
    }
    const customer = Object.freeze({}),
      worker = Object.freeze({});
    const principal: TrustedPrincipal = {
      tenant_id: publication.tenant_id,
      actor_id: actor.actor_id,
      roles: ["customer"],
      grants: this.options.grants,
      expires_at: actor.session_expires_at!,
    };
    const current = () => {
      if (principal.expires_at! <= this.options.clock())
        throw new ExecutionRejected("AUTH_REQUIRED");
      return principal;
    };
    const service = new TrustedExecutionService({
      journal: this.options.journal,
      capabilities,
      resultKey: this.options.key,
      clock: this.options.clock,
      newId: randomIdentifier,
      proofs: claimProofs,
      authenticator: {
        verify: (token, role) => {
          current();
          if (token === customer && role === "customer") return principal;
          if (token === worker && ["executor", "reconciler"].includes(role))
            return {
              ...principal,
              actor_id: "native.ussd.worker",
              roles: ["executor", "reconciler"],
            };
          throw new ExecutionRejected("AUTH_REQUIRED");
        },
        actor: (tenant, id) => {
          if (tenant !== principal.tenant_id || id !== principal.actor_id)
            throw new ExecutionRejected("ACCESS_DENIED");
          return current();
        },
        isCredential: () => false,
      },
    });
    const id = "native.ussd." + simulation.id;
    let view =
      operation === "create"
        ? await service.create(customer, id, definition, simulation.context)
        : await service.get(customer, id);
    if (operation === "input")
      view = await service.advance(
        customer,
        id,
        parseJson(payload?.event ?? ""),
        { revision: payload?.revision, turn_id: payload?.turn_id },
      );
    else if (operation === "recover") view = await service.recover(worker, id);
    else if (operation === "confirm") {
      const request = view.outcome.state.pending?.request;
      if (!request || !payload?.input_digest)
        throw new ControlRejected(409, "NO_PENDING_INVOCATION");
      const proof = await service.issueConfirmation(
        customer,
        id,
        request.invocation_id,
        { input_digest: payload.input_digest },
      );
      view = await service.authorize(
        customer,
        id,
        request.invocation_id,
        proof,
      );
    } else if (operation === "execute") {
      const request = view.outcome.state.pending?.request;
      if (request)
        view = await service.executeHttp(
          worker,
          id,
          request.invocation_id,
          this.options.executor,
        );
    }
    return {
      id: simulation.id,
      view: canonicalJson(view, false),
      mode: "production" as const,
    };
  }
}

export function createNativeUssd(options: {
  pool: Pool;
  control: ControlPlane;
  production: ProductionService;
  configuration: NativeUssdConfiguration;
  key: Uint8Array;
  clock: () => number;
  meter?: MeterConversation;
  fixtureCertificate?: string;
  marketCatalog?: CommercialMarketPolicyCatalog;
}) {
  const { pool, control, configuration, key, clock, production } = options;
  if (options.fixtureCertificate && process.env.NODE_ENV !== "test")
    throw new Error("Owned native USSD test fixture only");
  if (
    configuration.connections.some((item) =>
      item.integrations.some(
        (integration) =>
          integration.egress.local_fixture && !options.fixtureCertificate,
      ),
    )
  )
    throw new Error("Public native USSD HTTPS pins required");
  const providers = new PostgresProviderSecrets(pool, key, clock);
  const journal = new PostgresInvocationJournal(pool);
  const connections = structuredClone(configuration.connections);
  const credentials = new Set<string>();
  const active = (item: NativeUssdConnection) => {
    if (clock() < item.approved_at || clock() >= item.expires_at)
      throw new ControlRejected(403, "NATIVE_USSD_APPROVAL_EXPIRED");
    if (!options.marketCatalog)
      throw new ControlRejected(503, "COMMERCIAL_POLICY_UNCONFIGURED");
    options.marketCatalog.assertEligible(
      {
        tenant_id: item.tenant_id,
        application_id: item.application_id,
        environment: "production",
      },
      item.market_id,
      item.eligibility,
      clock(),
    );
  };
  const publication = async (
    item: NativeUssdConnection,
  ): Promise<UssdPublication> => {
    active(item);
    const row = (
      await pool.query<{ app: string; binding: string; version: string }>(
        `SELECT a.document app,b.document binding,v.document version
       FROM studio_applications a JOIN connect_bindings b ON b.application_id=a.id AND b.tenant_id=a.tenant_id
       JOIN studio_versions v ON v.application_id=a.id AND v.id=b.version_id
       WHERE a.tenant_id=$1 AND a.id=$2 AND b.id=$3 AND v.id=$4`,
        [item.tenant_id, item.application_id, item.binding_id, item.version_id],
      )
    ).rows[0];
    if (!row) throw new ControlRejected(403, "NATIVE_USSD_PUBLICATION_CHANGED");
    const app = JSON.parse(row.app) as StudioApplication;
    const result: UssdPublication = {
      tenant_id: item.tenant_id,
      application_id: item.application_id,
      binding: JSON.parse(row.binding),
      version: JSON.parse(row.version),
    };
    if (
      app.status !== "active" ||
      app.offboarding ||
      applicationEnvironment(app) !== "production" ||
      result.binding.service_key !== item.service_key ||
      result.binding.sandbox_test_routing ||
      result.binding.channel !== "ussd" ||
      digest({ binding: result.binding, version: result.version }) !==
        item.fingerprint
    )
      throw new ControlRejected(403, "NATIVE_USSD_PUBLICATION_CHANGED");
    productionPublication(result);
    await control.lifecycle.assertServing(
      item.tenant_id,
      item.application_id,
      item.version_id,
      true,
      "production",
    );
    return result;
  };
  const credential = (item: NativeUssdConnection) =>
    providers.resolve(
      {
        tenant: item.tenant_id,
        application: item.application_id,
        connection: item.provider_connection_id,
        environment: "production",
        revision: item.provider_revision,
      },
      "gateway_secret",
      { provider: "ussd_xmlrpc", assets: { service_key: item.service_key } },
    );
  const executorFor = (item: NativeUssdConnection, pinned: UssdPublication) => {
    const raw = parseJson(pinned.version.capabilities);
    if (!Array.isArray(raw))
      throw new ControlRejected(422, "INVALID_CAPABILITIES");
    const capabilities = raw.map(parseCapability);
    if (
      capabilities.some(
        (cap) =>
          !item.integrations.some(
            (integration) =>
              integration.capability_id === cap.id &&
              integration.version === cap.contract_version,
          ),
      )
    )
      throw new ControlRejected(409, "NATIVE_INTEGRATION_NOT_APPROVED");
    const secrets = new EnvironmentSecrets(
      item.secrets.map((secret) => ({ ...secret, tenant: item.tenant_id })),
    );
    for (const secret of item.secrets)
      credentials.add(
        createHash("sha256")
          .update(
            secrets.resolve(item.tenant_id, secret.revision, secret.reference),
          )
          .digest("hex"),
      );
    return new HttpCapabilityExecutor({
      capabilities,
      integrations: item.integrations,
      secrets,
      resultKey: key,
      enableNonproduction: true,
      ...(options.fixtureCertificate
        ? { fixtureCertificate: options.fixtureCertificate }
        : {}),
    });
  };
  const carrier: CarrierIdentity = {
    isCredential: (value) =>
      credentials.has(createHash("sha256").update(value).digest("hex")),
    verify: async (header) => {
      if (typeof header !== "string" || !/^Bearer [^\s]{16,4096}$/.test(header))
        throw new UssdFault(401, "Authentication required", 401);
      const supplied = createHash("sha256").update(header.slice(7)).digest();
      const matches: string[] = [];
      for (const item of connections) {
        try {
          active(item);
          const expected = createHash("sha256")
            .update(await credential(item))
            .digest();
          credentials.add(expected.toString("hex"));
          if (timingSafeEqual(supplied, expected))
            matches.push(item.binding_id);
        } catch {
          /* An unavailable or revoked connection cannot authenticate. */
        }
      }
      if (matches.length !== 1)
        throw new UssdFault(401, "Authentication required", 401);
      // The authenticated binding, not a caller-selected tenant, is the routing key.
      return matches[0]!;
    },
  };
  const store = new PostgresUssdStore(pool, clock, options.meter);
  const runtimes = new Map<string, NativeUssdRuntime>();
  const runtime: StudioRuntime = {
    run: async () => {
      throw new ControlRejected(403, "NATIVE_EXECUTION_DENIED");
    },
  };
  for (const item of connections) {
    runtimes.set(
      item.binding_id,
      new NativeUssdRuntime({
        journal,
        key,
        clock,
        grants: item.grants,
        publication: () => publication(item),
        executor: {
          kind: "secure_http",
          enabled: true,
          forClaim: (service, token, claim) => ({
            execute: async (request) => {
              await credential(item);
              const pinned = await publication(item);
              const executor = executorFor(item, pinned);
              return executor.forClaim(service, token, claim).execute(request);
            },
          }),
        },
      }),
    );
  }
  const ussd = new CanonicalUssd({
    control,
    runtime,
    clock,
    ttlSeconds: 3600,
    maxTurns: 256,
    identify: (purpose, value) =>
      createHmac("sha256", key)
        .update("native.ussd." + purpose + "\0" + value)
        .digest("hex")
        .slice(0, 32),
    isCredential: (value) =>
      control.options.identity.isCredential(value) ||
      carrier.isCredential(value),
    store: {
      resolve: async (binding, serviceKey) => {
        const item = connections.find(
          (item) =>
            item.binding_id === binding && item.service_key === serviceKey,
        );
        if (!item) return undefined;
        return publication(item);
      },
      session: (id, work) => store.session(id, work),
      usage: (tenant, app) => store.usage(tenant, app),
    },
    production: {
      authorize: (pinned, work, admitted) =>
        production.executeApprovedPublication(
          pinned,
          work,
          undefined,
          admitted ? "admitted_conversation" : "new_conversation",
        ),
      runtime: (binding) => {
        const selected = runtimes.get(binding);
        if (!selected)
          throw new ControlRejected(403, "NATIVE_EXECUTION_DENIED");
        return selected;
      },
    },
  });
  return {
    ussd,
    carrier,
    ready: async () => {
      for (const item of connections) {
        executorFor(item, await publication(item));
        await credential(item);
      }
    },
  };
}
