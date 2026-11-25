import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyBackupExpiry,
  checkRestoreReconciliation,
  planBackupExpiry,
  type BackupPolicy,
  type RestoreReconciliation,
} from "../../scripts/privacy-backup-policy.ts";

const now = 2_000_000_000;
const sha = (source: string | Buffer) =>
  createHash("sha256").update(source).digest("hex");
const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});
function fixture() {
  const directory = realpathSync(
    mkdtempSync(join(tmpdir(), "servinexa-privacy-backup-")),
  );
  directories.push(directory);
  chmodSync(directory, 0o700);
  const backups: BackupPolicy["backups"] = [
    {
      name: "previous-release.dump",
      sha256: sha("synthetic previous backup"),
      createdAt: now - 1000,
      legalHold: false,
      restoredAt: null,
      restoreEvidence: null,
    },
    {
      name: "current-release.dump",
      sha256: sha("synthetic current backup"),
      createdAt: now - 10,
      legalHold: false,
      restoredAt: now - 5,
      restoreEvidence: sha("owned isolated restore evidence"),
    },
  ];
  writeFileSync(
    join(directory, backups[0]!.name),
    "synthetic previous backup",
    { mode: 0o600 },
  );
  writeFileSync(join(directory, backups[1]!.name), "synthetic current backup", {
    mode: 0o600,
  });
  const policy: BackupPolicy = {
    version: 1,
    deployment: "owned-production-verification",
    directory,
    retentionSeconds: 100,
    restoreEvidenceMaxAgeSeconds: 60,
    approval: {
      reference: "approval.synthetic",
      approvedBy: "operator.synthetic",
      approvedAt: now - 100,
      expiresAt: now + 1000,
    },
    backups,
  };
  return policy;
}

describe("production backup expiry controls", () => {
  it("plans without deleting and removes only approved expired named files", () => {
    const policy = fixture();
    const unrelated = join(policy.directory, "not-in-the-policy.dump");
    writeFileSync(unrelated, "unrelated", { mode: 0o600 });
    const plan = planBackupExpiry(policy, now);
    expect(plan.remove.map(({ name }) => name)).toEqual([
      "previous-release.dump",
    ]);
    expect(existsSync(join(policy.directory, "previous-release.dump"))).toBe(
      true,
    );
    expect(applyBackupExpiry(policy, plan, plan.digest, now + 1)).toEqual({
      removed: 1,
      retained: 1,
    });
    expect(existsSync(join(policy.directory, "previous-release.dump"))).toBe(
      false,
    );
    expect(existsSync(join(policy.directory, "current-release.dump"))).toBe(
      true,
    );
    expect(existsSync(unrelated)).toBe(true);
  });

  it("honors holds and refuses to expire the only independently restored copy", () => {
    const policy = fixture();
    policy.backups[0]!.legalHold = true;
    expect(planBackupExpiry(policy, now).remove).toEqual([]);
    policy.backups[0]!.legalHold = false;
    policy.backups[1]!.restoredAt = null;
    policy.backups[1]!.restoreEvidence = null;
    expect(planBackupExpiry(policy, now).remove).toEqual([]);
    policy.backups[1]!.restoredAt = now - 61;
    policy.backups[1]!.restoreEvidence = sha("stale restore");
    policy.backups[1]!.createdAt = now - 70;
    expect(planBackupExpiry(policy, now).remove).toEqual([]);
  });

  it("requires a fresh exact confirmation and rechecks every file before removal", () => {
    const policy = fixture();
    const plan = planBackupExpiry(policy, now);
    expect(() => applyBackupExpiry(policy, plan, sha("wrong"), now)).toThrow(
      /refused/,
    );
    expect(() =>
      applyBackupExpiry(policy, plan, plan.digest, plan.expiresAt),
    ).toThrow(/refused/);
    writeFileSync(
      join(policy.directory, "current-release.dump"),
      "changed since planning",
    );
    expect(() => applyBackupExpiry(policy, plan, plan.digest, now + 1)).toThrow(
      /refused/,
    );
    expect(existsSync(join(policy.directory, "previous-release.dump"))).toBe(
      true,
    );
  });

  it("refuses if restore evidence becomes stale between planning and confirmation", () => {
    const policy = fixture();
    policy.restoreEvidenceMaxAgeSeconds = 6;
    const plan = planBackupExpiry(policy, now);
    expect(plan.remove).toHaveLength(1);
    expect(() => applyBackupExpiry(policy, plan, plan.digest, now + 2)).toThrow(
      /refused/,
    );
  });

  it("rejects unsafe permissions, path escapes, symlinks and hard-linked copies", () => {
    const policy = fixture();
    const previous = join(policy.directory, "previous-release.dump");
    chmodSync(previous, 0o644);
    expect(() => planBackupExpiry(policy, now)).toThrow(/refused/);
    chmodSync(previous, 0o600);
    policy.backups[0]!.name = "../previous-release.dump";
    expect(() => planBackupExpiry(policy, now)).toThrow(/refused/);
    policy.backups[0]!.name = "previous-release.dump";
    linkSync(previous, join(policy.directory, "extra-link.dump"));
    expect(() => planBackupExpiry(policy, now)).toThrow(/refused/);
    rmSync(join(policy.directory, "extra-link.dump"));
    rmSync(previous);
    symlinkSync(join(policy.directory, "current-release.dump"), previous);
    expect(() => planBackupExpiry(policy, now)).toThrow();
  });

  it("rejects expired approvals and duplicate or unrecognized inventory entries", () => {
    const policy = fixture();
    policy.approval.expiresAt = now;
    expect(() => planBackupExpiry(policy, now)).toThrow(/refused/);
    policy.approval.expiresAt = now + 1000;
    policy.backups.push({ ...policy.backups[0]! });
    expect(() => planBackupExpiry(policy, now)).toThrow(/refused/);
    policy.backups.pop();
    expect(() =>
      planBackupExpiry({ ...policy, unknown: true } as BackupPolicy, now),
    ).toThrow(/refused/);
  });

  it("executes the protected-file CLI plan and confirmed expiry end to end", () => {
    const policy = fixture();
    const shift = Math.floor(Date.now() / 1000) - now;
    policy.approval.approvedAt += shift;
    policy.approval.expiresAt += shift;
    for (const backup of policy.backups) {
      backup.createdAt += shift;
      if (backup.restoredAt !== null) backup.restoredAt += shift;
    }
    const policyPath = join(policy.directory, "policy.json");
    const planPath = join(policy.directory, "expiry-plan.json");
    writeFileSync(policyPath, JSON.stringify(policy), { mode: 0o600 });
    const command = [
      "scripts/privacy-backup-policy.ts",
      "--policy",
      policyPath,
      "--operation",
    ];
    const planned = spawnSync(process.execPath, [...command, "plan"], {
      encoding: "utf8",
    });
    expect(planned.status, planned.stderr).toBe(0);
    const plan = JSON.parse(planned.stdout);
    writeFileSync(planPath, planned.stdout, { mode: 0o600 });
    const applied = spawnSync(
      process.execPath,
      [...command, "apply", "--plan", planPath, "--confirm", plan.digest],
      { encoding: "utf8" },
    );
    expect(applied.status, applied.stderr).toBe(0);
    expect(JSON.parse(applied.stdout)).toEqual({ removed: 1, retained: 1 });
    expect(existsSync(join(policy.directory, "previous-release.dump"))).toBe(
      false,
    );
  });
});

describe("backup restore privacy release guard", () => {
  it("binds a fresh reconciliation attestation to the backup and current deletion ledger", () => {
    const policy = fixture();
    const ledger = Buffer.from('{"version":1,"requests":[]}');
    const evidence: RestoreReconciliation = {
      version: 1,
      deployment: policy.deployment,
      backupSha256: policy.backups[0]!.sha256,
      deletionLedgerSha256: sha(ledger),
      completedAt: now,
      completedBy: "operator.synthetic",
      reference: "reconciliation.synthetic",
      result: "reconciled",
      unresolved: 0,
    };
    expect(
      checkRestoreReconciliation(
        policy,
        "previous-release.dump",
        ledger,
        sha(ledger),
        evidence,
        now,
      ),
    ).toMatchObject({ reconciliationAttestationAccepted: true });
    for (const changed of [
      { ...evidence, unresolved: 1 },
      { ...evidence, deployment: "another-deployment" },
      { ...evidence, backupSha256: sha("another backup") },
      { ...evidence, completedAt: now - 301 },
      { ...evidence, completedAt: now + 1 },
    ]) {
      expect(() =>
        checkRestoreReconciliation(
          policy,
          "previous-release.dump",
          ledger,
          sha(ledger),
          changed as RestoreReconciliation,
          now,
        ),
      ).toThrow(/refused/);
    }
    expect(() =>
      checkRestoreReconciliation(
        policy,
        "previous-release.dump",
        Buffer.from('{"version":1,"requests":["new-request"]}'),
        sha(ledger),
        evidence,
        now,
      ),
    ).toThrow(/refused/);
  });

  it("keeps CLI failures fixed and never echoes private configuration", () => {
    const result = spawnSync(
      process.execPath,
      [
        "scripts/privacy-backup-policy.ts",
        "--unknown-secret",
        "synthetic-secret-never-print",
      ],
      { encoding: "utf8" },
    );
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe("Privacy backup guard refused the operation\n");
  });
});
