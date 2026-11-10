import { afterAll, describe, expect, it, vi } from "vitest";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import {
  chmodSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  googleAuthConfiguration,
  googleAuthentication,
  protectedGoogleConfiguration,
} from "./config/google-auth.js";
import { GoogleOidcProvider } from "./infrastructure/google-identity.js";

const config = {
  clientId: "synthetic-client.apps.googleusercontent.com",
  clientSecret: "synthetic-google-secret-for-tests",
  redirects: {
    customer: "https://servinexa.example.test/studio",
    operator: "https://servinexa.example.test/admin",
  },
  operatorSubjects: ["authorized-operator"],
  operatorDomains: ["example.test"],
  sessionSeconds: 1800,
};
describe("Google configuration boundary", () => {
  const directory = mkdtempSync(join(tmpdir(), "servinexa-google-config-"));
  afterAll(() => rmSync(directory, { recursive: true, force: true }));
  it("requires explicit protected configuration and rejects contradictory or unsafe callbacks", () => {
    const file = join(directory, "synthetic.json");
    writeFileSync(file, JSON.stringify(config), { mode: 0o600 });
    expect(protectedGoogleConfiguration(file)).toEqual(config);
    expect(
      googleAuthentication({
        SERVINEXA_AUTH_MODE: "google",
        SERVINEXA_GOOGLE_AUTH_CONFIG: file,
      }),
    ).toEqual(config);
    expect(() =>
      googleAuthentication({ SERVINEXA_GOOGLE_AUTH_CONFIG: file }),
    ).toThrow();
    expect(() =>
      googleAuthentication({ SERVINEXA_AUTH_MODE: "google" }),
    ).toThrow();
    for (const customer of [
      "http://servinexa.example.test/studio",
      "https://foreign.test/studio",
      "https://servinexa.example.test/studio?next=evil",
    ])
      expect(() =>
        googleAuthConfiguration({
          ...config,
          redirects: { ...config.redirects, customer },
        }),
      ).toThrow();
    expect(() =>
      googleAuthConfiguration({ ...config, operatorDomains: [] }),
    ).toThrow();
    expect(() =>
      googleAuthConfiguration({ ...config, unexpected: true }),
    ).toThrow();
    expect(() =>
      googleAuthConfiguration({ ...config, sessionSeconds: 0 }),
    ).toThrow();
    writeFileSync(file, "sensitive-private-value");
    expect(() => protectedGoogleConfiguration(file)).toThrow(
      "Invalid protected Google authentication configuration",
    );
    writeFileSync(file, JSON.stringify(config));
    chmodSync(file, 0o644);
    expect(() => protectedGoogleConfiguration(file)).toThrow();
    chmodSync(file, 0o600);
    const link = join(directory, "link.json");
    symlinkSync(file, link);
    expect(() => protectedGoogleConfiguration(link)).toThrow();
  });
});
describe("pinned Google OIDC verification", () => {
  it("requires signed Google claims, nonce, issuer, audience, authorized party and current verified identity", async () => {
    const { privateKey, publicKey } = await generateKeyPair("RS256");
    const keys = createLocalJWKSet({
      keys: [{ ...(await exportJWK(publicKey)), kid: "synthetic" }],
    });
    const now = 1800000000,
      nonce = "n".repeat(43);
    let token = "";
    const request = vi.fn(
      async (url: string | URL | Request, options?: RequestInit) => {
        expect(url).toBe("https://oauth2.googleapis.com/token");
        expect(options).toMatchObject({
          method: "POST",
          redirect: "error",
          cache: "no-store",
        });
        expect((options!.body as URLSearchParams).get("code_verifier")).toBe(
          "v".repeat(64),
        );
        expect((options!.body as URLSearchParams).get("client_secret")).toBe(
          config.clientSecret,
        );
        return Response.json({
          id_token: token,
          access_token: "unused-provider-token",
        });
      },
    ) as unknown as typeof fetch;
    const provider = new GoogleOidcProvider(config, keys, request);
    const sign = (changes: Record<string, unknown> = {}) =>
      new SignJWT({
        sub: "member",
        iss: "https://accounts.google.com",
        aud: config.clientId,
        iat: now,
        exp: now + 3600,
        nonce,
        email: "invited@gmail.com",
        email_verified: true,
        ...changes,
      })
        .setProtectedHeader({ alg: "RS256", kid: "synthetic" })
        .sign(privateKey);
    const exchange = () =>
      provider.exchange(
        "synthetic-code",
        "v".repeat(64),
        config.redirects.customer,
        nonce,
        now,
      );
    token = await sign();
    expect(await exchange()).toMatchObject({
      sub: "member",
      email_verified: true,
    });
    token = await sign({ iss: "accounts.google.com" });
    expect(await exchange()).toMatchObject({ sub: "member" });
    for (const changes of [
      { iss: "https://foreign.test" },
      { aud: "foreign-client" },
      { azp: "foreign-client" },
      { aud: [config.clientId, "another-client"] },
      { exp: now },
      { iat: now + 31 },
      { nonce: "different" },
      { email_verified: false },
      { email: "invalid" },
      { sub: "" },
    ]) {
      token = await sign(changes);
      await expect(exchange()).rejects.toThrow();
    }
    token = await sign();
    const parts = token.split(".");
    parts[2] = (parts[2]![0] === "a" ? "b" : "a") + parts[2]!.slice(1);
    token = parts.join(".");
    await expect(exchange()).rejects.toThrow();
    const large = new GoogleOidcProvider(
      config,
      keys,
      vi.fn(
        async () => new Response("x".repeat(65537)),
      ) as unknown as typeof fetch,
    );
    await expect(
      large.exchange(
        "code",
        "v".repeat(64),
        config.redirects.customer,
        nonce,
        now,
      ),
    ).rejects.toThrow("too large");
  });
});
