import type {
  ApplicationAvailability,
  AvailabilityRecord,
  AvailabilityState,
  ControlIdentity,
  StudioApplication,
  ApplicationEnvironment,
} from "@servinexa/contracts";
import { applicationEnvironment } from "@servinexa/contracts";
import type { ControlOptions, Workspace } from "./control-plane.js";
import { ControlRejected, requireRole } from "./control-policy.js";

export interface AvailabilityChange {
  state: AvailabilityState;
  revision: number;
  reason: string;
  version_id?: string;
}

export function availabilityOf(
  application: StudioApplication,
  version?: string,
): AvailabilityRecord {
  return (
    (version
      ? application.version_availability?.[version]
      : application.availability) ?? {
      state: "active",
      revision: 0,
      changed_at: null,
      changed_by: null,
      reason: "",
    }
  );
}

export class ApplicationLifecycle {
  constructor(
    private readonly options: Pick<
      ControlOptions,
      "repository" | "identity" | "clock" | "newId"
    >,
  ) {}

  private snapshot(
    workspace: Workspace,
    versionId?: string,
  ): ApplicationAvailability {
    const version = versionId
      ? workspace.versions.find((item) => item.id === versionId)
      : undefined;
    if (versionId && !version) throw new ControlRejected(404, "NOT_FOUND");
    return {
      application_id: workspace.app.id,
      scope: versionId ? "version" : "app",
      version_id: versionId ?? null,
      version: version?.version ?? workspace.app.version,
      availability: availabilityOf(workspace.app, versionId),
      application_availability: availabilityOf(workspace.app),
      binding_count: workspace.bindings.filter(
        (binding) => !versionId || binding.version_id === versionId,
      ).length,
    };
  }

  get(actor: ControlIdentity, app: string, versionId?: string) {
    return this.options.repository.workspace(
      requireRole(actor),
      app,
      (workspace) => this.snapshot(workspace, versionId),
    );
  }

  change(actor: ControlIdentity, app: string, source: AvailabilityChange) {
    const tenant = requireRole(actor, false, true);
    if (
      !["active", "paused", "unpublished"].includes(source.state) ||
      !Number.isSafeInteger(source.revision) ||
      source.revision < 0 ||
      source.revision >= 2147483647 ||
      typeof source.reason !== "string" ||
      !source.reason.trim() ||
      source.reason.length > 2000 ||
      !source.reason.isWellFormed() ||
      this.options.identity.isCredential(source.reason) ||
      /(?:Bearer\s|-----BEGIN .*PRIVATE KEY-----)/i.test(source.reason)
    )
      throw new ControlRejected(422, "INVALID_AVAILABILITY");
    return this.options.repository.workspace(tenant, app, (workspace) => {
      if (workspace.app.status !== "active")
        throw new ControlRejected(409, "APPLICATION_ARCHIVED");
      const current = this.snapshot(workspace, source.version_id);
      if (!workspace.app.version)
        throw new ControlRejected(409, "NO_PUBLISHED_VERSION");
      if (current.availability.revision !== source.revision)
        throw new ControlRejected(409, "AVAILABILITY_CONFLICT");
      if (current.availability.state === source.state)
        throw new ControlRejected(409, "AVAILABILITY_UNCHANGED");
      const reason = source.reason.trim();
      const next: AvailabilityRecord = {
        state: source.state,
        revision: source.revision + 1,
        changed_at: this.options.clock(),
        changed_by: actor.actor_id,
        reason,
      };
      if (source.version_id)
        workspace.app.version_availability = {
          ...workspace.app.version_availability,
          [source.version_id]: next,
        };
      else workspace.app.availability = next;
      workspace.audit.unshift({
        id: this.options.newId(),
        action: `${current.scope}.availability.${source.state}`,
        actor_id: actor.actor_id,
        resource_id: source.version_id ?? app,
        created_at: next.changed_at!,
        details: {
          scope: current.scope,
          ...(source.version_id ? { version_id: source.version_id } : {}),
          previous_state: current.availability.state,
          state: source.state,
          reason,
        },
      });
      return this.snapshot(workspace, source.version_id);
    });
  }

  async assertServing(
    tenant: string,
    app: string,
    version: string,
    existing: boolean,
    environment?: ApplicationEnvironment,
  ) {
    const application = await this.options.repository.application(tenant, app);
    if (!application) throw new ControlRejected(404, "NOT_FOUND");
    if (application.offboarding)
      throw new ControlRejected(409, "APPLICATION_OFFBOARDED");
    if (environment && applicationEnvironment(application) !== environment)
      throw new ControlRejected(409, "ENVIRONMENT_MISMATCH");
    for (const record of [
      availabilityOf(application),
      availabilityOf(application, version),
    ]) {
      if (record.state === "unpublished")
        throw new ControlRejected(409, "APP_UNPUBLISHED");
      if (record.state === "paused" && !existing)
        throw new ControlRejected(409, "APP_PAUSED");
      if (!["active", "paused", "unpublished"].includes(record.state))
        throw new ControlRejected(409, "APP_UNPUBLISHED");
    }
  }
}
