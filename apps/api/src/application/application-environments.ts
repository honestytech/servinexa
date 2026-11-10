import {
  applicationEnvironment,
  type ApplicationPromotion,
  type ControlIdentity,
  type StudioApplication,
  type StudioDraft,
} from "@servinexa/contracts";
import type { ControlPlane } from "./control-plane.js";
import { ControlRejected, requireRole } from "./control-policy.js";

export class ApplicationEnvironments {
  constructor(private readonly control: ControlPlane) {}

  async assertProduction(actor: ControlIdentity) {
    requireRole(actor, false, true);
    if (actor.development) return;
    const eligibility = this.control.options.productionEligibility;
    if (!eligibility)
      throw new ControlRejected(403, "PRODUCTION_VERIFICATION_REQUIRED");
    await eligibility(actor);
  }

  async promote(
    actor: ControlIdentity,
    appId: string,
    source: { version_id: string; reason: string; name?: string },
  ): Promise<ApplicationPromotion> {
    const tenant = requireRole(actor, false, true);
    if (
      typeof source.reason !== "string" ||
      !source.reason.trim() ||
      source.reason.length > 2000 ||
      !source.reason.isWellFormed() ||
      this.control.options.identity.isCredential(source.reason) ||
      /(?:Bearer\s|-----BEGIN .*PRIVATE KEY-----)/i.test(source.reason) ||
      (source.name !== undefined &&
        (!source.name.trim() ||
          source.name.length > 120 ||
          !source.name.isWellFormed() ||
          this.control.options.identity.isCredential(source.name)))
    )
      throw new ControlRejected(422, "INVALID_PROMOTION");
    await this.assertProduction(actor);
    return this.control.workspace(actor, appId, async (workspace) => {
      if (applicationEnvironment(workspace.app) !== "sandbox")
        throw new ControlRejected(409, "ENVIRONMENT_MISMATCH");
      if (workspace.app.status !== "active")
        throw new ControlRejected(409, "APPLICATION_ARCHIVED");
      const version = workspace.versions.find(
        (item) => item.id === source.version_id,
      );
      if (!version) throw new ControlRejected(404, "NOT_FOUND");
      const origin = {
        application_id: appId,
        version_id: version.id,
        fingerprint: version.fingerprint,
      };
      const target = (
        await this.control.options.repository.applications(tenant)
      ).find(
        (app) =>
          applicationEnvironment(app) === "production" &&
          app.source_application_id === appId,
      );
      const draftFor = (base: number): StudioDraft => ({
        ...this.control.document(version),
        id: this.control.options.newId(),
        title: `Promoted sandbox version ${version.version}`,
        base_version: base,
        revision: 1,
        status: "draft",
        created_at: this.control.options.clock(),
        promoted_from: origin,
      });
      const auditFor = (draft: StudioDraft) => ({
        ...this.control.audit(actor, "application.promoted", draft.id),
        promotion: {
          ...origin,
          draft_id: draft.id,
          reason: source.reason.trim(),
        },
      });
      if (target) {
        return this.control.workspace(
          actor,
          target.id,
          (production) => {
            if (production.app.status !== "active")
              throw new ControlRejected(409, "APPLICATION_ARCHIVED");
            const previous = production.drafts.find(
              (item) => item.promoted_from?.version_id === version.id,
            );
            if (previous)
              return {
                application: production.app,
                draft: previous,
                created: false,
              };
            const draft = draftFor(production.app.version);
            production.drafts.unshift(draft);
            production.audit.unshift(auditFor(draft));
            return { application: production.app, draft, created: false };
          },
          true,
          true,
        );
      }
      const application: StudioApplication = {
        id: this.control.options.newId(),
        tenant_id: tenant,
        name:
          source.name?.trim() ??
          `${workspace.app.name.slice(0, 105).replace(/[\uD800-\uDBFF]$/, "")} (Production)`,
        description: workspace.app.description,
        status: "active",
        environment: "production",
        source_application_id: appId,
        version: 0,
        created_at: this.control.options.clock(),
      };
      const draft = draftFor(0);
      await this.control.options.repository.createApplication(
        application,
        auditFor(draft),
        draft,
      );
      return { application, draft, created: true };
    });
  }
}
