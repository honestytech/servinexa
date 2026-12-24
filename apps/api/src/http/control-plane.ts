import type { FastifyInstance, FastifyRequest } from "fastify";
import type {
  ConnectIntegration,
  ControlIdentity,
  ExperienceDocument,
  ApplicationEnvironment,
  SandboxTestRoutingChange,
} from "@servinexa/contracts";
import {
  API_PATHS,
  canonicalApiPath,
  applicationEnvironment,
  canonicalJson,
  digest,
  parseJson,
} from "@servinexa/contracts";
import {
  ControlPlane,
  ControlRejected,
  page,
  requireRole,
  type AuthExchange,
} from "../application/control-plane.js";
import type { LocalPlatformOptions } from "../app.js";
import { registerPlatform } from "./platform.js";
import { registerChannels } from "./channels.js";
import { registerWebsiteSettings } from "./website-chat.js";
import { registerBilling } from "./billing.js";
import { registerCommercialOnboarding } from "./commercial-onboarding.js";
import type { AvailabilityChange } from "../application/application-lifecycle.js";
import { registerSandboxHttp } from "./sandbox-http.js";
import { registerOperationRuns } from "./operation-runs.js";
import { registerManagedConnections } from "./managed-connections.js";
import { ManagedConnections } from "../application/managed-connections.js";
import { ManagedConnectionCredentials } from "../infrastructure/managed-connection-credentials.js";
import { registerProviderOnboarding } from "./provider-onboarding.js";
import { registerPhoneVerification } from "./phone-verification.js";
import { registerApplicationOffboarding } from "./application-offboarding.js";
import { registerHybridUsage } from "./hybrid-usage.js";
import { registerHybridOffline } from "./hybrid-offline.js";
import { registerEmailAuth } from "./email-auth.js";
import { registerWhatsAppReview } from "./whatsapp-review.js";
import { BrowserSessions } from "./browser-session.js";
import { registerScopedProductionGrants } from "./scoped-production-grants.js";
import { registerProductionMarket } from "./production-market.js";
import { registerMetaOnboarding } from "./meta-onboarding.js";
import { registerMetaCommerce } from "./meta-commerce.js";
import { registerPayments } from "./payments.js";
import { experienceDocumentProperties as document } from "./experience-document-schema.js";

const root = "/control/api";
const text = (maxLength: number, minLength = 1) => ({
  type: "string",
  minLength,
  maxLength,
});
const integer = { type: "integer", minimum: 0, maximum: 2147483647 };
const body = (
  properties: Record<string, unknown>,
  required = Object.keys(properties),
) => ({ type: "object", properties, required, additionalProperties: false });
const identifier = { type: "string", pattern: "^[a-f0-9]{32}$" };
const documentBody = (extra: Record<string, unknown> = {}) =>
  body({ ...document, ...extra }, [
    "definition",
    "capabilities",
    "canvas",
    ...Object.keys(extra),
  ]);
const params = (extra = false) =>
  body(extra ? { appId: identifier, id: identifier } : { appId: identifier });
const read = <T>(request: FastifyRequest): T => request.body as T;
const ids = (request: FastifyRequest) =>
  request.params as { appId: string; id: string };
const pagination = (request: FastifyRequest, extra: string[] = []) => {
  const query = request.query as Record<string, string>,
    offset = Number(query.offset ?? "0"),
    limit = Number(query.limit ?? "50");
  if (
    Object.keys(query).some(
      (key) => !["offset", "limit", ...extra].includes(key),
    ) ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    offset > 2147483647 ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 100 ||
    Object.entries(query).some(
      ([key, value]) => !extra.includes(key) && !/^[0-9]{1,10}$/.test(value),
    )
  )
    throw new ControlRejected(422, "INVALID_PAGINATION");
  return { offset, limit };
};
export async function registerControlPlane(
  app: FastifyInstance,
  control: ControlPlane,
  local: LocalPlatformOptions = {},
) {
  app.addHook("onSend", async (_request, reply, payload) => {
    reply.header("Cache-Control", "no-store");
    return payload;
  });
  const browserSessions = new BrowserSessions(control);
  registerEmailAuth(
    app,
    control.options.identity,
    local.emailAuth,
    browserSessions,
  );
  app.get(root + "/auth/config", async (request) => {
    const query = request.query as { portal?: string };
    if (
      query.portal !== undefined &&
      !["customer", "operator"].includes(query.portal)
    )
      throw new ControlRejected(422, "INVALID_EXCHANGE");
    const config = control.options.identity.configuration
      ? control.options.identity.configuration(
          query.portal as "customer" | "operator" | undefined,
        )
      : {
          configured: false,
          development: control.options.identity.development,
          production_allowed: false,
        };
    const result: Record<string, unknown> = await config;
    return {
      ...result,
      ...(local.metaWorkflow ? { native_meta_whatsapp_configured: true } : {}),
      ...(local.scopedProduction ? {scoped_production_configured: true} : {}),
      ...(local.metaOnboarding ? {meta_onboarding_configured: true} : {}),
      ...(!control.options.identity.development &&
      result.flow === "server_transaction"
        ? { session_restore: true }
        : {}),
    };
  });
  app.post(
    root + "/auth/start",
    {
      bodyLimit: 8192,
      schema: {
        body: body({
          portal: { enum: ["customer", "operator"] },
          state: { type: "string", pattern: "^[A-Za-z0-9_-]{43}$" },
          nonce: { type: "string", pattern: "^[A-Za-z0-9_-]{43}$" },
          challenge: { type: "string", pattern: "^[A-Za-z0-9_-]{43}$" },
        }),
      },
    },
    async (request) => {
      if (!control.options.identity.start)
        throw new ControlRejected(503, "OIDC_DISABLED");
      return control.options.identity.start(read(request));
    },
  );
  app.post(
    root + "/auth/session",
    {
      bodyLimit: 1024,
      schema: { body: body({ portal: { enum: ["customer", "operator"] } }) },
    },
    (request, reply) =>
      browserSessions.restore(
        request,
        reply,
        read<{ portal: "customer" | "operator" }>(request).portal,
      ),
  );
  app.post(
    root + "/auth/logout",
    {
      bodyLimit: 1024,
      schema: {
        body: body({ portal: { enum: ["customer", "operator"] } }, []),
      },
    },
    (request, reply) => {
      const header = request.headers.authorization;
      return browserSessions.logout(
        request,
        reply,
        header?.startsWith("Bearer ") ? header.slice(7) : undefined,
        read<{ portal?: "customer" | "operator" }>(request)?.portal,
      );
    },
  );
  app.post(
    root + "/auth/exchange",
    {
      bodyLimit: 8192,
      schema: {
        body: body(
          {
            code: text(4096),
            verifier: { type: "string", pattern: "^[A-Za-z0-9._~-]{43,128}$" },
            nonce: text(128, 32),
            state: { type: "string", pattern: "^[A-Za-z0-9_-]{43}$" },
            portal: { enum: ["customer", "operator"] },
          },
          ["code", "verifier", "nonce"],
        ),
      },
    },
    async (request, reply) => {
      if (!control.options.identity.exchange)
        throw new ControlRejected(503, "OIDC_DISABLED");
      const source = read<AuthExchange>(request);
      const result = await control.options.identity.exchange(source);
      if (source.portal)
        await browserSessions.issue(
          request,
          reply,
          result.token,
          source.portal,
        );
      return result;
    },
  );
  await app.register(async (scoped) => {
    const identities = new WeakMap<FastifyRequest, ControlIdentity>();
    scoped.addHook("onRequest", async (request, reply) => {
      reply.header("Cache-Control", "no-store");
      const header = request.headers.authorization;
      const verifier =
        canonicalApiPath(request.routeOptions.url ?? "").startsWith(API_PATHS.control + "/channels/web-chat/") &&
        local.chatIdentity
          ? local.chatIdentity
          : control.options.identity;
      identities.set(
        request,
        await verifier.verify(
          header?.startsWith("Bearer ") ? header.slice(7) : undefined,
        ),
      );
    });
    const actor = (request: FastifyRequest) => identities.get(request)!;
    if (local.scopedProduction)
      await registerScopedProductionGrants(scoped, local.scopedProduction, async (request) => actor(request));
    if (local.productionMarket) await registerProductionMarket(scoped, local.productionMarket, actor);
    if (local.metaOnboarding) registerMetaOnboarding(scoped, {
      ...local.metaOnboarding, principal: async (request) => actor(request),
    });
    registerWhatsAppReview(scoped, actor, local.whatsAppReview);
    await registerHybridUsage(scoped, actor, local.hybridUsage);
    await registerHybridOffline(scoped, actor, local.hybridOffline);
    registerApplicationOffboarding(scoped, actor, local.applicationOffboarding);
    registerSandboxHttp(scoped, actor, local.sandboxHttp);
    registerOperationRuns(scoped, actor, local.operationRuns, local.operationAdmission);
    registerManagedConnections(scoped, actor, new ManagedConnections(
      control,
      new ManagedConnectionCredentials(control.options.validationKey),
      local.operationRuns?.connectionConfiguration?.bind(local.operationRuns),
      local.operationRuns?.isConnectionCredential?.bind(local.operationRuns),
    ));
    registerProviderOnboarding(scoped, actor, local.providerOnboarding);
    registerMetaCommerce(scoped, actor, local.metaCommerce);
    registerPayments(scoped, actor, local.payments);
    registerPhoneVerification(
      scoped,
      actor,
      local.phoneVerification,
      local.phoneVerificationTests,
    );
    if (local.platform) await registerPlatform(scoped, local.platform, actor);
    if (local.channels) await registerChannels(scoped, local.channels, actor);
    if (local.billing) await registerBilling(scoped, local.billing, actor);
    if (local.commercialOnboarding)
      await registerCommercialOnboarding(
        scoped,
        local.commercialOnboarding,
        actor,
      );
    scoped.get(root + "/commercial/config", async () => ({
      configured: !!local.commercialOnboarding,
      collection_enabled: false,
    }));
    scoped.get(root + "/billing/config", async () => ({
      configured: !!local.billing,
      collection_enabled: false,
      metering_enabled: local.billing?.meteringEnabled ?? false,
      manual_settlement_enabled: !!local.billing,
      operator_costs_configured: !!local.billing?.operatorCosts,
    }));
    await registerWebsiteSettings(scoped, local.websiteChat, actor);
    scoped.get(
      root + "/studio/apps/:appId/usage",
      { schema: { params: params() } },
      (request) =>
        local.ussd
          ? local.ussd.usage(actor(request), ids(request).appId)
          : control.workspace(actor(request), ids(request).appId, () => ({
              configured: false,
            })),
    );
    if (local.ussd) {
      scoped.post(
        root + "/connect/apps/:appId/ussd-bindings",
        {
          schema: {
            params: params(),
            body: body({
              name: text(120),
              service_key: { type: "string", pattern: "^[0-9]{1,16}$" },
              version_id: identifier,
            }),
          },
        },
        (request) =>
          local.ussd!.bind(
            actor(request),
            ids(request).appId,
            read<{ name: string; service_key: string; version_id: string }>(
              request,
            ),
          ),
      );
      scoped.get(
        root + "/connect/apps/:appId/ussd-sessions/:id",
        { schema: { params: params(true) } },
        (request) =>
          local.ussd!.inspect(
            actor(request),
            ids(request).appId,
            ids(request).id,
          ),
      );
      scoped.post(
        root + "/connect/apps/:appId/ussd-simulate",
        {
          schema: {
            params: params(),
            body: body({
              SEQUENCE: text(6),
              END_OF_SESSION: text(5),
              LANGUAGE: text(3),
              SESSION_ID: text(128),
              SERVICE_KEY: text(16),
              USSD_BODY: text(512, 0),
              MOBILE_NUMBER: text(15),
            }),
          },
        },
        async (request) => {
          if (local.ussd!.options.production)
            throw new ControlRejected(403, "TRUSTED_CARRIER_REQUIRED");
          const tenant = requireRole(actor(request), true);
          const publication = await local.ussd!.options.store.resolve(
            tenant,
            read<{ SERVICE_KEY: string }>(request).SERVICE_KEY,
          );
          if (!publication || publication.application_id !== ids(request).appId)
            throw new ControlRejected(404, "NOT_FOUND");
          await control.workspace(
            actor(request),
            ids(request).appId,
            () => undefined,
            true,
          );
          return local.ussd!.process(tenant, request.body);
        },
      );
    }
    scoped.get(root + "/platform/me", async (request) => ({
      ...actor(request),
      ...(local.ussd?.options.production
        ? { native_ussd_configured: true }
        : {}),
      ...(local.nativeWhatsApp && !local.metaWorkflow
        ? { native_whatsapp_configured: true }
        : {}),
      ...(local.metaWorkflow ? { native_meta_whatsapp_configured: true } : {}),
      ...(local.scopedProduction ? {scoped_production_configured: true} : {}),
      ...(local.metaOnboarding ? {meta_onboarding_configured: true} : {}),
    }));
    scoped.get(root + "/platform/tenants", async (request) => {
      if (actor(request).role !== "operator")
        throw new ControlRejected(403, "OPERATOR_REQUIRED");
      const { offset, limit } = pagination(request);
      return page(await control.options.repository.tenants(), offset, limit);
    });
    scoped.post(
      root + "/platform/tenants",
      { schema: { body: body({ name: text(120) }) } },
      async (request, reply) => {
        if (actor(request).role !== "operator")
          throw new ControlRejected(403, "OPERATOR_REQUIRED");
        const name = read<{ name: string }>(request).name.trim(),
          id = control.options.newId();
        if (!name || control.options.identity.isCredential(name))
          throw new ControlRejected(422, "INVALID_NAME");
        await control.options.repository.createTenant(id, name);
        reply.code(201);
        return { id, name, production_allowed: false };
      },
    );
    scoped.get(root + "/studio/templates", async (request) => {
      requireRole(actor(request));
      return { items: control.options.templates };
    });
    scoped.get(root + "/studio/sandbox-usage", async (request) =>
      control.options.repository.sandboxUsage(requireRole(actor(request))),
    );
    scoped.get(root + "/studio/apps", async (request) => {
      const tenant = requireRole(actor(request)),
        { offset, limit } = pagination(request, ["environment"]);
      const environment = (request.query as { environment?: string })
        .environment;
      if (
        environment !== undefined &&
        !["sandbox", "production"].includes(environment)
      )
        throw new ControlRejected(422, "ENVIRONMENT_MISMATCH");
      return page(
        (await control.options.repository.applications(tenant)).filter(
          (app) => !environment || applicationEnvironment(app) === environment,
        ),
        offset,
        limit,
      );
    });
    scoped.post(
      root + "/studio/apps",
      {
        schema: {
          body: body(
            {
              name: text(120),
              description: text(2000, 0),
              environment: { enum: ["sandbox", "production"] },
            },
            ["name", "description"],
          ),
        },
      },
      async (request, reply) => {
        const values = read<{
          name: string;
          description: string;
          environment?: ApplicationEnvironment;
        }>(request);
        const result = await control.createApplication(
          actor(request),
          values.name,
          values.description,
          values.environment,
        );
        reply.code(201);
        return result;
      },
    );
    scoped.post(
      root + "/studio/apps/:appId/promotions",
      {
        schema: {
          params: params(),
          body: body(
            { version_id: identifier, reason: text(2000), name: text(120) },
            ["version_id", "reason"],
          ),
        },
      },
      (request) =>
        control.environments.promote(
          actor(request),
          ids(request).appId,
          read<{ version_id: string; reason: string; name?: string }>(request),
        ),
    );
    scoped.get(
      root + "/studio/apps/:appId",
      { schema: { params: params() } },
      async (request) =>
        control.workspace(
          actor(request),
          ids(request).appId,
          (workspace) => workspace.app,
        ),
    );
    scoped.patch(
      root + "/studio/apps/:appId",
      {
        schema: {
          params: params(),
          body: body({
            name: text(120),
            description: text(2000, 0),
            status: { enum: ["active", "archived"] },
          }),
        },
      },
      async (request) =>
        control.workspace(
          actor(request),
          ids(request).appId,
          (workspace) => {
            const values = read<{
              name: string;
              description: string;
              status: "active" | "archived";
            }>(request);
            if (
              !values.name.trim() ||
              control.options.identity.isCredential(values.name) ||
              control.options.identity.isCredential(values.description)
            )
              throw new ControlRejected(422, "INVALID_NAME");
            Object.assign(workspace.app, values, { name: values.name.trim() });
            workspace.audit.unshift(
              control.audit(
                actor(request),
                "application.updated",
                workspace.app.id,
              ),
            );
            return workspace.app;
          },
          false,
          true,
        ),
    );
    scoped.get(
      root + "/studio/apps/:appId/availability",
      {
        schema: {
          params: params(),
          querystring: body({ version_id: identifier }, []),
        },
      },
      (request) =>
        control.lifecycle.get(
          actor(request),
          ids(request).appId,
          (request.query as { version_id?: string }).version_id,
        ),
    );
    scoped.put(
      root + "/studio/apps/:appId/availability",
      {
        schema: {
          params: params(),
          body: body(
            {
              state: { enum: ["active", "paused", "unpublished"] },
              revision: integer,
              reason: text(2000),
              version_id: identifier,
            },
            ["state", "revision", "reason"],
          ),
        },
      },
      (request) =>
        control.lifecycle.change(
          actor(request),
          ids(request).appId,
          read<AvailabilityChange>(request),
        ),
    );
    scoped.get(
      root + "/connect/apps/:appId/sandbox-test-routing",
      { schema: { params: params() } },
      (request) =>
        control.testerRouting.settings(actor(request), ids(request).appId),
    );
    scoped.put(
      root + "/connect/apps/:appId/bindings/:id/sandbox-test-routing",
      {
        bodyLimit: 32768,
        schema: {
          params: params(true),
          body: body({
            revision: integer,
            enabled: { type: "boolean" },
            application_id: identifier,
            version_id: identifier,
            expires_at: integer,
            add_user_ids: { type: "array", maxItems: 100, items: text(128) },
            remove_tester_ids: {
              type: "array",
              maxItems: 100,
              items: { type: "string", pattern: "^usr_[a-f0-9]{64}$" },
            },
          }),
        },
      },
      (request) =>
        control.testerRouting.configure(
          actor(request),
          ids(request).appId,
          ids(request).id,
          read<SandboxTestRoutingChange>(request),
        ),
    );
    for (const kind of [
      "drafts",
      "versions",
      "audit",
      "integrations",
      "bindings",
    ] as const) {
      const module =
        kind === "integrations" || kind === "bindings" ? "connect" : "studio";
      scoped.get(
        `${root}/${module}/apps/:appId/${kind}`,
        { schema: { params: params() } },
        async (request) => {
          const { offset, limit } = pagination(request, ["cursor", "summary", "mode"]);
          const query = request.query as {cursor?: string; summary?: string; mode?: "http" | "mock"};
          if ((query.cursor !== undefined && (kind !== "bindings" || !query.cursor || query.cursor.length > 160)) ||
            (query.summary !== undefined && (kind !== "versions" || query.summary !== "true")) ||
            (query.mode !== undefined && (kind !== "integrations" || !["http", "mock"].includes(query.mode))))
            throw new ControlRejected(422, "INVALID_PAGINATION");
          return control.collection(actor(request), ids(request).appId, kind, offset, limit, {
            ...(query.cursor === undefined ? {} : {cursor: query.cursor}), summary: query.summary === "true",
            ...(query.mode === undefined ? {} : {mode: query.mode}),
          });
        },
      );
    }
    scoped.post(
      root + "/studio/apps/:appId/validate",
      { schema: { params: params(), body: documentBody() } },
      async (request) =>
        control.workspace(actor(request), ids(request).appId, () => {
          const definition = control.document(
            read<ExperienceDocument>(request),
          );
          return {
            valid: true,
            fingerprint: digest(parseJson(definition.definition)),
          };
        }),
    );
    scoped.post(
      root + "/studio/apps/:appId/drafts",
      {
        schema: {
          params: params(),
          body: body(
            {
              ...document,
              title: text(200),
              base_version: integer,
              first_draft: { type: "boolean" },
            },
            ["definition", "capabilities", "canvas", "title", "base_version"],
          ),
        },
      },
      async (request, reply) => {
        const result = await control.saveDraft(
          actor(request),
          ids(request).appId,
          read<
            ExperienceDocument & {
              title: string;
              base_version: number;
              first_draft?: boolean;
            }
          >(request),
        );
        reply.code(201);
        return result;
      },
    );
    scoped.put(
      root + "/studio/apps/:appId/drafts/:id",
      {
        schema: {
          params: params(true),
          body: documentBody({
            title: text(200),
            base_version: integer,
            revision: integer,
          }),
        },
      },
      async (request) =>
        control.saveDraft(actor(request), ids(request).appId, {
          ...read<
            ExperienceDocument & {
              title: string;
              base_version: number;
              revision: number;
            }
          >(request),
          id: ids(request).id,
        }),
    );
    scoped.post(
      root + "/studio/apps/:appId/drafts/:id/publish",
      { schema: { params: params(true), body: body({ revision: integer }) } },
      async (request) =>
        control.publish(
          actor(request),
          ids(request).appId,
          ids(request).id,
          read<{ revision: number }>(request).revision,
        ),
    );
    scoped.delete(
      root + "/studio/apps/:appId/drafts/:id",
      { schema: { params: params(true) } },
      async (request) =>
        control.workspace(
          actor(request),
          ids(request).appId,
          (workspace) => {
            const draft = workspace.drafts.find(
              (item) => item.id === ids(request).id,
            );
            if (!draft) throw new ControlRejected(404, "NOT_FOUND");
            if (draft.status !== "draft")
              throw new ControlRejected(409, "PUBLISHED_DRAFT");
            workspace.drafts = workspace.drafts.filter(
              (item) => item.id !== draft.id,
            );
            workspace.audit.unshift(
              control.audit(actor(request), "draft.deleted", draft.id),
            );
            return { deleted: true };
          },
          true,
        ),
    );
    scoped.get(
      root + "/studio/apps/:appId/versions/:id",
      { schema: { params: params(true) } },
      async (request) =>
        control.workspace(actor(request), ids(request).appId, (workspace) => {
          const version = workspace.versions.find(
            (item) => item.id === ids(request).id,
          );
          if (!version) throw new ControlRejected(404, "NOT_FOUND");
          return version;
        }),
    );
    scoped.get(
      root + "/connect/apps/:appId/integrations/resolve",
      {
        schema: {
          params: params(),
          querystring: body({
            ids: {
              type: "string",
              maxLength: 2111,
              pattern: "^[a-f0-9]{32}(,[a-f0-9]{32}){0,63}$",
            },
          }),
        },
      },
      async (request) => ({
        items: await control.integrationReferences(
          actor(request),
          ids(request).appId,
          (request.query as { ids: string }).ids.split(","),
        ),
      }),
    );
    scoped.get(
      root + "/connect/apps/:appId/mock-responses/:capabilityDigest",
      {
        schema: {
          params: body({
            appId: identifier,
            capabilityDigest: {type: "string", pattern: "^[a-f0-9]{64}$"},
          }),
        },
      },
      async (request) => control.latestMockResponse(
        actor(request), ids(request).appId,
        (request.params as {capabilityDigest: string}).capabilityDigest,
      ),
    );
    scoped.post(
      root + "/connect/apps/:appId/integrations",
      {
        schema: {
          params: params(),
          body: body(
            {
              name: text(120),
              mode: { enum: ["mock", "http"] },
              capability: text(262144),
              response: text(262144),
              configuration: text(262144),
              authorized: { const: true },
            },
            ["name", "mode", "capability", "response", "configuration"],
          ),
        },
      },
      async (request, reply) => {
        const { authorized, ...source } = read<
          Omit<
            ConnectIntegration,
            "id" | "revision" | "approved" | "execution_enabled"
          > & { authorized?: true }
        >(request);
        if (
          source.mode === "http" &&
          local.sandboxHttp?.policy().self_service
        ) {
          source.configuration = await local.sandboxHttp.prepareIntegration(
            actor(request),
            ids(request).appId,
            source.capability,
            source.configuration,
            authorized,
          );
        }
        const result = await control.integration(
          actor(request),
          ids(request).appId,
          source,
        );
        reply.code(201);
        return result;
      },
    );
    scoped.post(
      root + "/connect/apps/:appId/integrations/:id/test",
      { schema: { params: params(true), body: documentBody() } },
      async (request) => {
        await control.workspace(
          actor(request),
          ids(request).appId,
          (workspace) => {
            const integration = workspace.integrations.find(
              (item) => item.id === ids(request).id,
            );
            if (!integration) throw new ControlRejected(404, "NOT_FOUND");
            if (integration.mode === "http")
              throw new ControlRejected(503, "HTTP_ACTIVATION_DISABLED");
            const source = control.document(read<ExperienceDocument>(request)),
              capabilities = parseJson(source.capabilities);
            if (
              !Array.isArray(capabilities) ||
              !capabilities.some(
                (capability) =>
                  canonicalJson(capability) === integration.capability,
              )
            )
              throw new ControlRejected(422, "CAPABILITY_MISMATCH");
          },
          true,
        );
        return control.simulate(
          actor(request),
          ids(request).appId,
          read<ExperienceDocument>(request),
        );
      },
    );
    scoped.post(
      root + "/connect/apps/:appId/bindings",
      {
        schema: {
          params: params(),
          body: body({
            name: text(120),
            channel: { enum: ["ussd", "whatsapp", "web_chat"] },
          }),
        },
      },
      async (request) =>
        control.workspace(
          actor(request),
          ids(request).appId,
          (workspace) => {
            const values = read<{
              name: string;
              channel: "ussd" | "whatsapp" | "web_chat";
            }>(request);
            if (
              !values.name.trim() ||
              control.options.identity.isCredential(values.name)
            )
              throw new ControlRejected(422, "INVALID_NAME");
            const binding = {
              ...values,
              id: control.options.newId(),
              enabled: false as const,
            };
            workspace.bindings.unshift(binding);
            workspace.audit.unshift(
              control.audit(actor(request), "binding.configured", binding.id),
            );
            return binding;
          },
          true,
          true,
        ),
    );
    scoped.post(
      root + "/studio/apps/:appId/simulations",
      { schema: { params: params(), body: documentBody() } },
      async (request, reply) => {
        const result = await control.simulate(
          actor(request),
          ids(request).appId,
          read<ExperienceDocument>(request),
        );
        reply.code(201);
        return result;
      },
    );
    scoped.get(
      root + "/studio/apps/:appId/simulations/:id",
      { schema: { params: params(true) } },
      async (request) =>
        control.simulation(
          actor(request),
          ids(request).appId,
          ids(request).id,
          "get",
        ),
    );
    scoped.post(
      root + "/studio/apps/:appId/simulations/:id/input",
      {
        schema: {
          params: params(true),
          body: body({
            event: text(262144),
            revision: integer,
            turn_id: identifier,
          }),
        },
      },
      async (request) =>
        control.simulation(
          actor(request),
          ids(request).appId,
          ids(request).id,
          "input",
          read(request),
        ),
    );
    scoped.post(
      root + "/studio/apps/:appId/simulations/:id/confirm",
      {
        schema: {
          params: params(true),
          body: body({
            input_digest: { type: "string", pattern: "^[a-f0-9]{64}$" },
          }),
        },
      },
      async (request) =>
        control.simulation(
          actor(request),
          ids(request).appId,
          ids(request).id,
          "confirm",
          read(request),
        ),
    );
    scoped.post(
      root + "/studio/apps/:appId/simulations/:id/execute",
      { schema: { params: params(true), body: body({}) } },
      async (request) =>
        control.simulation(
          actor(request),
          ids(request).appId,
          ids(request).id,
          "execute",
        ),
    );
  });
}
