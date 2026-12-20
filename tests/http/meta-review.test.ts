import { randomBytes } from "node:crypto";
import {
  mkdir,
  rm,
  writeFile,
  chmod,
  symlink,
  readFile,
  stat,
} from "node:fs/promises";
import { resolve } from "node:path";
import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../../apps/api/src/app.js";
import { ControlPlane } from "../../apps/api/src/application/control-plane.js";
import { ConfirmedReview } from "../../apps/api/src/application/whatsapp-review.js";
import {
  MetaReviewAuth,
  META_REVIEW_COOKIE,
  type ReviewPrincipal,
} from "../../apps/api/src/infrastructure/meta-review-auth.js";
import {
  metaReviewConfiguration,
  metaReviewSenderConfiguration,
} from "../../apps/api/src/config/meta-review.js";
import { MetaReviewCredentialFile } from "../../apps/api/src/bootstrap/meta-review-credential-file.js";
import { GoogleControlIdentity } from "../../apps/api/src/infrastructure/google-identity.js";
import type { GoogleAuthConfiguration } from "../../apps/api/src/config/google-auth.js";
import type { PostgresGoogleAuthStore } from "../../apps/api/src/infrastructure/google-auth-store.js";
import type { GoogleOidcProvider } from "../../apps/api/src/infrastructure/google-identity.js";
import { whatsAppReviewTarget } from "../../apps/api/src/config/whatsapp-review.js";
import { reviewConfig } from "../fixtures/whatsapp-review.js";

const root = "/control/api/meta-review";
const headers = {
  origin: "https://servinexa.com",
  "sec-fetch-site": "same-origin",
  "content-type": "application/json",
};
function fixture() {
  const token = "mr1_" + randomBytes(32).toString("hex");
  const auth = new MetaReviewAuth({} as Pool);
  vi.spyOn(auth, "login").mockResolvedValue(token);
  vi.spyOn(auth, "principal").mockImplementation(async (source) => {
    if (source !== token) throw Object.assign(new Error(), { statusCode: 401 });
    return {
      accountId: "00000000-0000-4000-8000-000000000001",
      sessionHash: "a".repeat(64),
    };
  });
  vi.spyOn(auth, "validate").mockResolvedValue();
  vi.spyOn(auth, "logout").mockResolvedValue();
  vi.spyOn(auth, "sandbox").mockResolvedValue({
    label: "Synthetic Meta review sandbox",
    descriptor: {
      synthetic: true,
      read_only: true,
      record: "review-sample-001",
    },
  });
  const store = {
    outcome: vi.fn(async () => null),
    prepare: vi.fn(async () => ({
      challenge: "00000000-0000-4000-8000-000000000002",
      expires_at: 100,
    })),
    claim: vi.fn(async () => ({ dispatch: true, outcome: "unknown" as const })),
    finish: vi.fn(async () => {}),
  };
  const sender = {
    send: vi.fn(async () => ({ outcome: "accepted" as const })),
  };
  const review = new ConfirmedReview<ReviewPrincipal>(
    whatsAppReviewTarget(reviewConfig),
    store,
    sender,
    (principal) => auth.validate(principal),
  );
  const app = createApp(undefined, {
    metaReview: { origin: "https://servinexa.com", auth, review },
  });
  return {
    app,
    auth,
    store,
    sender,
    token,
    cookie: META_REVIEW_COOKIE + "=" + token,
  };
}
describe("dedicated Meta reviewer HTTP boundary", () => {
  it("unknown usernames receive the safe HTTP denial without reserving persistent throttle state", async () => {
    const database = {
      query: vi.fn(async (_sql: string) => ({ rows: [] })),
      connect: vi.fn(),
    };
    const auth = new MetaReviewAuth(database as unknown as Pool);
    const isolated = createApp(undefined, {
      metaReview: {
        origin: headers.origin,
        auth,
        review: {} as ConfirmedReview<ReviewPrincipal>,
      },
    });
    try {
      for (let n = 0; n < 3; n++) {
        const result = await isolated.inject({
          method: "POST",
          url: root + "/login",
          headers,
          payload: {
            username: "review_" + randomBytes(16).toString("hex"),
            password: "synthetic",
          },
        });
        expect(result.statusCode).toBe(401);
        expect(result.json()).toEqual({ error: "META_REVIEW_LOGIN_REQUIRED" });
      }
      expect(database.connect).not.toHaveBeenCalled();
      expect(database.query).toHaveBeenCalledTimes(3);
      for (const [sql] of database.query.mock.calls)
        expect(sql).toMatch(
          /^SELECT id,salt,password_hash FROM servinexa_meta_review_account/,
        );
    } finally {
      await isolated.close();
    }
  });
  it("requires explicit synthetic body overrides and changes no fixed sender/recipient/transport facts", async () => {
    const directory = resolve(
      "test-results/meta-review-config-" + randomBytes(8).toString("hex"),
    );
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const file = directory + "/review.json";
    const value = {
      purpose: "meta-app-review-password-sandbox",
      origin: "https://servinexa.com",
      syntheticDataConfirmed: true,
      templateBodyParameters: [
        "Synthetic Customer",
        "ORDER-SYNTHETIC-001",
        "December 1, 2026",
      ],
    };
    const env = {
      SERVINEXA_META_REVIEW: "password_sandbox",
      SERVINEXA_META_REVIEW_CONFIG_FILE: file,
    };
    try {
      await writeFile(file, JSON.stringify(value), { mode: 0o600 });
      const config = metaReviewConfiguration(env, true)!;
      const operator = {
        ...reviewConfig,
        templateBodyParameters: ["private-sentinel-never-in-review"],
      };
      const reviewer = metaReviewSenderConfiguration(config, operator);
      expect(reviewer).toEqual({
        ...operator,
        templateBodyParameters: value.templateBodyParameters,
      });
      expect(operator.templateBodyParameters).toEqual([
        "private-sentinel-never-in-review",
      ]);
      expect(JSON.stringify(reviewer)).not.toContain("private-sentinel");
      expect(
        metaReviewSenderConfiguration(
          { ...config, templateBodyParameters: [] },
          operator,
        ),
      ).toEqual(reviewConfig);
      for (const invalid of [
        { ...value, syntheticDataConfirmed: false },
        { ...value, templateBodyParameters: undefined },
        { ...value, templateBodyParameters: [""] },
        { ...value, templateBodyParameters: ["a".repeat(1025)] },
        { ...value, recipient: "12025550100" },
        { ...value, origin: "http://127.0.0.1" },
      ]) {
        await writeFile(file, JSON.stringify(invalid));
        expect(() => metaReviewConfiguration(env, true)).toThrow();
      }
      await writeFile(file, JSON.stringify(value));
      await chmod(file, 0o644);
      expect(() => metaReviewConfiguration(env, true)).toThrow();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
  it("writes only an exclusive fsynced owner-only credential file outside source and refuses symlinks or overwrite", async () => {
    const directory = resolve(
      "test-results/meta-review-output-" + randomBytes(8).toString("hex"),
    );
    const source = directory + "/source",
      owner = directory + "/owner";
    await mkdir(source, { recursive: true, mode: 0o700 });
    await mkdir(owner, { mode: 0o700 });
    const output = owner + "/credentials.json";
    const synthetic = {
      account_id: "00000000-0000-4000-8000-000000000001",
      username: "synthetic-only",
      password: randomBytes(32).toString("hex"),
      valid_until: "2027-01-01T00:00:00.000Z",
    };
    try {
      await expect(
        MetaReviewCredentialFile.destination(output),
      ).rejects.toThrow("inside source");
      await expect(
        MetaReviewCredentialFile.destination(
          source + "/credentials.json",
          source,
        ),
      ).rejects.toThrow("inside source");
      await expect(
        MetaReviewCredentialFile.destination("relative-file", source),
      ).rejects.toThrow("absolute");
      await symlink(owner, directory + "/linked-owner");
      await expect(
        MetaReviewCredentialFile.destination(
          directory + "/linked-owner/credentials.json",
          source,
        ),
      ).rejects.toThrow("Symlink");
      const writer = await MetaReviewCredentialFile.destination(output, source);
      await writer.persist(synthetic);
      expect((await stat(output)).mode & 0o777).toBe(0o600);
      expect(JSON.parse(await readFile(output, "utf8"))).toEqual(synthetic);
      const duplicate = await MetaReviewCredentialFile.destination(
        output,
        source,
      );
      await expect(duplicate.persist(synthetic)).rejects.toThrow();
      await duplicate.discard();
      expect(JSON.parse(await readFile(output, "utf8"))).toEqual(synthetic);
      await writer.discard();
      await symlink(source + "/not-created", output);
      const linkedFile = await MetaReviewCredentialFile.destination(
        output,
        source,
      );
      await expect(linkedFile.persist(synthetic)).rejects.toThrow();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
  it("is disabled by default and rejects incomplete production configuration", async () => {
    expect(metaReviewConfiguration({}, false)).toBeUndefined();
    expect(() =>
      metaReviewConfiguration(
        { SERVINEXA_META_REVIEW: "password_sandbox" },
        false,
      ),
    ).toThrow();
    const app = createApp();
    expect((await app.inject({ url: root, headers })).statusCode).toBe(404);
    await app.close();
  });
  it("returns only an opaque host cookie, uses a sibling plugin and cannot read general routes", async () => {
    const { app, cookie, token, auth } = fixture();
    try {
      const result = await app.inject({
        method: "POST",
        url: root + "/login",
        headers,
        payload: { username: "synthetic", password: "synthetic" },
      });
      expect(result.json()).toEqual({ authenticated: true });
      expect(result.headers["set-cookie"]).toBe(
        `${cookie}; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=3600`,
      );
      expect(result.body).not.toContain(token);
      const session = await app.inject({
        url: root + "/session",
        headers: { ...headers, cookie },
      });
      expect(session.statusCode).toBe(200);
      expect(session.headers["cache-control"]).toBe("no-store");
      expect(session.body).not.toContain("workspace_scope");
      expect(auth.principal).toHaveBeenCalledWith(token);
      expect(
        (
          await app.inject({
            url: "/control/api/platform/me",
            headers: { ...headers, cookie },
          })
        ).statusCode,
      ).not.toBe(200);
    } finally {
      await app.close();
    }
  });
  it("requires exact CSRF facts and rejects Authorization, foreign cookies, duplicate cookies and workspace parameters", async () => {
    const { app, auth, cookie } = fixture();
    try {
      for (const altered of [
        { ...headers, origin: "https://evil.example" },
        { ...headers, origin: "https://servinexa.com:443" },
        { ...headers, "sec-fetch-site": "cross-site" },
        { ...headers, "sec-fetch-site": undefined },
        { ...headers, origin: undefined },
        { ...headers, "content-type": "text/plain" },
        { ...headers, authorization: "" },
        { ...headers, authorization: "Bearer svx_session_" + "f".repeat(43) },
      ]) {
        const clean = Object.fromEntries(
          Object.entries(altered).filter(([, value]) => value !== undefined),
        );
        const result = await app.inject({
          method: "POST",
          url: root + "/login",
          headers: clean,
          payload: "{}",
        });
        expect(result.statusCode).toBe(403);
      }
      expect(auth.login).not.toHaveBeenCalled();
      for (const foreign of [
        "",
        "__Host-servinexa-session=svx_session_" + "f".repeat(43),
        cookie + ";" + cookie,
      ]) {
        expect(
          (
            await app.inject({
              url: root,
              headers: { ...headers, cookie: foreign },
            })
          ).statusCode,
        ).toBe(401);
      }
      expect(
        (
          await app.inject({
            url: root + "?workspace_id=customer",
            headers: { ...headers, cookie },
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (
          await app.inject({
            method: "POST",
            url: root + "/confirmations",
            headers: { ...headers, cookie },
            payload: { tenant_id: "customer" },
          })
        ).statusCode,
      ).toBe(422);
    } finally {
      await app.close();
    }
  });
  it("only sends after the existing strict confirmation and clears the reviewer cookie on logout", async () => {
    const { app, cookie, sender } = fixture();
    try {
      const h = { ...headers, cookie };
      await app.inject({ url: root, headers: h });
      const prepared = await app.inject({
        method: "POST",
        url: root + "/confirmations",
        headers: h,
        payload: {},
      });
      expect(sender.send).not.toHaveBeenCalled();
      for (const payload of [
        { confirmed: true },
        { ...prepared.json(), confirmed: true, recipient: "123456789" },
      ])
        expect(
          (
            await app.inject({
              method: "POST",
              url: root + "/send",
              headers: h,
              payload,
            })
          ).statusCode,
        ).toBe(422);
      const sent = await app.inject({
        method: "POST",
        url: root + "/send",
        headers: h,
        payload: { challenge: prepared.json().challenge, confirmed: true },
      });
      expect(sent.json()).toEqual({ outcome: "accepted" });
      expect(sender.send).toHaveBeenCalledTimes(1);
      const logout = await app.inject({
        method: "POST",
        url: root + "/logout",
        headers: h,
        payload: {},
      });
      expect(logout.headers["set-cookie"]).toBe(
        `${META_REVIEW_COOKIE}=; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`,
      );
    } finally {
      await app.close();
    }
  });
  it("the unchanged standard Google identity rejects the reviewer token before consulting any provider or database", async () => {
    const reader = { session: vi.fn() };
    const provider = { exchange: vi.fn() };
    const google = new GoogleControlIdentity(
      {
        operatorDomains: ["honestytech.cd"],
        operatorSubjects: ["synthetic"],
      } as GoogleAuthConfiguration,
      reader as unknown as PostgresGoogleAuthStore,
      provider as unknown as GoogleOidcProvider,
      () => 0,
    );
    await expect(google.verify("mr1_" + "a".repeat(64))).rejects.toMatchObject({
      status: 401,
    });
    expect(reader.session).not.toHaveBeenCalled();
    expect(provider.exchange).not.toHaveBeenCalled();
    const control = new ControlPlane({
      identity: google,
      validationKey: new Uint8Array(32),
      templates: [],
      clock: () => 0,
      newId: () => "synthetic",
      repository: {
        collection: async () => { throw new Error("General collection access must not occur"); },
        application: async () => undefined,
        applications: async () => [],
        sandboxUsage: async () => null,
        integrationReferences: async () => [],
        createApplication: async () => {},
        tenants: async () => [],
        createTenant: async () => {},
        workspace: async () => {
          throw new Error("General workspace access must not occur");
        },
      },
      runtime: {
        run: async () => {
          throw new Error("General Runtime access must not occur");
        },
      },
      integrations: { validate() {} },
    });
    const app = createApp(control);
    try {
      for (const url of [
        "/control/api/studio/apps",
        "/control/api/platform/me",
        "/control/api/operator/whatsapp-review",
      ]) {
        for (const credential of [
          { authorization: "Bearer mr1_" + "a".repeat(64) },
          { cookie: META_REVIEW_COOKIE + "=mr1_" + "a".repeat(64) },
        ])
          expect(
            (await app.inject({ url, headers: credential })).statusCode,
          ).toBe(401);
      }
      expect(reader.session).not.toHaveBeenCalled();
      reader.session.mockResolvedValue({
        expires_at: 1000,
        subject: "synthetic",
        operator_domain: "honestytech.cd",
        member_id: null,
      });
      const normalToken = "svx_session_" + "f".repeat(43);
      const normalActor = await google.verify(normalToken);
      expect(normalActor.actor_id).toMatch(/^operator\.[a-f0-9]{32}$/);
      expect(normalActor.actor_id).not.toMatch(/^meta-review:/);
      expect(
        (
          await app.inject({
            url: "/control/api/operator/whatsapp-review",
            headers: { authorization: "Bearer " + normalToken },
          })
        ).statusCode,
      ).toBe(200);
    } finally {
      await app.close();
    }
  });
});
