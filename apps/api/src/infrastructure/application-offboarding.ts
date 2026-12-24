import type { Pool } from "pg";
import { canonicalJson, type ControlIdentity, type StudioApplication } from "@servinexa/contracts";
import { managedConnectionDocument } from "../application/managed-connections.js";
import {
  ControlPlane,
  ControlRejected,
  requireRole,
} from "../application/control-plane.js";
import { availabilityOf } from "../application/application-lifecycle.js";

export class ApplicationOffboarding {
  constructor(
    private readonly pool: Pool,
    private readonly control: ControlPlane,
    private readonly clock: () => number,
    private readonly validateActor: (actor: ControlIdentity) => Promise<void>,
  ) {}

  async offboard(
    actor: ControlIdentity,
    application: string,
    source: {
      confirmation_name: string;
      reason: string;
      revoke_credentials: true;
    },
  ) {
    const tenant = requireRole(actor, false, true);
    await this.validateActor(actor);
    if (
      source.revoke_credentials !== true ||
      typeof source.reason !== "string" ||
      !source.reason.trim() ||
      source.reason.length > 500 ||
      !source.reason.isWellFormed() ||
      this.control.options.identity.isCredential(source.reason) ||
      /(?:Bearer\s|-----BEGIN .*PRIVATE KEY-----)/i.test(source.reason)
    )
      throw new ControlRejected(422, "INVALID_OFFBOARDING");
    await this.control.workspace(actor, application, (workspace) => {
      if (source.confirmation_name !== workspace.app.name)
        throw new ControlRejected(422, "OFFBOARDING_NAME_MISMATCH");
      for (const record of workspace.integrations) {
        if (record.mode !== "managed") continue;
        const document = managedConnectionDocument(record);
        if (!Object.keys(document.credentials).length) continue;
        record.configuration = canonicalJson({ ...document, credentials: {} }, false);
      }
      if (workspace.app.offboarding) return;
      const current = availabilityOf(workspace.app);
      if (current.revision >= 2147483647)
        throw new ControlRejected(409, "AVAILABILITY_CONFLICT");
      const now = this.clock();
      workspace.app.status = "archived";
      workspace.app.offboarding = {
        requested_at: now,
        requested_by: actor.actor_id,
        reason: source.reason.trim(),
        credentials_revoked_at: null,
      };
      workspace.app.availability = {
        state: "unpublished",
        revision: current.revision + 1,
        changed_at: now,
        changed_by: actor.actor_id,
        reason: source.reason.trim(),
      };
      workspace.audit.unshift(
        this.control.audit(
          actor,
          "application.offboarding.requested",
          application,
        ),
      );
    });
    await this.validateActor(actor);
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL statement_timeout='10s'");
      await client.query("SET LOCAL lock_timeout='2s'");
      const row = (
        await client.query<{ document: string }>(
          "SELECT document FROM studio_applications WHERE tenant_id=$1 AND id=$2 FOR UPDATE",
          [tenant, application],
        )
      ).rows[0];
      const app = row
        ? (JSON.parse(row.document) as StudioApplication)
        : undefined;
      if (!app?.offboarding || app.status !== "archived")
        throw new Error("Offboarding fence required");
      const tables = (
        await client.query(
          `SELECT to_regclass('servinexa_provider_credentials') providers,
         to_regclass('servinexa_phone_verification') phone,
         to_regclass('servinexa_meta_onboarding') meta_onboarding,
         to_regclass('sandbox_http_credentials') sandbox`,
        )
      ).rows[0];
      if (tables.providers)
        await client.query(
          "DELETE FROM servinexa_provider_credentials WHERE tenant_id=$1 AND application_id=$2",
          [tenant, application],
        );
      if (tables.meta_onboarding)
        await client.query(
          `UPDATE servinexa_meta_onboarding SET encrypted_credential=NULL
           WHERE tenant_id=$1 AND application_id=$2 AND encrypted_credential IS NOT NULL`,
          [tenant, application],
        );
      if (tables.phone) {
        await client.query(
          "DELETE FROM servinexa_phone_verification_tests WHERE tenant_id=$1 AND application_id=$2",
          [tenant, application],
        );
        await client.query(
          "DELETE FROM servinexa_phone_verification_usage WHERE tenant_id=$1 AND application_id=$2",
          [tenant, application],
        );
        await client.query(
          "DELETE FROM servinexa_phone_verification WHERE tenant_id=$1 AND application_id=$2",
          [tenant, application],
        );
      }
      if (tables.sandbox)
        await client.query(
          "DELETE FROM sandbox_http_credentials WHERE tenant_id=$1 AND application_id=$2",
          [tenant, application],
        );
      await client.query("COMMIT");
    } catch {
      await client.query("ROLLBACK");
      throw new ControlRejected(503, "APPLICATION_OFFBOARDING_PENDING");
    } finally {
      client.release();
    }
    await this.validateActor(actor);
    return this.control.workspace(actor, application, (workspace) => {
      if (!workspace.app.offboarding)
        throw new ControlRejected(409, "OFFBOARDING_FENCE_REQUIRED");
      if (workspace.app.offboarding.credentials_revoked_at === null) {
        workspace.app.offboarding.credentials_revoked_at = this.clock();
        workspace.audit.unshift(
          this.control.audit(
            actor,
            "application.offboarding.credentials_revoked",
            application,
          ),
        );
      }
      return workspace.app;
    });
  }
}
