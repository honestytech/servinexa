import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { proveHybrid } from "../../scripts/hybrid/proof.ts";
import { runHybrid } from "../../scripts/hybrid/runner.ts";
import { fileInventory } from "../../scripts/hybrid/package.ts";

test("Runtime-only archive, durable checkpoint restore and signed rollback/revocation proof", () => {
  const output = resolve("scripts/hybrid-artifacts", `test-${randomUUID()}`);
  try {
    const report = proveHybrid(output);
    assert.equal(report.evidence.length, 6);
    const manifest = JSON.parse(
      readFileSync(join(output, "runtime/runtime-manifest.json"), "utf8"),
    );
    assert.deepEqual(
      Object.keys(manifest.dependencies)
        .filter((name) => name.startsWith("@servinexa/"))
        .sort(),
      ["@servinexa/contracts", "@servinexa/runtime"],
    );
    assert(
      !Object.keys(manifest.files).some((path) =>
        /(^|\/)(web|admin-web|apps|\.env)(\/|$)/.test(path),
      ),
    );
    const root = join(output, "extracted/runtime");
    const trust = join(output, "public-trust.json");
    const state = join(output, "state.json");
    writeFileSync(
      join(root, "crypto.ts"),
      "// deliberately damaged synthetic package",
    );
    assert.throws(() => runHybrid(["status", trust, state], root), /integrity/);
  } finally {
    rmSync(output, { recursive: true, force: true });
  }
});

test("package inventory rejects symlinks", () => {
  const output = resolve(
    "scripts/hybrid-artifacts",
    `inventory-${randomUUID()}`,
  );
  mkdirSync(output, { recursive: true });
  try {
    writeFileSync(join(output, "owned"), "synthetic");
    symlinkSync("owned", join(output, "link"));
    assert.throws(() => fileInventory(output), /symlinks/);
  } finally {
    rmSync(output, { recursive: true, force: true });
  }
});
