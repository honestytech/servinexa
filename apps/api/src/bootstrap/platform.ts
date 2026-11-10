import type { Pool } from "pg";
import { createApp } from "../app.js";
import { ControlPlane } from "../application/control-plane.js";
import type { DeploymentConfig } from "../config/deployment.js";
import { PostgresControlRepository } from "../infrastructure/control-repository.js";
import { DisabledHttpConfiguration } from "../infrastructure/control-integrations.js";
import { TrustedStudioRuntime } from "../infrastructure/studio-runtime.js";
import { PostgresInvocationJournal } from "../infrastructure/postgres-journal.js";
import {
  epochClock,
  randomIdentifier,
} from "../infrastructure/development-auth.js";
import { localPlatform } from "../infrastructure/local-platform.js";
import { simulationAdapters } from "../simulation/adapters.js";
import {
  GoogleControlIdentity,
  GoogleOidcProvider,
} from "../infrastructure/google-identity.js";
import { PostgresGoogleAuthStore } from "../infrastructure/google-auth-store.js";

export function createPlatform(pool: Pool, config: DeploymentConfig) {
  const adapters = simulationAdapters(config);
  const identity = config.google
    ? new GoogleControlIdentity(
        config.google,
        new PostgresGoogleAuthStore(pool),
        new GoogleOidcProvider(config.google),
        epochClock,
        config.customerSignup ?? false,
      )
    : adapters.identity;
  const control = new ControlPlane({
    repository: new PostgresControlRepository(pool),
    identity: adapters.identity,
    templates: adapters.templates,
    clock: epochClock,
    newId: randomIdentifier,
    validationKey: config.executionKey,
    integrations: new DisabledHttpConfiguration(config.executionKey),
    runtime: new TrustedStudioRuntime(
      new PostgresInvocationJournal(pool),
      config.executionKey,
      epochClock,
    ),
  });
  const local = localPlatform(
    control,
    pool,
    config.executionKey,
    adapters.carriers,
    adapters.accounts,
    adapters.whatsappKeys,
    adapters.chatCredentials,
    adapters.provider,
  );
  // Keep the provider composition sandboxed; replace all user authentication together.
  control.options.identity = identity;
  const services = {
    ...local,
    ...(config.google ? { chatIdentity: identity } : {}),
  };
  return { app: createApp(control, services), control, local: services };
}
