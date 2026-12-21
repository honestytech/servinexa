import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { installManagedConnectionReads } from "./managed-connection-schema.js";
import { localPlatform } from "../../apps/api/src/infrastructure/local-platform.js";
import { createApp } from "../../apps/api/src/app.js";
import { ControlPlane } from "../../apps/api/src/application/control-plane.js";
import { PostgresControlRepository } from "../../apps/api/src/infrastructure/control-repository.js";
import { DevelopmentControlIdentity } from "../../apps/api/src/infrastructure/control-identity.js";
import { DisabledHttpConfiguration } from "../../apps/api/src/infrastructure/control-integrations.js";
import { TrustedStudioRuntime } from "../../apps/api/src/infrastructure/studio-runtime.js";
import { PostgresInvocationJournal } from "../../apps/api/src/infrastructure/postgres-journal.js";
import {
  epochClock,
  randomIdentifier,
} from "../../apps/api/src/infrastructure/development-auth.js";
import { poolFor, prepare } from "../postgres/support.js";
import {
  CARRIER_TOKEN,
  controlCredentials,
  studioTemplates,
  whatsappAccounts,
  whatsappKeys,
  chatCredentials,
} from "./fixture-data.js";
import type { CanonicalUssd } from "../../apps/api/src/application/ussd.js";
import type { PlatformService } from "../../apps/api/src/application/platform.js";

interface ControlSystem {
  app: ReturnType<typeof createApp>;
  control: ControlPlane;
  repository: PostgresControlRepository;
  templates: ReturnType<typeof studioTemplates>;
  identity: DevelopmentControlIdentity;
  ussd: CanonicalUssd;
  platform: PlatformService;
  channels: ReturnType<typeof localPlatform>["channels"];
  key: Uint8Array;
}
export async function controlSystem(options: {managedReadSchema?: boolean} = {}): Promise<
  ControlSystem & { schema: string; pool: ReturnType<typeof poolFor> }
> {
  const schema = await prepare(),
    pool = poolFor(schema);
  await pool.query(
    readFileSync("apps/api/migrations/0001_control_plane.sql", "utf8"),
  );
  await pool.query(
    readFileSync("apps/api/migrations/0002_canonical_ussd.sql", "utf8"),
  );
  await pool.query(
    readFileSync("apps/api/migrations/0003_omnichannel.sql", "utf8"),
  );
  if (options.managedReadSchema !== false) await installManagedConnectionReads(pool);
  await pool.query(
    readFileSync("apps/api/migrations/sandbox/0001_usage.sql", "utf8"),
  );
  return { ...controlFor(pool), schema, pool };
}
export function controlFor(
  pool: ReturnType<typeof poolFor>,
  key = randomBytes(32),
  clock = epochClock,
): ControlSystem {
  const repository = new PostgresControlRepository(pool),
    identity = new DevelopmentControlIdentity(controlCredentials(), "test");
  const templates = studioTemplates();
  const control = new ControlPlane({
    repository,
    identity,
    templates,
    clock,
    newId: randomIdentifier,
    validationKey: key,
    runtime: new TrustedStudioRuntime(
      new PostgresInvocationJournal(pool),
      key,
      clock,
    ),
    integrations: new DisabledHttpConfiguration(key),
  });
  const local = localPlatform(
    control,
    pool,
    key,
    new Map([[CARRIER_TOKEN, "default"]]),
    whatsappAccounts(),
    whatsappKeys(),
    chatCredentials(),
  );
  return {
    app: createApp(control, local),
    control,
    repository,
    templates,
    identity,
    key,
    ussd: local.ussd,
    platform: local.platform,
    channels: local.channels,
  };
}
