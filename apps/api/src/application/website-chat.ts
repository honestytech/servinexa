import {
  canonicalJson,
  digest,
  parseExperience,
  parseJson,
  type ChannelBinding,
  type ChannelConversation,
  type ChannelInput,
  type ControlIdentity,
} from "@servinexa/contracts";
import {
  TransitionEngine,
  type Interaction,
  type TransitionOutcome,
} from "@servinexa/runtime";
import { ControlPlane, ControlRejected, requireRole } from "./control-plane.js";
import { productionPublication, type ProductionService } from "./production.js";
import type { ChannelPublication, ChannelStore } from "./channels.js";

export interface WebsiteSession {
  id: string;
  binding_id: string;
  origin: string;
  fingerprint: string;
  locale: "en" | "fr";
  created_at: number;
  expires_at: number;
  payload: Uint8Array;
}
export interface WebsiteChatStore {
  identify(purpose: string, value: unknown): string;
  token(row: Omit<WebsiteSession, "payload">): string;
  validToken(row: WebsiteSession, token: string): boolean;
  encrypt(row: Omit<WebsiteSession, "payload">, value: unknown): Uint8Array;
  decrypt<T>(row: WebsiteSession): T;
  session<T>(
    id: string,
    now: number,
    work: (
      row: WebsiteSession | undefined,
      save: (row: WebsiteSession) => Promise<void>,
    ) => Promise<T>,
  ): Promise<T>;
  purge(now: number): Promise<void>;
}

type Settings = NonNullable<ChannelBinding["website_chat"]>;
interface Payload {
  state: string;
  view: ChannelConversation;
  receipts: Record<string, { digest: string; view: ChannelConversation }>;
}
const fail = (status: number, code: string): never => {
  throw new ControlRejected(status, code);
};
export function websiteOrigin(value: string) {
  try {
    const url = new URL(value);
    if (
      url.protocol === "https:" &&
      url.origin === value &&
      value.length <= 300 &&
      !url.username &&
      !url.password &&
      url.hostname.includes(".") &&
      !/^[0-9.]+$/.test(url.hostname) &&
      !/\.(?:localhost|local)$/.test(url.hostname)
    )
      return value;
  } catch {
    /* Invalid origins fail closed. */
  }
  return fail(422, "INVALID_WEBSITE_ORIGIN");
}
export class WebsiteChat {
  private inFlight = 0;
  private allowance = 40;
  private lastRefill: number;
  constructor(
    private readonly control: ControlPlane,
    private readonly channels: ChannelStore,
    readonly store: WebsiteChatStore,
    private readonly production: ProductionService,
    private readonly clock: () => number,
    private readonly validateActor: (actor: ControlIdentity) => Promise<void>,
  ) {
    if (control.options.identity.development)
      throw new Error("Explicit production website chat required");
    this.lastRefill = clock();
  }
  private settings(
    source: Omit<Settings, "revision">,
  ): Omit<Settings, "revision"> {
    if (
      typeof source.enabled !== "boolean" ||
      typeof source.title !== "string" ||
      !source.title.trim() ||
      source.title.length > 60 ||
      !source.title.isWellFormed() ||
      !Array.isArray(source.origins) ||
      !source.origins.length ||
      source.origins.length > 8 ||
      new Set(source.origins).size !== source.origins.length
    )
      return fail(422, "INVALID_WEBSITE_SETTINGS");
    source.origins.forEach(websiteOrigin);
    try {
      const url = new URL(source.privacy_url);
      if (
        source.privacy_url.length > 2048 ||
        url.username ||
        url.password ||
        !source.origins.includes(url.origin)
      )
        return fail(422, "INVALID_WEBSITE_SETTINGS");
    } catch {
      return fail(422, "INVALID_WEBSITE_SETTINGS");
    }
    return {
      enabled: source.enabled,
      title: source.title.trim(),
      origins: [...source.origins],
      privacy_url: source.privacy_url,
    };
  }
  async list(actor: ControlIdentity, app: string) {
    return this.control.workspace(actor, app, (workspace) => ({
      configured: true,
      bindings: workspace.bindings.filter((binding) => binding.website_chat),
    }));
  }
  async configure(
    actor: ControlIdentity,
    app: string,
    source: {
      binding_id?: string;
      revision: number;
      version_id: string;
      settings: Omit<Settings, "revision">;
    },
  ) {
    requireRole(actor, true, true);
    if (!Number.isSafeInteger(source.revision) || source.revision < 0)
      fail(422, "INVALID_WEBSITE_SETTINGS");
    const settings = this.settings(source.settings);
    return this.control.workspace(
      actor,
      app,
      async (workspace) => {
        await this.validateActor(actor);
        if ((workspace.app.environment ?? "production") !== "production")
          fail(409, "ENVIRONMENT_MISMATCH");
        const existing = source.binding_id
          ? workspace.bindings.find(
              (binding) =>
                binding.id === source.binding_id && binding.website_chat,
            )
          : undefined;
        if (source.binding_id && !existing) return fail(404, "NOT_FOUND");
        if ((existing?.website_chat?.revision ?? 0) !== source.revision)
          fail(409, "WEBSITE_SETTINGS_CONFLICT");
        const version = workspace.versions.find(
          (item) => item.id === source.version_id,
        );
        if (!version) return fail(404, "NOT_FOUND");
        const binding: ChannelBinding = {
          id: existing?.id ?? this.control.options.newId(),
          channel: "web_chat",
          execution_mode: "production",
          enabled: true,
          name: "Anonymous website chat: " + settings.title,
          version_id: version.id,
          website_chat: { ...settings, revision: source.revision + 1 },
        };
        productionPublication({
          tenant_id: workspace.app.tenant_id,
          application_id: app,
          binding,
          version,
        });
        if (existing) Object.assign(existing, binding);
        else workspace.bindings.unshift(binding);
        workspace.audit.unshift(
          this.control.audit(actor, "website_chat.configured", binding.id),
        );
        return binding;
      },
      true,
      true,
    );
  }
  async publication(binding: string, origin: string) {
    websiteOrigin(origin);
    const publication = await this.channels.publication(binding),
      settings = publication?.binding.website_chat;
    if (!publication || !settings || !settings.origins.includes(origin))
      return fail(403, "WEBSITE_ORIGIN_DENIED");
    return publication;
  }
  private verify(row: WebsiteSession, token: string) {
    if (!this.store.validToken(row, token))
      fail(401, "PUBLIC_CHAT_AUTH_REQUIRED");
  }
  private active(publication: ChannelPublication) {
    if (!publication.binding.website_chat?.enabled)
      fail(403, "WEBSITE_CHAT_PAUSED");
    productionPublication(publication);
  }
  private async limited<T>(work: () => Promise<T>) {
    const now = this.clock();
    this.allowance = Math.min(
      40,
      this.allowance + Math.max(0, now - this.lastRefill) * 20,
    );
    this.lastRefill = now;
    if (this.inFlight >= 2 || this.allowance < 1)
      return fail(429, "WEBSITE_CHAT_BUSY");
    this.allowance--;
    this.inFlight++;
    try {
      return await work();
    } finally {
      this.inFlight--;
    }
  }
  private project(
    outcome: Exclude<TransitionOutcome, { status: "error" }>,
    publication: ChannelPublication,
    id: string,
    sequence: number,
    locale: "en" | "fr",
    expires: number,
    invalid = false,
  ): ChannelConversation {
    const value = outcome.interaction,
      translated = publication.binding.translations?.[locale]?.[value.node_id];
    return {
      id,
      binding_id: publication.binding.id,
      version_id: publication.version.id,
      fingerprint: publication.version.fingerprint,
      sequence,
      expires_at: expires,
      mode: "production",
      ...(outcome.state.context ? { context: outcome.state.context } : {}),
      invalid,
      interaction: {
        type: value.type,
        message: translated?.message ?? value.message,
        locale,
        ...(value.type === "menu"
          ? {
              choices: value.choices.map((choice) => ({
                ...choice,
                label: translated?.choices?.[choice.id] ?? choice.label,
              })),
            }
          : {}),
        ...(value.type === "collect"
          ? { input_type: value.input_schema.type }
          : {}),
        ...(value.type === "end" && value.data
          ? {
              data: Object.fromEntries(
                Object.entries(value.data).map(([name, data]) => [
                  name,
                  typeof data === "string" ? data : canonicalJson(data, false),
                ]),
              ),
            }
          : {}),
      },
    };
  }
  async start(
    binding: string,
    origin: string,
    nonce: string,
    locale: "en" | "fr",
  ) {
    return this.limited(async () => {
      const publication = await this.publication(binding, origin);
      this.active(publication);
      const id = this.store
          .identify("session", [binding, origin, nonce])
          .slice(0, 32),
        fingerprint = digest(publication);
      return this.store.session(id, this.clock(), async (current, save) => {
        await this.control.lifecycle.assertServing(
          publication.tenant_id,
          publication.application_id,
          publication.version.id,
          !!current,
          "production",
        );
        return this.production.executeApprovedPublication(
          publication,
          async () => {
            if (current) {
              if (current.expires_at <= this.clock())
                return fail(410, "CONVERSATION_EXPIRED");
              if (
                current.fingerprint !== fingerprint ||
                current.locale !== locale
              )
                return fail(409, "WEBSITE_SETTINGS_CONFLICT");
              return {
                token: this.store.token(current),
                view: this.store.decrypt<Payload>(current).view,
                title: publication.binding.website_chat!.title,
                privacy_url: publication.binding.website_chat!.privacy_url,
              };
            }
            const engine = new TransitionEngine(
              parseExperience(parseJson(publication.version.definition)),
            );
            const outcome = engine.initialize({
              execution_id: id,
              context: {
                channel: "web_chat",
                user_id:
                  "anon_" +
                  this.store.identify("visitor", [binding, origin, nonce]),
                conversation_id: id,
              },
            });
            if (outcome.status === "error" || outcome.status === "pending")
              return fail(409, "PRODUCTION_EXECUTION_DENIED");
            const now = this.clock();
            const row = {
              id,
              binding_id: binding,
              origin,
              fingerprint,
              locale,
              created_at: now,
              expires_at: now + 1800,
            };
            const view = this.project(
              outcome,
              publication,
              id,
              0,
              locale,
              row.expires_at,
            );
            await save({
              ...row,
              payload: this.store.encrypt(row, {
                state: canonicalJson(outcome.state),
                view,
                receipts: {},
              }),
            });
            return {
              token: this.store.token(row),
              view,
              title: publication.binding.website_chat!.title,
              privacy_url: publication.binding.website_chat!.privacy_url,
            };
          },
          undefined,
          current ? "admitted_conversation" : "new_conversation",
        );
      });
    });
  }
  private event(input: ChannelInput, interaction: Interaction) {
    if (input.type === "text") {
      if (
        !input.text.isWellFormed() ||
        [...input.text].length > 2048 ||
        this.control.options.identity.isCredential(input.text) ||
        /(?:^Bearer\s|^svx_public_|-----BEGIN .*PRIVATE KEY-----)/i.test(
          input.text,
        )
      )
        fail(422, "INVALID_CHANNEL_INPUT");
      let value: unknown = input.text;
      if (
        interaction.type === "collect" &&
        interaction.input_schema.type !== "string"
      )
        try {
          value = parseJson(input.text);
        } catch {
          /* The engine validates the original value. */
        }
      return { type: "value", value };
    }
    if (input.type === "selection")
      return { type: "selection", choice_id: input.choice_id };
    return fail(422, "INVALID_CHANNEL_INPUT");
  }
  async send(
    binding: string,
    origin: string,
    id: string,
    token: string,
    message: string,
    sequence: number,
    input: ChannelInput,
  ) {
    return this.limited(async () => {
      const publication = await this.publication(binding, origin);
      this.active(publication);
      return this.store.session(id, this.clock(), async (row, save) => {
        if (!row || row.binding_id !== binding || row.origin !== origin)
          return fail(401, "PUBLIC_CHAT_AUTH_REQUIRED");
        this.verify(row, token);
        if (row.expires_at <= this.clock())
          return fail(410, "CONVERSATION_EXPIRED");
        if (row.fingerprint !== digest(publication))
          return fail(409, "WEBSITE_SETTINGS_CONFLICT");
        await this.control.lifecycle.assertServing(
          publication.tenant_id,
          publication.application_id,
          publication.version.id,
          true,
          "production",
        );
        return this.production.executeApprovedPublication(
          publication,
          async () => {
            const payload = this.store.decrypt<Payload>(row),
              requestDigest = this.store.identify("input", { sequence, input });
            if (Object.hasOwn(payload.receipts, message)) {
              const receipt = payload.receipts[message]!;
              if (receipt.digest !== requestDigest)
                return fail(409, "CHANNEL_REPLAY_CONFLICT");
              return receipt.view;
            }
            if (sequence !== payload.view.sequence + 1)
              return fail(409, "CHANNEL_SEQUENCE_CONFLICT");
            if (sequence > 64) return fail(409, "CHANNEL_TURN_LIMIT");
            const engine = new TransitionEngine(
              parseExperience(parseJson(publication.version.definition)),
            );
            const current = engine.resume(parseJson(payload.state));
            if (current.status === "error" || current.status === "pending")
              return fail(409, "PRODUCTION_EXECUTION_DENIED");
            if (current.status === "completed")
              return fail(409, "CONVERSATION_COMPLETED");
            const next = engine.advance(
              parseJson(payload.state),
              this.event(input, current.interaction),
            );
            const invalid =
              next.status === "error" &&
              [
                "invalid_choice",
                "invalid_value",
                "invalid_input",
                "input_not_expected",
              ].includes(next.error.code);
            if (
              next.status === "pending" ||
              (next.status === "error" && !invalid)
            )
              return fail(409, "PRODUCTION_EXECUTION_DENIED");
            const outcome = next.status === "error" ? current : next;
            payload.state = canonicalJson(outcome.state);
            payload.view = this.project(
              outcome,
              publication,
              id,
              sequence,
              row.locale,
              row.expires_at,
              invalid,
            );
            payload.receipts[message] = {
              digest: requestDigest,
              view: payload.view,
            };
            await save({ ...row, payload: this.store.encrypt(row, payload) });
            return payload.view;
          },
          undefined,
          "admitted_conversation",
        );
      });
    });
  }
}
