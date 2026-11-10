import { cpSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const standalone = resolve(".next/standalone");
const server = [resolve(standalone, "server.js"), resolve(standalone, "web/server.js")].find(existsSync);
if (!server) {
  console.error("Frontend build missing. Build the application before starting it.");
  process.exit(1);
}

const application = dirname(server);
cpSync(resolve(".next/static"), resolve(application, ".next/static"), { recursive: true });
if (existsSync("public")) {
  cpSync(resolve("public"), resolve(application, "public"), { recursive: true });
}
await import(pathToFileURL(server).href);
