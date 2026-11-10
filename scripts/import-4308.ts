import { DatabaseSync } from "node:sqlite";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  canonicalJson,
  importLegacyMenu,
  parseJson,
} from "@servinexa/contracts";

const database = new DatabaseSync(resolve("data/sessions.sqlite3"), {
  readOnly: true,
});
try {
  const application = database
    .prepare("SELECT short_code FROM ussd_applications WHERE id='default'")
    .get();
  if (application?.short_code !== "4308")
    throw new Error("The selected local application is not 4308");
  const row = database
    .prepare(
      "SELECT version,config FROM menu_versions WHERE application_id='default' ORDER BY version DESC LIMIT 1",
    )
    .get();
  if (!row || typeof row.config !== "string")
    throw new Error("Local published 4308 menu not found");
  const document = importLegacyMenu(parseJson(row.config), "legacy-4308", "fr");
  writeFileSync(
    "demos/job-alert-4308.studio.json",
    canonicalJson(document) + "\n",
    { flag: "wx" },
  );
  console.log(
    `Imported local published 4308 version ${String(row.version)}; database opened read-only; no providers or publication activated.`,
  );
} finally {
  database.close();
}
