import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  readSync,
  realpathSync,
  unlinkSync,
} from "node:fs";
import { basename, isAbsolute, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

type Approval = {
  reference: string;
  approvedBy: string;
  approvedAt: number;
  expiresAt: number;
};
export type BackupPolicy = {
  version: 1;
  deployment: string;
  directory: string;
  retentionSeconds: number;
  restoreEvidenceMaxAgeSeconds: number;
  approval: Approval;
  backups: {
    name: string;
    sha256: string;
    createdAt: number;
    legalHold: boolean;
    restoredAt: number | null;
    restoreEvidence: string | null;
  }[];
};
type Inventory = {
  name: string;
  sha256: string;
  size: number;
  inode: number;
  device: number;
  modifiedAt: number;
};
export type BackupExpiryPlan = {
  version: 1;
  deployment: string;
  policyDigest: string;
  examinedAt: number;
  expiresAt: number;
  remove: Inventory[];
  retain: string[];
  digest: string;
};
export type RestoreReconciliation = {
  version: 1;
  deployment: string;
  backupSha256: string;
  deletionLedgerSha256: string;
  completedAt: number;
  completedBy: string;
  reference: string;
  result: "reconciled";
  unresolved: 0;
};

const reject = (): never => {
  throw new Error("Privacy backup guard refused the operation");
};
const sha = (bytes: string | Buffer) =>
  createHash("sha256").update(bytes).digest("hex");
const identifier = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);
const digest = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const epoch = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;
const exact = (value: object, keys: string[]) =>
  Object.keys(value).sort().join(",") === keys.sort().join(",");

function assertPolicy(policy: BackupPolicy, now: number) {
  if (
    !policy ||
    !exact(policy, [
      "version",
      "deployment",
      "directory",
      "retentionSeconds",
      "restoreEvidenceMaxAgeSeconds",
      "approval",
      "backups",
    ]) ||
    policy.version !== 1 ||
    !identifier(policy.deployment) ||
    typeof policy.directory !== "string" ||
    !isAbsolute(policy.directory) ||
    realpathSync(policy.directory) !== policy.directory ||
    !Number.isSafeInteger(policy.retentionSeconds) ||
    policy.retentionSeconds < 1 ||
    !Number.isSafeInteger(policy.restoreEvidenceMaxAgeSeconds) ||
    policy.restoreEvidenceMaxAgeSeconds < 1 ||
    !epoch(now) ||
    !policy.approval ||
    !exact(policy.approval, [
      "reference",
      "approvedBy",
      "approvedAt",
      "expiresAt",
    ]) ||
    !identifier(policy.approval.reference) ||
    !identifier(policy.approval.approvedBy) ||
    !epoch(policy.approval.approvedAt) ||
    !epoch(policy.approval.expiresAt) ||
    policy.approval.approvedAt > now ||
    policy.approval.expiresAt <= now ||
    !Array.isArray(policy.backups) ||
    policy.backups.length < 1 ||
    policy.backups.length > 1024 ||
    new Set(policy.backups.map((item) => item?.name)).size !==
      policy.backups.length
  )
    reject();
  const directory = lstatSync(policy.directory);
  if (
    !directory.isDirectory() ||
    directory.uid !== process.getuid?.() ||
    (directory.mode & 0o077) !== 0
  )
    reject();
  for (const backup of policy.backups) {
    if (
      !backup ||
      !exact(backup, [
        "name",
        "sha256",
        "createdAt",
        "legalHold",
        "restoredAt",
        "restoreEvidence",
      ]) ||
      typeof backup.name !== "string" ||
      basename(backup.name) !== backup.name ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}\.dump$/.test(backup.name) ||
      !digest(backup.sha256) ||
      !epoch(backup.createdAt) ||
      backup.createdAt > now ||
      typeof backup.legalHold !== "boolean" ||
      (backup.restoredAt !== null &&
        (!epoch(backup.restoredAt) ||
          backup.restoredAt < backup.createdAt ||
          backup.restoredAt > now)) ||
      (backup.restoredAt === null
        ? backup.restoreEvidence !== null
        : !digest(backup.restoreEvidence))
    )
      reject();
  }
}

function inspect(directory: string, name: string): Inventory {
  const fd = openSync(
    join(directory, name),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const before = fstatSync(fd);
    if (
      !before.isFile() ||
      before.uid !== process.getuid?.() ||
      before.nlink !== 1 ||
      (before.mode & 0o177) !== 0 ||
      before.size < 1
    )
      reject();
    const hash = createHash("sha256");
    const chunk = Buffer.alloc(1024 * 1024);
    let count: number;
    while ((count = readSync(fd, chunk, 0, chunk.length, null)) !== 0)
      hash.update(chunk.subarray(0, count));
    const after = fstatSync(fd);
    if (
      before.size !== after.size ||
      before.mtimeMs !== after.mtimeMs ||
      before.ctimeMs !== after.ctimeMs
    )
      reject();
    return {
      name,
      sha256: hash.digest("hex"),
      size: after.size,
      inode: after.ino,
      device: after.dev,
      modifiedAt: after.mtimeMs,
    };
  } finally {
    closeSync(fd);
  }
}

export function planBackupExpiry(
  policy: BackupPolicy,
  now: number,
): BackupExpiryPlan {
  assertPolicy(policy, now);
  const files = policy.backups.map((backup) => {
    const file = inspect(policy.directory, backup.name);
    if (file.sha256 !== backup.sha256) reject();
    return { backup, file };
  });
  const restored = files.filter(
    ({ backup }) =>
      backup.restoredAt !== null &&
      now - backup.restoredAt <= policy.restoreEvidenceMaxAgeSeconds &&
      (backup.legalHold || now - backup.createdAt < policy.retentionSeconds),
  );
  const remove: Inventory[] = [];
  const retain: string[] = [];
  for (const { backup, file } of files) {
    if (
      !backup.legalHold &&
      now - backup.createdAt >= policy.retentionSeconds &&
      restored.some(({ backup: newer }) => newer.createdAt > backup.createdAt)
    )
      remove.push(file);
    else retain.push(backup.name);
  }
  const plan = {
    version: 1 as const,
    deployment: policy.deployment,
    policyDigest: sha(JSON.stringify(policy)),
    examinedAt: now,
    expiresAt: Math.min(now + 300, policy.approval.expiresAt),
    remove: remove.sort((a, b) => a.name.localeCompare(b.name)),
    retain: retain.sort(),
  };
  return { ...plan, digest: sha(JSON.stringify(plan)) };
}

export function applyBackupExpiry(
  policy: BackupPolicy,
  plan: BackupExpiryPlan,
  confirmation: string,
  now: number,
) {
  const startedAt = performance.now();
  assertPolicy(policy, now);
  if (
    !plan ||
    !digest(confirmation) ||
    plan.digest !== confirmation ||
    !epoch(plan.examinedAt) ||
    now < plan.examinedAt ||
    now >= plan.expiresAt ||
    plan.policyDigest !== sha(JSON.stringify(policy)) ||
    JSON.stringify(planBackupExpiry(policy, plan.examinedAt)) !==
      JSON.stringify(plan)
  )
    reject();
  const current = planBackupExpiry(policy, now);
  if (
    JSON.stringify(current.remove) !== JSON.stringify(plan.remove) ||
    JSON.stringify(current.retain) !== JSON.stringify(plan.retain)
  )
    reject();
  // The directory must remain owner-exclusive throughout this offline operation.
  for (const file of plan.remove) {
    if (
      JSON.stringify(inspect(policy.directory, file.name)) !==
      JSON.stringify(file)
    )
      reject();
  }
  for (const file of plan.remove) {
    const authorizedAt = now + (performance.now() - startedAt) / 1000;
    assertPolicy(policy, authorizedAt);
    const source = policy.backups.find(({ name }) => name === file.name)!;
    if (
      authorizedAt >= plan.expiresAt ||
      !policy.backups.some(
        (replacement) =>
          plan.retain.includes(replacement.name) &&
          replacement.createdAt > source.createdAt &&
          replacement.restoredAt !== null &&
          authorizedAt - replacement.restoredAt <=
            policy.restoreEvidenceMaxAgeSeconds &&
          (replacement.legalHold ||
            authorizedAt - replacement.createdAt < policy.retentionSeconds),
      )
    )
      reject();
    unlinkSync(join(policy.directory, file.name));
  }
  return { removed: plan.remove.length, retained: plan.retain.length };
}

export function checkRestoreReconciliation(
  policy: BackupPolicy,
  backupName: string,
  deletionLedger: Buffer,
  expectedCurrentLedgerSha256: string,
  evidence: RestoreReconciliation,
  now: number,
) {
  assertPolicy(policy, now);
  const backup = policy.backups.find(({ name }) => name === backupName);
  if (!backup) return reject();
  if (
    deletionLedger.length < 2 ||
    deletionLedger.length > 16 * 1024 * 1024 ||
    !digest(expectedCurrentLedgerSha256) ||
    sha(deletionLedger) !== expectedCurrentLedgerSha256 ||
    !evidence ||
    !exact(evidence, [
      "version",
      "deployment",
      "backupSha256",
      "deletionLedgerSha256",
      "completedAt",
      "completedBy",
      "reference",
      "result",
      "unresolved",
    ]) ||
    evidence.version !== 1 ||
    evidence.deployment !== policy.deployment ||
    evidence.backupSha256 !== backup.sha256 ||
    evidence.deletionLedgerSha256 !== expectedCurrentLedgerSha256 ||
    evidence.result !== "reconciled" ||
    evidence.unresolved !== 0 ||
    !identifier(evidence.completedBy) ||
    !identifier(evidence.reference) ||
    !epoch(evidence.completedAt) ||
    evidence.completedAt < backup.createdAt ||
    evidence.completedAt > now ||
    now - evidence.completedAt > 300 ||
    inspect(policy.directory, backupName).sha256 !== backup.sha256
  )
    reject();
  return {
    deployment: policy.deployment,
    backupSha256: backup.sha256,
    deletionLedgerSha256: expectedCurrentLedgerSha256,
    reconciliationReference: evidence.reference,
    reconciliationAttestationAccepted: true,
  };
}

function protectedFile(path: string, limit: number) {
  if (!isAbsolute(path)) reject();
  const fd = openSync(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const info = fstatSync(fd);
    if (
      !info.isFile() ||
      info.uid !== process.getuid?.() ||
      (info.mode & 0o177) !== 0 ||
      info.size < 2 ||
      info.size > limit
    )
      reject();
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  try {
    const { values } = parseArgs({
      options: {
        policy: { type: "string" },
        operation: { type: "string" },
        plan: { type: "string" },
        confirm: { type: "string" },
        backup: { type: "string" },
        ledger: { type: "string" },
        "current-ledger-sha256": { type: "string" },
        reconciliation: { type: "string" },
      },
    });
    const policy = JSON.parse(
      protectedFile(values.policy ?? "", 512 * 1024).toString("utf8"),
    ) as BackupPolicy;
    const now = Date.now() / 1000;
    if (values.operation === "plan")
      console.log(JSON.stringify(planBackupExpiry(policy, now)));
    else if (values.operation === "apply")
      console.log(
        JSON.stringify(
          applyBackupExpiry(
            policy,
            JSON.parse(
              protectedFile(values.plan ?? "", 512 * 1024).toString("utf8"),
            ) as BackupExpiryPlan,
            values.confirm ?? "",
            now,
          ),
        ),
      );
    else if (values.operation === "check-restore")
      console.log(
        JSON.stringify(
          checkRestoreReconciliation(
            policy,
            values.backup ?? "",
            protectedFile(values.ledger ?? "", 16 * 1024 * 1024),
            values["current-ledger-sha256"] ?? "",
            JSON.parse(
              protectedFile(values.reconciliation ?? "", 16384).toString(
                "utf8",
              ),
            ) as RestoreReconciliation,
            now,
          ),
        ),
      );
    else reject();
  } catch {
    console.error("Privacy backup guard refused the operation");
    process.exitCode = 1;
  }
}
