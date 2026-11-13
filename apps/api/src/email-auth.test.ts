import { describe, expect, it, vi } from "vitest";
import {
  chmodSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import {
  emailAuthConfiguration,
  emailAuthentication,
} from "./config/email-auth.js";
import { ResendEmailCodeDelivery } from "./infrastructure/email-delivery.js";

const config = {
  apiKey: "synthetic-resend-api-key",
  from: "signin@example.test",
  codePepper: "a7".repeat(32),
  sessionSeconds: 600,
};
describe("optional customer email-code configuration and delivery", () => {
  it("defaults disabled and rejects incomplete, weak or unexpected settings", () => {
    expect(emailAuthentication({})).toBeUndefined();
    expect(emailAuthConfiguration(config)).toEqual(config);
    for (const value of [
      { ...config, codePepper: "a".repeat(63) },
      { ...config, from: "Name <signin@example.test>" },
      { ...config, sessionSeconds: 86401 },
      { ...config, url: "https://untrusted.test" },
    ])
      expect(() => emailAuthConfiguration(value)).toThrow();
    expect(() =>
      emailAuthentication({ SERVINEXA_EMAIL_AUTH: "email_code" }),
    ).toThrow();
    expect(() =>
      emailAuthentication({
        SERVINEXA_EMAIL_AUTH_CONFIG: "/not-read-without-selector",
      }),
    ).toThrow();
  });
  it("accepts only a protected owner-only regular config file and explicit Google/email selection", () => {
    const directory = resolve("test-results/email-auth-config-" + process.pid);
    mkdirSync(directory, { mode: 0o700 });
    const path = resolve(directory, "synthetic.json");
    const env = {
      SERVINEXA_AUTH_MODE: "google",
      SERVINEXA_EMAIL_AUTH: "email_code",
      SERVINEXA_EMAIL_AUTH_CONFIG: path,
    };
    try {
      writeFileSync(path, JSON.stringify(config), { flag: "wx", mode: 0o600 });
      expect(emailAuthentication(env)).toEqual(config);
      chmodSync(path, 0o644);
      expect(() => emailAuthentication(env)).toThrow("protected email");
      chmodSync(path, 0o600);
      const link = resolve(directory, "symlink.json");
      symlinkSync(path, link);
      expect(() =>
        emailAuthentication({ ...env, SERVINEXA_EMAIL_AUTH_CONFIG: link }),
      ).toThrow("protected email");
      expect(() =>
        emailAuthentication({ ...env, SERVINEXA_AUTH_MODE: "development" }),
      ).toThrow();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
  it("uses only the official HTTPS endpoint, bounded timeout, plain EN/FR text, and never retries", async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(null, { status: 200 }));
    const delivery = new ResendEmailCodeDelivery(config, request);
    await delivery.send("customer@example.test", "00123456", "en");
    await delivery.send("customer@example.test", "00000001", "fr");
    expect(request).toHaveBeenCalledTimes(2);
    for (const [url, options] of request.mock.calls) {
      expect(url).toBe("https://api.resend.com/emails");
      expect(options).toMatchObject({
        method: "POST",
        redirect: "error",
        signal: expect.any(AbortSignal),
      });
      expect(JSON.parse(String(options?.body))).not.toHaveProperty("html");
    }
    expect(JSON.parse(String(request.mock.calls[0]![1]?.body)).text).toContain(
      "00123456",
    );
    expect(JSON.parse(String(request.mock.calls[1]![1]?.body)).subject).toBe(
      "Votre code Servinexa",
    );
    request.mockResolvedValueOnce(new Response(null, { status: 429 }));
    await expect(
      delivery.send("customer@example.test", "12345678", "en"),
    ).rejects.toThrow("Email delivery rejected");
    expect(request).toHaveBeenCalledTimes(3);
    request.mockRejectedValueOnce(new Error("synthetic timeout"));
    await expect(
      delivery.send("customer@example.test", "12345678", "en"),
    ).rejects.toThrow();
    expect(request).toHaveBeenCalledTimes(4);
  });
});
