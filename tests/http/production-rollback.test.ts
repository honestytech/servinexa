import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { afterAll, expect, it } from "vitest";

mkdirSync("test-results", { recursive: true });
const directory = mkdtempSync(join("test-results", "production-rollback-"));
const deploy = readFileSync("scripts/deploy-production.sh", "utf8");
const source = deploy.match(
  /cat <<'SERVINEXA_ACTIVATION_PREFLIGHT'\n([\s\S]*?)\nSERVINEXA_ACTIVATION_PREFLIGHT/,
)?.[1];
if (!source) throw new Error("Host-supplied activation preflight is required");
afterAll(() => rmSync(directory, { recursive: true, force: true }));

it.each([0, 7, "lost"] as const)("holds or fails closed on the deployment mutex (%s)", (exitCode) => {
  const lock = deploy.match(/\n(acquire_deployment_lock\(\) \{[\s\S]*?\n\})/)?.[1];
  const guard = deploy.match(/\n(assert_deployment_lock\(\) \{[\s\S]*?\n\})/)?.[1];
  if (!lock || !guard) throw new Error("Production deployment mutex is required");
  const fixture = mkdtempSync(join(directory, "deployment-lock-"));
  const trace = resolve(fixture, "trace");
  writeFileSync(join(fixture, "package.json"), '{"type":"commonjs"}');
  writeFileSync(join(fixture, "docker"), `#!/usr/bin/env node
    const fs = require('node:fs');
    const input = require('node:readline').createInterface({ input: process.stdin });
    const append = value => fs.appendFileSync(process.env.FIXTURE_LOCK_TRACE, value + '\\n');
    let acquired = false;
    input.on('line', line => {
      if (!acquired) { acquired = true; append('acquired'); console.log('servinexa-deployment-locked'); }
      if (line === 'drop-session') { append('lost'); process.exit(79); }
      if (line === '\\\\q') { input.close(); process.stdin.destroy(); }
    });
    input.on('close', () => append('released'));
    setTimeout(() => process.exit(79), 5000).unref();
  `, { mode: 0o700 });
  const result = spawnSync("bash", ["-c", `set -euo pipefail
    ${lock}
    ${guard}
    fail() { printf '%s\\n' "$1" >&2; exit 1; }
    database=synthetic POSTGRES_USER=synthetic POSTGRES_DB=synthetic
    acquire_deployment_lock
    ${exitCode === "lost" ? `
      printf 'drop-session\\n' >&3
      while kill -0 "$deployment_lock_pid" 2>/dev/null; do sleep 0.01; done
      assert_deployment_lock
    ` : ""}
    printf 'preflight\\nup\\nreadiness\\n' >> "$FIXTURE_LOCK_TRACE"
    exit ${exitCode === "lost" ? 0 : exitCode}
  `], {
    encoding: "utf8", timeout: 10000,
    env: { ...process.env, PATH: resolve(fixture) + ":" + process.env.PATH, FIXTURE_LOCK_TRACE: trace },
  });
  expect(result.status, result.stderr).toBe(exitCode === "lost" ? 1 : exitCode);
  if (exitCode === "lost") {
    expect(result.stderr).toContain("Production deployment lock lost");
    expect(readFileSync(trace, "utf8").trim().split("\n")).toEqual(["acquired", "lost"]);
    return;
  }
  expect(readFileSync(trace, "utf8").trim().split("\n")).toEqual([
    "acquired", "preflight", "up", "readiness", "released",
  ]);
});

function invoke(
  environment: Record<string, string> = {},
  selected = ["false", "false", "false"],
  verifier?: string,
  currentAuthority = "disabled",
  transferVerifier?: string,
) {
  const image = mkdtempSync(join(directory, "retained-image-"));
  mkdirSync(join(image, "node_modules", "pg"), { recursive: true });
  mkdirSync(join(image, "dist", "config"), { recursive: true });
  mkdirSync(join(image, "dist", "bootstrap"), { recursive: true });
  mkdirSync(join(image, "dist", "infrastructure"), { recursive: true });
  writeFileSync(join(image, "package.json"), '{"type":"module"}');
  writeFileSync(
    join(image, "node_modules", "pg", "package.json"),
    '{"type":"module","exports":"./index.js"}',
  );
  writeFileSync(
    join(image, "node_modules", "pg", "index.js"),
    `
    export class Pool {
      async query(sql) {
        if (process.env.FIXTURE_DATABASE_ERROR)
          throw Object.assign(new Error('Synthetic schema query failure'), {code:'42P01'});
        if (sql.includes("to_regclass('servinexa_meta_number_transfers')"))
          return {rows:[{transfers:process.env.FIXTURE_TRANSFER_HISTORY ? 'number_transfers' : null}]};
        if (sql.includes('FROM servinexa_meta_number_transfers'))
          return {rows:process.env.FIXTURE_TRANSFER_HISTORY === 'present' ? [{present:1}] : []};
        if (sql.includes("to_regclass('servinexa_production_scoped_grants')"))
          return {rows:[{grants:process.env.FIXTURE_TABLES === 'absent' ? null : 'scoped_grants'}]};
        if (sql.includes('FROM servinexa_production_scoped_grants'))
          return {rows:process.env.FIXTURE_GRANT_STATE ? [{present:1}] : []};
        if (sql.includes("to_regclass('servinexa_production_workspace_suspensions')"))
          return {rows:[{suspensions:process.env.FIXTURE_TABLES === 'absent' ? null : 'workspace_suspensions'}]};
        if (sql.includes("FROM servinexa_production_workspace_suspensions WHERE state='suspended'"))
          return {rows:process.env.FIXTURE_SUSPENSION === 'suspended' ? [{present:1}] : []};
        throw new Error('Unexpected synthetic authority query');
      }
      async end() {}
    }
  `,
  );
  writeFileSync(
    join(image, "dist", "config", "production.js"),
    `
    export function productionConfig(env) {
      return {
        database:{},
        ...(env.FIXTURE_SCOPED_CONFIG ? {scopedActivation:true} : {}),
        ...(env.FIXTURE_MANAGED_CONFIG ? {managedMeta:{}} : {}),
        ...(env.FIXTURE_ONBOARDING_CONFIG ? {metaOnboarding:{}} : {}),
        ...(env.FIXTURE_TRANSFER_CONFIG ? {metaNumberTransfers:true,metaWebhookIngress:{accounts:[]}} : {})
      };
    }
  `,
  );
  if (verifier !== undefined)
    writeFileSync(
      join(image, "dist", "bootstrap", "production-activation-schema.js"),
      verifier,
    );
  if (transferVerifier !== undefined)
    writeFileSync(
      join(image, "dist", "infrastructure", "meta-number-transfer.js"),
      transferVerifier,
    );
  const env = { ...process.env };
  for (const key of Object.keys(env))
    if (
      /^SERVINEXA_(?:SCOPED_ACTIVATION|MANAGED_META|META_ONBOARDING|META_NUMBER_TRANSFERS)(?:_|$)/.test(
        key,
      )
    )
      delete env[key];
  return spawnSync(
    process.execPath,
    ["--input-type=module", "-e", source!, ...selected, currentAuthority],
    {
      cwd: resolve(image),
      env: { ...env, ...environment },
      encoding: "utf8",
      timeout: 10000,
    },
  );
}

it.each([
  { FIXTURE_TRANSFER_HISTORY: "present" },
  { SERVINEXA_META_NUMBER_TRANSFERS: "approved" },
  { SERVINEXA_META_NUMBER_TRANSFERS_APPROVED: "synthetic-deployment" },
])("rejects a target that cannot enforce existing or explicitly requested number transfers (%j)", (environment) => {
  const result = invoke(environment);
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain("Persisted number transfers require an enforcing target image");
});
it("allows a pre-transfer image with an empty journal but verifies configured mappings in an enforcing target", () => {
  expect(invoke({ FIXTURE_TRANSFER_HISTORY: "empty" }).status).toBe(0);
  const result = invoke(
    { FIXTURE_TRANSFER_HISTORY: "present", FIXTURE_TRANSFER_CONFIG: "true" },
    undefined, undefined, "disabled",
    `export async function verifyMetaNumberTransferSchema() {}
     export class PostgresMetaNumberTransfers {
       async verifyConfiguration() { process.stdout.write('transfer-configuration-verified'); }
     }`,
  );
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toBe("transfer-configuration-verified");
});
it.each(["absent", "empty"])(
  "retains feature-off rollback to a pre-PR image with %s scoped tables",
  (tables) => {
    const result = invoke({ FIXTURE_TABLES: tables });
    expect(result.status, result.stderr).toBe(0);
  },
);
it.each(["active", "denied", "revoked", "expired"])(
  "rejects a pre-PR image when any %s grant/tombstone remains",
  (state) => {
    const result = invoke({ FIXTURE_GRANT_STATE: state });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain(
      "Persisted scoped authority cannot be bypassed",
    );
  },
);
it.each([
  undefined,
  "export async function verifyProductionActivationSchemas() {}",
])(
  "rejects a non-enforcing target with empty tables while the current API enables authority (%s)",
  (verifier) => {
    const result = invoke({}, undefined, verifier, "enabled");
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("Current API authority must be quiesced");
  },
);
it("allows an enforcing target while the current API enables authority", () => {
  const result = invoke(
    { FIXTURE_SCOPED_CONFIG: "true" },
    undefined,
    "export async function verifyProductionActivationSchemas() { process.stdout.write('target-verified'); }",
    "enabled",
  );
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toBe("target-verified");
});
it("fails closed when the current API authority has not been inspected", () => {
  const result = invoke({}, undefined, undefined, "unknown");
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain(
    "Explicit activation preflight requirements required",
  );
});
it("rejects suspended workspaces but allows an explicitly resumed workspace with no grants", () => {
  const blocked = invoke({ FIXTURE_SUSPENSION: "suspended" });
  expect(blocked.status).not.toBe(0);
  expect(blocked.stderr).toContain(
    "A suspended workspace requires its scoped authority gate",
  );
  expect(invoke({ FIXTURE_SUSPENSION: "active" }).status).toBe(0);
});
it.each([0, 1, 2])(
  "rejects an old target when feature %i was explicitly selected despite its config parser ignoring new options",
  (index) => {
    const selected = ["false", "false", "false"];
    selected[index] = "true";
    const result = invoke({}, selected);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain(
      "Target image cannot qualify the requested production authority",
    );
  },
);
it.each([
  { SERVINEXA_SCOPED_ACTIVATION: "policy" },
  { SERVINEXA_MANAGED_META: "approved" },
  { SERVINEXA_META_ONBOARDING: "enabled" },
  { SERVINEXA_SCOPED_ACTIVATION_APPROVED: "synthetic-approval" },
])(
  "does not let an old config parser silently discard requested authority %j",
  (environment) => {
    const result = invoke(environment);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("Target image cannot qualify");
  },
);
it("performs host-owned persisted-authority checks even if the target exposes a no-op verifier", () => {
  const result = invoke(
    { FIXTURE_GRANT_STATE: "revoked" },
    undefined,
    "export async function verifyProductionActivationSchemas() {}",
  );
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain(
    "Persisted scoped authority cannot be bypassed",
  );
});
it("does not treat a nested missing dependency as absence of the target verifier", () => {
  const result = invoke(
    {},
    undefined,
    `
    import './nested-verifier-dependency.js';
    export async function verifyProductionActivationSchemas() {}
  `,
  );
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain("ERR_MODULE_NOT_FOUND");
  expect(result.stderr).toContain("nested-verifier-dependency.js");
});
it("propagates database and target-schema errors instead of allowing an old-image fallback", () => {
  const database = invoke({ FIXTURE_DATABASE_ERROR: "true" });
  expect(database.status).not.toBe(0);
  expect(database.stderr).toContain("Synthetic schema query failure");
  const schema = invoke(
    {},
    undefined,
    `
    export async function verifyProductionActivationSchemas() {
      throw new Error('Synthetic target schema verification failure');
    }
  `,
  );
  expect(schema.status).not.toBe(0);
  expect(schema.stderr).toContain(
    "Synthetic target schema verification failure",
  );
});
it("still invokes the target verifier for a recognized requested feature", () => {
  const result = invoke(
    { FIXTURE_SCOPED_CONFIG: "true" },
    ["true", "false", "false"],
    "export async function verifyProductionActivationSchemas() { process.stdout.write('target-verified'); }",
  );
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toBe("target-verified");
});
