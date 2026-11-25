import {
  chmodSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import {
  PrivacyMaintenance,
  type PrivacyRepository,
} from "../../apps/api/src/application/privacy.js";
import {
  loadPrivacyPolicy,
  parsePrivacyPolicy,
} from "../../apps/api/src/config/privacy.js";
import {
  privacyNow,
  privacyPolicy,
  privacyPolicySource,
} from "../fixtures/privacy.js";

describe("offline privacy authority and policy", () => {
  it("defaults disabled and rejects ambiguous, expired, self-authorizing or unbounded configuration", () => {
    expect(parsePrivacyPolicy(undefined, privacyNow)).toBeUndefined();
    expect(parsePrivacyPolicy('{"enabled":false}', privacyNow)).toBeUndefined();
    const source = privacyPolicySource();
    for (const bad of [
      { ...source, unexpected: true },
      { ...source, planSeconds: 0 },
      { ...source, exportLimit: 100001 },
      { ...source, operators: [source.operators[0]] },
      { ...source, operators: [source.operators[0], source.operators[0]] },
      {
        ...source,
        operators: [
          { uid: 1, reference: "person@example.invalid" },
          source.operators[1],
        ],
      },
      { ...source, retention: { enabled: false } },
    ])
      expect(() =>
        parsePrivacyPolicy(JSON.stringify(bad), privacyNow),
      ).toThrow();
    expect(() => parsePrivacyPolicy(JSON.stringify(source), 20000)).toThrow();
    expect(() =>
      parsePrivacyPolicy(
        JSON.stringify(source).replace(
          '"enabled":true',
          '"enabled":false,"enabled":true',
        ),
        privacyNow,
      ),
    ).toThrow();
  });

  it("rejects symlinks, operator-owned and publicly readable policy files", () => {
    const directory = `test-results/privacy-policy-${randomUUID()}`;
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const file = `${process.cwd()}/${directory}/policy.json`;
    const link = `${process.cwd()}/${directory}/link.json`;
    try {
      writeFileSync(file, JSON.stringify(privacyPolicySource()), {
        mode: 0o600,
      });
      if (process.getuid?.() !== 0)
        expect(() =>
          loadPrivacyPolicy(
            { SERVINEXA_PRIVACY_POLICY_FILE: file },
            privacyNow,
          ),
        ).toThrow();
      chmodSync(file, 0o644);
      expect(() =>
        loadPrivacyPolicy({ SERVINEXA_PRIVACY_POLICY_FILE: file }, privacyNow),
      ).toThrow();
      symlinkSync(file, link);
      expect(() =>
        loadPrivacyPolicy({ SERVINEXA_PRIVACY_POLICY_FILE: link }, privacyNow),
      ).toThrow();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("denies disabled and non-operator callers before touching persistence or recording raw evidence", async () => {
    const execute = vi.fn<PrivacyRepository["execute"]>();
    const repository = { execute };
    const command = { action: "export" as const };
    await expect(
      new PrivacyMaintenance(
        repository,
        undefined,
        () => 21001,
        () => privacyNow,
      ).execute(command),
    ).rejects.toThrow("disabled");
    const service = new PrivacyMaintenance(
      repository,
      privacyPolicy(),
      () => 99999,
      () => privacyNow,
    );
    await expect(service.execute(command)).rejects.toThrow(
      "operator_authority_required",
    );
    const authorized = new PrivacyMaintenance(
      repository,
      privacyPolicy(),
      () => 21001,
      () => privacyNow,
    );
    await expect(
      authorized.execute({
        action: "create",
        requestId: randomUUID(),
        evidenceRef: "a-person@example.invalid",
        scope: {
          tenantId: "default",
          applicationId: "app",
          environment: "sandbox",
        },
      }),
    ).rejects.toThrow("opaque_reference_required");
    expect(execute).not.toHaveBeenCalled();
  });

  it("keeps the built maintenance CLI disabled without protected configuration and never echoes request input", () => {
    const result = spawnSync(
      process.execPath,
      [
        "apps/api/dist/bootstrap/privacy.js",
        '{"action":"create","evidenceRef":"synthetic-private-input"}',
      ],
      {
        env: { PATH: process.env.PATH },
        encoding: "utf8",
      },
    );
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(JSON.parse(result.stderr)).toEqual({
      event: "servinexa.privacy_rejected",
      reason: "disabled",
    });
  });
});
