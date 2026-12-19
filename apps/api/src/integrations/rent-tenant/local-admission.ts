import { createHash, timingSafeEqual } from "node:crypto";
import type { FastifyRequest } from "fastify";
import {
  digest,
  type ControlIdentity,
  type JsonObject,
} from "@servinexa/contracts";
import { ControlRejected } from "../../application/control-policy.js";
import type { RentTenantIntegration } from "./configuration.js";
import type {
  OperationScope,
  VerifiedOperationAdmission,
} from "../../infrastructure/operation-dispatcher.js";

export interface LocalRentTenantApproval {
  schema_version: 1;
  approval_ref: string;
  approved_at: number;
  expires_at: number;
  tenant_id: string;
  application_id: string;
  actor_id: string;
  landlord_reference: string;
  tenant_issuer: string;
  api_origin: string;
  subject: string;
  enrollment?: { lease_id: string; invitation_sha256: string };
  unlinked_subject?: string;
}

const deny = (): never => {
  throw new ControlRejected(403, "APPROVED_LOCAL_TENANT_ADMISSION_REQUIRED");
};
const same = (left: string, right: string) =>
  timingSafeEqual(
    createHash("sha256").update(left).digest(),
    createHash("sha256").update(right).digest(),
  );
const opaque = (value: unknown) =>
  typeof value === "string" &&
  /^[A-Za-z0-9_-]{16,128}$(?![\s\S])/.test(value) &&
  !/^[0-9]+$/.test(value);
const identifier = (value: unknown) =>
  typeof value === "string" && /^[A-Za-z0-9_.-]{1,64}$(?![\s\S])/.test(value);
const loopback = (value: unknown) =>
  typeof value === "string" &&
  ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(value);

/** Grants exist only in memory after authenticated, loopback-bound admission. */
export class LocalRentTenantAdmissions {
  readonly #approval: LocalRentTenantApproval;
  readonly #proofs = new WeakMap<
    object,
    { scope: string; subject: string; expires_at: number }
  >();
  constructor(
    source: unknown,
    private readonly options: {
      clock: () => number;
      accessToken: string;
      unlinkedAccessToken?: string;
      allowLocalFixture?: boolean;
      reserveEnrollment?: (
        approval: Readonly<LocalRentTenantApproval>,
        invocation: { invocation_id: string; conversation_id: string },
      ) => Promise<void>;
    },
  ) {
    if (
      !["development", "test"].includes(process.env.NODE_ENV ?? "") ||
      !source ||
      typeof source !== "object" ||
      Array.isArray(source)
    )
      deny();
    const approval = source as LocalRentTenantApproval;
    const required = [
      "schema_version",
      "approval_ref",
      "approved_at",
      "expires_at",
      "tenant_id",
      "application_id",
      "actor_id",
      "landlord_reference",
      "tenant_issuer",
      "api_origin",
      "subject",
    ];
    if (
      required.some((key) => !Object.hasOwn(approval, key)) ||
      Object.keys(approval).some(
        (key) =>
          !required.includes(key) &&
          !["enrollment", "unlinked_subject"].includes(key),
      ) ||
      approval.schema_version !== 1 ||
      ![
        approval.approval_ref,
        approval.tenant_id,
        approval.actor_id,
        approval.landlord_reference,
      ].every(identifier) ||
      !/^[a-f0-9]{32}$/.test(approval.application_id) ||
      !/^[a-z0-9_-]{1,64}$(?![\s\S])/.test(approval.tenant_issuer) ||
      !opaque(approval.subject) ||
      (approval.unlinked_subject !== undefined &&
        (!opaque(approval.unlinked_subject) ||
          approval.unlinked_subject === approval.subject)) ||
      !Number.isSafeInteger(approval.approved_at) ||
      !Number.isSafeInteger(approval.expires_at) ||
      approval.approved_at < 0 ||
      approval.expires_at <= approval.approved_at ||
      approval.expires_at - approval.approved_at > 3600 ||
      !opaque(options.accessToken) ||
      (approval.unlinked_subject !== undefined &&
        (!opaque(options.unlinkedAccessToken) ||
          options.unlinkedAccessToken === options.accessToken)) ||
      (approval.enrollment !== undefined &&
        (!approval.enrollment ||
          typeof approval.enrollment !== "object" ||
          Object.keys(approval.enrollment).sort().join(",") !==
            "invitation_sha256,lease_id" ||
          !/^[A-Za-z0-9_-]{1,64}$(?![\s\S])/.test(
            approval.enrollment.lease_id,
          ) ||
          !/^[a-f0-9]{64}$/.test(approval.enrollment.invitation_sha256)))
    )
      deny();
    this.#approval = structuredClone(approval);
    this.#current();
  }
  get enrollmentLeaseId(): string | undefined {
    return this.#approval.enrollment?.lease_id;
  }
  matches(connection: RentTenantIntegration): boolean {
    const approval = this.#approval;
    return (
      connection.tenant_id === approval.tenant_id &&
      connection.application_id === approval.application_id &&
      connection.landlord_reference === approval.landlord_reference &&
      connection.tenant_issuer === approval.tenant_issuer &&
      connection.egress.origin === approval.api_origin &&
      approval.approved_at >= connection.approved_at &&
      approval.expires_at <= connection.expires_at &&
      (approval.api_origin === "https://rent.servinexa.com" ||
        (this.options.allowLocalFixture === true &&
          process.env.NODE_ENV === "test" &&
          connection.egress.local_fixture === true))
    );
  }
  #current() {
    const now = this.options.clock();
    if (
      !["development", "test"].includes(process.env.NODE_ENV ?? "") ||
      !Number.isFinite(now) ||
      now < this.#approval.approved_at ||
      now >= this.#approval.expires_at
    )
      return deny();
    return now;
  }
  issue(
    request: FastifyRequest,
    actor: ControlIdentity,
    app: string,
    run: string,
  ): object {
    const now = this.#current();
    const bound = request.server.server.address();
    if (
      !bound ||
      typeof bound === "string" ||
      !loopback(bound.address) ||
      !loopback(request.raw.socket.localAddress) ||
      !loopback(request.raw.socket.remoteAddress) ||
      actor.role !== "admin" ||
      actor.actor_id !== this.#approval.actor_id ||
      actor.tenant_id !== this.#approval.tenant_id ||
      app !== this.#approval.application_id ||
      !/^[a-f0-9]{32}$/.test(run)
    )
      return deny();
    const header = request.headers.authorization;
    if (typeof header !== "string" || !header.startsWith("Bearer "))
      return deny();
    const token = header.slice(7);
    const subject = same(token, this.options.accessToken)
      ? this.#approval.subject
      : this.options.unlinkedAccessToken &&
          this.#approval.unlinked_subject &&
          same(token, this.options.unlinkedAccessToken)
        ? this.#approval.unlinked_subject
        : deny();
    const proof = Object.freeze({});
    this.#proofs.set(proof, {
      scope: JSON.stringify([actor.tenant_id, app, actor.actor_id, run]),
      subject,
      expires_at: Math.min(now + 60, this.#approval.expires_at),
    });
    return proof;
  }
  async verify(
    proof: unknown,
    scope: OperationScope,
  ): Promise<VerifiedOperationAdmission> {
    const now = this.#current();
    const grant =
      proof && typeof proof === "object" ? this.#proofs.get(proof) : undefined;
    if (
      !grant ||
      grant.expires_at <= now ||
      grant.scope !==
        JSON.stringify([
          scope.tenant_id,
          scope.application_id,
          scope.actor_id,
          scope.run_id,
        ]) ||
      scope.conversation_id !==
        "operations." +
          digest([
            scope.tenant_id,
            scope.application_id,
            scope.actor_id,
            scope.run_id,
          ]).slice(0, 48)
    )
      return deny();
    return Object.freeze({
      subject: grant.subject,
      expires_at: grant.expires_at,
      permission: "rent.tenant",
    });
  }
  async authorize(
    operation: string,
    inputs: JsonObject,
    subject: string,
    invocation?: { invocation_id: string; conversation_id: string },
  ): Promise<void> {
    this.#current();
    if (operation !== "rent.tenant.enroll") {
      if (
        typeof inputs.lease_id === "string" &&
        this.#approval.enrollment &&
        inputs.lease_id !== this.#approval.enrollment.lease_id
      )
        throw new ControlRejected(403, "APPROVED_RENT_LEASE_REQUIRED");
      return;
    }
    const approval = this.#approval.enrollment;
    if (
      !approval ||
      subject !== this.#approval.subject ||
      typeof inputs.invitation_code !== "string" ||
      !same(
        createHash("sha256").update(inputs.invitation_code).digest("hex"),
        approval.invitation_sha256,
      )
    )
      throw new ControlRejected(403, "APPROVED_TENANT_INVITATION_REQUIRED");
    if (
      !this.options.reserveEnrollment &&
      !(this.options.allowLocalFixture && process.env.NODE_ENV === "test")
    )
      throw new ControlRejected(
        403,
        "DURABLE_LOCAL_ENROLLMENT_APPROVAL_REQUIRED",
      );
    if (this.options.reserveEnrollment && !invocation)
      throw new ControlRejected(
        403,
        "DURABLE_LOCAL_ENROLLMENT_APPROVAL_REQUIRED",
      );
    if (invocation)
      await this.options.reserveEnrollment?.(this.#approval, invocation);
  }
  isSensitive(value: string): boolean {
    return [this.options.accessToken, this.options.unlinkedAccessToken].some(
      (token) => !!token && value.includes(token),
    );
  }
}
