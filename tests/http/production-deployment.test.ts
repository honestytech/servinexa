import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterAll, expect, it } from "vitest";

mkdirSync("test-results", {recursive: true});
const directory = realpathSync(mkdtempSync(join("test-results", "servinexa-production-wrapper-")));
writeFileSync(join(directory, "package.json"), '{"type":"commonjs"}');
const envFile = join(directory, "production.env");
const google = join(directory, "google.json");
const values = {
  COMPOSE_PROJECT_NAME: "servinexa-fixture",
  DEPLOY_HOSTNAME: hostname(),
  GCP_PROJECT_ID: "synthetic-project",
  TARGET_PLATFORM: "linux/amd64",
  DEPLOY_ID: "servinexa-demo-storage-fixture",
  POSTGRES_DB: "servinexa_demo",
  POSTGRES_USER: "servinexa_demo",
  POSTGRES_VOLUME: "retained-fixture-postgres",
  POSTGRES_PASSWORD: "synthetic-password-" + randomBytes(32).toString("hex"),
  SERVINEXA_EXECUTION_KEY: randomBytes(32).toString("hex"),
  SERVINEXA_WHATSAPP_KEY: randomBytes(32).toString("hex"),
  SERVINEXA_GOOGLE_CONFIG_HOST: google,
  API_PORT: "8120",
  STUDIO_PORT: "3120",
  OPERATOR_PORT: "3122",
};
writeFileSync(google, "{}", { mode: 0o600 });
writeFileSync(
  join(directory, "docker"),
  `#!/usr/bin/env node
const fs = require('node:fs'), crypto = require('node:crypto');
const args = process.argv.slice(2);
if (args[0] === 'context') { console.log('unix:///synthetic.sock'); process.exit(0); }
if (args[0] === 'compose' && args[1] === 'version') { console.log(process.env.SERVINEXA_FIXTURE_COMPOSE_VERSION); process.exit(0); }
if (args[0] === 'compose') {
  if (args.includes('config') && process.env.SERVINEXA_FIXTURE_SNAPSHOT_TRACE) {
    const snapshot = process.env.SERVINEXA_NATIVE_HTTP_SECRETS_HOST;
    if (process.env.SERVINEXA_FIXTURE_REPLACE_SECRET) {
      fs.renameSync(process.env.SERVINEXA_FIXTURE_REPLACE_SECRET, process.env.SERVINEXA_FIXTURE_REPLACE_SECRET + '.before');
      fs.writeFileSync(process.env.SERVINEXA_FIXTURE_REPLACE_SECRET, 'SERVINEXA_OPERATION_SECRET_SYNTHETIC=unvalidated-replacement\\n', {mode:0o600});
    }
    fs.appendFileSync(process.env.SERVINEXA_FIXTURE_SNAPSHOT_TRACE, JSON.stringify({
      snapshot, digest: crypto.createHash('sha256').update(fs.readFileSync(snapshot)).digest('hex'),
      mode: fs.statSync(snapshot).mode & 0o777,
      directoryMode: fs.statSync(require('node:path').dirname(snapshot)).mode & 0o777, argv: args
    }) + '\\n');
    if (process.env.SERVINEXA_FIXTURE_CONFIG_FAILURE) process.exit(79);
  }
  process.exit(0);
}
process.exit(79);
`,
  { mode: 0o700 },
);
afterAll(() => rmSync(directory, { recursive: true, force: true }));
function invoke(
  action = "deploy",
  changes: Partial<typeof values> & Record<string, string> = {},
  options: string[] = [],
  environment: NodeJS.ProcessEnv = {},
  script = "scripts/deploy-production.sh",
) {
  writeFileSync(
    envFile,
    Object.entries({ ...values, ...changes })
      .map(([key, value]) => `${key}=${value}`)
      .join("\n"),
    { mode: 0o600 },
  );
  return execFileSync(
    "bash",
    [
      script,
      action,
      "--env-file",
      envFile,
      "--version",
      "20261110T083000Z-production-naming",
      "--dry-run",
      ...options,
    ],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: directory + ":" + process.env.PATH,
        DOCKER_HOST: "unix:///synthetic.sock",
        DOCKER_CONTEXT: "",
        SERVINEXA_FIXTURE_COMPOSE_VERSION: "2.30.0",
        TMPDIR: directory,
        ...environment,
      },
    },
  );
}
it("uses neutral retained images and existing external storage without migrating or replacing the database", () => {
  const output = invoke();
  expect(output).toContain("--project-name servinexa-fixture");
  expect(output).toContain("compose.gcp.servinexa.yml");
  expect(output).toContain("servinexa-api:20261110T083000Z-production-naming");
  expect(output).toContain("volume inspect retained-fixture-postgres");
  expect(output).toContain("verifyDeploymentSchema");
  expect(output).toContain("verifyGoogleSchema");
  expect(output).toContain("verifyProductionSchema");
  expect(output).toContain("verifySandboxSchema");
  expect(output).toContain("verifyBillingSchema");
  expect(output).toContain(
    "up -d --no-deps --no-build --pull never api studio operator",
  );
  expect(output).not.toContain("servinexa-demo-api");
  expect(output).not.toContain("provision");
  expect(output).not.toContain("up -d database");
  for (const secret of [
    values.POSTGRES_PASSWORD,
    values.SERVINEXA_EXECUTION_KEY,
    values.SERVINEXA_WHATSAPP_KEY,
  ])
    expect(output).not.toContain(secret);
});
it("selects transfer enforcement only with explicit durable ingress and never performs a transfer", () => {
  expect(() => invoke("deploy", {}, ["--meta-number-transfers"])).toThrow();
  const ingress = join(directory, "transfer-ingress.json");
  writeFileSync(ingress, "{}", { mode: 0o600 });
  const output = invoke("deploy", {}, [
    "--meta-webhook-ingress-config", ingress, "--meta-number-transfers",
  ]);
  expect(output).toContain("compose.gcp.meta-number-transfers.yml");
  expect(output).toContain("verifyMetaNumberTransferSchema");
  expect(output).not.toContain("transfer-meta-number.js");
});
it("forwards opaque native action secrets through a protected raw environment file without logging their values", () => {
  const ingress = join(directory, "secret-ingress.json");
  const workflow = join(directory, "secret-workflow.json");
  const secrets = join(directory, "native-actions.env");
  const value = 'synthetic-$LITERAL-"quoted"-\\backslash#not-a-comment';
  for (const file of [ingress, workflow]) writeFileSync(file, "{}", { mode: 0o600 });
  writeFileSync(secrets, "SERVINEXA_OPERATION_SECRET_SYNTHETIC=" + value + "\n", { mode: 0o600 });
  const options = [
    "--meta-webhook-ingress-config", ingress, "--meta-workflow-config", workflow,
    "--native-http-secrets", secrets,
  ];
  const output = invoke("deploy", {}, options);
  expect(output).toContain("compose.gcp.native-http-secrets.yml");
  expect(output).not.toContain(value);
  for (const suffix of ["2FA_KEY", "A".repeat(100)]) {
    writeFileSync(secrets, "SERVINEXA_OPERATION_SECRET_" + suffix + "=" + value + "\n");
    expect(invoke("deploy", {}, options)).not.toContain(value);
  }
  writeFileSync(secrets, "SERVINEXA_OPERATION_SECRET_SYNTHETIC=" + value + "\n");
  expect(() => invoke("deploy", {}, ["--native-http-secrets", secrets])).toThrow();
  expect(() => invoke("deploy", {}, options, { SERVINEXA_FIXTURE_COMPOSE_VERSION: "2.29.9" })).toThrow();
  expect(() => invoke("deploy", { SERVINEXA_OPERATION_SECRET_SYNTHETIC: "conflicting" }, options)).toThrow();
  for (const content of [
    "",
    "POSTGRES_PASSWORD=forbidden\n",
    "SERVINEXA_OPERATION_SECRET_SYNTHETIC=one\nSERVINEXA_OPERATION_SECRET_SYNTHETIC=two\n",
    "SERVINEXA_OPERATION_SECRET_SYNTHETIC=contains\0nul\n",
    "SERVINEXA_OPERATION_SECRET_SYNTHETIC=contains\rcarriage-return\n",
  ]) {
    writeFileSync(secrets, content);
    expect(() => invoke("deploy", {}, options)).toThrow();
  }
  writeFileSync(secrets, "SERVINEXA_OPERATION_SECRET_SYNTHETIC=value\n");
  chmodSync(secrets, 0o644);
  expect(() => invoke("deploy", {}, options)).toThrow();
});
it("uses only the validated private snapshot even if the original is replaced before Compose reads it, and removes it afterward", () => {
  const ingress = join(directory, "snapshot-ingress.json"), workflow = join(directory, "snapshot-workflow.json");
  const secrets = join(directory, "snapshot-native.env"), trace = join(directory, "snapshot-trace");
  for (const file of [ingress, workflow]) writeFileSync(file, "{}", {mode: 0o600});
  const content = 'SERVINEXA_OPERATION_SECRET_SYNTHETIC=owned-$literal-"opaque"\\\\bytes#value\n';
  writeFileSync(secrets, content, {mode: 0o600});
  const options = ["--meta-webhook-ingress-config", ingress, "--meta-workflow-config", workflow, "--native-http-secrets", secrets];
  const output = invoke("deploy", {}, options, {
    SERVINEXA_FIXTURE_COMPOSE_VERSION: "5.7.0", SERVINEXA_FIXTURE_SNAPSHOT_TRACE: trace,
    SERVINEXA_FIXTURE_REPLACE_SECRET: secrets,
  });
  const captured = JSON.parse(readFileSync(trace, "utf8").trim()) as {snapshot: string; digest: string; mode: number};
  expect(captured.snapshot).not.toBe(secrets);
  expect(captured.mode).toBe(0o400);
  expect(captured.digest).toBe(createHash("sha256").update(content).digest("hex"));
  expect(readFileSync(secrets, "utf8")).toContain("unvalidated-replacement");
  expect(existsSync(captured.snapshot)).toBe(false);
  expect(existsSync(dirname(captured.snapshot))).toBe(false);
  expect(output + readFileSync(trace, "utf8")).not.toContain(content.split("=")[1]!.trim());
});
it("removes the validated snapshot when subsequent Compose validation fails", () => {
  const ingress = join(directory, "failed-snapshot-ingress.json"), workflow = join(directory, "failed-snapshot-workflow.json");
  const secrets = join(directory, "failed-native.env"), trace = join(directory, "failed-snapshot-trace");
  for (const file of [ingress, workflow]) writeFileSync(file, "{}", {mode: 0o600});
  writeFileSync(secrets, "SERVINEXA_OPERATION_SECRET_SYNTHETIC=owned-failed-value\n", {mode: 0o600});
  expect(() => invoke("rollback", {}, [
    "--meta-webhook-ingress-config", ingress, "--meta-workflow-config", workflow, "--native-http-secrets", secrets,
  ], {SERVINEXA_FIXTURE_SNAPSHOT_TRACE: trace, SERVINEXA_FIXTURE_CONFIG_FAILURE: "true"})).toThrow();
  const captured = JSON.parse(readFileSync(trace, "utf8").trim()) as {snapshot: string};
  expect(existsSync(dirname(captured.snapshot))).toBe(false);
});
it("deploys from a read-only release using only an external owner-private runtime snapshot and cleans raw secrets", () => {
  const release = join(directory, "read-only-release"), runtime = join(directory, "volatile-runtime-fixture");
  mkdirSync(join(release, "scripts"), {recursive: true, mode: 0o700});
  mkdirSync(runtime, {mode: 0o700});
  const script = join(release, "scripts", "deploy-production.sh");
  writeFileSync(script, readFileSync("scripts/deploy-production.sh"), {mode: 0o400});
  const ingress = join(directory, "readonly-ingress.json"), workflow = join(directory, "readonly-workflow.json");
  const secrets = join(directory, "readonly-native.env"), trace = join(directory, "readonly-trace");
  const content = "SERVINEXA_OPERATION_SECRET_SYNTHETIC=owned-readonly-literal-value\n";
  for (const file of [ingress, workflow]) writeFileSync(file, "{}", {mode: 0o600});
  writeFileSync(secrets, content, {mode: 0o600});
  chmodSync(join(release, "scripts"), 0o500);
  chmodSync(release, 0o500);
  try {
    const output = invoke("deploy", {}, [
      "--meta-webhook-ingress-config", ingress, "--meta-workflow-config", workflow, "--native-http-secrets", secrets,
    ], {TMPDIR: runtime, SERVINEXA_FIXTURE_SNAPSHOT_TRACE: trace, deployment_lock_directory: release}, script);
    const captured = JSON.parse(readFileSync(trace, "utf8").trim()) as {
      snapshot: string; digest: string; directoryMode: number;
    };
    expect(captured.snapshot.startsWith(runtime + "/")).toBe(true);
    expect(captured.snapshot.startsWith(release + "/")).toBe(false);
    expect(captured.directoryMode).toBe(0o700);
    expect(captured.digest).toBe(createHash("sha256").update(content).digest("hex"));
    expect(existsSync(captured.snapshot)).toBe(false);
    expect(readdirSync(runtime)).toEqual([]);
    expect(readdirSync(release)).toEqual(["scripts"]);
    expect(output + readFileSync(trace, "utf8")).not.toContain("owned-readonly-literal-value");
  } finally { chmodSync(release, 0o700); chmodSync(join(release, "scripts"), 0o700); }
});
const runtimeSource = readFileSync("scripts/deploy-production.sh", "utf8")
  .match(/<<'SERVINEXA_DEPLOYMENT_RUNTIME'\n([\s\S]*?)\nSERVINEXA_DEPLOYMENT_RUNTIME/)?.[1];
if (!runtimeSource) throw new Error("Volatile deployment runtime allocation is required");
it.each(["symlink", "writable"] as const)("rejects an unsafe dry-run runtime directory: %s", kind => {
  const fixture = realpathSync(mkdtempSync(join(directory, "unsafe-runtime-")));
  let runtime = fixture;
  if (kind === "symlink") {
    runtime = fixture + "-link";
    symlinkSync(fixture, runtime);
  } else chmodSync(fixture, 0o777);
  const result = spawnSync("python3", ["-", "true"], {
    input: runtimeSource, encoding: "utf8", timeout: 5000,
    env: {...process.env, TMPDIR: runtime},
  });
  expect(result.status).not.toBe(0);
  expect(result.stdout).toBe("");
  expect(readdirSync(fixture)).toEqual([]);
});
it.each(["tmpfs", "ext4"] as const)("live deployment ignores TMPDIR and requires volatile /run storage: %s", filesystem => {
  const fixture = realpathSync(mkdtempSync(join(directory, "runtime-policy-")));
  const result = spawnSync("python3", ["-", "false"], {
    input: `
import builtins, io, os, sys
sys.platform = "linux"
os.umask(0o777)
real_open, real_stat, real_file = os.open, os.stat, builtins.open
fixture_runtime = os.environ["FIXTURE_VOLATILE_RUNTIME"]
def pinned_open(path, flags, *args, **kwargs):
    return real_open(fixture_runtime, flags) if path == "run" and "dir_fd" in kwargs else real_open(path, flags, *args, **kwargs)
def named_stat(path, *args, **kwargs):
    return real_stat(fixture_runtime, *args, **kwargs) if path == "/run" else real_stat(path, *args, **kwargs)
def mountinfo(path, *args, **kwargs):
    return io.StringIO("10 1 0:27 / /run rw - ${filesystem} fixture rw\\n") if path == "/proc/self/mountinfo" else real_file(path, *args, **kwargs)
os.open, os.stat, builtins.open = pinned_open, named_stat, mountinfo
` + runtimeSource,
    encoding: "utf8", timeout: 5000,
    env: {...process.env, TMPDIR: directory, FIXTURE_VOLATILE_RUNTIME: fixture},
  });
  if (filesystem === "tmpfs") {
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout.trim()).toMatch(/^\/run\/servinexa-production-[a-f0-9]{32}$/);
    expect(readdirSync(fixture).map(name => statSync(join(fixture, name)).mode & 0o777)).toEqual([0o700]);
  } else {
    expect(result.status).not.toBe(0);
    expect(result.stdout).toBe("");
    expect(readdirSync(fixture)).toEqual([]);
  }
});
it("bounds the captured value rather than the assignment line at 4096 literal bytes", () => {
  const ingress = join(directory, "bounded-ingress.json"), workflow = join(directory, "bounded-workflow.json");
  const secrets = join(directory, "bounded-native.env");
  for (const file of [ingress, workflow]) writeFileSync(file, "{}", {mode: 0o600});
  const options = ["--meta-webhook-ingress-config", ingress, "--meta-workflow-config", workflow, "--native-http-secrets", secrets];
  for (const value of ["a".repeat(4095), "b".repeat(4096), "c".repeat(4095) + "="]) {
    writeFileSync(secrets, "SERVINEXA_OPERATION_SECRET_" + "A".repeat(100) + "=" + value + "\n", {mode: 0o600});
    expect(invoke("deploy", {}, options)).not.toContain(value);
  }
  writeFileSync(secrets, "SERVINEXA_OPERATION_SECRET_SYNTHETIC=" + "d".repeat(4097) + "\n");
  expect(() => invoke("deploy", {}, options)).toThrow();
});
it("refuses symlinks, hard links and a writable or non-private source ancestry", () => {
  const ingress = join(directory, "protected-ingress.json"), workflow = join(directory, "protected-workflow.json");
  const secrets = join(directory, "protected-native.env"), linked = join(directory, "linked-native.env");
  for (const file of [ingress, workflow]) writeFileSync(file, "{}", {mode: 0o600});
  writeFileSync(secrets, "SERVINEXA_OPERATION_SECRET_SYNTHETIC=owned-private-value\n", {mode: 0o600});
  const options = (path: string) => ["--meta-webhook-ingress-config", ingress, "--meta-workflow-config", workflow, "--native-http-secrets", path];
  symlinkSync(secrets, linked);
  expect(() => invoke("deploy", {}, options(linked))).toThrow();
  rmSync(linked);
  linkSync(secrets, linked);
  expect(() => invoke("deploy", {}, options(secrets))).toThrow();
  rmSync(linked);
  const shared = join(directory, "shared"), privateChild = join(shared, "private");
  mkdirSync(privateChild, {recursive: true, mode: 0o700});
  const nested = join(privateChild, "native.env");
  writeFileSync(nested, readFileSync(secrets), {mode: 0o600});
  chmodSync(shared, 0o777);
  expect(() => invoke("deploy", {}, options(nested))).toThrow();
  chmodSync(shared, 0o700);
  chmodSync(privateChild, 0o755);
  expect(() => invoke("deploy", {}, options(nested))).toThrow();
});
const snapshotSource = readFileSync("scripts/deploy-production.sh", "utf8")
  .match(/<<'SERVINEXA_NATIVE_SECRET_SNAPSHOT'\n([\s\S]*?)\nSERVINEXA_NATIVE_SECRET_SNAPSHOT/)?.[1];
if (!snapshotSource) throw new Error("Secure native-secret snapshot admission is required");
function snapshotWith(prefix: string) {
  const fixture = realpathSync(mkdtempSync(join(directory, "native-admission-")));
  const source = join(fixture, "native.env"), output = join(fixture, "snapshot"), configuration = join(fixture, "production.env");
  mkdirSync(output, {mode: 0o700});
  writeFileSync(source, "SERVINEXA_OPERATION_SECRET_SYNTHETIC=owned-original-value\n", {mode: 0o600});
  writeFileSync(configuration, "DEPLOY_ID=servinexa-demo-synthetic\n", {mode: 0o600});
  const result = spawnSync("python3", ["-", source, output, configuration, resolve(".")], {
    input: prefix + "\n" + snapshotSource, encoding: "utf8", timeout: 5000,
  });
  return {result, output};
}
it.each(["file", "parent"] as const)("rejects an untrusted %s owner without requiring privileged fixture ownership changes", owner => {
  const {result, output} = snapshotWith(`
import os, stat, sys
from types import SimpleNamespace
real_fstat, real_stat = os.fstat, os.stat
parent_inode = real_stat(os.path.dirname(sys.argv[1])).st_ino
def changed(info):
    if ${owner === "file" ? "stat.S_ISREG(info.st_mode)" : "info.st_ino == parent_inode"}:
        fields = {name: getattr(info, name) for name in dir(info) if name.startswith("st_")}
        fields["st_uid"] = 4294967000
        return SimpleNamespace(**fields)
    return info
os.fstat = lambda *a, **k: changed(real_fstat(*a, **k))
os.stat = lambda *a, **k: changed(real_stat(*a, **k))
`);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("stable trusted owner-private");
  expect(existsSync(join(output, "native-http.env"))).toBe(false);
});
it("accepts a root-owned secret inside the trusted deployment user's private parent when invoked as root", () => {
  const {result, output} = snapshotWith(`
import os, stat, sys
from types import SimpleNamespace
real_fstat, real_stat = os.fstat, os.stat
target_inode = real_stat(sys.argv[2]).st_ino
def changed(info):
    if stat.S_ISREG(info.st_mode) or info.st_ino == target_inode:
        fields = {name: getattr(info, name) for name in dir(info) if name.startswith("st_")}
        fields["st_uid"] = 0
        return SimpleNamespace(**fields)
    return info
os.geteuid = lambda: 0
os.fstat = lambda *a, **k: changed(real_fstat(*a, **k))
os.stat = lambda *a, **k: changed(real_stat(*a, **k))
`);
  expect(result.status, result.stderr).toBe(0);
  expect(readFileSync(join(output, "native-http.env"), "utf8"))
    .toBe("SERVINEXA_OPERATION_SECRET_SYNTHETIC=owned-original-value\n");
});
it("rejects replacement between the directory-entry check and no-follow descriptor validation", () => {
  const {result, output} = snapshotWith(`
import os, sys
real_open = os.open
replaced = False
def opened(path, flags, *a, **k):
    global replaced
    if path == "native.env" and k.get("dir_fd") is not None and not replaced:
        replaced = True
        os.rename(sys.argv[1], sys.argv[1] + ".before")
        with open(sys.argv[1], "w") as stream:
            stream.write("SERVINEXA_OPERATION_SECRET_SYNTHETIC=unvalidated-replacement\\\\n")
        os.chmod(sys.argv[1], 0o600)
    return real_open(path, flags, *a, **k)
os.open = opened
`);
  expect(result.status).toBe(1);
  expect(result.stderr).not.toContain("unvalidated-replacement");
  expect(existsSync(join(output, "native-http.env"))).toBe(false);
});
it("keeps scalable activation opt-in and preflights authoritative schema without starting another worker", () => {
  const policy = join(directory, "owned-shared-policy.json");
  const managed = join(directory, "owned-managed-meta.json");
  const ingress = join(directory, "owned-managed-ingress.json");
  const workflow = join(directory, "owned-managed-workflow.json");
  for (const file of [policy, managed, ingress, workflow])
    writeFileSync(file, "{}", {mode: 0o600});
  const selected = [
    "--scoped-activation-policy", policy, "--managed-meta-config", managed,
    "--meta-webhook-ingress-config", ingress, "--meta-workflow-config", workflow,
  ];
  const output = invoke("deploy", {}, selected);
  expect(output).toContain("compose.gcp.scoped-activation.yml");
  expect(output).toContain("compose.gcp.managed-meta.yml");
  expect(output).toContain("verifyProductionActivationSchemas");
  expect(output).not.toContain("compose.gcp.meta-onboarding.yml");
  expect(output).not.toContain("provision");
  expect(output).not.toContain("createProductionPlatform");
  for (const options of [
    ["--managed-meta-config", managed], ["--meta-onboarding"],
    ["--scoped-activation-policy", policy, "--managed-meta-config", managed],
  ]) expect(() => invoke("deploy", {}, options)).toThrow();
  chmodSync(managed, 0o644);
  expect(() => invoke("deploy", {}, selected)).toThrow();
});
it("requires actual protected Embedded Signup settings and never prints credentials in dry-run output", () => {
  const policy = join(directory, "signup-policy.json");
  const managed = join(directory, "signup-template.json");
  const ingress = join(directory, "signup-ingress.json");
  const workflow = join(directory, "signup-workflow.json");
  for (const file of [policy, managed, ingress, workflow])
    writeFileSync(file, "{}", {mode: 0o600});
  const selected = [
    "--scoped-activation-policy", policy, "--managed-meta-config", managed,
    "--meta-webhook-ingress-config", ingress, "--meta-workflow-config", workflow, "--meta-onboarding",
  ];
  expect(() => invoke("deploy", {}, selected)).toThrow();
  const secret = randomBytes(32).toString("hex");
  const settings = {
    SERVINEXA_META_ONBOARDING_APPROVAL_REFERENCE: "owned-approval",
    SERVINEXA_META_ONBOARDING_APP_ID: "123456",
    SERVINEXA_META_ONBOARDING_LOGIN_CONFIGURATION_ID: "234567",
    SERVINEXA_META_ONBOARDING_APP_SECRET: secret,
    SERVINEXA_META_ONBOARDING_DEBUG_TOKEN: "synthetic-debug-" + secret,
    SERVINEXA_META_ONBOARDING_GRAPH_VERSION: "v27.0",
    SERVINEXA_META_ONBOARDING_GRAPH_ADDRESSES: "8.8.8.8",
    SERVINEXA_META_ONBOARDING_STUDIO_ORIGIN: "https://owned.example.test",
  };
  const output = invoke("deploy", settings, selected);
  expect(output).toContain("compose.gcp.meta-onboarding.yml");
  expect(output).not.toContain(secret);
});
it("rejects foreign storage, demo project naming, duplicate ports and a wrong host", () => {
  for (const change of [
    { POSTGRES_DB: "jobalertPRODdb" },
    { COMPOSE_PROJECT_NAME: "servinexa-demo-fixture" },
    { API_PORT: values.STUDIO_PORT },
    { DEPLOY_HOSTNAME: "not-the-approved-host" },
  ])
    expect(() => invoke("deploy", change)).toThrow();
});
it("has no legacy, build, migration or provider-enabling entry point", () => {
  for (const action of ["build", "migrate"])
    expect(() => invoke(action)).toThrow();
  for (const options of [
    ["--stack", "legacy"],
    ["--public-website-chat"],
    ["--meta-config", google],
  ])
    expect(() => invoke("deploy", {}, options)).toThrow();
  expect(invoke("rollback")).toContain("Production rollback accepted");
});
it("requires explicit public-origin acceptance without silently changing Nginx or weakening Google access", () => {
  expect(invoke("deploy", {}, ["--public-homepage"])).toContain(
    "check-public-origin.sh",
  );
  expect(invoke()).not.toContain("check-public-origin.sh");
  expect(() => invoke("rollback", {}, ["--public-homepage"])).toThrow();
});
it("includes the review overlay only with an explicitly protected configuration", () => {
  const review = join(directory, "review.json");
  const secret = "synthetic-review-secret-not-output";
  writeFileSync(review, JSON.stringify({ accessToken: secret }), {
    mode: 0o600,
  });
  expect(invoke()).not.toContain("compose.gcp.whatsapp-review.yml");
  const output = invoke("deploy", {}, ["--whatsapp-review-config", review]);
  expect(output).toContain("compose.gcp.whatsapp-review.yml");
  expect(output).toContain("verifyWhatsAppReviewSchema");
  expect(output).toContain("c.whatsAppReview");
  expect(output).not.toContain(secret);
  chmodSync(review, 0o644);
  expect(() =>
    invoke("deploy", {}, ["--whatsapp-review-config", review]),
  ).toThrow();
  expect(() =>
    invoke("deploy", {}, ["--whatsapp-review-config", "relative.json"]),
  ).toThrow();
});
it("includes callback verification only with an explicitly selected protected configuration", () => {
  const webhook = join(directory, "webhook.json");
  const secret = randomBytes(32).toString("hex");
  writeFileSync(
    webhook,
    JSON.stringify({
      purpose: "meta-webhook-verification",
      appSlot: "servinexa-connect",
      verifyToken: secret,
    }),
    { mode: 0o600 },
  );
  expect(invoke()).not.toContain("compose.gcp.meta-webhook.yml");
  const output = invoke("deploy", {}, ["--meta-webhook-config", webhook]);
  expect(output).toContain("compose.gcp.meta-webhook.yml");
  expect(output).not.toContain("compose.gcp.meta-pilot");
  expect(output).not.toContain(secret);
  chmodSync(webhook, 0o644);
  expect(() =>
    invoke("deploy", {}, ["--meta-webhook-config", webhook]),
  ).toThrow();
  expect(() =>
    invoke("deploy", {}, ["--meta-webhook-config", "relative.json"]),
  ).toThrow();
});
it("selects shared ingress only explicitly and preflights its schema without provisioning or enabling a worker", () => {
  const webhook = join(directory, "shared-webhook.json");
  writeFileSync(webhook, "{}", { mode: 0o600 });
  expect(invoke()).not.toContain("compose.gcp.meta-webhook-ingress.yml");
  const output = invoke("deploy", {}, [
    "--meta-webhook-ingress-config",
    webhook,
  ]);
  expect(output).toContain("compose.gcp.meta-webhook-ingress.yml");
  expect(output).toContain("verifyMetaWebhookSchema");
  expect(output).toContain("verifyProviderSchema");
  expect(output).not.toContain("meta-server");
  expect(output).not.toContain("provisionMetaWebhookSchema");
  expect(() =>
    invoke("deploy", {}, [
      "--meta-webhook-config",
      webhook,
      "--meta-webhook-ingress-config",
      webhook,
    ]),
  ).toThrow();
});
it("requires a separate protected workflow configuration and shared ingress before selecting Studio execution", () => {
  const ingress = join(directory, "meta-workflow-ingress.json");
  const workflow = join(directory, "meta-workflow.json");
  writeFileSync(ingress, "{}", { mode: 0o600 });
  writeFileSync(workflow, "{}", { mode: 0o600 });
  expect(() =>
    invoke("deploy", {}, ["--meta-workflow-config", workflow]),
  ).toThrow();
  const output = invoke("deploy", {}, [
    "--meta-webhook-ingress-config",
    ingress,
    "--meta-workflow-config",
    workflow,
  ]);
  expect(output).toContain("compose.gcp.meta-workflow.yml");
  expect(output).toContain("verifyMetaWorkflowSchema");
  expect(output).not.toContain("provisionMetaWorkflowSchema");
  expect(output).not.toContain("MetaWorkflowWorker");
  chmodSync(workflow, 0o644);
  expect(() =>
    invoke("deploy", {}, [
      "--meta-webhook-ingress-config",
      ingress,
      "--meta-workflow-config",
      workflow,
    ]),
  ).toThrow();
});
