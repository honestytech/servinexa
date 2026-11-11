import type {
  ApplicationEnvironment,
  ControlIdentity,
} from "@servinexa/contracts";
import { ControlRejected } from "./control-policy.js";

export const serviceAudience = "application.metadata.read" as const;
export const serviceTokenPattern = /^svx_service_[A-Za-z0-9_-]{43}$/;
export interface ServiceCredentialTokens {
  mint(): string;
  identifier(): string;
  hash(value: string): string;
}

export interface ServiceOwner {
  member_id: string;
  tenant_id: string;
  actor: ControlIdentity;
}
export interface ServiceCredential {
  id: string;
  application_id: string;
  environment: ApplicationEnvironment;
  audience: typeof serviceAudience;
  created_at: number;
  expires_at: number;
  revoked_at: number | null;
}
export interface ServiceIdentity {
  kind: "service";
  actor_id: string;
  tenant_id: string;
  application_id: string;
  environment: ApplicationEnvironment;
  audience: typeof serviceAudience;
}
export interface ServiceMetadata {
  application_id: string;
  environment: ApplicationEnvironment;
  status: "active" | "archived";
  version: number;
}
export interface ServiceAccessRepository {
  issue(
    owner: ServiceOwner,
    credential: ServiceCredential,
    tokenHash: string,
  ): Promise<void>;
  list(
    owner: ServiceOwner,
    application: string,
    environment: ApplicationEnvironment,
    now: number,
  ): Promise<ServiceCredential[]>;
  revoke(
    owner: ServiceOwner,
    application: string,
    environment: ApplicationEnvironment,
    id: string,
    now: number,
  ): Promise<void>;
  read(
    tokenHash: string,
    application: string,
    environment: ApplicationEnvironment,
    now: number,
  ): Promise<
    { identity: ServiceIdentity; metadata: ServiceMetadata } | undefined
  >;
}
export interface ServiceOwnerVerifier {
  readonly development: boolean;
  verify(token: unknown): Promise<ControlIdentity>;
  revalidate(actor: ControlIdentity): Promise<void>;
}

const idPattern = /^[a-f0-9]{32}$/;
export function serviceEnvironment(value: unknown): ApplicationEnvironment {
  if (value !== "sandbox" && value !== "production")
    throw new ControlRejected(422, "INVALID_SERVICE_SCOPE");
  return value;
}
function applicationId(value: string) {
  if (!idPattern.test(value))
    throw new ControlRejected(422, "INVALID_SERVICE_SCOPE");
}

// Deliberately not a ControlVerifier: a machine never acquires a human role.
export class ServiceAccess {
  constructor(
    private readonly repository: ServiceAccessRepository,
    private readonly owners: ServiceOwnerVerifier,
    private readonly clock: () => number,
    private readonly tokens: ServiceCredentialTokens,
  ) {
    if (owners.development)
      throw new Error("Service access requires durable Google authentication");
  }
  async #owner(token: unknown): Promise<ServiceOwner> {
    const actor = await this.owners.verify(token);
    if (
      actor.development ||
      actor.role !== "admin" ||
      !actor.tenant_id ||
      !/^member\.[a-f0-9]{32}$/.test(actor.actor_id)
    )
      throw new ControlRejected(403, "SERVICE_OWNER_REQUIRED");
    return {
      member_id: actor.actor_id.slice("member.".length),
      tenant_id: actor.tenant_id,
      actor,
    };
  }
  async issue(
    token: unknown,
    application: string,
    source: {
      environment: ApplicationEnvironment;
      audience: typeof serviceAudience;
      ttl_seconds: number;
    },
  ) {
    const owner = await this.#owner(token);
    applicationId(application);
    const environment = serviceEnvironment(source.environment);
    if (
      source.audience !== serviceAudience ||
      !Number.isInteger(source.ttl_seconds) ||
      source.ttl_seconds < 300 ||
      source.ttl_seconds > 86400
    )
      throw new ControlRejected(422, "INVALID_SERVICE_SCOPE");
    const now = this.clock(),
      tokenValue = this.tokens.mint(),
      credential: ServiceCredential = {
        id: this.tokens.identifier(),
        application_id: application,
        environment,
        audience: serviceAudience,
        created_at: now,
        expires_at: now + source.ttl_seconds,
        revoked_at: null,
      };
    await this.repository.issue(
      owner,
      credential,
      this.tokens.hash(tokenValue),
    );
    return { credential, token: tokenValue };
  }
  async list(token: unknown, application: string, environment: unknown) {
    const owner = await this.#owner(token);
    applicationId(application);
    return {
      items: await this.repository.list(
        owner,
        application,
        serviceEnvironment(environment),
        this.clock(),
      ),
    };
  }
  async revoke(
    token: unknown,
    application: string,
    environment: unknown,
    id: string,
  ) {
    const owner = await this.#owner(token);
    applicationId(application);
    if (!idPattern.test(id))
      throw new ControlRejected(422, "INVALID_SERVICE_SCOPE");
    await this.repository.revoke(
      owner,
      application,
      serviceEnvironment(environment),
      id,
      this.clock(),
    );
    return { revoked: true };
  }
  async metadata(token: unknown, application: string, environment: unknown) {
    if (typeof token !== "string" || !serviceTokenPattern.test(token))
      throw new ControlRejected(401, "AUTH_REQUIRED");
    applicationId(application);
    const result = await this.repository.read(
      this.tokens.hash(token),
      application,
      serviceEnvironment(environment),
      this.clock(),
    );
    if (!result) throw new ControlRejected(401, "AUTH_REQUIRED");
    return result.metadata;
  }
}
