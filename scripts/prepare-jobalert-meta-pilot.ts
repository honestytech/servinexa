import { randomBytes } from "node:crypto";
import { lstatSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const output = process.argv[2];
if (!output)
  throw new Error(
    "Provide an absolute new configuration file in an owner-only directory",
  );
const target = resolve(output),
  directory = lstatSync(dirname(target));
if (
  !output.startsWith("/") ||
  !directory.isDirectory() ||
  directory.isSymbolicLink() ||
  directory.uid !== process.getuid?.() ||
  (directory.mode & 0o077) !== 0
)
  throw new Error("Owner-only directory required");
const mapping = JSON.parse(
  readFileSync("ops/jobalert-whatsapp.mapping.json", "utf8"),
) as {
  tenant_id: string;
  application_id: string;
  version_id: string;
  fingerprint: string;
  max_turns: number;
};
const id = () => randomBytes(16).toString("hex");
writeFileSync(
  target,
  JSON.stringify(
    {
      id: id(),
      binding_id: id(),
      tenant_id: mapping.tenant_id,
      application_id: mapping.application_id,
      version_id: mapping.version_id,
      fingerprint: mapping.fingerprint,
      ownership: "business_owned",
      app_slot: "honestytech-test",
      app_id: "REQUIRES_AUTHORIZED_META_APP_ID",
      waba_id: "REQUIRES_AUTHORIZED_WABA_ID",
      phone_number_id: "REQUIRES_AUTHORIZED_TEST_PHONE_NUMBER_ID",
      graph_version: "REQUIRES_REVIEWED_SUPPORTED_GRAPH_VERSION",
      graph_addresses: ["REQUIRES_REVIEWED_PUBLIC_GRAPH_IPV4"],
      locale: "fr",
      enabled: false,
      approved_test_sender: false,
      capabilities: "mock",
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      max_turns: mapping.max_turns,
      recipients: [
        {
          id: id(),
          phone: "REQUIRES_EXPLICITLY_AUTHORIZED_TEST_RECIPIENT",
          consent: false,
        },
      ],
      secrets: {
        app_secret: "app-secret",
        verify_token: "verify-token",
        access_token: "access-token",
      },
    },
    null,
    2,
  ) + "\n",
  { mode: 0o600, flag: "wx" },
);
console.log(
  "Disabled pilot template created. Placeholders are deliberately invalid; review assets and recipient consent before provisioning.",
);
