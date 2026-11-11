import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalJson } from "@servinexa/contracts";
import { synchronizeHybrid } from "./runner.ts";

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    console.log(
      canonicalJson(
        await synchronizeHybrid(
          process.argv.slice(2),
          dirname(fileURLToPath(import.meta.url)),
        ),
        false,
      ),
    );
  } catch {
    console.error(
      "Hybrid synchronization refused; reconcile local sequence and recovery state.",
    );
    process.exitCode = 1;
  }
}
