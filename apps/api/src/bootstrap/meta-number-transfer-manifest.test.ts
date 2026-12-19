import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  chmodSync, linkSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { join, relative, resolve } from "node:path";
import { canonicalJson } from "@servinexa/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MetaNumberTransferManifest } from "../infrastructure/meta-number-transfer.js";
import {
  assertMetaNumberTransferDeploymentApproval, readMetaNumberTransferManifest, readMetaNumberTransferSourceIngress,
} from "./meta-number-transfer-manifest.js";

vi.mock("node:fs", async importOriginal => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {...actual, openSync: vi.fn(actual.openSync)};
});

const deployment = "servinexa-demo-owned-reader";
const manifest = (): MetaNumberTransferManifest => {
  const source = {
    tenantId: "owned-reader", applicationId: "1".repeat(32), connectionId: "2".repeat(32),
    revision: 1, wabaId: "456", phoneNumberId: "789",
  };
  return {
    schema_version: 1, purpose: "meta-number-transfer", deployment, appSlot: "owned-reader", appId: "123",
    source, destination: {...source, applicationId: "3".repeat(32), connectionId: "4".repeat(32), revision: 2},
    sourceProviderDigest: "a".repeat(64), destinationProviderDigest: "b".repeat(64),
    destinationBinding: {bindingId: "5".repeat(32), versionId: "6".repeat(32), fingerprint: "c".repeat(64)},
    approval: {reference: "owned-explicit-approval", approvedAt: 1000, expiresAt: 2000},
    minimumHeadroom: {events: 1, bytes: 1},
  };
};

describe("protected deployment-only Meta transfer manifest reader", () => {
  let directory: string, path: string, env: NodeJS.ProcessEnv;
  beforeEach(() => {
    directory = resolve(".meta-number-transfer-manifest-test-" + randomUUID());
    mkdirSync(directory, {mode: 0o700});
    directory = realpathSync(directory);
    path = join(directory, "transfer.json");
    writeFileSync(path, canonicalJson(manifest()), {mode: 0o600});
    env = {
      DEPLOY_ID: deployment, SERVINEXA_META_NUMBER_TRANSFER_APPROVED: deployment,
      SERVINEXA_META_NUMBER_TRANSFER_MANIFEST_FILE: path,
    };
  });
  afterEach(() => {
    vi.mocked(openSync).mockReset();
    vi.restoreAllMocks();
    rmSync(directory, {recursive: true, force: true});
  });

  it.each([0o400, 0o600])("reads only a canonical, deployment-bound, owner-private manifest with mode %s", mode => {
    chmodSync(path, mode);
    expect(readMetaNumberTransferManifest(env, deployment)).toEqual(manifest());
  });
  it.each([0o720, 0o702, 0o770, 0o777])("rejects a writable naming directory even when the file is private: %s", mode => {
    chmodSync(directory, mode);
    try { expect(() => readMetaNumberTransferManifest(env, deployment)).toThrow(); }
    finally { chmodSync(directory, 0o700); }
  });
  it("rejects a writable ancestor above an otherwise owner-private parent and manifest", () => {
    const parent = join(directory, "private"), nested = join(parent, "transfer.json");
    mkdirSync(parent, {mode: 0o700});
    writeFileSync(nested, canonicalJson(manifest()), {mode: 0o600});
    chmodSync(directory, 0o777);
    try {
      expect(() => readMetaNumberTransferManifest({
        ...env, SERVINEXA_META_NUMBER_TRANSFER_MANIFEST_FILE: nested,
      }, deployment)).toThrow();
    } finally { chmodSync(directory, 0o700); }
  });
  it.each(["manifest", "source"] as const)("rejects an ancestor replacement before the final %s open", async kind => {
    const actual = await vi.importActual<typeof import("node:fs")>("node:fs");
    const original = directory + "-original";
    if (kind === "source") writeFileSync(path, canonicalJson({
      purpose: "meta-webhook-ingress", appSlot: manifest().appSlot, appId: manifest().appId,
      appSecret: "1".repeat(32), verifyToken: "2".repeat(64), accounts: [manifest().source],
    }));
    const bytes = readFileSync(path);
    let replaced = false;
    vi.mocked(openSync).mockImplementation((entry, flags, mode) => {
      if (!replaced && String(entry).endsWith("/transfer.json")) {
        replaced = true;
        renameSync(directory, original);
        mkdirSync(directory, {mode: 0o700});
        writeFileSync(path, bytes, {mode: 0o600});
      }
      return actual.openSync(entry, flags, mode);
    });
    try {
      expect(() => kind === "manifest" ? readMetaNumberTransferManifest(env, deployment) :
        readMetaNumberTransferSourceIngress({
          ...env, SERVINEXA_META_NUMBER_TRANSFER_SOURCE_INGRESS_FILE: path,
          SERVINEXA_META_NUMBER_TRANSFER_SOURCE_INGRESS_APPROVED: deployment,
        }, deployment)).toThrow();
      expect(replaced).toBe(true);
    } finally {
      if (replaced) { rmSync(directory, {recursive: true, force: true}); renameSync(original, directory); }
    }
  });
  it.each(["missing", "relative", "nul", "directory", "symlink", "parent-symlink", "fifo"] as const)(
    "rejects an unsafe or non-regular manifest path: %s", kind => {
      let candidate = path;
      if (kind === "missing") candidate = join(directory, "missing");
      if (kind === "relative") candidate = relative(process.cwd(), path);
      if (kind === "nul") candidate += "\0owned";
      if (kind === "directory") candidate = directory;
      if (kind === "symlink") {
        candidate = join(directory, "linked.json");
        symlinkSync(path, candidate);
      }
      if (kind === "parent-symlink") {
        const linked = join(directory, "linked-directory");
        symlinkSync(directory, linked, "dir");
        candidate = join(linked, "transfer.json");
      }
      if (kind === "fifo") {
        candidate = join(directory, "owned-fifo");
        execFileSync("mkfifo", [candidate], {stdio: "pipe"});
      }
      expect(() => readMetaNumberTransferManifest({
        ...env, SERVINEXA_META_NUMBER_TRANSFER_MANIFEST_FILE: candidate,
      }, deployment)).toThrow("Protected canonical deployment-approved");
    },
  );
  it("rejects both names of a hard-linked manifest", () => {
    const linked = join(directory, "hard-linked.json");
    linkSync(path, linked);
    for (const candidate of [path, linked])
      expect(() => readMetaNumberTransferManifest({
        ...env, SERVINEXA_META_NUMBER_TRANSFER_MANIFEST_FILE: candidate,
      }, deployment)).toThrow();
  });
  it.each([0o644, 0o640, 0o610, 0o700, 0o200, 0o000])("rejects non-private or unreadable permissions %s", mode => {
    chmodSync(path, mode);
    expect(() => readMetaNumberTransferManifest(env, deployment)).toThrow();
  });
  it("rejects a manifest belonging to a different operating-system identity without changing file ownership", () => {
    const uid = process.getuid!();
    vi.spyOn(process, "getuid").mockReturnValue(uid + 1);
    expect(() => readMetaNumberTransferManifest(env, deployment)).toThrow();
  });
  it.each([0, 1, 32769])("rejects manifest size %s outside the protected read bounds", size => {
    writeFileSync(path, Buffer.alloc(size, 0x20));
    expect(() => readMetaNumberTransferManifest(env, deployment)).toThrow();
  });
  it.each([
    Buffer.from([0xc3, 0x28]),
    Buffer.from([0xf0, 0x80, 0x80, 0x80]),
    Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(canonicalJson(manifest()))]),
  ])("rejects invalid UTF-8 and noncanonical byte-order marks", bytes => {
    writeFileSync(path, bytes);
    expect(() => readMetaNumberTransferManifest(env, deployment)).toThrow();
  });
  it.each([
    () => JSON.stringify(manifest()),
    () => canonicalJson(manifest()) + "\n",
    () => " " + canonicalJson(manifest()),
    () => canonicalJson(manifest()).replace('"approvedAt":1000', '"approvedAt":1000.0'),
    () => canonicalJson(manifest()).replace('"appId"', '"\\u0061ppId"'),
    () => canonicalJson(manifest()).replace(/^\{/u, '{"schema_version":1,'),
  ])("rejects noncanonical or ambiguous JSON before any database work", text => {
    writeFileSync(path, text());
    expect(() => readMetaNumberTransferManifest(env, deployment)).toThrow();
  });
  it("rejects a canonical manifest naming a different deployment", () => {
    writeFileSync(path, canonicalJson({...manifest(), deployment: "servinexa-demo-another"}));
    expect(() => readMetaNumberTransferManifest(env, deployment)).toThrow();
  });
  it.each([
    {},
    {DEPLOY_ID: deployment},
    {DEPLOY_ID: deployment, SERVINEXA_META_NUMBER_TRANSFER_APPROVED: "servinexa-demo-another"},
    {DEPLOY_ID: "servinexa-demo-another", SERVINEXA_META_NUMBER_TRANSFER_APPROVED: deployment},
    {DEPLOY_ID: deployment, SERVINEXA_META_NUMBER_TRANSFER_SCHEMA_APPROVED: deployment},
  ])("requires the actual deployment and the separate transfer-action approval", approvals => {
    expect(() => readMetaNumberTransferManifest({
      ...approvals, SERVINEXA_META_NUMBER_TRANSFER_MANIFEST_FILE: path,
    }, deployment)).toThrow();
  });
  it.each(["schema", "transfer"] as const)("does not substitute %s approval from another deployment or command", operation => {
    const key = operation === "schema"
      ? "SERVINEXA_META_NUMBER_TRANSFER_SCHEMA_APPROVED" : "SERVINEXA_META_NUMBER_TRANSFER_APPROVED";
    const other = operation === "schema"
      ? "SERVINEXA_META_NUMBER_TRANSFER_APPROVED" : "SERVINEXA_META_NUMBER_TRANSFER_SCHEMA_APPROVED";
    expect(() => assertMetaNumberTransferDeploymentApproval({
      DEPLOY_ID: deployment, [key]: deployment,
    }, deployment, operation)).not.toThrow();
    for (const approvals of [
      {}, {DEPLOY_ID: deployment, [other]: deployment},
      {DEPLOY_ID: deployment, [key]: "servinexa-demo-another"},
      {DEPLOY_ID: "servinexa-demo-another", [key]: deployment},
      {DEPLOY_ID: "", [key]: ""},
    ]) expect(() => assertMetaNumberTransferDeploymentApproval(approvals, deployment, operation)).toThrow();
  });
  const sourceConfiguration = () => ({
    purpose: "meta-webhook-ingress", appSlot: manifest().appSlot, appId: manifest().appId,
    appSecret: "1".repeat(32), verifyToken: "2".repeat(64), accounts: [manifest().source],
  });
  const sourceApproval = (env: NodeJS.ProcessEnv, path: string): NodeJS.ProcessEnv => ({
    ...env, SERVINEXA_META_NUMBER_TRANSFER_SOURCE_INGRESS_FILE: path,
    SERVINEXA_META_NUMBER_TRANSFER_SOURCE_INGRESS_APPROVED: deployment,
  });
  it("never substitutes the prepared destination ingress for an absent source proof", () => {
    writeFileSync(path, canonicalJson({...sourceConfiguration(), accounts: [manifest().destination]}));
    expect(readMetaNumberTransferSourceIngress({
      ...env, SERVINEXA_META_WEBHOOK_CONFIG_FILE: path, SERVINEXA_META_WEBHOOK_APPROVED: deployment,
    }, deployment)).toBeUndefined();
  });
  it("reads the separately approved original source mount, not the prepared destination configuration", () => {
    const sourcePath = join(directory, "source.json"), original = sourceConfiguration();
    writeFileSync(sourcePath, JSON.stringify(original, null, 2), {mode: 0o400});
    writeFileSync(path, canonicalJson({...original, accounts: [manifest().destination]}));
    expect(readMetaNumberTransferSourceIngress(sourceApproval({
      ...env, SERVINEXA_META_WEBHOOK_CONFIG_FILE: path,
    }, sourcePath), deployment)).toEqual(original);
  });
  it.each(["missing-approval", "wrong-approval", "missing-file", "deployment", "action-approval"] as const)(
    "requires distinct deployment-bound source-proof approval: %s", change => {
      writeFileSync(path, canonicalJson(sourceConfiguration()));
      const approval = sourceApproval(env, path);
      if (change === "missing-approval") delete approval.SERVINEXA_META_NUMBER_TRANSFER_SOURCE_INGRESS_APPROVED;
      if (change === "wrong-approval") approval.SERVINEXA_META_NUMBER_TRANSFER_SOURCE_INGRESS_APPROVED = "another-deployment";
      if (change === "missing-file") delete approval.SERVINEXA_META_NUMBER_TRANSFER_SOURCE_INGRESS_FILE;
      if (change === "deployment") approval.DEPLOY_ID = "another-deployment";
      if (change === "action-approval") delete approval.SERVINEXA_META_NUMBER_TRANSFER_APPROVED;
      expect(() => readMetaNumberTransferSourceIngress(approval, deployment)).toThrow("Protected deployment-approved source");
    },
  );
  it.each(["symlink", "public", "oversized", "invalid-utf8", "verification-only", "duplicate-phone"] as const)(
    "applies protected-file and shared ingress admission to the source proof: %s", change => {
      let candidate = path;
      writeFileSync(path, canonicalJson(sourceConfiguration()));
      if (change === "symlink") {
        candidate = join(directory, "linked-source.json");
        symlinkSync(path, candidate);
      }
      if (change === "public") chmodSync(path, 0o644);
      if (change === "oversized") writeFileSync(path, " ".repeat(65537));
      if (change === "invalid-utf8") writeFileSync(path, Buffer.from([0xc3, 0x28]));
      if (change === "verification-only") writeFileSync(path, canonicalJson({
        purpose: "meta-webhook-verification", appSlot: "owned-reader", verifyToken: "2".repeat(64),
      }));
      if (change === "duplicate-phone") writeFileSync(path, canonicalJson({
        ...sourceConfiguration(), accounts: [manifest().source, manifest().destination],
      }));
      expect(() => readMetaNumberTransferSourceIngress(sourceApproval(env, candidate), deployment))
        .toThrow("Protected deployment-approved source");
    },
  );
});
