import {
  Api,
  ApiError,
  ControlClient,
  controlMessage,
} from "@servinexa/api-client";
import {
  canonicalJson,
  importLegacyMenu,
  parseExperience,
  parseJson,
  type ExperienceDocument,
  type Page,
  type StudioApplication,
  type StudioDraft,
  type StudioVersion,
  type StudioAudit,
  type ChannelBinding,
  type StudioTemplate,
} from "@servinexa/contracts";
import { visualMenu } from "./canonical-menu";
import { canvasDefinition } from "./canvas-editing";
import { WorkspaceControlClient } from "./sandbox-usage-events";
import type { Application, Draft, MenuConfig, Publication } from "./menu";
import {
  canonicalOnboarding,
  type CanonicalOnboarding,
} from "./canonical-onboarding";

/**
 * Applies a guided starter's reviewed business choices to its variable
 * defaults. Only variables the template itself lists may change; the result is
 * an ordinary draft document that the API normalizes and validates as usual.
 */
export function applyTemplateChoices(
  template: StudioTemplate,
  choices: unknown,
): StudioTemplate {
  if (choices === undefined) return template;
  if (!choices || typeof choices !== "object" || Array.isArray(choices))
    throw new ApiError(422, "Check the business details for this starter.");
  const allowed = new Set(template.guide?.choices ?? []);
  const definition = parseExperience(parseJson(template.definition));
  for (const [key, value] of Object.entries(choices)) {
    const variable = definition.variables[key];
    if (
      !allowed.has(key) ||
      variable?.type !== "string" ||
      typeof value !== "string" ||
      !value.trim() ||
      [...value].length > (variable.max_length ?? 256) ||
      [...value].some((character) => {
        const code = character.codePointAt(0)!;
        return code < 32 || code === 127;
      })
    )
      throw new ApiError(422, "Check the business details for this starter.");
    variable.default = value.trim();
  }
  return {
    ...template,
    definition: canonicalJson(parseExperience(definition)),
  };
}

/**
 * The app was created but its first draft was not saved. The dialog retries the
 * draft in this same empty app instead of creating another one.
 */
export class DraftNotSavedError extends ApiError {
  /**
   * `rejected`: the server refused the draft, so it was not saved and a
   * corrected save may be sent. `unconfirmed`: the outcome is unknown and the
   * draft must never be sent again automatically; recovery only re-reads it.
   */
  constructor(
    status: number,
    message: string,
    readonly application_id: string,
    readonly outcome: "rejected" | "unconfirmed" = "rejected",
    /** For an unconfirmed outcome: the attempt to match on reconciliation. */
    readonly attempt?: string,
  ) {
    super(status, message);
    this.name = "DraftNotSavedError";
  }
}

/**
 * Recovery of a created app cannot continue: the app is gone, published, or
 * holds a draft that is not this attempt's. The app (if any) stays as it is.
 */
export class RecoveryEndedError extends ApiError {
  constructor(
    status: number,
    message: string,
    readonly application_id: string,
  ) {
    super(status, message);
    this.name = "RecoveryEndedError";
  }
}

/** Identity of one first-draft attempt, compared with what the server holds. */
// Unbounded: the wrapper may exceed the document limit, and a throw here
// would lose the created app ID needed for recovery.
const draftAttempt = (document: ExperienceDocument, title: string) =>
  canonicalJson(
    {
      definition: document.definition,
      capabilities: document.capabilities,
      canvas: document.canvas,
      api_imports: document.api_imports ?? null,
      api_connections: document.api_connections ?? null,
      title,
    },
    false,
  );

export const canonicalWorkspace =
  process.env.NEXT_PUBLIC_SERVINEXA_SINGLE_HOST === "true";
export const canonicalBase = "/servinexa-api";
export const unavailable =
  "This feature isn’t available on this installation yet.";

export function displayMenu(document: ExperienceDocument): MenuConfig {
  const definition = canvasDefinition(document);
  return (
    visualMenu(definition, document.canvas) ?? {
      name: definition.name,
      start: definition.entry,
      variables: {},
      invalid_choice_text: "",
      closing_text: "",
      nodes: Object.fromEntries(
        Object.entries(definition.nodes).map(([id, node]) => [
          id,
          {
            name: document.canvas.names[id] ?? id,
            title: "message" in node ? definition.messages[node.message]! : "",
            end_of_session: node.type === "end",
            choices: [],
          },
        ]),
      ),
    }
  );
}
export function menuDocument(
  menu: MenuConfig,
  previous?: ExperienceDocument,
): ExperienceDocument {
  const definition = previous
    ? parseExperience(parseJson(previous.definition))
    : undefined;
  const converted = importLegacyMenu(
    menu,
    definition?.id ?? "experience-" + crypto.randomUUID().replaceAll("-", ""),
    definition?.default_locale ?? "en",
  );
  return {
    ...converted,
    capabilities: previous?.capabilities ?? converted.capabilities,
    ...(previous?.api_imports ? { api_imports: previous.api_imports } : {}),
    ...(previous?.api_connections
      ? { api_connections: previous.api_connections }
      : {}),
    canvas: {
      ...converted.canvas,
      positions: previous?.canvas.positions ?? {},
    },
  };
}
function publication(
  document: ExperienceDocument,
  version: number,
): Publication {
  const definition = parseExperience(parseJson(document.definition));
  return {
    menu: displayMenu(document),
    version,
    experience: document,
    generic: !visualMenu(definition, document.canvas),
  };
}
export class ControlWorkspace extends Api {
  readonly canonical = true;
  readonly control: ControlClient;
  async signOut() {
    if (/^svx_(?:email_)?session_[A-Za-z0-9_-]{43}$/.test(this.credential))
      await this.control.request("/auth/logout", { portal: "customer" });
  }
  async emailAuthentication(
    operation: "start" | "verify",
    body: Record<string, string>,
  ) {
    return this.control.request<unknown>("/auth/email/link/" + operation, body);
  }
  constructor(
    private readonly credential: string,
    readonly application: string | null = null,
  ) {
    super(credential);
    this.control = new WorkspaceControlClient(credential, canonicalBase);
  }
  override forApplication(id: string | null) {
    return new ControlWorkspace(this.credential, id);
  }
  private app() {
    if (!this.application) throw new ApiError(422, "Select an application.");
    return this.application;
  }
  private async applicationView(app: StudioApplication): Promise<Application> {
    const bindings =
      app.environment === "sandbox"
        ? { items: [] }
        : await this.control.bindings(app.id);
    return {
      id: app.id,
      customer_id: app.tenant_id,
      name: app.name,
      description: app.description,
      short_code:
        bindings.items.find((binding) => binding.channel === "ussd")
          ?.service_key ?? "",
      status:
        app.status === "archived"
          ? "paused"
          : app.version
            ? (app.availability?.state ?? "active")
            : "draft",
      availability: app.availability,
      created_at: app.created_at,
      updated_at: app.created_at,
      published_version: app.version,
      environment: app.environment ?? "production",
      ...(app.offboarding ? { offboarding: app.offboarding } : {}),
      ...(app.source_application_id
        ? { source_application_id: app.source_application_id }
        : {}),
    };
  }
  private async latest(id: string) {
    const app = await this.control.request<StudioApplication>(
      `/studio/apps/${id}`,
    );
    const [versions, drafts] = await Promise.all([
      this.control.versions(id),
      this.control.drafts(id),
    ]);
    const document =
      versions.items[0] ??
      drafts.items.find((item) => item.status === "draft") ??
      (app.version === 0
        ? (await this.control.templates()).items[0]
        : undefined);
    if (!document)
      throw new ApiError(409, "This application has no saved experience.");
    return { app, document };
  }
  private draftView(draft: StudioDraft): Draft {
    return {
      ...publication(draft, draft.base_version),
      id: draft.id,
      title: draft.title,
      base_version: draft.base_version,
      created_by: "",
      created_at: draft.created_at,
      status: draft.status,
      revision: draft.revision,
    };
  }
  private async tablePage<T, U extends object>(
    path: string,
    url: URL,
    project: (item: T) => U,
    fields: string[],
  ): Promise<Page<U>> {
    if (!url.searchParams.has("sort") && !url.searchParams.has("order")) {
      const result = await this.control.request<Page<T>>(path + url.search);
      return { ...result, items: result.items.map(project) };
    }
    const sort = url.searchParams.get("sort") ?? fields[0]!;
    const order = url.searchParams.get("order") ?? "desc";
    const limit = Number(url.searchParams.get("limit") ?? 50);
    const offset = Number(url.searchParams.get("offset") ?? 0);
    if (
      !fields.includes(sort) ||
      !["asc", "desc"].includes(order) ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100 ||
      !Number.isSafeInteger(offset) ||
      offset < 0
    )
      throw new ApiError(422, "Invalid table query.");
    const items: U[] = [];
    for (let position = 0; ;) {
      const result = await this.control.request<Page<T>>(
        `${path}?limit=100&offset=${position}`,
      );
      items.push(...result.items.map(project));
      position += result.items.length;
      if (!result.items.length || position >= result.total) break;
    }
    items.sort((a, b) => {
      const left = a[sort as keyof U],
        right = b[sort as keyof U];
      const comparison =
        typeof left === "number" && typeof right === "number"
          ? left - right
          : String(left ?? "").localeCompare(String(right ?? ""));
      return order === "asc" ? comparison : -comparison;
    });
    return {
      items: items.slice(offset, offset + limit),
      total: items.length,
      limit,
      offset,
    };
  }
  override async request<T>(
    path: string,
    raw?: unknown,
    method = raw === undefined ? "GET" : "POST",
  ): Promise<T> {
    try {
      return (await this.route(path, raw, method)) as T;
    } catch (error) {
      if (error instanceof DraftNotSavedError)
        throw new DraftNotSavedError(
          error.status,
          controlMessage(error.message),
          error.application_id,
          error.outcome,
          error.attempt,
        );
      if (error instanceof RecoveryEndedError)
        throw new RecoveryEndedError(
          error.status,
          controlMessage(error.message),
          error.application_id,
        );
      if (error instanceof ApiError)
        throw new ApiError(error.status, controlMessage(error.message));
      throw error;
    }
  }
  private async route(
    path: string,
    raw: unknown,
    method: string,
  ): Promise<unknown> {
    const url = new URL(path, "https://workspace.invalid"),
      route = url.pathname;
    if (
      (path === "/commercial/config" &&
        method === "GET" &&
        raw === undefined) ||
      (/^\/commercial\/tenants\/[^/?]+(?:\/offers\/[^/?]+)?$/.test(route) &&
        method === "GET" &&
        raw === undefined &&
        [...url.searchParams.keys()].every((key) => key === "offset")) ||
      (/^\/commercial\/tenants\/[^/?]+\/acceptances$/.test(route) &&
        method === "POST" &&
        !url.search)
    ) {
      return this.control.request(path, raw, method);
    }
    const body = raw as
      | {
          name?: string;
          description?: string;
          template_application_id?: string;
          template_choices?: Record<string, string>;
          retry_application_id?: string;
          retry_mode?: "save" | "reconcile";
          retry_attempt?: string;
          template?: number;
          menu?: MenuConfig;
          experience?: ExperienceDocument;
          title?: string;
          version?: number;
          revision?: number;
          status?: string;
        }
      | undefined;
    if (route === "/me") {
      const identity = await this.control.identity();
      if (!identity.tenant_id || identity.role === "operator")
        throw new ApiError(403, "TENANT_IDENTITY_REQUIRED");
      const onboarding = await this.control.request<{
        profile: { name: string };
        production_configured?: boolean;
        production_allowed?: boolean;
      }>("/platform/onboarding");
      return {
        actor_id: identity.actor_id,
        role: identity.role,
        can_edit: identity.role !== "viewer",
        can_publish: identity.role === "admin",
        ai_configured: false,
        production_allowed: onboarding.production_allowed === true,
        production_configured: onboarding.production_configured === true,
        ...(identity.scoped_production_configured === true
          ? { scoped_production_configured: true }
          : {}),
        ...(identity.meta_onboarding_configured === true
          ? { meta_onboarding_configured: true }
          : {}),
        ...(identity.native_ussd_configured === true
          ? { native_ussd_configured: true }
          : {}),
        ...(identity.native_whatsapp_configured === true
          ? { native_whatsapp_configured: true }
          : {}),
        ...(identity.native_meta_whatsapp_configured === true
          ? { native_meta_whatsapp_configured: true }
          : {}),
        ...(identity.session_expires_at !== undefined
          ? { session_expires_at: identity.session_expires_at }
          : {}),
        customer: {
          id: identity.tenant_id,
          name: onboarding.profile.name || identity.tenant_id,
        },
      };
    }
    const query = url.search;
    if (route === "/onboarding" && ["GET", "PUT"].includes(method)) {
      const value = raw as { revision?: number } | undefined;
      const source =
        method === "PUT"
          ? {
              revision: value?.revision,
              profile: Object.fromEntries(
                Object.entries(raw as object).filter(
                  ([key]) => key !== "revision",
                ),
              ),
            }
          : undefined;
      const snapshot = await this.control.request<CanonicalOnboarding>(
        "/platform/onboarding",
        source,
        method,
      );
      return canonicalOnboarding(
        (await this.control.identity()).tenant_id!,
        snapshot,
      );
    }
    if (route === "/onboarding/submit" && method === "POST") {
      const snapshot = await this.control.request<CanonicalOnboarding>(
        "/platform/onboarding/submit",
        raw,
      );
      return canonicalOnboarding(
        (await this.control.identity()).tenant_id!,
        snapshot,
      );
    }
    if (
      /^\/onboarding\/documents\/[a-f0-9]{32}$/.test(route) &&
      method === "DELETE"
    ) {
      const snapshot = await this.control.request<CanonicalOnboarding>(
        "/platform" + route + query,
        undefined,
        "DELETE",
      );
      return canonicalOnboarding(
        (await this.control.identity()).tenant_id!,
        snapshot,
      );
    }
    if (route === "/templates" && method === "GET")
      return this.control.templates();
    if (route === "/apps" && method === "GET") {
      const params = new URLSearchParams(url.searchParams);
      if (!params.has("limit")) params.set("limit", "100");
      if (!params.has("offset")) params.set("offset", "0");
      const result = await this.control.request<Page<StudioApplication>>(
        "/studio/apps?" + params,
      );
      if (!url.searchParams.has("limit") && !url.searchParams.has("offset")) {
        while (result.items.length < result.total) {
          params.set("offset", String(result.items.length));
          const next = await this.control.request<Page<StudioApplication>>(
            "/studio/apps?" + params,
          );
          if (!next.items.length) break;
          result.items.push(...next.items);
        }
      }
      return {
        ...result,
        items: await Promise.all(
          result.items.map((app) => this.applicationView(app)),
        ),
      };
    }
    if (route === "/apps" && method === "POST") {
      let recovery: StudioApplication | undefined;
      if (body?.retry_application_id) {
        // Only an empty Sandbox app left by a failed first draft may be reused.
        if (
          !/^[a-f0-9]{32}$/.test(body.retry_application_id) ||
          !["save", "reconcile"].includes(body.retry_mode ?? "")
        )
          throw new ApiError(422, "INVALID_REQUEST");
        const id = body.retry_application_id;
        // Only failures of the pending app itself end recovery.
        recovery = await this.control
          .request<StudioApplication>(`/studio/apps/${id}`)
          .catch((error: unknown) => {
            if (error instanceof ApiError && error.status === 404)
              throw new RecoveryEndedError(
                404,
                "This app is no longer available. Create a new app instead.",
                id,
              );
            throw error;
          });
        const [versions, drafts] = await Promise.all([
          this.control.versions(recovery.id),
          this.control.drafts(recovery.id),
        ]);
        if (
          recovery.environment !== "sandbox" ||
          recovery.version !== 0 ||
          versions.total
        )
          throw new RecoveryEndedError(
            409,
            "This app already has a saved experience. Open the app to review it.",
            recovery.id,
          );
        if (body.retry_mode === "reconcile") {
          // Never resend an unconfirmed save: a draft that is not visible yet
          // may still commit, so recovery only reports what the server holds.
          if (!drafts.total)
            throw new DraftNotSavedError(
              503,
              "No saved draft is visible in this app yet. Studio will not send the draft again because the first save may still complete. Check again later, or stop recovery and open the app to add its experience.",
              recovery.id,
              "unconfirmed",
              body.retry_attempt,
            );
          // Success only for a draft matching this attempt. The first-draft
          // guard means an unmatched draft rules out a later commit of ours.
          if (
            body.retry_attempt &&
            drafts.items.some(
              (draft) =>
                draftAttempt(draft, draft.title) === body.retry_attempt,
            )
          )
            return this.applicationView(recovery);
          throw new RecoveryEndedError(
            409,
            "This app has a draft that Studio cannot match to this starter. Open the app to review it; nothing was sent again.",
            recovery.id,
          );
        }
        // A rejected draft did not save; any draft now present came from
        // elsewhere and must not be reported as this form's draft.
        if (drafts.total)
          throw new RecoveryEndedError(
            409,
            "This app already has a saved draft. Open the app to review it.",
            recovery.id,
          );
      }
      let document: ExperienceDocument;
      if (body?.template_application_id) {
        const source = await this.latest(body.template_application_id);
        if (source.app.environment !== "sandbox")
          throw new ApiError(409, "ENVIRONMENT_MISMATCH");
        document = source.document;
      } else if (body?.template !== undefined) {
        const selected = (await this.control.templates()).items[body.template];
        if (!selected)
          throw new ApiError(422, "Choose an experience template.");
        document = applyTemplateChoices(selected, body.template_choices);
      } else if (body?.menu) document = menuDocument(body.menu);
      else
        throw new ApiError(
          422,
          "Choose an experience or provide a starter menu.",
        );
      const app =
        recovery ??
        (await this.control.createApplication(
          body?.name ?? "",
          body?.description ?? "",
          "sandbox",
        ));
      try {
        // The server refuses this insert if any draft exists, under the same
        // app lock, so concurrent tabs cannot both create a first draft.
        await this.control.saveDraft(app.id, document, app.name, 0, undefined, {
          firstDraft: true,
        });
      } catch (error) {
        if (
          error instanceof ApiError &&
          error.message === "FIRST_DRAFT_CONFLICT"
        )
          throw new RecoveryEndedError(409, error.message, app.id);
        // Only a definite client rejection is known not to have saved; any
        // other failure is unconfirmed and is only ever reconciled, not resent.
        const rejected =
          error instanceof ApiError && error.status >= 400 && error.status < 500
            ? error
            : undefined;
        throw new DraftNotSavedError(
          rejected?.status ?? 503,
          rejected
            ? rejected.message
            : "The draft outcome is unconfirmed. Studio will not send it again; it will only check whether this app received it.",
          app.id,
          rejected ? "rejected" : "unconfirmed",
          rejected ? undefined : draftAttempt(document, app.name),
        );
      }
      return this.applicationView(app);
    }
    if (
      /^\/apps\/[a-f0-9]{32}$/.test(route) &&
      ["GET", "PATCH"].includes(method)
    ) {
      const id = route.slice(6);
      const current = await this.control.request<StudioApplication>(
        "/studio/apps/" + id,
      );
      if (method === "GET") return this.applicationView(current);
      if (body?.status)
        throw new ApiError(
          501,
          "Production activation is disabled in this backend.",
        );
      const updated = await this.control.request<StudioApplication>(
        "/studio/apps/" + id,
        {
          name: body?.name ?? current.name,
          description: body?.description ?? current.description,
          status: current.status,
        },
        "PATCH",
      );
      return this.applicationView(updated);
    }
    const id = this.app();
    const appPath = "/studio/apps/" + id;
    if (route === "/validate" && method === "POST") {
      if (!body?.experience)
        throw new ApiError(422, "An experience is required.");
      return this.control.validate(id, body.experience);
    }
    if (route === "/menu" && method === "GET") {
      const { app, document } = await this.latest(id);
      return publication(document, app.version);
    }
    if (
      (route === "/menu" && method === "PUT") ||
      (route === "/drafts" && method === "POST")
    ) {
      const previous = await this.latest(id);
      if (
        !body?.experience &&
        !visualMenu(
          parseExperience(parseJson(previous.document.definition)),
          previous.document.canvas,
        )
      )
        throw new ApiError(
          422,
          "A canonical experience cannot be replaced by a menu projection.",
        );
      const document =
        body?.experience ??
        (body?.menu ? menuDocument(body.menu, previous.document) : undefined);
      if (!document || body?.version === undefined)
        throw new ApiError(422, "An experience and base version are required.");
      const saved = await this.control.saveDraft(
        id,
        document,
        body.title || "Experience draft",
        body.version,
      );
      if (route === "/drafts") return this.draftView(saved);
      const version = await this.control.publish(id, saved);
      return publication(version, version.version);
    }
    if (route === "/drafts" && method === "GET") {
      return this.tablePage<StudioDraft, Draft>(
        appPath + "/drafts",
        url,
        (draft) => this.draftView(draft),
        ["created_at", "title", "base_version", "status", "created_by"],
      );
    }
    const draftId = /^\/drafts\/([a-f0-9]{32})(\/publish)?$/.exec(route);
    if (draftId && method === "DELETE")
      return this.control.request(
        appPath + "/drafts/" + draftId[1],
        undefined,
        "DELETE",
      );
    if (draftId?.[2] && method === "POST") {
      if (!Number.isInteger(body?.revision))
        throw new ApiError(409, "DRAFT_CONFLICT");
      const version = await this.control.request<StudioVersion>(
        appPath + "/drafts/" + draftId[1] + "/publish",
        { revision: body!.revision },
      );
      return publication(version, version.version);
    }
    if (route === "/versions" && method === "GET") {
      return this.tablePage<
        StudioVersion,
        { id: string; version: number; actor: string; published_at: number }
      >(
        appPath + "/versions",
        url,
        (item) => ({
          id: item.id,
          version: item.version,
          actor: item.published_by,
          published_at: item.published_at,
        }),
        ["version", "actor", "published_at"],
      );
    }
    if (/^\/versions\/[0-9]+$/.test(route)) {
      let offset = 0;
      for (;;) {
        const result = await this.control.versions(id, offset);
        const found = result.items.find(
          (item) => item.version === Number(route.slice(10)),
        );
        if (found) return publication(found, found.version);
        offset += result.items.length;
        if (!result.items.length || offset >= result.total)
          throw new ApiError(404, "Version not found.");
      }
    }
    if (route === "/audit") {
      return this.tablePage<
        StudioAudit,
        {
          id: string;
          action: string;
          actor: string;
          version: null;
          created_at: number;
          details?: StudioAudit["details"];
          promotion?: StudioAudit["promotion"];
        }
      >(
        appPath + "/audit",
        url,
        (item) => ({
          id: item.id,
          action: item.action,
          actor: item.actor_id,
          version: null,
          created_at: item.created_at,
          details: item.details,
          promotion: item.promotion,
        }),
        ["created_at", "action", "actor", "version", "id"],
      );
    }
    if (route === "/overview") {
      const [app, usage] = await Promise.all([
        this.control.request<StudioApplication>(appPath),
        this.control.usage(id),
      ]);
      if (usage.configured === false)
        return {
          published_version: app.version,
          ussd_configured: false,
        };
      const count = (value: string) =>
        Number.isSafeInteger(Number(value)) ? Number(value) : undefined;
      return {
        requests_total: count(usage.requests),
        sessions_total: count(usage.sessions),
        published_version: app.version,
        counter_scope: "selected_app_local_ussd",
      };
    }
    if (route === "/bindings")
      return this.control.request<Page<ChannelBinding>>(
        `/connect/apps/${id}/bindings` + query,
      );
    throw new ApiError(501, unavailable);
  }
  override async upload<T>(path: string, file: File): Promise<T> {
    const url = new URL(path, "https://workspace.invalid");
    if (url.pathname !== "/onboarding/documents")
      throw new ApiError(501, unavailable);
    const snapshot = await this.control.upload<CanonicalOnboarding>(
      "/platform" + url.pathname + url.search,
      file,
    );
    return canonicalOnboarding(
      (await this.control.identity()).tenant_id!,
      snapshot,
    ) as T;
  }
  override async download(path: string, filename: string): Promise<void> {
    if (!/^\/onboarding\/documents\/[a-f0-9]{32}$/.test(path))
      throw new ApiError(501, unavailable);
    return this.control.download("/platform" + path, filename);
  }
}
