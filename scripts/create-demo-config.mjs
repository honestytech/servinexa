import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    config: { type: "string" },
    "project-id": { type: "string" },
    host: { type: "string", default: hostname() },
    platform: { type: "string" },
  },
});
if (
  !values.config ||
  !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(values["project-id"] ?? "") ||
  !/^[A-Za-z0-9_.-]{1,128}$/.test(values.host) ||
  !["linux/amd64", "linux/arm64"].includes(values.platform)
)
  throw new Error(
    "Supply --config, verified --project-id, --host and --platform; no cloud access is performed",
  );
const key = () => randomBytes(32).toString("hex");
writeFileSync(
  values.config,
  [
    "DEPLOY_ENVIRONMENT=development",
    "DEPLOY_ID=servinexa-demo-honestytech",
    "DEPLOY_HOSTNAME=" + values.host,
    "GCP_PROJECT_ID=" + values["project-id"],
    "TARGET_PLATFORM=" + values.platform,
    "SERVINEXA_HOST=servinexa.com",
    "API_PORT=8120",
    "STUDIO_PORT=3120",
    "OPERATOR_PORT=3122",
    "NODE_ENV=development",
    "SERVINEXA_MODE=private_demo",
    "POSTGRES_HOST=database",
    "POSTGRES_PORT=5432",
    "POSTGRES_DB=servinexa_demo",
    "POSTGRES_USER=servinexa_demo",
    "POSTGRES_PASSWORD=demo-database-" + key(),
    "DEMO_ADMIN_TOKEN=demo-admin-" + key(),
    "DEMO_OPERATOR_TOKEN=demo-operator-" + key(),
    "DEMO_CHAT_TOKEN=demo-chat-" + key(),
    "DEMO_CARRIER_TOKEN=demo-carrier-" + key(),
    "DEMO_EXECUTION_KEY=" + key(),
    "DEMO_WHATSAPP_KEY=" + key(),
    "",
  ].join("\n"),
  { flag: "wx", mode: 0o600 },
);
console.log(
  "Owner-only synthetic demo configuration created; no credentials printed or cloud resources changed.",
);
