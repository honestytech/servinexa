import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { Pool } from "pg";
import {
  digest,
  parseCapability,
  parseJson,
  applicationEnvironment,
  type StudioApplication,
} from "@servinexa/contracts";
import {
  ControlRejected,
  type ControlPlane,
  type StudioRuntime,
} from "../application/control-plane.js";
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
  NativeUssdCredentialSource,
  NativeUssdGateway,
} from "../config/native-ussd.js";
import type { CarrierIdentity } from "../http/ussd.js";
import { PostgresProviderSecrets } from "./provider-secrets.js";
import { PostgresUssdStore } from "./ussd-store.js";
import { PostgresInvocationJournal } from "./postgres-journal.js";
import {
  HttpCapabilityExecutor,
  EnvironmentSecrets,
} from "./http-capabilities.js";
import type { MeterConversation } from "./runtime-meter.js";
import type { CommercialMarketPolicyCatalog } from "../application/commercial-market-catalog.js";
import { NativeChannelRuntime } from "./native-channel-runtime.js";
import { nativeChannelContext } from "./native-channel-context.js";
import type { VerifiedChannelIdentity } from "../application/channel-execution.js";
import { approvedMenuOperations, menuIntegrations, menuSensitiveInputs, mergeMenuSensitiveInputs } from "../application/channel-menu-authority.js";
import { SelectedRuntimeCache } from "./selected-runtime-cache.js";
import { retainedUssdMenuPrivacy } from "./ussd-menu-privacy.js";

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
  if (configuration.connections.some((item) =>
    item.integrations.some((binding) =>
      Object.values(binding.context_headers ?? {}).includes("verified_phone"),
    ) && item.verified_phone_format !== "international_digits",
  ))
    throw new ControlRejected(403, "NATIVE_USSD_PHONE_FORMAT_NOT_APPROVED");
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
  if (new Set(connections.map(item => JSON.stringify(
    [item.tenant_id, item.application_id, item.service_key],
  ))).size !== connections.length)
    throw new Error("Native USSD channel identity must be unambiguous");
  type SelectedConnection = NativeUssdConnection & {channel_revision?: number};
  const selectedMenu = async (item: NativeUssdConnection, skipInactive = false): Promise<SelectedConnection | undefined> => {
    if (!production.scopedAdmission) return item;
    const row = (await pool.query(
      `SELECT g.state,g.document,h.binding_id,h.publication_id AS version_id,h.channel_revision
       FROM servinexa_ussd_menu_heads h JOIN servinexa_production_scoped_grants g
         ON g.tenant_id=h.tenant_id AND g.application_id=h.application_id
           AND g.binding_id=h.binding_id AND g.publication_id=h.publication_id
       WHERE h.tenant_id=$1 AND h.application_id=$2 AND h.service_key=$3`,
      [item.tenant_id, item.application_id, item.service_key],
    )).rows[0];
    if (!row) return item;
    if (row.state !== "active") {
      if (skipInactive) return undefined;
      throw new ControlRejected(403, "NATIVE_USSD_PUBLICATION_CHANGED");
    }
    return { ...item, binding_id: row.binding_id, version_id: row.version_id,
      fingerprint: row.document.fingerprint, channel_revision: row.channel_revision };
  };
  const inactiveApplication = async (item: NativeUssdConnection) => {
    const row = (await pool.query<{document: string}>(
      "SELECT document FROM studio_applications WHERE tenant_id=$1 AND id=$2",
      [item.tenant_id, item.application_id],
    )).rows[0];
    if (!row) return false;
    const app = JSON.parse(row.document) as StudioApplication;
    return app.status === "archived" || !!app.offboarding;
  };
  const gateways = new Map(
    (configuration.gateways ?? []).map((gateway) => [
      gateway.id,
      structuredClone(gateway),
    ]),
  );
  const credentials = new Set<string>();
  const activeGateway = (gateway: NativeUssdGateway) => {
    if (clock() < gateway.approved_at || clock() >= gateway.expires_at)
      throw new ControlRejected(403, "NATIVE_USSD_GATEWAY_APPROVAL_EXPIRED");
  };
  const gatewayFor = (item: NativeUssdConnection) => {
    const gateway = gateways.get(item.gateway_id ?? "");
    if (!gateway)
      throw new ControlRejected(403, "NATIVE_USSD_GATEWAY_UNAVAILABLE");
    activeGateway(gateway);
    return gateway;
  };
  const active = (item: NativeUssdConnection) => {
    if (clock() < item.approved_at || clock() >= item.expires_at)
      throw new ControlRejected(403, "NATIVE_USSD_APPROVAL_EXPIRED");
    if (item.gateway_id) gatewayFor(item);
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
    item: SelectedConnection,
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
      ...(item.channel_revision ? {channel_revision: item.channel_revision} : {}),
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
  const resolveCredential = (item: NativeUssdCredentialSource) =>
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
  const credential = (item: NativeUssdConnection) =>
    resolveCredential(item.gateway_id === undefined ? item : gatewayFor(item));
  const executorFor = (
    item: NativeUssdConnection,
    pinned: UssdPublication,
    identity?: VerifiedChannelIdentity,
  ) => {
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
      integrations: menuIntegrations(pinned, item.integrations),
      secrets,
      resultKey: key,
      clock,
      verifiedContext: nativeChannelContext({
        ...item, channel: "ussd", key,
      }, identity),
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
      for (const gateway of gateways.values()) {
        try {
          activeGateway(gateway);
          const expected = createHash("sha256")
            .update(await resolveCredential(gateway))
            .digest();
          credentials.add(expected.toString("hex"));
          if (timingSafeEqual(supplied, expected))
            matches.push("gateway:" + gateway.id);
        } catch {
          /* An unavailable or revoked gateway cannot authenticate. */
        }
      }
      for (const item of connections) {
        if (item.gateway_id) continue;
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
  const runtimes = new SelectedRuntimeCache<NativeChannelRuntime>(
    Math.max(256, connections.length),
    async (bindings) => {
      const live = new Set((await pool.query<{binding_id: string}>(
      `SELECT DISTINCT binding_id FROM connect_ussd_sessions WHERE binding_id=ANY($1::text[])
       AND document::jsonb->>'ended'='false'
       AND (document::jsonb->>'started_at')::double precision>$2`,
      [bindings, clock() - 3600],
      )).rows.map(row => row.binding_id));
      return bindings.filter(binding => !live.has(binding));
    },
  );
  const runtime: StudioRuntime = {
    run: async () => {
      throw new ControlRejected(403, "NATIVE_EXECUTION_DENIED");
    },
  };
  const runtimePrivacy = new WeakMap<NativeChannelRuntime, string>();
  const createRuntime = async (item: SelectedConnection, pinned: UssdPublication) => {
    const template = connections.find(candidate => candidate.tenant_id === item.tenant_id &&
      candidate.application_id === item.application_id && candidate.service_key === item.service_key)!;
    const retained = production.scopedAdmission
      ? await retainedUssdMenuPrivacy(pool, pinned, template, clock(), pool) : {inputs: [], definitions: []};
    if (production.scopedAdmission && !approvedMenuOperations(pinned, item.integrations, item.grants,
      retained.inputs.filter(input => !("publication_digest" in input) ||
        input.publication_digest !== digest(parseJson(pinned.version.definition))), retained.definitions))
      throw new ControlRejected(403, "NATIVE_USSD_PUBLICATION_CHANGED");
    const inputs = mergeMenuSensitiveInputs(retained.inputs, menuSensitiveInputs(pinned, item.integrations));
    const runtime = new NativeChannelRuntime({
        channel: "ussd",
        journal,
        key,
        clock,
        grants: item.grants,
        verifiedPhoneCapabilities: menuIntegrations(pinned, item.integrations)
          .filter(integration => Object.values(integration.context_headers ?? {}).includes("verified_phone"))
          .map(integration => integration.capability_digest),
        sensitiveInputs: inputs,
        publication: () => publication(item),
        executor: (identity) => ({
          kind: "secure_http",
          enabled: true,
          forClaim: (service, token, claim) => ({
            execute: async (request) => {
              await credential(item);
              const pinned = await publication(item);
              const executor = executorFor(item, pinned, identity);
              return executor.forClaim(service, token, claim).execute(request);
            },
          }),
        }),
      });
    runtimePrivacy.set(runtime, digest(inputs));
    return runtime;
  };
  const templateFor = (pinned: UssdPublication) => {
    const item = connections.find(item => item.tenant_id === pinned.tenant_id &&
      item.application_id === pinned.application_id && item.service_key === pinned.binding.service_key);
    if (!item) throw new ControlRejected(403, "NATIVE_USSD_PUBLICATION_CHANGED");
    return item;
  };
  const useRuntime = async <R>(item: SelectedConnection, pinned: UssdPublication, work: () => Promise<R>) => {
    const retained = production.scopedAdmission
      ? await retainedUssdMenuPrivacy(pool, pinned, templateFor(pinned), clock(), pool) : {inputs: []};
    const inputs = mergeMenuSensitiveInputs(retained.inputs, menuSensitiveInputs(pinned, item.integrations));
    const fingerprint = digest(inputs);
    return runtimes.use(item.binding_id, () => createRuntime(item, pinned), work, (runtime, borrowers) => {
      if (runtimePrivacy.get(runtime) === fingerprint) return;
      if (borrowers > 1) throw new ControlRejected(503, "NATIVE_USSD_RUNTIME_CAPACITY");
      runtime.retainSensitiveInputs(inputs);
      runtimePrivacy.set(runtime, fingerprint);
    });
  };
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
            (item.gateway_id
              ? "gateway:" + item.gateway_id === binding
              : item.binding_id === binding) && item.service_key === serviceKey,
        );
        if (!item) return undefined;
        const selected = await selectedMenu(item);
        return publication(selected!);
      },
      session: (id, work) => store.session(id, work),
      usage: (tenant, app) => store.usage(tenant, app),
    },
    production: {
      protectedInspection: true,
      // Retain the configured service identity, including receipts created before menu switching.
      sessionIdentity: (pinned, session) => templateFor(pinned).binding_id + ":" + session,
      authorize: (pinned, work, admitted) =>
        production.executeApprovedPublication(
          pinned,
          async () => {
            const selected = (await selectedMenu(templateFor(pinned)))!;
            if (selected.binding_id !== pinned.binding.id || selected.version_id !== pinned.version.id ||
              selected.channel_revision !== pinned.channel_revision)
              throw new ControlRejected(403, "NATIVE_USSD_PUBLICATION_CHANGED");
            runtimes.select(selected.tenant_id + ":" + selected.application_id + ":" + selected.service_key, selected.binding_id);
            return useRuntime(selected, pinned, work);
          },
          undefined,
          admitted ? "admitted_conversation" : "new_conversation",
        ),
      runtime: (binding, identity) => {
        const selected = runtimes.get(binding);
        if (!selected)
          throw new ControlRejected(403, "NATIVE_EXECUTION_DENIED");
        return selected.forIdentity(identity);
      },
    },
  });
  return {
    ussd,
    carrier,
    ready: async () => {
      for (const item of connections) {
        if (await inactiveApplication(item)) continue;
        const selected = await selectedMenu(item, true);
        if (!selected) continue;
        let pinned: UssdPublication;
        try { pinned = await publication(selected); }
        catch (error) {
          if (error instanceof ControlRejected && error.code === "APP_UNPUBLISHED") continue;
          if (error instanceof ControlRejected && error.code === "NATIVE_USSD_PUBLICATION_CHANGED" &&
            await inactiveApplication(item)) continue;
          throw error;
        }
        executorFor(selected, pinned);
        await credential(item);
        runtimes.select(selected.tenant_id + ":" + selected.application_id + ":" + selected.service_key, selected.binding_id);
        await useRuntime(selected, pinned, async () => undefined);
      }
    },
  };
}
