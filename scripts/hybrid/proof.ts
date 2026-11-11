import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalJson, digest, parseJson } from "@servinexa/contracts";
import { fixture } from "../../tests/hybrid/fixtures.ts";
import { signHybrid } from "./crypto.ts";
import { packageHybrid } from "./package.ts";

/** Fully synthetic proof; keys exist in memory only and never grant external authority. */
export function proveHybrid(output: string) {
  output = resolve(output);
  if (existsSync(output)) throw new Error("Proof output must be new");
  mkdirSync(output, { recursive: true, mode: 0o700 });
  const packaged = packageHybrid(join(output, "runtime"));
  const extracted = join(output, "extracted");
  mkdirSync(extracted);
  execFileSync("tar", ["-xzf", packaged.archive, "-C", extracted]);
  const runner = join(extracted, "runtime", "runner.ts");
  const isolation = join(output, "module-isolation.mjs");
  writeFileSync(
    isolation,
    `
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
const root = ${JSON.stringify(join(extracted, "runtime") + "/")};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const result = nextResolve(specifier, context);
    if (!result.url.startsWith("node:") &&
        !(result.url.startsWith("file:") && fileURLToPath(result.url).startsWith(root)))
      throw new Error("Non-package module refused");
    return result;
  }
});
`,
  );
  const negative = spawnSync(
    process.execPath,
    [
      "--import",
      isolation,
      "--input-type=module",
      "-e",
      `import(${JSON.stringify(fileURLToPath(import.meta.url))})`,
    ],
    { cwd: extracted, encoding: "utf8", env: { PATH: "/usr/bin:/bin" } },
  );
  assert.notEqual(negative.status, 0);
  assert.match(negative.stderr, /Non-package module refused/);
  const f = fixture(packaged.runtimeDigest, Math.floor(Date.now() / 1000));
  function file(name: string, value: unknown) {
    const path = join(output, name);
    writeFileSync(path, canonicalJson(value, false), { mode: 0o600 });
    return path;
  }
  const trust = file("public-trust.json", f.trustFile);
  const enrollment = file("enrollment.json", f.enrollment);
  const authority = file("authority.json", f.authority);
  const release = file("release.json", f.signedRelease);
  const payload = file("payload.json", f.payload);
  const input = file("input.json", { type: "selection", choice_id: "1" });
  const state = join(output, "state.json");
  const evidence: string[] = [];
  function invoke(
    command: string,
    inputs: string[] = [],
    statePath = state,
    success = true,
  ) {
    const result = spawnSync(
      process.execPath,
      ["--import", isolation, runner, command, trust, statePath, ...inputs],
      {
        cwd: extracted,
        encoding: "utf8",
        env: { PATH: "/usr/bin:/bin" },
      },
    );
    if (success) {
      assert.equal(result.status, 0, `${command}: ${result.stderr}`);
      return parseJson(result.stdout) as Record<string, unknown>;
    }
    assert.equal(result.status, 1, `${command} should fail closed`);
    return null;
  }
  invoke("enroll", [enrollment, authority]);
  invoke("install", [release, payload]);
  assert.equal(invoke("start")!.status, "waiting");
  const checkpointBackup = join(output, "checkpoint-backup.json");
  cpSync(state, checkpointBackup, { errorOnExist: true, force: false });
  const before = readFileSync(state, "utf8");
  invoke(
    "step",
    [file("invalid-input.json", { type: "selection", choice_id: "missing" })],
    state,
    false,
  );
  assert.equal(readFileSync(state, "utf8"), before);
  assert.equal(invoke("step", [input])!.status, "completed");
  evidence.push(
    "extracted archive executes canonical Runtime with module resolution restricted to packaged files; out-of-package negative control refused",
  );
  evidence.push("invalid input preserves last durable checkpoint");

  const recoveredState = join(output, "recovered-state.json");
  cpSync(checkpointBackup, recoveredState, {
    errorOnExist: true,
    force: false,
  });
  assert.equal(invoke("step", [input], recoveredState)!.status, "completed");
  const original = parseJson(readFileSync(state, "utf8")) as Record<
    string,
    unknown
  >;
  const recovered = parseJson(readFileSync(recoveredState, "utf8")) as Record<
    string,
    unknown
  >;
  assert.equal(
    canonicalJson(original.checkpoint),
    canonicalJson(recovered.checkpoint),
  );
  evidence.push(
    "fresh process restores synthetic waiting checkpoint and reaches identical completed state",
  );

  const forward = signHybrid(
    {
      ...f.release,
      sequence: 2,
      publicationSequence: 2,
      publicationId: "publication-2",
      releaseId: "release-2",
    },
    f.releaseKey.privateKey,
  );
  invoke("install", [file("forward.json", forward), payload]);
  const rollback = signHybrid(
    {
      ...f.release,
      sequence: 3,
      releaseId: "rollback-3",
      mode: "rollback" as const,
      rollbackFrom: digest(forward),
    },
    f.releaseKey.privateKey,
  );
  invoke("install", [file("rollback.json", rollback), payload]);
  invoke("install", [release, payload], state, false);
  evidence.push(
    "newly signed exact-source rollback succeeds and stale release replay is refused after rollback",
  );

  // Signed but already expired: no waiting for wall-clock expiry in the proof.
  const expiredRelease = signHybrid(
    {
      ...f.release,
      sequence: 4,
      publicationSequence: 4,
      releaseId: "expired-4",
      issuedAt: f.now - 10,
      expiresAt: f.now - 1,
    },
    f.releaseKey.privateKey,
  );
  invoke(
    "install",
    [file("expired-release.json", expiredRelease), payload],
    state,
    false,
  );
  const revoked = signHybrid(
    {
      ...f.auth,
      sequence: 2,
      revokedReleaseIds: ["rollback-3"],
    },
    f.root.privateKey,
  );
  invoke("refresh", [file("revocation.json", revoked)]);
  invoke("start", [], state, false);
  evidence.push(
    "expired release is refused; durable revocation refresh disables current execution",
  );

  mkdirSync(`${state}.lock`);
  try {
    invoke("status", [], state, false);
  } finally {
    // Only the explicit proof-owned lock is removed.
    execFileSync("rmdir", [`${state}.lock`]);
  }
  writeFileSync(`${state}.next`, "synthetic interrupted write", {
    mode: 0o600,
  });
  invoke("status", [], state, false);
  evidence.push(
    "exclusive lock and interrupted-write marker refuse unsafe recovery",
  );
  const report = {
    qualification:
      "local synthetic Runtime-only proof; not customer installation or production qualification",
    runtimeDigest: packaged.runtimeDigest,
    archive: packaged.archive,
    packageFiles: packaged.files,
    evidence,
  };
  file("proof.json", report);
  return report;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const output = process.argv[2];
  if (!output)
    throw new Error(
      "Usage: node scripts/hybrid/proof.ts <new-owned-proof-directory>",
    );
  console.log(JSON.stringify(proveHybrid(output), null, 2));
}
