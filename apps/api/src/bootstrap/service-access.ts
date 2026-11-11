import type { Pool } from "pg";
import { ServiceAccess } from "../application/service-access.js";
import { GoogleControlIdentity } from "../infrastructure/google-identity.js";
import { PostgresServiceAccessRepository } from "../infrastructure/service-access-repository.js";
import { serviceCredentialTokens } from "../infrastructure/service-identity.js";

export function createServiceAccess(
  pool: Pool,
  identity: GoogleControlIdentity,
  clock: () => number,
): ServiceAccess {
  if (!(identity instanceof GoogleControlIdentity))
    throw new Error("Service access requires GoogleControlIdentity");
  return new ServiceAccess(
    new PostgresServiceAccessRepository(pool, identity),
    identity,
    clock,
    serviceCredentialTokens,
  );
}
