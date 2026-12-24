import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import {
  canonicalJson,
  parseExperience,
  parseJson,
  type ControlIdentity,
} from "@servinexa/contracts";
import { TransitionEngine } from "@servinexa/runtime";
import {
  ControlPlane,
  ControlRejected,
  type StudioRuntime,
} from "../../apps/api/src/application/control-plane.js";
import {
  CanonicalChannels,
  type ChannelPublication,
  type ChannelReceipt,
  type ChannelSession,
  type ChannelStore,
} from "../../apps/api/src/application/channels.js";
import {
  ProductionService,
  type ProductionRecord,
  type ProductionRepository,
} from "../../apps/api/src/application/production.js";
import {
  WebsiteChat,
  type WebsiteChatStore,
  type WebsiteSession,
} from "../../apps/api/src/application/website-chat.js";

it("commercial suspension denies new authenticated/public conversations but preserves admitted retries, inputs and proof/security checks", async () => {
  const now = 150;
  const actor: ControlIdentity = {
    actor_id: "synthetic-customer",
    tenant_id: "workspace",
    role: "admin",
    development: false,
    production_allowed: true,
  };
  const publication: ChannelPublication = {
    tenant_id: "workspace",
    application_id: "synthetic-app",
    binding: {
      id: "synthetic-binding",
      name: "Synthetic web chat",
      channel: "web_chat",
      enabled: true,
      execution_mode: "production",
      version_id: "synthetic-version",
      website_chat: {
        enabled: true,
        revision: 1,
        title: "Synthetic",
        origins: ["https://synthetic.example.test"],
        privacy_url: "https://synthetic.example.test/privacy",
      },
    },
    version: {
      id: "synthetic-version",
      draft_id: "synthetic-draft",
      version: 1,
      fingerprint: "synthetic",
      published_by: actor.actor_id,
      published_at: 100,
      capabilities: "[]",
      canvas: { positions: {}, names: {} },
      definition: JSON.stringify({
        schema_version: "1.0",
        id: "synthetic",
        name: "Synthetic",
        entry: "menu",
        default_locale: "en",
        messages: { menu: "Synthetic menu", done: "Synthetic end" },
        nodes: {
          menu: {
            type: "menu",
            message: "menu",
            choices: [{ id: "next", label: "Continue", target: "done" }],
          },
          done: { type: "end", message: "done" },
        },
      }),
    },
  };
  const record: ProductionRecord = {
    workspace_approval: {
      revision: 1,
      state: "approved",
      reference: "synthetic-external",
      approved_by: "operator",
      approved_at: now - 1,
      expires_at: 300,
      changed_by: "operator",
      changed_at: now - 1,
      reason: "Synthetic decision",
    },
    onboarding: {
      status: "approved",
      review_due_at: 300,
      revision: 1,
      profile: {
        name: "Synthetic",
        country: "CD",
        registration_number: "synthetic",
        business_address: "Synthetic",
        representative_name: "Synthetic",
        representative_email: "synthetic@example.test",
        service_description: "Synthetic",
      },
      documents: [
        {
          category: "registration",
          expires_at: 300,
          retention_until: 300,
          stored: true,
        },
      ],
    } as ProductionRecord["onboarding"],
    bound_admin: true,
    publications: [publication],
  };
  const repository: ProductionRepository = {
    transaction: async (_tenant, work) =>
      work(record, async (activation) => {
        record.activation = activation;
      }),
  };
  let suspended = false,
    revoked = false;
  const revalidate = async () => {
    if (revoked) throw new ControlRejected(403, "FORBIDDEN");
  };
  const production = new ProductionService(
    repository,
    () => now,
    { default: ["registration"] },
    revalidate,
    async () => {
      if (suspended) throw new ControlRejected(403, "BILLING_SUSPENDED");
    },
  );
  await production.change(
    {
      ...actor,
      actor_id: "synthetic-operator",
      role: "operator",
      tenant_id: null,
    },
    "workspace",
    {
      revision: 0,
      state: "active",
      reason: "Synthetic approval",
      evidence_ref: "synthetic",
      expires_at: 250,
      grants: [
        {
          binding_id: publication.binding.id,
          version_id: publication.version.id,
        },
      ],
    },
  );
  const identify = (purpose: string, value: unknown) =>
    createHash("sha256")
      .update(purpose + canonicalJson(value))
      .digest("hex");
  const runtimeStates = new Map<string, { state: string; revision: number }>();
  const runtime: StudioRuntime = {
    run: async (_actor, simulation, operation, payload) => {
      const engine = new TransitionEngine(
        parseExperience(parseJson(simulation.definition)),
      );
      const current = runtimeStates.get(simulation.id);
      const outcome =
        operation === "input"
          ? engine.advance(
              parseJson(current!.state),
              parseJson(payload!.event!),
            )
          : current
            ? engine.resume(parseJson(current.state))
            : engine.initialize({ execution_id: simulation.id });
      if (outcome.status === "error" || outcome.status === "pending")
        throw new Error("Unexpected synthetic outcome");
      const revision =
        (current?.revision ?? 0) + (operation === "input" ? 1 : 0);
      runtimeStates.set(simulation.id, {
        state: canonicalJson(outcome.state),
        revision,
      });
      return {
        id: simulation.id,
        mode: "production",
        view: canonicalJson({
          conversation_id: simulation.id,
          revision,
          outcome,
          invocation_status: null,
        }),
      };
    },
  };
  const application = {
    id: publication.application_id,
    tenant_id: "workspace",
    name: "Synthetic",
    description: "",
    status: "active" as const,
    environment: "production" as const,
    version: 1,
    created_at: 100,
  };
  const control = new ControlPlane({
    repository: {
      collection: async () => { throw new Error("Unexpected collection access"); },
      application: async (tenant, id) =>
        tenant === "workspace" && id === application.id
          ? application
          : undefined,
      applications: async () => [application],
      sandboxUsage: async () => null,
      integrationReferences: async () => [],
      createApplication: async () => {},
      workspace: async () => {
        throw new Error("Unexpected workspace mutation");
      },
      tenants: async () => [],
      createTenant: async () => {},
    },
    identity: {
      development: false,
      verify: async () => actor,
      isCredential: () => false,
    },
    runtime,
    integrations: { validate: () => {} },
    templates: [],
    clock: () => now,
    newId: () => "synthetic-id",
    validationKey: new Uint8Array(32),
  });
  const sessions = new Map<string, ChannelSession>(),
    receipts = new Map<string, ChannelReceipt>();
  const store: ChannelStore = {
    publication: async (id) =>
      id === publication.binding.id ? publication : undefined,
    accountBinding: async () => undefined,
    outboundSession: async () => undefined,
    session: async (id, work) =>
      work(
        sessions.get(id),
        async (session, receipt) => {
          sessions.set(id, structuredClone(session));
          for (const item of receipt
            ? Array.isArray(receipt)
              ? receipt
              : [receipt]
            : [])
            receipts.set(item.scope + item.message_id, item);
        },
        async (receipt) => {
          const previous = receipts.get(receipt.scope + receipt.message_id);
          if (previous && previous.digest !== receipt.digest)
            throw new ControlRejected(409, "CHANNEL_REPLAY_CONFLICT");
          return previous ?? receipt;
        },
      ),
  };
  const channels = new CanonicalChannels({
    control,
    store,
    clock: () => now,
    identify,
    isCredential: () => false,
    accounts: new Map(),
    provider: {
      localOnly: true,
      send: async () => {
        throw new Error("No provider calls");
      },
    },
    production: { service: production, runtime },
  });
  const rows = new Map<string, WebsiteSession>();
  const websiteStore: WebsiteChatStore = {
    identify,
    token: (row) => "synthetic-public-" + row.id,
    validToken: (row, token) => token === "synthetic-public-" + row.id,
    encrypt: (_row, value) => new TextEncoder().encode(JSON.stringify(value)),
    decrypt: <T>(row: WebsiteSession) =>
      JSON.parse(new TextDecoder().decode(row.payload)) as T,
    session: async (id, _now, work) =>
      work(rows.get(id), async (row) => {
        rows.set(id, structuredClone(row));
      }),
    purge: async () => {},
  };
  const website = new WebsiteChat(
    control,
    store,
    websiteStore,
    production,
    () => now,
    revalidate,
  );
  const binding = publication.binding.id,
    origin = "https://synthetic.example.test";
  const authenticated = await channels.startChat(
    actor,
    binding,
    "admitted",
    "en",
  );
  const anonymous = await website.start(binding, origin, "admitted", "en");
  suspended = true;
  await expect(channels.startChat(actor, binding, "new", "en")).rejects.toThrow(
    "BILLING_SUSPENDED",
  );
  expect(await channels.startChat(actor, binding, "admitted", "en")).toEqual(
    authenticated,
  );
  expect((await channels.chat(actor, authenticated.id)).id).toBe(
    authenticated.id,
  );
  expect(
    (
      await channels.chat(actor, authenticated.id, "next", 1, {
        type: "selection",
        choice_id: "next",
      })
    ).interaction.type,
  ).toBe("end");
  await expect(
    channels.chat({ ...actor, actor_id: "outsider" }, authenticated.id),
  ).rejects.toThrow("NOT_FOUND");
  await expect(website.start(binding, origin, "new", "en")).rejects.toThrow(
    "BILLING_SUSPENDED",
  );
  expect(await website.start(binding, origin, "admitted", "en")).toEqual(
    anonymous,
  );
  await expect(
    website.send(binding, origin, anonymous.view.id, "wrong-token", "next", 1, {
      type: "selection",
      choice_id: "next",
    }),
  ).rejects.toThrow("PUBLIC_CHAT_AUTH_REQUIRED");
  const sent = await website.send(
    binding,
    origin,
    anonymous.view.id,
    anonymous.token,
    "next",
    1,
    { type: "selection", choice_id: "next" },
  );
  expect(sent.interaction.type).toBe("end");
  expect(
    await website.send(
      binding,
      origin,
      anonymous.view.id,
      anonymous.token,
      "next",
      1,
      { type: "selection", choice_id: "next" },
    ),
  ).toEqual(sent);
  revoked = true;
  await expect(channels.chat(actor, authenticated.id)).rejects.toThrow(
    "FORBIDDEN",
  );
  revoked = false;
  record.workspace_approval!.state = "revoked";
  await expect(channels.chat(actor, authenticated.id)).rejects.toThrow(
    "PRODUCTION_NOT_ALLOWED",
  );
  await expect(
    website.start(binding, origin, "admitted", "en"),
  ).rejects.toThrow("PRODUCTION_NOT_ALLOWED");
});
