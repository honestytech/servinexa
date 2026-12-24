import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export function hashBytes(bytes: string | Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}
export function fileInventory(
  root: string,
  directory = root,
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const item of readdirSync(directory).sort()) {
    const path = join(directory, item);
    const stat = lstatSync(path);
    if (stat.isSymbolicLink())
      throw new Error("Package symlinks are forbidden");
    if (stat.isDirectory()) Object.assign(result, fileInventory(root, path));
    else if (stat.isFile())
      result[relative(root, path)] = hashBytes(readFileSync(path));
    else throw new Error("Invalid package entry");
  }
  return result;
}

/** Copies the installed production dependency closure, without registry access. */
export function packageHybrid(output: string, repository = process.cwd()) {
  output = resolve(output);
  if (existsSync(output) || existsSync(`${output}.tar.gz`))
    throw new Error("Output already exists");
  mkdirSync(output, { recursive: true, mode: 0o700 });
  const copied = new Map<string, string>();
  function dependency(name: string, from: string) {
    const resolver = createRequire(join(from, "package.json"));
    let path =
      name === "@servinexa/runtime" || name === "@servinexa/contracts"
        ? join(repository, "packages", name.slice("@servinexa/".length))
        : dirname(resolver.resolve(name));
    while (
      !existsSync(join(path, "package.json")) ||
      JSON.parse(readFileSync(join(path, "package.json"), "utf8")).name !== name
    ) {
      const parent = dirname(path);
      if (parent === path) throw new Error(`Missing package ${name}`);
      path = parent;
    }
    const manifest = JSON.parse(
      readFileSync(join(path, "package.json"), "utf8"),
    );
    const old = copied.get(name);
    if (old) {
      if (old !== manifest.version)
        throw new Error(`Conflicting dependency ${name}`);
      return;
    }
    copied.set(name, manifest.version);
    const target = join(output, "node_modules", name);
    mkdirSync(target, { recursive: true });
    if (name.startsWith("@servinexa/")) {
      cpSync(join(path, "dist"), join(target, "dist"), { recursive: true });
      writeFileSync(
        join(target, "package.json"),
        JSON.stringify({
          name,
          version: manifest.version,
          type: "module",
          exports: "./dist/index.js",
        }),
      );
    } else {
      cpSync(path, target, {
        recursive: true,
        dereference: true,
        filter: (source) =>
          !relative(path, source).split("/").includes("node_modules"),
      });
    }
    for (const child of Object.keys(manifest.dependencies ?? {}).sort())
      dependency(child, path);
    if (Object.keys(manifest.optionalDependencies ?? {}).length)
      throw new Error(`Unqualified optional dependencies: ${name}`);
  }
  dependency("@servinexa/runtime", repository);
  for (const file of [
    "runner.ts",
    "crypto.ts",
    "package.ts",
    "retrieve.ts",
    "sync.ts",
    "actions.ts",
    "settlement.ts",
    "web-chat.ts",
    "local-journal.ts",
    "local-web-chat.ts",
    "gateway.ts",
    "gateway-page.ts",
    "gateway-maintenance.ts",
    "offline.ts",
  ])
    cpSync(join(repository, "scripts/hybrid", file), join(output, file));
  for (const file of [
    "application/connectors",
    "application/protected-http-headers",
    "application/execution",
    "application/authorization",
    "infrastructure/http-egress",
    "infrastructure/http-capabilities",
    "infrastructure/http-request-proof",
    "infrastructure/development-auth",
  ]) {
    const target = join(output, "adapters", `${file}.js`);
    mkdirSync(dirname(target), { recursive: true });
    const compiler: typeof import("typescript") = createRequire(
      join(repository, "package.json"),
    )("typescript");
    writeFileSync(
      target,
      compiler.transpileModule(
        readFileSync(join(repository, "apps/api/src", `${file}.ts`), "utf8"),
        {
          compilerOptions: {
            target: compiler.ScriptTarget.ES2022,
            module: compiler.ModuleKind.ES2022,
          },
        },
      ).outputText,
    );
  }
  writeFileSync(
    join(output, "adapters.ts"),
    [
      'export { ConnectorClient, parseConnector } from "./adapters/application/connectors.js";',
      'export { EgressPolicy, ApprovedCustomerNetwork, PinnedTransport } from "./adapters/infrastructure/http-egress.js";',
      'export { TrustedExecutionService } from "./adapters/application/execution.js";',
      'export { HttpCapabilityExecutor } from "./adapters/infrastructure/http-capabilities.js";',
      'export { claimProofs } from "./adapters/infrastructure/development-auth.js";',
    ].join("\n"),
  );
  writeFileSync(
    join(output, "package.json"),
    JSON.stringify({
      name: "servinexa-hybrid-runtime-local",
      private: true,
      type: "module",
      engines: { node: ">=26 <27" },
    }),
  );
  const manifest = JSON.stringify({
    kind: "servinexa.runtime-package/1",
    abi: "servinexa-runtime/1",
    nodeMajor: 26,
    dependencies: Object.fromEntries([...copied].sort()),
    files: fileInventory(output),
  });
  writeFileSync(join(output, "runtime-manifest.json"), manifest);
  execFileSync("tar", [
    "-czf",
    `${output}.tar.gz`,
    "-C",
    dirname(output),
    output.split("/").at(-1)!,
  ]);
  return {
    runtimeDigest: hashBytes(manifest),
    archive: `${output}.tar.gz`,
    files: Object.keys(JSON.parse(manifest).files).length,
  };
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const output = process.argv[2];
  if (!output)
    throw new Error(
      "Usage: node scripts/hybrid/package.ts <new-output-directory>",
    );
  console.log(JSON.stringify(packageHybrid(output)));
}
