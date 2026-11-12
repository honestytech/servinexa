import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import {
  canonicalJson,
  digest,
  parseExperience,
  parseJson,
} from "@servinexa/contracts";
import type { HybridDelivery } from "@servinexa/runtime";
import { signHybrid } from "../../scripts/hybrid/crypto.ts";
import { packageHybrid } from "../../scripts/hybrid/package.ts";
import { runHybrid, synchronizeHybrid } from "../../scripts/hybrid/runner.ts";
import { fixture } from "./fixtures.ts";

function installation() {
  const output = resolve("scripts/hybrid-artifacts", `sync-${randomUUID()}`);
  mkdirSync(output, { recursive: true, mode: 0o700 });
  const root = join(output, "runtime");
  const packaged = packageHybrid(root);
  const f = fixture(packaged.runtimeDigest, Math.floor(Date.now() / 1000));
  const file = (name: string, value: unknown) => {
    const path = join(output, name);
    writeFileSync(path, canonicalJson(value, false), { mode: 0o600 });
    return path;
  };
  const trust = file("trust.json", f.trustFile);
  const state = join(output, "state.json");
  const key = join(output, "runtime-key.pem");
  const runtime = generateKeyPairSync("ed25519");
  writeFileSync(
    key,
    runtime.privateKey.export({ type: "pkcs8", format: "pem" }),
    { mode: 0o600 },
  );
  runHybrid(
    [
      "enroll",
      trust,
      state,
      file("enroll.json", f.enrollment),
      file("authority.json", f.authority),
    ],
    root,
  );
  const delivery: HybridDelivery = {
    enrollment: f.enrollment,
    authority: f.authority,
    release: f.signedRelease,
    payload: f.payload,
  };
  return {
    ...f,
    rootKey: f.root,
    root,
    output,
    file,
    state,
    trust,
    delivery,
    args: [trust, state, "https://synthetic.invalid", key],
    run: (command: string, ...inputs: string[]) =>
      runHybrid([command, trust, state, ...inputs], root),
  };
}

test("synchronization reserves lost requests across restart and never replays installed releases", async () => {
  const f = installation();
  const observed: number[] = [];
  try {
    const transfer = async (
      _origin: string,
      request: { payload: { sequence: number } },
    ) => {
      observed.push(request.payload.sequence);
      if (observed.length === 1) throw new Error("Synthetic lost reply");
      return f.delivery;
    };
    await assert.rejects(
      synchronizeHybrid(f.args, f.root, transfer),
      /lost reply/,
    );
    assert.equal(JSON.parse(readFileSync(f.state, "utf8")).deliverySequence, 1);
    assert.equal(
      (await synchronizeHybrid(f.args, f.root, transfer)).releaseStatus,
      "installed",
    );
    f.run("start");
    const before = parseJson(readFileSync(f.state, "utf8")) as {
      checkpoint: unknown;
      conversationUsage: unknown;
    };
    assert.equal(
      (await synchronizeHybrid(f.args, f.root, transfer)).releaseStatus,
      "unchanged",
    );
    assert.deepEqual(observed, [1, 2, 3]);
    assert.deepEqual(
      (parseJson(readFileSync(f.state, "utf8")) as { checkpoint: unknown })
        .checkpoint,
      before.checkpoint,
    );
    assert.deepEqual(
      (
        parseJson(readFileSync(f.state, "utf8")) as {
          conversationUsage: unknown;
        }
      ).conversationUsage,
      before.conversationUsage,
    );
    assert(!readFileSync(f.state, "utf8").includes("PRIVATE KEY"));
  } finally {
    rmSync(f.output, { recursive: true, force: true });
  }
});

test("sync preserves pinned sessions, then installs a forward release and persists stop authority even on malformed payload", async () => {
  const f = installation();
  try {
    await synchronizeHybrid(f.args, f.root, async () => f.delivery);
    f.run("start");
    const next = {
      ...f.release,
      sequence: 2,
      publicationSequence: 2,
      releaseId: "release-2",
    };
    const forward = {
      ...f.delivery,
      release: signHybrid(next, f.releaseKey.privateKey),
    };
    assert.equal(
      (await synchronizeHybrid(f.args, f.root, async () => forward))
        .releaseStatus,
      "session-pinned",
    );
    assert.equal(f.run("status").releaseId, "release-1");
    f.run("step", f.file("input.json", { type: "selection", choice_id: "1" }));
    assert.equal(
      (await synchronizeHybrid(f.args, f.root, async () => forward))
        .releaseStatus,
      "installed",
    );
    const stop = {
      ...forward,
      payload: null,
      authority: signHybrid(
        {
          ...f.auth,
          sequence: 2,
          revokedEnrollmentIds: [f.enrolled.enrollmentId],
        },
        f.rootKey.privateKey,
      ),
    };
    await assert.rejects(synchronizeHybrid(f.args, f.root, async () => stop));
    assert.throws(() => f.run("start"), /revoked/);
  } finally {
    rmSync(f.output, { recursive: true, force: true });
  }
});

test("checkpoint capacity refuses the write without stranding unreadable state or a recovery marker", () => {
  const f = installation();
  try {
    const payload = {
      ...f.payload,
      experience: parseExperience({
        ...f.payload.experience,
        variables: Object.fromEntries(
          Array.from({ length: 20 }, (_, i) => [
            `text_${i}`,
            {
              type: "string",
              max_length: 4096,
              default: "😀".repeat(3000),
              sensitivity: "public",
              persistence: "conversation",
            },
          ]),
        ),
      }),
    };
    const release = signHybrid(
      { ...f.release, payloadDigest: digest(payload) },
      f.releaseKey.privateKey,
    );
    f.run(
      "install",
      f.file("release.json", release),
      f.file("payload.json", payload),
    );
    const enrolledIds = Array.from({ length: 1024 }, (_, i) =>
      `old-enrollment-${i}`.padEnd(128, "x"),
    );
    const releaseIds = Array.from({ length: 1024 }, (_, i) =>
      `old-release-${i}`.padEnd(128, "x"),
    );
    for (const [i, revocations] of [
      {
        revokedEnrollmentIds: enrolledIds,
        revokedReleaseIds: releaseIds.slice(0, 900),
      },
      {
        revokedReleaseIds: releaseIds.slice(900),
        revokedKeyIds: Array.from({ length: 1024 }, (_, n) =>
          n.toString(16).padStart(64, "0"),
        ),
      },
      {
        revokedEnrollmentIds: enrolledIds,
        revokedReleaseIds: releaseIds.slice(0, 900),
      },
    ].entries()) {
      f.run(
        "refresh",
        f.file(
          `authority-${i}.json`,
          signHybrid(
            { ...f.auth, ...revocations, sequence: i + 2 },
            f.rootKey.privateKey,
          ),
        ),
      );
    }
    const before = readFileSync(f.state, "utf8");
    assert.throws(() => f.run("start"), /capacity/);
    assert.equal(readFileSync(f.state, "utf8"), before);
    assert(!existsSync(`${f.state}.next`));
    assert(!existsSync(`${f.state}.lock`));
    assert.equal(f.run("status").status, "idle");
  } finally {
    rmSync(f.output, { recursive: true, force: true });
  }
});
