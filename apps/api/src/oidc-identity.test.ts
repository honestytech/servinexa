import { describe, expect, it, vi } from "vitest";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { LocalOidcIdentity } from "./infrastructure/oidc-identity.js";
import type { PlatformRepository } from "./application/platform.js";
import { execFileSync } from "node:child_process";

describe("isolated verified OIDC", () => {
  it.each(["RS256", "ES256"])(
    "preserves %s issuer, audience, signature, nonce, time and membership",
    async (algorithm) => {
      const { privateKey, publicKey } = await generateKeyPair(algorithm),
        key = await exportJWK(publicKey);
      const now = 1800000000;
      const member = vi.fn(async () => ({
        id: "a".repeat(32),
        tenant_id: "default",
        role: "viewer" as const,
      }));
      const tokens = new Map<string, string>();
      const identity = new LocalOidcIdentity({
        issuer: "https://fixture-idp.example.test",
        clientId: "fixture-client",
        redirectUri: "http://127.0.0.1:3000/studio",
        keys: { keys: [{ ...key, kid: "fixture" }] },
        clock: () => now,
        members: { membership: member } as unknown as PlatformRepository,
        operators: ["operator"],
        operatorEmailDomains: ["operator.example.test"],
        exchange: async (values) => {
          if (values.verifier !== "v".repeat(43))
            throw new Error("PKCE mismatch");
          const token = tokens.get(values.code);
          if (!token) throw new Error("Consumed authorization code");
          tokens.delete(values.code);
          return token;
        },
      });
      const signed = (changes: Record<string, unknown> = {}) =>
        new SignJWT({
          email: "invited@example.test",
          email_verified: true,
          nonce: "n".repeat(32),
          ...changes,
        })
          .setProtectedHeader({ alg: algorithm, kid: "fixture" })
          .setIssuer(
            typeof changes.iss === "string"
              ? changes.iss
              : identity.options.issuer,
          )
          .setAudience(
            typeof changes.aud === "string" ? changes.aud : "fixture-client",
          )
          .setSubject(typeof changes.sub === "string" ? changes.sub : "invited")
          .setIssuedAt(typeof changes.iat === "number" ? changes.iat : now)
          .setExpirationTime(
            typeof changes.exp === "number" ? changes.exp : now + 60,
          )
          .sign(privateKey);
      const token = await signed({ role: "operator", tenant_id: "victim" });
      const oracle = JSON.parse(
        execFileSync(
          ".venv/bin/python",
          [
            "-c",
            "import json,sys,jwt; d=json.load(sys.stdin); print(json.dumps(jwt.decode(d['token'],jwt.PyJWK.from_dict(d['key']).key,algorithms=['RS256','ES256'],issuer=d['issuer'],audience='fixture-client',options={'verify_iat':False,'verify_exp':False})))",
          ],
          {
            encoding: "utf8",
            input: JSON.stringify({
              token,
              key,
              issuer: identity.options.issuer,
            }),
          },
        ),
      ) as Record<string, unknown>;
      expect(oracle).toMatchObject({
        sub: "invited",
        email_verified: true,
        nonce: "n".repeat(32),
      });
      expect(await identity.verify(token)).toMatchObject({
        tenant_id: "default",
        role: "viewer",
        production_allowed: false,
      });
      for (const claims of [
        { iss: "https://other.test" },
        { aud: "other" },
        { exp: now - 31 },
        { iat: now + 31 },
      ])
        await expect(
          identity.verify(await signed(claims)),
        ).rejects.toMatchObject({ status: 401 });
      await expect(
        identity.verify(await signed({ email_verified: false })),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        identity.verify(token.slice(0, -3) + "xxx"),
      ).rejects.toMatchObject({ status: 401 });
      await expect(
        identity.verify(await signed({ sub: "operator" })),
      ).rejects.toMatchObject({ status: 403 });
      expect(
        await identity.verify(
          await signed({ sub: "operator", email: "op@operator.example.test" }),
        ),
      ).toMatchObject({ role: "operator", tenant_id: null });
      tokens.set("code", token);
      expect(
        await identity.exchange({
          code: "code",
          verifier: "v".repeat(43),
          nonce: "n".repeat(32),
        }),
      ).toEqual({ token });
      await expect(
        identity.exchange({
          code: "code",
          verifier: "v".repeat(43),
          nonce: "n".repeat(32),
        }),
      ).rejects.toMatchObject({ status: 401 });
      tokens.set("wrong-nonce", token);
      await expect(
        identity.exchange({
          code: "wrong-nonce",
          verifier: "v".repeat(43),
          nonce: "m".repeat(32),
        }),
      ).rejects.toMatchObject({ status: 401 });
      vi.stubEnv("NODE_ENV", "production");
      try {
        await expect(identity.verify(token)).rejects.toMatchObject({
          status: 401,
        });
        expect(() => new LocalOidcIdentity(identity.options)).toThrow();
      } finally {
        vi.unstubAllEnvs();
      }
    },
  );
});
