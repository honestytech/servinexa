import {
  simulationCredentials,
  type SimulationCredentials,
} from "../simulation/config.js";
import { createHash } from "node:crypto";
import {
  googleAuthentication,
  studioSignup,
  type GoogleAuthConfiguration,
} from "./google-auth.js";

export interface DeploymentConfig extends SimulationCredentials {
  google?: GoogleAuthConfiguration;
  customerSignup?: boolean;
  deployment: string;
  database: {
    host: string;
    port: number;
    database: string;
    user: string;
    password: string;
  };
}

export function deploymentEnvironment(
  env: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  const resolved = { ...env };
  for (const [name, legacy] of [
    ["SERVINEXA_HOST", "DEMO_HOST"],
    ["API_PORT", "DEMO_API_PORT"],
    ["STUDIO_PORT", "DEMO_STUDIO_PORT"],
    ["OPERATOR_PORT", "DEMO_OPERATOR_PORT"],
    ["TARGET_PLATFORM", "DEMO_PLATFORM"],
  ] as const) {
    if (
      env[name] !== undefined &&
      env[legacy] !== undefined &&
      env[name] !== env[legacy]
    )
      throw new Error(
        "Contradictory deployment configuration: " + name + "/" + legacy,
      );
    resolved[name] = env[name] ?? env[legacy];
  }
  return resolved;
}

export function deploymentConfig(source: NodeJS.ProcessEnv): DeploymentConfig {
  const env = deploymentEnvironment(source);
  const credentials = simulationCredentials(env);
  const google = googleAuthentication(env);
  if (!/^servinexa-demo-[a-z0-9-]{1,32}$/.test(env.DEPLOY_ID ?? ""))
    throw new Error("Dedicated demo deployment required");
  if (
    env.POSTGRES_HOST !== "database" ||
    env.POSTGRES_PORT !== "5432" ||
    env.POSTGRES_DB !== "servinexa_demo" ||
    env.POSTGRES_USER !== "servinexa_demo"
  )
    throw new Error("Isolated demo database required");
  return {
    ...credentials,
    ...(google ? { google } : {}),
    customerSignup: studioSignup(env),
    deployment: env.DEPLOY_ID!,
    database: {
      host: "database",
      port: 5432,
      database: "servinexa_demo",
      user: "servinexa_demo",
      password: credentials.databasePassword,
    },
  };
}

export function deploymentKeyDigest(config: DeploymentConfig) {
  return createHash("sha256")
    .update(config.executionKey)
    .update(config.whatsappKey)
    .digest("hex");
}
