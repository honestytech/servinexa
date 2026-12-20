import {
  canonicalJson,
  isNavigationChoice,
  codePointLength,
  parseJson,
  type ChannelBinding,
  type ControlIdentity,
  type StudioSimulation,
  type StudioVersion,
  type Scalar,
} from "@servinexa/contracts";
import type { Interaction } from "@servinexa/runtime";
import {
  ControlPlane,
  ControlRejected,
  requireRole,
  type StudioRuntime,
} from "./control-plane.js";
import {
  exactMockResponses,
  executeChannelTurn,
  openChannelView,
  persistedChannelTurn,
  restoredChannelTurn,
  privateChannelRuntime,
  type VerifiedChannelIdentity,
  type PreparedChannelTurn,
} from "./channel-execution.js";

export class UssdFault extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly status = 200,
  ) {
    super(message);
  }
}
export const ussdFields = [
  "SEQUENCE",
  "END_OF_SESSION",
  "LANGUAGE",
  "SESSION_ID",
  "SERVICE_KEY",
  "USSD_BODY",
  "MOBILE_NUMBER",
] as const;
export type UssdRequest = Record<(typeof ussdFields)[number], string>;
export type UssdResponse = {
  USSD_BODY: string;
  END_OF_SESSION: "TRUE" | "FALSE";
};
export function validateUssd(source: unknown): UssdRequest {
  if (
    !source ||
    typeof source !== "object" ||
    Array.isArray(source) ||
    Object.keys(source).length !== 7 ||
    ussdFields.some((key) => !Object.hasOwn(source, key))
  )
    throw new UssdFault(400, "Exactly the seven USSD fields are required");
  const value = source as UssdRequest;
  if (Object.values(value).some((item) => typeof item !== "string"))
    throw new UssdFault(400, "All USSD fields must be XML-RPC strings");
  if (!/^[0-9]{1,6}$/.test(value.SEQUENCE))
    throw new UssdFault(400, "SEQUENCE must be a non-negative integer string");
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(value.SESSION_ID))
    throw new UssdFault(400, "Invalid SESSION_ID");
  if (!/^[0-9]{8,15}$/.test(value.MOBILE_NUMBER))
    throw new UssdFault(400, "MOBILE_NUMBER must contain 8 to 15 digits");
  if (!["TRUE", "FALSE"].includes(value.END_OF_SESSION))
    throw new UssdFault(400, "END_OF_SESSION must be TRUE or FALSE");
  if (!/^[0-9]{1,16}$/.test(value.SERVICE_KEY) || value.LANGUAGE !== "ENG")
    throw new UssdFault(
      400,
      "SERVICE_KEY must be a digit string; supported LANGUAGE is ENG",
    );
  if (!value.USSD_BODY.isWellFormed() || codePointLength(value.USSD_BODY) > 256)
    throw new UssdFault(400, "USSD_BODY exceeds 256 characters");
  return value;
}
export interface UssdPublication {
  tenant_id: string;
  application_id: string;
  binding: ChannelBinding;
  version: StudioVersion;
  channel_revision?: number;
}
export interface UssdSession {
  sandbox?: { application_id: string; version_id: string; revision: number };
  channel_revision?: number;
  id: string;
  tenant_id: string;
  application_id: string;
  binding_id: string;
  mobile_digest: string;
  version_id: string;
  started_at: number;
  last_sequence: number;
  ended: boolean;
  simulation: StudioSimulation;
  prepared?: PreparedChannelTurn & {
    sequence: number;
    digest: string;
    revision: number;
    event?: string;
    confirm_digest?: string;
  };
  receipts: Record<string, { digest: string; response: UssdResponse }>;
}
export interface UssdSessionStore {
  resolve(
    tenant: string,
    serviceKey: string,
  ): Promise<UssdPublication | undefined>;
  session<T>(
    id: string,
    work: (
      current: UssdSession | undefined,
      save: (session: UssdSession, sequence?: number) => Promise<void>,
    ) => Promise<T>,
  ): Promise<T>;
  usage(
    tenant: string,
    appId: string,
  ): Promise<{
    requests: string;
    sessions: string;
    response_characters: string;
    billing_enabled: boolean;
  }>;
}
export interface UssdOptions {
  control: ControlPlane;
  store: UssdSessionStore;
  runtime: StudioRuntime;
  clock: () => number;
  identify: (purpose: string, value: string) => string;
  isCredential: (value: string) => boolean;
  ttlSeconds: number;
  maxTurns: number;
  production?: {
    protectedInspection?: boolean;
    sessionIdentity?: (publication: UssdPublication, session: string) => string;
    authorize: <T>(
      publication: UssdPublication,
      work: () => Promise<T>,
      admitted: boolean,
    ) => Promise<T>;
    runtime: (binding: string, identity?: VerifiedChannelIdentity) => StudioRuntime;
  };
}
export function renderUssd(
  interaction: Interaction,
  invalid = false,
  confirmationInputs?: Record<string, Scalar>,
): UssdResponse {
  let body = interaction.message;
  if (interaction.type === "menu")
    body +=
      (interaction.choices.every((choice) => /^[0-9]+$/.test(choice.id))
        ? "\n\n"
        : "\n") +
      interaction.choices
        .map((choice, index) =>
          isNavigationChoice(choice) ||
          interaction.choices.every((item) => /^[0-9]+$/.test(item.id))
            ? `${choice.id}. ${choice.label}`
            : `${index + 1}. ${choice.label}${choice.enabled ? "" : " (unavailable)"}`,
        )
        .join("\n");
  if (interaction.type === "confirmation") {
    const french = interaction.locale.toLowerCase().startsWith("fr");
    body +=
      "\n" +
      Object.entries(confirmationInputs ?? {})
        .map(
          ([name, value]) =>
            `${name}: ${typeof value === "string" ? value : canonicalJson(value, false)}`,
        )
        .join("\n");
    body += french ? "\n1. Confirmer\n2. Annuler" : "\n1. Confirm\n2. Cancel";
  }
  if (interaction.type === "pending")
    body +=
      "\nProcessing. An unknown outcome will not be retried automatically.";
  if (interaction.type === "end" && interaction.data)
    body +=
      "\n" +
      Object.entries(interaction.data)
        .map(
          ([name, value]) =>
            `${name}: ${typeof value === "string" ? value : canonicalJson(value, false)}`,
        )
        .join("\n");
  if (invalid) body = "Invalid input. Please try again.\n" + body;
  if (codePointLength(body) > 4096)
    throw new UssdFault(502, "Rendered menu exceeds the response limit");
  return {
    USSD_BODY: body,
    END_OF_SESSION: interaction.type === "end" ? "TRUE" : "FALSE",
  };
}
export class CanonicalUssd {
  constructor(readonly options: UssdOptions) {
    if (
      !Number.isInteger(options.ttlSeconds) ||
      options.ttlSeconds < 1 ||
      options.ttlSeconds > 3600 ||
      !Number.isInteger(options.maxTurns) ||
      options.maxTurns < 1 ||
      options.maxTurns > 256
    )
      throw new Error("Bounded channel limits required");
  }
  async bind(
    actor: ControlIdentity,
    appId: string,
    source: { service_key: string; version_id: string; name: string },
  ) {
    if (
      (!actor.development && !this.options.production) ||
      !/^[0-9]{1,16}$/.test(source.service_key) ||
      !source.name.trim() ||
      source.name.length > 120 ||
      this.options.control.options.identity.isCredential(source.name)
    )
      throw new ControlRejected(422, "INVALID_BINDING");
    return this.options.control.workspace(
      actor,
      appId,
      (workspace) => {
        const version = workspace.versions.find(
          (item) => item.id === source.version_id,
        );
        if (!version) throw new ControlRejected(404, "NOT_FOUND");
        const responses = actor.development
          ? exactMockResponses(workspace, version.capabilities)
          : {};
        const binding: ChannelBinding = {
          id: this.options.control.options.newId(),
          name: source.name.trim(),
          channel: "ussd",
          enabled: !actor.development,
          ...(actor.development ? { local_active: true as const } : {}),
          ...(!actor.development
            ? { execution_mode: "production" as const }
            : {}),
          version_id: version.id,
          service_key: source.service_key,
          responses,
        };
        workspace.bindings.unshift(binding);
        workspace.audit.unshift(
          this.options.control.audit(
            actor,
            actor.development
              ? "ussd.bound.local"
              : "ussd.bound.production_candidate",
            binding.id,
          ),
        );
        return binding;
      },
      true,
      true,
    );
  }
  async usage(actor: ControlIdentity, appId: string) {
    const tenant = requireRole(actor);
    await this.options.control.workspace(actor, appId, () => undefined);
    return this.options.store.usage(tenant, appId);
  }
  async inspect(actor: ControlIdentity, appId: string, sessionId: string) {
    const tenant = requireRole(actor);
    await this.options.control.workspace(actor, appId, () => undefined);
    return this.options.store.session(sessionId, async (session) => {
      if (
        !session ||
        session.tenant_id !== tenant ||
        session.application_id !== appId
      )
        throw new ControlRejected(404, "NOT_FOUND");
      await this.options.control.lifecycle.assertServing(
        tenant,
        appId,
        session.version_id,
        true,
      );
      const metadata = {
        version_id: session.sandbox?.version_id ?? session.version_id,
        last_sequence: session.last_sequence,
        ended: session.ended,
      };
      if (this.options.production?.protectedInspection)
        return {...metadata, inspection: "protected_session" as const, view: undefined};
      const runtime =
        this.options.production?.runtime(session.binding_id) ??
        this.options.runtime;
      if (privateChannelRuntime(runtime))
        return {
          ...metadata,
          inspection: "protected_session" as const,
          view: undefined,
        };
      return {
        ...metadata,
        ...(await runtime.run(this.#actor(session), session.simulation, "get")),
      };
    });
  }
  #actor(session: UssdSession): ControlIdentity {
    return {
      actor_id: session.simulation.actor_id,
      tenant_id: session.tenant_id,
      role: "editor",
      development: !this.options.production,
      production_allowed: !!this.options.production && !session.sandbox,
      ...(this.options.production
        ? { session_expires_at: session.started_at + this.options.ttlSeconds }
        : {}),
    };
  }
  async process(routing: string, source: unknown) {
    const fields = validateUssd(source);
    if (
      this.options.isCredential(fields.USSD_BODY) ||
      /(?:^Bearer\s|-----BEGIN .*PRIVATE KEY-----|^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$)/i.test(
        fields.USSD_BODY,
      )
    )
      throw new UssdFault(400, "Credentials cannot be submitted as USSD input");
    const publication = await this.options.store.resolve(
      routing,
      fields.SERVICE_KEY,
    );
    if (!publication) throw new UssdFault(404, "Unknown USSD short code");
    const tenant = publication.tenant_id;
    const id = this.options.identify(
      "session",
      this.options.production?.sessionIdentity?.(publication, fields.SESSION_ID) ??
        publication.binding.id + ":" + fields.SESSION_ID,
    );
    const digest = this.options.identify("request", canonicalJson(fields)),
      sequence = Number(fields.SEQUENCE);
    return this.options.store.session(id, async (existing, save) => {
      const process = async () => {
        try {
          await this.options.control.lifecycle.assertServing(
            tenant,
            publication.application_id,
            existing?.version_id ?? publication.version.id,
            !!existing,
          );
        } catch (error) {
          if (
            error instanceof ControlRejected &&
            ["APP_PAUSED", "APP_UNPUBLISHED"].includes(error.code)
          )
            throw new UssdFault(
              409,
              error.code === "APP_PAUSED"
                ? "This app or version is paused; new sessions are unavailable"
                : "This app or version is unpublished; sessions are unavailable",
            );
          throw error;
        }
        let session = existing;
        const mobile = this.options.identify("mobile", fields.MOBILE_NUMBER);
        if (!session) {
          if (sequence !== 0 || fields.USSD_BODY !== "")
            throw new UssdFault(
              409,
              "Start a new session with SEQUENCE=0 and empty USSD_BODY",
            );
          const selected = !this.options.production
            ? await this.options.control.testerRouting.select(
                tenant,
                publication.application_id,
                publication.binding,
                fields.MOBILE_NUMBER,
              )
            : undefined;
          session = {
            id,
            tenant_id: tenant,
            application_id: publication.application_id,
            binding_id: publication.binding.id,
            mobile_digest: mobile,
            version_id: publication.version.id,
            ...(publication.channel_revision === undefined ? {} : {channel_revision: publication.channel_revision}),
            ...(selected
              ? {
                  sandbox: {
                    application_id: selected.application_id,
                    version_id: selected.version.id,
                    revision: selected.revision,
                  },
                }
              : {}),
            started_at: this.options.clock(),
            last_sequence: -1,
            ended: false,
            receipts: {},
            simulation: {
              ...(selected?.version ?? publication.version),
              id,
              actor_id:
                "ussd." + this.options.identify("actor", id + ":" + mobile),
              responses:
                selected?.responses ?? publication.binding.responses ?? {},
              context: this.options.control.testerRouting.context(
                tenant,
                publication.application_id,
                publication.binding,
                fields.MOBILE_NUMBER,
                id,
              ),
            },
          };
          await save(session);
        }
        if (session.mobile_digest !== mobile)
          throw new UssdFault(
            409,
            "Session belongs to a different mobile number",
          );
        if (
          (this.options.production &&
            session.version_id !== publication.version.id) ||
          session.tenant_id !== publication.tenant_id ||
          session.application_id !== publication.application_id ||
          session.binding_id !== publication.binding.id
        )
          throw new UssdFault(409, "Publication changed; start a new session");
        if (session.sandbox)
          await this.options.control.lifecycle.assertServing(
            tenant,
            session.sandbox.application_id,
            session.sandbox.version_id,
            true,
            "sandbox",
          );
        if (
          this.options.clock() - session.started_at >=
          this.options.ttlSeconds
        )
          throw new UssdFault(409, "Session expired; start a new session");
        const previous = session.receipts[String(sequence)];
        if (previous) {
          if (previous.digest !== digest)
            throw new UssdFault(
              409,
              "SEQUENCE was already used for a different request",
            );
          return { id, response: previous.response };
        }
        if (this.options.production && session.channel_revision === undefined && publication.channel_revision === 1)
          session.channel_revision = 1;
        if (this.options.production && session.channel_revision !== publication.channel_revision)
          throw new UssdFault(409, "Publication changed; start a new session");
        if (sequence !== session.last_sequence + 1)
          throw new UssdFault(409, "SEQUENCE must increase by one");
        if (session.ended)
          throw new UssdFault(
            409,
            "Session is already closed; start a new session",
          );
        if (sequence >= this.options.maxTurns)
          throw new UssdFault(409, "Channel session turn limit reached");
        if (
          session.prepared &&
          (session.prepared.sequence !== sequence ||
            session.prepared.digest !== digest)
        )
          throw new UssdFault(
            409,
            "This sequence is processing a different request",
          );
        const actor = this.#actor(session);
        const runtime =
          this.options.production?.runtime(session.binding_id, {
            phone: "+" + fields.MOBILE_NUMBER,
            conversation_id: session.simulation.id,
          }) ??
          this.options.runtime;
        if (fields.END_OF_SESSION === "TRUE" && privateChannelRuntime(runtime)) {
          runtime.retirePrivateInputs(session.simulation.id);
          const response: UssdResponse = {
            USSD_BODY: "Session closed.",
            END_OF_SESSION: "TRUE",
          };
          session.last_sequence = sequence;
          session.ended = true;
          session.receipts[String(sequence)] = { digest, response };
          delete session.prepared;
          await save(session, sequence);
          return { id, response };
        }
        try {
          let view = await openChannelView(runtime, actor, session.simulation);
          let invalid = false;
          if (!session.prepared) {
            const prepared: NonNullable<UssdSession["prepared"]> = {
              sequence,
              digest,
              revision: view.revision,
            };
            const interaction = view.outcome.interaction;
            if (sequence > 0 && fields.END_OF_SESSION === "FALSE") {
              if (interaction.type === "menu") {
                const index = /^[1-9][0-9]*$/.test(fields.USSD_BODY)
                  ? Number(fields.USSD_BODY) - 1
                  : -1;
                const reserved = interaction.choices.find(
                  (item) =>
                    item.id === fields.USSD_BODY && isNavigationChoice(item),
                );
                const choice =
                  reserved ??
                  (interaction.choices.every((item) => /^[0-9]+$/.test(item.id))
                    ? interaction.choices.find(
                        (item) => item.id === fields.USSD_BODY,
                      )
                    : interaction.choices[index]);
                let invalidChoice = "invalid_input";
                while (
                  interaction.choices.some(
                    (choice) => choice.id === invalidChoice,
                  )
                )
                  invalidChoice += "_";
                prepared.event = canonicalJson({
                  type: "selection",
                  choice_id: choice?.enabled ? choice.id : invalidChoice,
                });
              } else if (interaction.type === "collect") {
                let value: unknown = fields.USSD_BODY;
                if (interaction.input_schema.type !== "string") {
                  try {
                    value = parseJson(fields.USSD_BODY);
                  } catch {
                    value = fields.USSD_BODY;
                  }
                }
                prepared.event = canonicalJson({ type: "value", value });
              } else if (interaction.type === "confirmation") {
                if (fields.USSD_BODY === "1")
                  prepared.confirm_digest =
                    view.outcome.state.pending!.request.input_digest;
                else
                  prepared.event = canonicalJson({
                    type: "confirmation",
                    confirmed: false,
                  });
                if (!["1", "2"].includes(fields.USSD_BODY))
                  prepared.event = canonicalJson({
                    type: "selection",
                    choice_id: "invalid_input",
                  });
              }
            }
            session.prepared = persistedChannelTurn(runtime, prepared);
            // Persist turn identity/revision before journal commitment; private values stay transient.
            await save(session);
          }
          const prepared = restoredChannelTurn(
            session.prepared,
            fields.USSD_BODY,
          );
          if (fields.END_OF_SESSION === "FALSE") {
            const result = await executeChannelTurn(
              runtime,
              actor,
              session.simulation,
              prepared,
              this.options.identify("turn", id + ":" + sequence),
            );
            view = result.view;
            invalid = result.invalid;
          }
          const response: UssdResponse =
            fields.END_OF_SESSION === "TRUE"
              ? { USSD_BODY: "Session closed.", END_OF_SESSION: "TRUE" }
              : renderUssd(
                  view.outcome.interaction,
                  invalid,
                  privateChannelRuntime(runtime)
                    ? undefined
                    : view.outcome.state.pending?.request.inputs,
                );
          session.last_sequence = sequence;
          session.ended = response.END_OF_SESSION === "TRUE";
          session.receipts[String(sequence)] = { digest, response };
          delete session.prepared;
          await save(session, sequence);
          return { id, response };
        } catch (error) {
          if (privateChannelRuntime(runtime))
            runtime.retirePrivateInputs(session.simulation.id);
          throw error;
        }
      };
      return this.options.production
        ? this.options.production.authorize(publication, process, !!existing)
        : process();
    });
  }
}
