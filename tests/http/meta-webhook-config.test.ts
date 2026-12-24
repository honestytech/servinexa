import {
  chmodSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { metaWebhookConfiguration } from "../../apps/api/src/config/meta-webhook.js";
import { metaWebhookFixture } from "../fixtures/meta-webhook.js";

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});
function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "servinexa-meta-webhook-"));
  directories.push(directory);
  const path = join(directory, "webhook.json");
  const config = {
    purpose: "meta-webhook-verification",
    appSlot: "servinexa-connect",
    verifyToken: randomBytes(32).toString("hex"),
  };
  writeFileSync(path, JSON.stringify(config), { mode: 0o600 });
  const env = {
    DEPLOY_ID: "owned-deployment",
    SERVINEXA_META_WEBHOOK: "verification_only",
    SERVINEXA_META_WEBHOOK_APPROVED: "owned-deployment",
    SERVINEXA_META_WEBHOOK_CONFIG_FILE: path,
  };
  return { directory, path, config, env };
}
describe("protected Meta webhook verification configuration", () => {
  it("requires a protected file and matching explicit deployment approval", () => {
    const { env, config } = fixture();
    expect(metaWebhookConfiguration({})).toBeUndefined();
    expect(metaWebhookConfiguration(env)).toEqual(config);
    for (const change of [
      { SERVINEXA_META_WEBHOOK: "enabled" },
      { SERVINEXA_META_WEBHOOK: "disabled" },
      { SERVINEXA_META_WEBHOOK_APPROVED: "" },
      { SERVINEXA_META_WEBHOOK_APPROVED: "another-deployment" },
      { SERVINEXA_META_WEBHOOK_CONFIG_FILE: "relative.json" },
    ])
      expect(() => metaWebhookConfiguration({ ...env, ...change })).toThrow();
    expect(() =>
      metaWebhookConfiguration({
        SERVINEXA_META_WEBHOOK_APPROVED: env.DEPLOY_ID,
      }),
    ).toThrow();
  });
  it("rejects shared files, symlinks, directories and oversized configuration without disclosing secrets", () => {
    const { directory, path, config, env } = fixture();
    chmodSync(path, 0o644);
    expect(() => metaWebhookConfiguration(env)).toThrow("owner-only");
    chmodSync(path, 0o600);
    const link = join(directory, "link.json");
    symlinkSync(path, link);
    for (const selected of [link, directory]) {
      expect(() =>
        metaWebhookConfiguration({
          ...env,
          SERVINEXA_META_WEBHOOK_CONFIG_FILE: selected,
        }),
      ).toThrow("owner-only");
    }
    writeFileSync(path, JSON.stringify({ ...config, extra: "x".repeat(4096) }));
    try {
      metaWebhookConfiguration(env);
      expect.unreachable();
    } catch (error) {
      expect(String(error)).not.toContain(config.verifyToken);
      expect(String(error)).toContain("owner-only");
    }
  });
  it("rejects unsafe app slots, weak tokens, credentials and malformed JSON", () => {
    const { env, path, config } = fixture();
    for (const invalid of [
      { ...config, appSlot: "../another" },
      { ...config, appSlot: "servinexa-connect\n" },
      { ...config, verifyToken: "example-token" },
      { ...config, verifyToken: config.verifyToken + "\n" },
      { ...config, accessToken: "must-not-be-needed" },
      { ...config, purpose: "production-messaging" },
      null,
      [],
    ]) {
      writeFileSync(path, JSON.stringify(invalid));
      expect(() => metaWebhookConfiguration(env)).toThrow("owner-only");
    }
    writeFileSync(path, "{");
    expect(() => metaWebhookConfiguration(env)).toThrow("owner-only");
  });
  it("supports one app secret and explicit tenant mappings for own and partner accounts", () => {
    const { env, path } = fixture();
    const config = metaWebhookFixture();
    writeFileSync(path, JSON.stringify(config));
    const selected = { ...env, SERVINEXA_META_WEBHOOK: "durable_ingress" };
    expect(metaWebhookConfiguration(selected)).toEqual(config);
    for (const accounts of [
      [],
      [config.accounts[0], config.accounts[0]],
      [
        config.accounts[0],
        { ...config.accounts[1], wabaId: config.accounts[0]!.wabaId },
      ],
      [
        config.accounts[0],
        {
          ...config.accounts[1],
          phoneNumberId: config.accounts[0]!.phoneNumberId,
        },
      ],
      [{ ...config.accounts[0], tenantId: "../other" }],
      [{ ...config.accounts[0], revision: 0 }],
      Array.from({ length: 101 }, () => config.accounts[0]),
    ]) {
      writeFileSync(path, JSON.stringify({ ...config, accounts }));
      expect(() => metaWebhookConfiguration(selected)).toThrow("owner-only");
    }
    writeFileSync(
      path,
      JSON.stringify(config).replace(
        '"appSecret":',
        '"appSecret":"ignored","appSecret":',
      ),
    );
    expect(() => metaWebhookConfiguration(selected)).toThrow("owner-only");
  });
  it("allows an empty static mapping only after trusted managed configuration is selected", () => {
    const {env, path} = fixture();
    const config = {...metaWebhookFixture(), accounts: []};
    writeFileSync(path, JSON.stringify(config));
    const selected = {...env, SERVINEXA_META_WEBHOOK: "durable_ingress"};
    expect(() => metaWebhookConfiguration(selected)).toThrow();
    expect(metaWebhookConfiguration(selected, true)).toEqual(config);
  });
});
