import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it } from "vitest";

const directory = mkdtempSync(join(tmpdir(), "servinexa-public-ingress-"));
writeFileSync(
  join(directory, "curl"),
  `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
const url = new URL(args.at(-1));
const expectedOrigin = url.pathname === "/" ? "https://www.servinexa.com" : "https://servinexa.com";
if (url.origin !== expectedOrigin) process.exit(90);
const privateApi = url.pathname.endsWith("/platform/me");
let status = privateApi ? "401" : "200";
let headers = "HTTP/1.1 " + status + "\\r\\n";
let body = '<main data-servinexa-public-home="">Public homepage</main>';
switch (process.env.INGRESS_FIXTURE) {
  case "basic":
    if (url.pathname === "/") {
      status = "401";
      headers += 'WWW-Authenticate: Basic realm="Servinexa"\\r\\n';
    }
    break;
  case "private-basic":
    if (privateApi) headers += 'WWW-Authenticate: Basic realm="Servinexa"\\r\\n';
    break;
  case "open-api":
    if (privateApi) status = "200";
    break;
  case "old-root":
    if (url.pathname === "/") body = "<main>Old Studio login</main>";
    break;
  case "redirect":
    if (url.pathname === "/") status = "302";
    break;
}
fs.writeFileSync(args[args.indexOf("--dump-header") + 1], headers);
fs.writeFileSync(args[args.indexOf("--output") + 1], body);
process.stdout.write(status);
`,
  { mode: 0o700 },
);
afterAll(() => rmSync(directory, { recursive: true, force: true }));

function verify(scenario = "ready") {
  return execFileSync("bash", ["scripts/check-public-origin.sh"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      PATH: directory + ":" + process.env.PATH,
      INGRESS_FIXTURE: scenario,
    },
  });
}

it("accepts a public homepage and login pages only when private customer and operator APIs still deny anonymous access", () => {
  expect(verify()).toContain(
    "Public homepage opens without Basic authentication; private APIs remain protected.",
  );
});

it.each(["basic", "private-basic", "open-api", "old-root", "redirect"])(
  "rejects an incomplete or unsafe public rollout (%s)",
  (scenario) => {
    expect(() => verify(scenario)).toThrow();
  },
);
