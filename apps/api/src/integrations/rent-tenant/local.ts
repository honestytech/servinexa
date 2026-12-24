import type { FastifyRequest } from "fastify";
import { lstatSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  digest,
  type ControlIdentity,
  type OperationRunPolicy,
  type OperationRunRequest,
  type OperationRunView,
} from "@servinexa/contracts";
import {
  ControlPlane,
  ControlRejected,
} from "../../application/control-plane.js";
import type { InvocationJournal } from "../../application/journal.js";
import {
  readProtectedRentJson,
  rentTenantConfiguration,
} from "./configuration.js";
import {
  LocalRentTenantAdmissions,
  type LocalRentTenantApproval,
} from "./local-admission.js";
import { createLegacyRentTenantOperationRuns } from "./legacy.js";
import { createRentTenantOperationRuns } from "./bootstrap.js";
import { rentTenantCapabilities } from "./contracts.js";
import type { HttpIntegration } from "../../infrastructure/http-capabilities.js";
import type { ManagedConnectionRegistration } from "../../application/managed-connections.js";

export async function reserveLocalRentEnrollment(
  control: ControlPlane,
  approval: Readonly<LocalRentTenantApproval>,
  invocation: { invocation_id: string; conversation_id: string },
): Promise<void> {
  if (!approval.enrollment)
    throw new ControlRejected(403, "APPROVED_TENANT_INVITATION_REQUIRED");
  const id = digest([
    "local.rent.enrollment.v1",
    approval.tenant_id,
    approval.application_id,
    approval.landlord_reference,
    approval.tenant_issuer,
    approval.subject,
    approval.enrollment.invitation_sha256,
  ]).slice(0, 32);
  const actor: ControlIdentity = {
    actor_id: approval.actor_id,
    tenant_id: approval.tenant_id,
    role: "admin",
    development: true,
    production_allowed: false,
  };
  await control.options.repository.workspace(
    approval.tenant_id,
    approval.application_id,
    (workspace) => {
      if (workspace.audit.some((record) => record.id === id))
        throw new ControlRejected(409, "LOCAL_ENROLLMENT_ALREADY_ATTEMPTED");
      workspace.audit.unshift({
        ...control.audit(
          actor,
          "operation.local.enrollment.reserved",
          "local.rent." + id,
        ),
        id,
        operation: {
          ...invocation,
          capability_id: "rent.tenant.enroll",
          status: "dispatching",
        },
      });
    },
  );
}

export class LocalRentTenantIntegration {
  #handoffObserved = false;
  #current:
    | {
        fingerprint: string;
        admission: LocalRentTenantAdmissions;
        operations: ReturnType<typeof createLegacyRentTenantOperationRuns>;
      }
    | undefined;
  constructor(
    private readonly options: {
      control: ControlPlane;
      journal: InvocationJournal;
      key: Uint8Array;
      clock: () => number;
      applicationId: string;
      accessToken: string;
      unlinkedAccessToken: string;
      configurationFile: string;
      admissionFile: string;
      secretsFile: string;
    },
  ) {
    if (process.env.NODE_ENV !== "development")
      throw new ControlRejected(403, "LOOPBACK_TENANT_CLIENT_REQUIRED");
    this.#hasHandoff();
  }
  #hasHandoff(): boolean {
    if (!this.#handoffObserved)
      this.#handoffObserved = [
        this.options.configurationFile,
        this.options.admissionFile,
        this.options.secretsFile,
        join(dirname(this.options.configurationFile), "operations.json"),
      ].some((file) => {
        try {
          lstatSync(file);
          return true;
        } catch (error) {
          return (error as NodeJS.ErrnoException).code !== "ENOENT";
        }
      });
    return this.#handoffObserved;
  }
  #load() {
    const fail = (): never => {
      throw new ControlRejected(503, "PRIVATE_RENT_HANDOFF_REQUIRED");
    };
    try {
      this.#hasHandoff();
      const source = readProtectedRentJson(this.options.configurationFile);
      const approval = readProtectedRentJson(this.options.admissionFile);
      const contractMode =
        source &&
        typeof source === "object" &&
        "connections" in source &&
        Array.isArray(source.connections)
          ? (source.connections[0]?.contract_mode ?? "native_http")
          : "native_http";
      const bindings =
        contractMode === "legacy_raw_api"
          ? undefined
          : readProtectedRentJson(
              join(dirname(this.options.configurationFile), "operations.json"),
            );
      if (
        !approval ||
        typeof approval !== "object" ||
        !Object.hasOwn(approval, "enrollment")
      )
        return fail();
      const secrets = readProtectedRentJson(this.options.secretsFile);
      if (
        !secrets ||
        typeof secrets !== "object" ||
        Array.isArray(secrets) ||
        Object.values(secrets).some(
          (value) => typeof value !== "string" || value.length > 8192,
        )
      )
        return fail();
      const configuration = rentTenantConfiguration(
        source,
        this.options.clock(),
      );
      const connection = configuration.connections[0];
      if (bindings !== undefined) {
        const expected = rentTenantCapabilities(connection);
        if (
          !Array.isArray(bindings) ||
          bindings.length !== expected.length ||
          expected.some(
            (capability) =>
              bindings.filter(
                (binding) => binding?.capability_id === capability.id,
              ).length !== 1,
          )
        )
          return fail();
      }
      if (
        configuration.connections.length !== 1 ||
        !connection ||
        connection.application_id !== this.options.applicationId ||
        connection.egress.origin !== "https://rent.servinexa.com" ||
        connection.access_mode !== "enrollment" ||
        Object.keys(secrets).some(
          (key) =>
            ![
              connection.credential_environment,
              connection.admission_public_key_environment,
              connection.subject_key_environment,
              ...(configuration.secret_references ?? []).map(
                (reference) => reference.environment,
              ),
            ].includes(key),
        ) ||
        !/^[A-Za-z0-9_-]{43,128}$(?![\s\S])/.test(
          (secrets as Record<string, string>)[
            connection.credential_environment
          ] ?? "",
        )
      )
        return fail();
      // Private snapshots are compared in memory, never logged or exported.
      const fingerprint = JSON.stringify([source, approval, secrets, bindings]);
      if (this.#current?.fingerprint === fingerprint) return this.#current;
      const admission = new LocalRentTenantAdmissions(approval, {
        clock: this.options.clock,
        accessToken: this.options.accessToken,
        unlinkedAccessToken: this.options.unlinkedAccessToken,
        reserveEnrollment: (approval, invocation) =>
          reserveLocalRentEnrollment(
            this.options.control,
            approval,
            invocation,
          ),
      });
      if (!admission.matches(connection)) return fail();
      const common = {
        ...this.options,
        configuration,
        environment: secrets as NodeJS.ProcessEnv,
        localAdmission: admission,
      };
      const operations =
        connection.contract_mode === "legacy_raw_api"
          ? createLegacyRentTenantOperationRuns(common)
          : createRentTenantOperationRuns({
              ...common,
              bindings: bindings as HttpIntegration[],
            });
      this.#current = { fingerprint, admission, operations };
      return this.#current;
    } catch {
      this.#current = undefined;
      return fail();
    }
  }
  async policy(
    actor: ControlIdentity,
    app: string,
  ): Promise<OperationRunPolicy> {
    await this.options.control.workspace(actor, app, () => undefined);
    try {
      return await this.#load().operations.policy(actor, app);
    } catch {
      return {
        enabled: false,
        verified_channel_admission_required: true,
        automatic_execution: false,
      };
    }
  }
  connectionConfiguration(tenant: string, app: string, capability: string, version: string): ManagedConnectionRegistration | undefined {
    if (app !== this.options.applicationId || !this.#hasHandoff()) return undefined;
    return this.#load().operations.connectionConfiguration?.(tenant, app, capability, version);
  }
  isConnectionCredential(value: string, tenant: string, app: string): boolean {
    if (app !== this.options.applicationId || !this.#hasHandoff()) return false;
    const operations = this.#load().operations;
    if (!operations.isConnectionCredential)
      throw new ControlRejected(503, "PRIVATE_RENT_HANDOFF_REQUIRED");
    return operations.isConnectionCredential(value, tenant, app);
  }
  proof(
    request: FastifyRequest,
    actor: ControlIdentity,
    app: string,
    run: string,
  ): object {
    return this.#load().admission.issue(request, actor, app, run);
  }
  run(
    actor: ControlIdentity,
    app: string,
    run: string,
    source: OperationRunRequest,
    proof: unknown,
  ): Promise<OperationRunView> {
    return this.#load().operations.run(actor, app, run, source, proof);
  }
}
