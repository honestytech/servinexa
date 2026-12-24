import { createHash, randomUUID } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const checkout = process.argv[2];
if (!checkout || !isAbsolute(checkout))
  throw new Error(
    "Usage: pnpm test:rent-tenant /absolute/path/to/readonly/rent-service",
  );
const references = [
  "rent-service.studio.json",
  "integrations/servinexa/tenant-api.ts",
  "docs/tenant-menu.md",
  "scripts/verify-tenant-menu.ts",
];
const hashes = () =>
  references.map((name) =>
    createHash("sha256")
      .update(readFileSync(join(checkout, name)))
      .digest("hex"),
  );
const before = hashes();
const handoff = process.env.SERVINEXA_RENT_HANDOFF_REFERENCE ?? checkout;
if (!isAbsolute(handoff))
  throw new Error("Absolute read-only handoff reference required");
const handoffReferences = [
  "rent-service.tenant-http.json",
  "src/tenant-admission.ts",
  "src/tenant-operation-outputs.ts",
  "src/contracts.ts",
  "integrations/servinexa/tenant-api.ts",
];
const handoffHashes = () =>
  handoffReferences.map((name) =>
    createHash("sha256")
      .update(readFileSync(join(handoff, name)))
      .digest("hex"),
  );
const handoffBefore = handoffHashes();
const output = mkdtempSync(join(tmpdir(), "servinexa-rent-package-"));
try {
  const packaged = join(output, "api");
  execFileSync(
    "pnpm",
    ["--filter", "@servinexa/api", "deploy", "--prod", packaged],
    { stdio: "inherit" },
  );
  const document = JSON.parse(
    readFileSync("demos/rent-service.studio.json", "utf8"),
  ) as { definition: string; capabilities: string };
  const manifest = JSON.parse(
    readFileSync("demos/rent-service.tenant-http.json", "utf8"),
  );
  const probe = [
    `import { digest } from ${JSON.stringify(pathToFileURL(join(packaged, "node_modules/@servinexa/contracts/dist/index.js")).href)};`,
    `import { TransitionEngine } from ${JSON.stringify(pathToFileURL(join(packaged, "node_modules/@servinexa/runtime/dist/index.js")).href)};`,
    `import { rentTenantCapabilities } from ${JSON.stringify(pathToFileURL(join(packaged, "dist/integrations/rent-tenant/contracts.js")).href)};`,
    `await import(${JSON.stringify(pathToFileURL(join(packaged, "dist/integrations/rent-tenant/bootstrap.js")).href)});`,
    `await import(${JSON.stringify(pathToFileURL(join(packaged, "dist/integrations/rent-tenant/phone-bindings.js")).href)});`,
    `await import(${JSON.stringify(pathToFileURL(join(packaged, "dist/bootstrap/configured-http-operations.js")).href)});`,
    `const document = ${JSON.stringify(document)};`,
    `const manifest = ${JSON.stringify(manifest)};`,
    `const capabilities = rentTenantCapabilities({support_enabled:true});`,
    `for (const capability of capabilities) { const entry = manifest.operations.find(entry=>entry.operation_id===capability.id); if (!entry || entry.contract_sha256!==digest(capability) || entry.input_schema_sha256!==digest(capability.inputs) || entry.output_schema_sha256!==digest(capability.outputs)) throw new Error("Provider contract digest mismatch"); }`,
    `const engine = new TransitionEngine(JSON.parse(document.definition), {capabilities,result_key:new Uint8Array(32).fill(7)});`,
    `const outcome = engine.initialize({execution_id:${JSON.stringify(randomUUID())}});`,
    `if (outcome.status!=="waiting" || outcome.interaction.choices.map(x=>x.label).join("|")!=="Add my rental|My rentals") throw new Error("Packaged schema 1.3 failed");`,
    `console.log("PASS isolated production dependency closure, schema 1.3 and configuration-driven HTTP operations");`,
  ].join("\n");
  execFileSync(process.execPath, ["--input-type=module", "-e", probe], {
    cwd: output,
    stdio: "inherit",
  });
  const rehearsal = spawnSync(
    process.execPath,
    ["tests/postgres/run.ts", "--rent-tenant"],
    {
      cwd: resolve("."),
      env: { ...process.env, SERVINEXA_RENT_SERVICE_FIXTURE: checkout },
      stdio: "inherit",
    },
  );
  if (rehearsal.status !== 0)
    throw new Error("Connected isolated tenant rehearsal failed");
  if (JSON.stringify(before) !== JSON.stringify(hashes()))
    throw new Error("Read-only rental reference changed during rehearsal");
  if (JSON.stringify(handoffBefore) !== JSON.stringify(handoffHashes()))
    throw new Error(
      "Read-only provider proof/normalization handoff changed during rehearsal",
    );
  console.log(
    "PASS connected local tenant API rehearsal; no live channel, publication or production changes",
  );
} finally {
  rmSync(output, { recursive: true, force: true });
}
