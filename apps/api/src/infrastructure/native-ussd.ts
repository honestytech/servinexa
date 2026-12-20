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
  const selectedMenu = async (item: NativeUssdConnection): Promise<NativeUssdConnection> => {
    if (!production.scopedAdmission) return item;
    const row = (await pool.query(
      `SELECT g.state,g.document,b.id AS binding_id,v.id AS version_id
       FROM servinexa_production_scoped_grants g
       JOIN connect_bindings b ON b.tenant_id=g.tenant_id AND b.application_id=g.application_id
         AND b.id=g.binding_id AND b.version_id=g.publication_id
       JOIN studio_versions v ON v.application_id=g.application_id AND v.id=g.publication_id
       WHERE g.tenant_id=$1 AND g.application_id=$2 AND b.document::jsonb->>'channel'='ussd'
         AND b.document::jsonb->>'service_key'=$3
         AND g.document ? 'channel_revision'
       ORDER BY (g.document->>'channel_revision')::integer DESC NULLS LAST,g.publication_id DESC LIMIT 1`,
      [item.tenant_id, item.application_id, item.service_key],
    )).rows[0];
    if (!row) return item;
    if (row.state !== "active") throw new ControlRejected(403, "NATIVE_USSD_PUBLICATION_CHANGED");
    return { ...item, binding_id: row.binding_id, version_id: row.version_id,
      fingerprint: row.document.fingerprint };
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
      integrations: item.integrations,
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
  const runtimes = new Map<string, NativeChannelRuntime>();
  const runtime: StudioRuntime = {
    run: async () => {
      throw new ControlRejected(403, "NATIVE_EXECUTION_DENIED");
    },
  };
  const registerRuntime = (item: NativeUssdConnection) => {
    if (runtimes.has(item.binding_id)) return;
    if (runtimes.size >= Math.max(256, connections.length))
      runtimes.delete(runtimes.keys().next().value!);
    if (runtimes.has(item.binding_id)) return;
    runtimes.set(
      item.binding_id,
      new NativeChannelRuntime({
        channel: "ussd",
        journal,
        key,
        clock,
        grants: item.grants,
        sensitiveInputs: item.integrations.map((binding) => ({
          capability_digest: binding.capability_digest,
          fields: binding.sensitive_inputs ?? [],
        })),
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
      }),
    );
  };
  for (const item of connections) registerRuntime(item);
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
        registerRuntime(selected);
        return publication(selected);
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
        const selected = await selectedMenu(item);
        executorFor(selected, await publication(selected));
        await credential(item);
      }
    },
  };
}
