import { Pool } from "pg";
import { parseJson } from "@servinexa/contracts";
import {
  PrivacyMaintenance,
  PrivacyRejected,
  type PrivacyCommand,
} from "../application/privacy.js";
import { loadPrivacyPolicy } from "../config/privacy.js";
import { productionConfig, productionKeyDigest } from "../config/production.js";
import { PostgresPrivacyRepository } from "../infrastructure/privacy-repository.js";
import { verifyDeploymentSchema } from "./schema.js";
import { verifyRuntimeRetentionSchema } from "./runtime-retention-schema.js";
import { verifyPrivacySchema } from "./privacy-schema.js";

function command(source: string | undefined): PrivacyCommand {
  if (!source || Buffer.byteLength(source) > 4096)
    throw new PrivacyRejected("invalid_command");
  const raw: unknown = parseJson(source);
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new PrivacyRejected("invalid_command");
  const record = raw as Record<string, unknown>;
  const fields: Record<string, readonly string[]> = {
    create: ["action", "requestId", "evidenceRef", "scope"],
    verify: ["action", "requestId", "revision", "evidenceRef"],
    hold: ["action", "requestId", "revision", "hold", "evidenceRef"],
    plan: ["action", "requestId", "revision"],
    apply: ["action", "requestId", "revision", "confirmDigest"],
    show: ["action", "requestId"],
    export: ["action"],
  };
  const keys =
    typeof record.action === "string" ? fields[record.action] : undefined;
  if (
    !keys ||
    Object.keys(record).length !== keys.length ||
    keys.some((key) => !Object.hasOwn(record, key))
  )
    throw new PrivacyRejected("invalid_command");
  if (record.action === "hold" && typeof record.hold !== "boolean")
    throw new PrivacyRejected("invalid_command");
  if (record.action === "create") {
    const scope = record.scope;
    if (
      !scope ||
      typeof scope !== "object" ||
      Array.isArray(scope) ||
      Object.keys(scope).sort().join(",") !==
        "applicationId,environment,tenantId"
    )
      throw new PrivacyRejected("invalid_command");
  }
  return raw as PrivacyCommand;
}

let pool: Pool | undefined;
try {
  const policy = loadPrivacyPolicy(process.env, Date.now() / 1000);
  if (!policy) throw new PrivacyRejected("disabled");
  if (process.argv.length !== 3)
    throw new PrivacyRejected("one_json_command_required");
  const input = command(process.argv[2]);
  const config = productionConfig(process.env);
  if (policy.deployment !== config.deployment)
    throw new PrivacyRejected("deployment_mismatch");
  pool = new Pool({
    ...config.database,
    max: 1,
    connectionTimeoutMillis: 3000,
  });
  await verifyDeploymentSchema(
    pool,
    config.deployment,
    productionKeyDigest(config),
  );
  await verifyRuntimeRetentionSchema(pool);
  await verifyPrivacySchema(pool);
  const clock = () => Date.now() / 1000;
  const service = new PrivacyMaintenance(
    new PostgresPrivacyRepository(pool, clock, config.executionKey),
    policy,
    () => process.getuid?.() ?? -1,
    clock,
  );
  console.log(JSON.stringify(await service.execute(input)));
} catch (error) {
  console.error(
    JSON.stringify({
      event: "servinexa.privacy_rejected",
      reason:
        error instanceof PrivacyRejected
          ? error.reason
          : "configuration_schema_or_storage_rejected",
    }),
  );
  process.exitCode = 1;
} finally {
  await pool?.end();
}
