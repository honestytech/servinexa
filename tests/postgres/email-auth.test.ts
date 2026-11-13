import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { ControlIdentity } from "@servinexa/contracts";
import { controlSystem } from "../control/support.js";
import { createApp } from "../../apps/api/src/app.js";
import { EmailAuth } from "../../apps/api/src/infrastructure/email-auth.js";
import { CustomerControlIdentity } from "../../apps/api/src/infrastructure/customer-control-identity.js";
import {
  GoogleControlIdentity,
  GoogleOidcProvider,
} from "../../apps/api/src/infrastructure/google-identity.js";
import { PostgresGoogleAuthStore } from "../../apps/api/src/infrastructure/google-auth-store.js";
import {
  provisionEmailSchema,
  verifyEmailSchema,
} from "../../apps/api/src/bootstrap/email-schema.js";

const config = {
  apiKey: "synthetic-resend-key-for-tests",
  from: "signin@email.test",
  codePepper: "b7".repeat(32),
  sessionSeconds: 300,
};
const google = {
  clientId: "synthetic.apps.googleusercontent.com",
  clientSecret: "synthetic-secret",
  redirects: {
    customer: "https://email.test/studio",
    operator: "https://email.test/admin",
  },
  operatorSubjects: ["operator"],
  operatorDomains: ["operator.email.test"],
  sessionSeconds: 300,
};
const opaque = () => randomBytes(32).toString("base64url");
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");

describe("customer email codes on owned disposable PostgreSQL", () => {
  let fixture: Awaited<ReturnType<typeof controlSystem>>;
  let app: ReturnType<typeof createApp>,
    service: EmailAuth,
    identity: CustomerControlIdentity,
    googleStore: PostgresGoogleAuthStore;
  let now: number;
  const sent = new Map<string, string>();
  const delivery = {
    send: vi.fn(async (email: string, code: string) => {
      sent.set(email, code);
    }),
  };
  beforeAll(async () => {
    fixture = await controlSystem();
    await fixture.pool.query(
      readFileSync("apps/api/migrations/auth/0001_google_sessions.sql", "utf8"),
    );
    await fixture.pool.query(
      readFileSync(
        "apps/api/migrations/email-auth/0001_email_codes.sql",
        "utf8",
      ),
    );
    googleStore = new PostgresGoogleAuthStore(fixture.pool);
    const googleIdentity = new GoogleControlIdentity(
      google,
      googleStore,
      new GoogleOidcProvider(google),
      () => now,
      true,
    );
    service = new EmailAuth(
      fixture.pool,
      config,
      google,
      delivery,
      () => now,
      true,
      (actor, client) => identity.revalidate(actor, client),
    );
    identity = new CustomerControlIdentity(
      googleIdentity,
      googleStore,
      service,
    );
    fixture.control.options.identity = identity;
    app = createApp(fixture.control, {
      emailAuth: service,
      platform: fixture.platform,
    });
    await app.ready();
  });
  beforeEach(async () => {
    now = 2000000000;
    sent.clear();
    delivery.send.mockClear();
    await fixture.pool.query(
      "TRUNCATE servinexa_email_challenges,servinexa_email_rates,servinexa_email_sessions,servinexa_email_bindings",
    );
    await fixture.pool.query(
      "DELETE FROM customer_members WHERE email LIKE '%email.test'",
    );
  });
  afterAll(async () => {
    await app?.close();
    await fixture?.app.close();
    await fixture?.pool.end();
  });
  const request = (
    path: string,
    payload?: object,
    token?: string,
    headers?: Record<string, string>,
  ) =>
    app.inject({
      url: "/control/api" + path,
      method: payload ? "POST" : "GET",
      ...(payload ? { payload } : {}),
      headers: {
        ...(token ? { authorization: "Bearer " + token } : {}),
        ...headers,
      },
    });
  const start = (
    email: string,
    intent: "signup" | "login" = "signup",
    ip = "127.0.0.1",
  ) => service.start({ email, language: "en", intent }, ip);
  const redeem = (
    challenge_id: string,
    code: string,
    ip = "127.0.0.1",
    actor?: ControlIdentity,
  ) => service.redeem({ challenge_id, code }, ip, actor);
  async function signup(email = "new@email.test") {
    const challenge = await start(email);
    const result = await redeem(challenge.challenge_id, sent.get(email)!);
    if (!("token" in result)) throw new Error("Expected customer session");
    return {
      token: result.token,
      actor: await identity.verify(result.token),
      challenge,
      code: sent.get(email)!,
    };
  }
  async function member(email: string, subject = opaque()) {
    const id = randomBytes(16).toString("hex");
    await fixture.pool.query(
      "INSERT INTO customer_members(id,customer_id,email,role,identity,created_at) VALUES($1,'default',$2,'admin',$3,$4)",
      [id, email, "https://accounts.google.com|" + subject, now],
    );
    const token = "svx_session_" + opaque();
    await googleStore.issue({
      token_hash: hash(token),
      member_id: id,
      subject,
      operator_domain: null,
      created_at: now,
      expires_at: now + 300,
    });
    return { id, token, actor: await identity.verify(token) };
  }
  it.each(["logout", "expiry"] as const)(
    "restores an email browser session until %s without extending its lifetime",
    async (ending) => {
      const email = "restore@email.test";
      const challenge = await start(email);
      const browser = {
        origin: "https://email.test",
        "sec-fetch-site": "same-origin",
      };
      const verified = await request(
        "/auth/email/verify",
        {
          challenge_id: challenge.challenge_id,
          code: sent.get(email)!,
        },
        undefined,
        browser,
      );
      expect(verified.statusCode).toBe(200);
      const token = verified.json().token as string;
      const actor = await identity.verify(token);
      const issued = String(verified.headers["set-cookie"]);
      expect(issued).toContain(
        `__Host-servinexa-customer-session=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Expires=`,
      );
      const headers = { ...browser, cookie: issued.split(";")[0]! };
      const restored = await request(
        "/auth/session",
        { portal: "customer" },
        undefined,
        headers,
      );
      expect(restored.statusCode).toBe(200);
      expect(restored.json()).toEqual({
        token,
        expires_at: actor.session_expires_at,
      });
      expect(restored.headers["set-cookie"]).toBeUndefined();
      expect(
        (
          await request(
            "/auth/session",
            { portal: "operator" },
            undefined,
            headers,
          )
        ).statusCode,
      ).toBe(401);
      expect(
        (await request("/platform/me", undefined, undefined, headers))
          .statusCode,
      ).toBe(401);
      if (ending === "logout") {
        const logout = await request(
          "/auth/logout",
          { portal: "customer" },
          token,
          headers,
        );
        expect(logout.statusCode).toBe(200);
        expect(logout.headers["set-cookie"]).toContain("Max-Age=0");
      } else now += 301;
      const rejected = await request(
        "/auth/session",
        { portal: "customer" },
        undefined,
        headers,
      );
      expect(rejected.statusCode).toBe(401);
      expect(rejected.headers["set-cookie"]).toContain("Max-Age=0");
    },
  );

  it("atomically redeems once under concurrency and authorizes the shared customer /platform/me flow", async () => {
    const challenge = await start("new@email.test");
    const code = sent.get("new@email.test")!;
    expect(code).toMatch(/^[0-9]{8}$/);
    const stored = (
      await fixture.pool.query("SELECT * FROM servinexa_email_challenges")
    ).rows[0];
    expect(stored.code_hash).not.toContain(code);
    expect(stored.id).not.toBe(challenge.challenge_id);
    const results = await Promise.allSettled([
      redeem(challenge.challenge_id, code),
      redeem(challenge.challenge_id, code),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const success = results.find(
      (r) => r.status === "fulfilled",
    ) as PromiseFulfilledResult<{ token: string }>;
    const me = await request("/platform/me", undefined, success.value.token);
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({ role: "admin", development: false });
    expect(
      (await request("/platform/tenants", undefined, success.value.token))
        .statusCode,
    ).toBe(403);
    const actor = await identity.verify(success.value.token);
    expect(actor.tenant_id).not.toBe("default");
    const row = (
      await fixture.pool.query(
        "SELECT identity FROM customer_members WHERE id=$1",
        [actor.actor_id.slice(7)],
      )
    ).rows[0];
    expect(row.identity).toBe("servinexa.email|" + actor.actor_id.slice(7));
    await expect(redeem(challenge.challenge_id, code)).rejects.toMatchObject({
      code: "EMAIL_CODE_REJECTED",
    });
    await request("/auth/logout", {}, success.value.token);
    expect(
      (await request("/platform/me", undefined, success.value.token))
        .statusCode,
    ).toBe(401);
  });

  it("does not claim invitations or auto-link Google membership by matching email", async () => {
    const existing = await member("existing@email.test");
    for (const intent of ["login", "signup"] as const) {
      const challenge = await start("existing@email.test", intent);
      expect(delivery.send).not.toHaveBeenCalled();
      await expect(
        redeem(challenge.challenge_id, "00000000"),
      ).rejects.toMatchObject({ code: "EMAIL_CODE_REJECTED" });
      now += 60;
    }
    await fixture.pool.query(
      "UPDATE customer_members SET identity=NULL WHERE id=$1",
      [existing.id],
    );
    await start("existing@email.test", "login");
    expect(delivery.send).not.toHaveBeenCalled();
    expect(
      (
        await fixture.pool.query(
          "SELECT identity FROM customer_members WHERE id=$1",
          [existing.id],
        )
      ).rows[0].identity,
    ).toBeNull();
    const disabled = new EmailAuth(
      fixture.pool,
      config,
      google,
      delivery,
      () => now,
      false,
      async () => {},
    );
    await disabled.start(
      { email: "disabled@email.test", intent: "signup", language: "fr" },
      "other-ip",
    );
    expect(delivery.send).not.toHaveBeenCalled();
  });

  it("requires the same live customer for explicit linking without overwriting their Google identity", async () => {
    const existing = await member("existing@email.test");
    const other = await member("other@email.test");
    const started = await request(
      "/auth/email/link/start",
      { email: "existing@email.test", language: "fr" },
      existing.token,
    );
    expect(started.statusCode).toBe(202);
    const challenge = started.json() as { challenge_id: string };
    const code = sent.get("existing@email.test")!;
    await expect(redeem(challenge.challenge_id, code)).rejects.toMatchObject({
      code: "EMAIL_CODE_REJECTED",
    });
    await expect(
      redeem(challenge.challenge_id, code, "link-ip", other.actor),
    ).rejects.toMatchObject({ code: "EMAIL_LINK_REJECTED" });
    const linked = await request(
      "/auth/email/link/verify",
      { challenge_id: challenge.challenge_id, code },
      existing.token,
    );
    expect(linked.statusCode).toBe(200);
    expect(linked.json()).toEqual({ linked: true });
    await expect(identity.verify(existing.token)).resolves.toMatchObject({
      actor_id: existing.actor.actor_id,
    });
    now += 60;
    const login = await start("existing@email.test", "login");
    const result = await redeem(
      login.challenge_id,
      sent.get("existing@email.test")!,
    );
    expect(
      "token" in result && (await identity.verify(result.token)),
    ).toMatchObject({
      actor_id: existing.actor.actor_id,
      tenant_id: "default",
    });
    const stored = (
      await fixture.pool.query(
        "SELECT m.identity,b.member_identity FROM customer_members m JOIN servinexa_email_bindings b ON b.member_id=m.id WHERE m.id=$1",
        [existing.id],
      )
    ).rows[0];
    expect(stored.identity).toBe(stored.member_identity);
    expect(stored.identity).toMatch(/^https:\/\/accounts.google.com\|/);
    await expect(
      service.start(
        { email: "different@email.test", language: "en" },
        "link-ip",
        existing.actor,
      ),
    ).rejects.toMatchObject({ code: "EMAIL_LINK_REJECTED" });
    await googleStore.revoke(hash(existing.token), now);
    await expect(
      service.start(
        { email: "existing@email.test", language: "en" },
        "link-ip",
        existing.actor,
      ),
    ).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
  });

  it("rejects Operator tokens, Operator-bound membership, and managed Workspace email bypass", async () => {
    const token = "svx_session_" + opaque();
    await googleStore.issue({
      token_hash: hash(token),
      member_id: null,
      subject: "operator",
      operator_domain: "operator.email.test",
      created_at: now,
      expires_at: now + 300,
    });
    const operator = await identity.verify(token);
    for (const path of ["/auth/email/start", "/auth/email/link/start"]) {
      const response = await request(
        path,
        {
          email: "operator@email.test",
          language: "en",
          ...(path.endsWith("/email/start") ? { intent: "signup" } : {}),
        },
        token,
      );
      expect(response.statusCode).toBe(403);
    }
    await expect(
      service.start(
        { email: "operator@email.test", language: "en" },
        "ip",
        operator,
      ),
    ).rejects.toMatchObject({ code: "CUSTOMER_REQUIRED" });
    const existing = await member("managed@email.test");
    const managed = new EmailAuth(
      fixture.pool,
      config,
      { ...google, tenantDomains: { default: ["email.test"] } },
      delivery,
      () => now,
      true,
      (actor, client) => identity.revalidate(actor, client),
    );
    await expect(
      managed.start(
        { email: "managed@email.test", language: "en" },
        "ip",
        existing.actor,
      ),
    ).rejects.toMatchObject({ code: "EMAIL_LINK_REJECTED" });
    await fixture.pool.query(
      "UPDATE customer_members SET identity='https://accounts.google.com|operator' WHERE id=$1",
      [existing.id],
    );
    await fixture.pool.query(
      "INSERT INTO servinexa_email_bindings VALUES($1,'managed@email.test','https://accounts.google.com|operator',$2)",
      [existing.id, now],
    );
    await start("managed@email.test", "login");
    expect(delivery.send).not.toHaveBeenCalled();
    expect(
      (await request("/auth/config?portal=operator")).json(),
    ).not.toHaveProperty("email_code");
  });

  it("reserves Operator domains against anonymous signup, bound login, linking and retained email authority", async () => {
    const email = "unbound@operator.email.test";
    await start(email, "signup");
    now += 60;
    await start(email, "login");
    expect(delivery.send).not.toHaveBeenCalled();
    await expect(
      start("unbound@operator.email.test.", "signup"),
    ).rejects.toMatchObject({ code: "INVALID_EMAIL_REQUEST" });

    const permissive = new EmailAuth(
      fixture.pool,
      config,
      { ...google, operatorDomains: [] },
      delivery,
      () => now,
      true,
      (actor, client) => identity.revalidate(actor, client),
    );
    const pendingEmail = "pending@operator.email.test";
    const pending = await permissive.start(
      { email: pendingEmail, intent: "signup", language: "en" },
      "pending-ip",
    );
    await expect(
      redeem(pending.challenge_id, sent.get(pendingEmail)!),
    ).rejects.toMatchObject({ code: "EMAIL_CODE_REJECTED" });
    expect(
      (
        await fixture.pool.query(
          "SELECT id FROM customer_members WHERE lower(email)=$1",
          [pendingEmail],
        )
      ).rows,
    ).toHaveLength(0);

    const boundEmail = "bound@operator.email.test";
    const existing = await member(boundEmail);
    await fixture.pool.query(
      `INSERT INTO servinexa_email_bindings(member_id,email,member_identity,created_at)
       SELECT id,lower(email),identity,$2 FROM customer_members WHERE id=$1`,
      [existing.id, now],
    );
    await start(boundEmail, "login");
    expect(sent.has(boundEmail)).toBe(false);
    await expect(
      service.start(
        { email: boundEmail, language: "en" },
        "link-ip",
        existing.actor,
      ),
    ).rejects.toMatchObject({ code: "EMAIL_LINK_REJECTED" });
    now += 60;
    const oldPolicyChallenge = await permissive.start(
      { email: boundEmail, intent: "login", language: "en" },
      "old-policy-ip",
    );
    const result = await permissive.redeem(
      {
        challenge_id: oldPolicyChallenge.challenge_id,
        code: sent.get(boundEmail)!,
      },
      "old-policy-ip",
    );
    if (!("token" in result)) throw new Error("Expected fixture session");
    await expect(identity.verify(result.token)).rejects.toMatchObject({
      code: "AUTH_REQUIRED",
    });
  });

  it("limits guesses, invalidates on resend, and expires challenges exactly at ten minutes", async () => {
    const first = await start("attempts@email.test");
    const correct = sent.get("attempts@email.test")!;
    const wrong = correct === "00000000" ? "00000001" : "00000000";
    for (let i = 0; i < 5; i++)
      await expect(redeem(first.challenge_id, wrong)).rejects.toMatchObject({
        code: "EMAIL_CODE_REJECTED",
      });
    await expect(redeem(first.challenge_id, correct)).rejects.toMatchObject({
      code: "EMAIL_CODE_REJECTED",
    });
    now += 59;
    await expect(start("attempts@email.test")).rejects.toMatchObject({
      status: 429,
    });
    now += 1;
    const second = await start("attempts@email.test");
    await expect(redeem(first.challenge_id, correct)).rejects.toMatchObject({
      code: "EMAIL_CODE_REJECTED",
    });
    now += 600;
    await expect(
      redeem(second.challenge_id, sent.get("attempts@email.test")!),
    ).rejects.toMatchObject({ code: "EMAIL_CODE_REJECTED" });
    expect(
      (
        await fixture.pool.query(
          "SELECT count(*)::int AS count FROM servinexa_email_challenges",
        )
      ).rows[0].count,
    ).toBe(0);
  });

  it("enforces durable per-email and socket-IP issuance/attempt budgets and cleans expired rates", async () => {
    for (let i = 0; i < 5; i++) {
      await start("budget@email.test", "signup", "email-budget-ip");
      now += 60;
    }
    const secondReplica = new EmailAuth(
      fixture.pool,
      config,
      google,
      delivery,
      () => now,
      true,
      (actor, client) => identity.revalidate(actor, client),
    );
    await expect(
      secondReplica.start(
        { email: "budget@email.test", intent: "signup", language: "en" },
        "different-ip",
      ),
    ).rejects.toMatchObject({ status: 429 });
    for (let i = 0; i < 20; i++)
      await start(`missing${i}@email.test`, "login", "same-socket");
    await expect(
      start("over@email.test", "login", "same-socket"),
    ).rejects.toMatchObject({ status: 429 });
    for (let i = 0; i < 100; i++)
      await expect(
        redeem(opaque(), "00000000", "guess-socket"),
      ).rejects.toMatchObject({ code: "EMAIL_CODE_REJECTED" });
    await expect(
      redeem(opaque(), "00000000", "guess-socket"),
    ).rejects.toMatchObject({ status: 429 });
    now += 3601;
    await start("fresh@email.test", "login", "new-socket");
    expect(
      (
        await fixture.pool.query(
          "SELECT count(*)::int AS count FROM servinexa_email_rates",
        )
      ).rows[0].count,
    ).toBe(2);
  });

  it("bounds per-email guesses across resend challenges and different client sockets", async () => {
    for (let generation = 0; generation < 4; generation++) {
      const challenge = await start(
        "shared-budget@email.test",
        "signup",
        "issuance-ip",
      );
      const correct = sent.get("shared-budget@email.test")!;
      const wrong = correct === "00000000" ? "00000001" : "00000000";
      for (let i = 0; i < 5; i++)
        await expect(
          redeem(challenge.challenge_id, wrong, `guess-ip-${generation}-${i}`),
        ).rejects.toMatchObject({ code: "EMAIL_CODE_REJECTED" });
      now += 60;
    }
    const challenge = await start(
      "shared-budget@email.test",
      "signup",
      "issuance-ip",
    );
    await expect(
      redeem(
        challenge.challenge_id,
        sent.get("shared-budget@email.test")!,
        "fresh-socket",
      ),
    ).rejects.toMatchObject({ status: 429 });
  });

  it("revalidates role changes, member removal, binding changes and expiry for email sessions", async () => {
    const { token, actor } = await signup();
    await fixture.pool.query(
      "UPDATE customer_members SET role='viewer' WHERE id=$1",
      [actor.actor_id.slice(7)],
    );
    await expect(identity.revalidate(actor)).rejects.toMatchObject({
      code: "AUTH_REQUIRED",
    });
    await expect(identity.verify(token)).resolves.toMatchObject({
      role: "viewer",
    });
    await fixture.pool.query(
      "UPDATE customer_members SET identity='changed' WHERE id=$1",
      [actor.actor_id.slice(7)],
    );
    await expect(identity.verify(token)).rejects.toMatchObject({
      code: "AUTH_REQUIRED",
    });
    const second = await signup("second@email.test");
    now += 300;
    await expect(identity.verify(second.token)).rejects.toMatchObject({
      code: "AUTH_REQUIRED",
    });
    const third = await signup("third@email.test");
    await fixture.pool.query("DELETE FROM customer_members WHERE id=$1", [
      third.actor.actor_id.slice(7),
    ]);
    await expect(identity.verify(third.token)).rejects.toMatchObject({
      code: "AUTH_REQUIRED",
    });
  });

  it("fails closed on provider rejection and enforces exact public request schemas without forwarded-IP trust", async () => {
    expect((await request("/auth/config")).json()).toMatchObject({
      provider: "google",
      email_code: { configured: true, code_length: 8 },
    });
    await expect(verifyEmailSchema(fixture.pool)).rejects.toThrow();
    await expect(provisionEmailSchema(fixture.pool)).rejects.toThrow(
      "Dedicated Servinexa",
    );
    delivery.send.mockRejectedValueOnce(
      new Error("synthetic delivery failure"),
    );
    const failure = await request("/auth/email/start", {
      email: "failed@email.test",
      intent: "signup",
      language: "en",
    });
    expect(failure.statusCode).toBe(503);
    expect(JSON.stringify(failure.json())).not.toContain("synthetic");
    expect(
      (
        await fixture.pool.query(
          "SELECT count(*)::int AS count FROM servinexa_email_challenges",
        )
      ).rows[0].count,
    ).toBe(0);
    for (const payload of [
      {
        email: "new@email.test",
        intent: "signup",
        language: "en",
        portal: "operator",
      },
      { email: "new@email.test", intent: "signup" },
      { email: "new@email.test", intent: "unknown", language: "en" },
    ])
      expect((await request("/auth/email/start", payload)).statusCode).toBe(
        422,
      );
    expect(
      (
        await request("/auth/email/start?portal=operator", {
          email: "new@email.test",
          intent: "signup",
          language: "en",
        })
      ).statusCode,
    ).toBe(422);
    expect(
      (
        await request("/auth/email/verify", {
          challenge_id: opaque(),
          code: 12345678,
        })
      ).statusCode,
    ).toBe(422);
    const response = await request(
      "/auth/email/start",
      { email: "new@email.test", intent: "signup", language: "en" },
      undefined,
      { "x-forwarded-for": "1.2.3.4" },
    );
    expect(response.statusCode).toBe(202);
    expect(Object.keys(response.json()).sort()).toEqual([
      "challenge_id",
      "expires_in",
      "retry_after",
    ]);
    expect(
      (
        await request(
          "/auth/email/start",
          { email: "new@email.test", intent: "signup", language: "en" },
          undefined,
          { "x-forwarded-for": "5.6.7.8" },
        )
      ).statusCode,
    ).toBe(429);
  });
});
