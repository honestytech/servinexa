import { createHmac } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { hostname } from "node:os";
import { parseArgs, parseEnv } from "node:util";
import {
  deploymentConfig,
  deploymentEnvironment,
} from "../apps/api/dist/config/deployment.js";
import { SIMULATION_WHATSAPP_ACCOUNT } from "../apps/api/dist/simulation/adapters.js";
import { verifyOmnichannel } from "./verify-omnichannel.ts";

const { values } = parseArgs({ options: { config: { type: "string" } } });
if (!values.config) throw new Error("Supply the owner-only --config");
const stat = statSync(values.config);
if (!stat.isFile() || ![0o400, 0o600].includes(stat.mode & 0o777))
  throw new Error("Owner-only demo configuration required");
const env = deploymentEnvironment(
  parseEnv(readFileSync(values.config, "utf8")),
);
const config = deploymentConfig(env);
if (
  env.DEPLOY_HOSTNAME !== hostname() ||
  !/^[0-9]{4,5}$/.test(env.API_PORT ?? "")
)
  throw new Error("Run on the selected demo host and loopback port");
const api = "http://127.0.0.1:" + env.API_PORT;
const ready = await fetch(api + "/ready", {
  signal: AbortSignal.timeout(3000),
});
if (
  !ready.ok ||
  ((await ready.json()) as { mode?: string }).mode !== "private_demo"
)
  throw new Error("Matching private demo API must be ready");
const result = await verifyOmnichannel(api, {
  admin: config.adminToken,
  account: SIMULATION_WHATSAPP_ACCOUNT,
  webhookKey: createHmac("sha256", config.whatsappKey)
    .update(SIMULATION_WHATSAPP_ACCOUNT)
    .digest(),
});
console.log(JSON.stringify(result, null, 2));
