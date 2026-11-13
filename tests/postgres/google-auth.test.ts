import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  sign,
  type KeyObject,
} from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { controlSystem } from "../control/support.js";
import { createPlatform } from "../../apps/api/src/bootstrap/platform.js";
import { deploymentConfig } from "../../apps/api/src/config/deployment.js";
import {
  GoogleControlIdentity,
  GoogleOidcProvider,
} from "../../apps/api/src/infrastructure/google-identity.js";
import {
  googleIssuer,
  PostgresGoogleAuthStore,
} from "../../apps/api/src/infrastructure/google-auth-store.js";
import { googleAuthConfiguration } from "../../apps/api/src/config/google-auth.js";

describe("durable Google authentication on owned PostgreSQL", () => {
  let fixture: Awaited<ReturnType<typeof controlSystem>>;
  let system: ReturnType<typeof createPlatform>;
  let identity: GoogleControlIdentity,
    provider: GoogleOidcProvider,
    store: PostgresGoogleAuthStore;
  let privateKey: KeyObject, now: number;
  const tokens = new Map<string, string>();
  const config = {
    clientId: "synthetic-client.apps.googleusercontent.com",
    clientSecret: "synthetic-google-secret-for-tests",
    redirects: {
      customer: "https://servinexa.example.test/studio",
      operator: "https://servinexa.example.test/admin",
    },
    operatorSubjects: ["authorized-operator"],
    operatorDomains: ["example.test"],
    sessionSeconds: 300,
  };
  const key = () => randomBytes(32).toString("hex");
  const deployment = deploymentConfig({
    NODE_ENV: "development",
    SERVINEXA_MODE: "private_demo",
    DEPLOY_ID: "servinexa-demo-google-test",
    POSTGRES_HOST: "database",
    POSTGRES_PORT: "5432",
    POSTGRES_DB: "servinexa_demo",
    POSTGRES_USER: "servinexa_demo",
    POSTGRES_PASSWORD: "demo-database-" + key(),
    DEMO_ADMIN_TOKEN: "demo-admin-" + key(),
    DEMO_OPERATOR_TOKEN: "demo-operator-" + key(),
    DEMO_CHAT_TOKEN: "demo-chat-" + key(),
    DEMO_CARRIER_TOKEN: "demo-carrier-" + key(),
    DEMO_EXECUTION_KEY: key(),
    DEMO_WHATSAPP_KEY: key(),
  });
  const request = (
    path: string,
    token?: string,
    payload?: object,
    headers?: Record<string, string>,
  ) =>
    system.app.inject({
      url: "/control/api" + path,
      method: payload ? "POST" : "GET",
      headers: {
        ...(token ? { authorization: "Bearer " + token } : {}),
        ...headers,
      },
      ...(payload ? { payload } : {}),
    });
  beforeAll(async () => {
    fixture = await controlSystem();
    await fixture.pool.query(
      readFileSync("apps/api/migrations/auth/0001_google_sessions.sql", "utf8"),
    );
    now = Math.floor(Date.now() / 1000);
    const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
    privateKey = pair.privateKey;
    provider = new GoogleOidcProvider(
      config,
      async () => pair.publicKey,
      vi.fn(async (_url: string | URL | Request, options?: RequestInit) => {
        const code = (options!.body as URLSearchParams).get("code")!;
        const token = tokens.get(code);
        tokens.delete(code);
        return token
          ? Response.json({ id_token: token })
          : new Response(null, { status: 400 });
      }) as unknown as typeof fetch,
    );
    store = new PostgresGoogleAuthStore(fixture.pool);
    identity = new GoogleControlIdentity(config, store, provider, () => now);
    system = createPlatform(fixture.pool, { ...deployment, google: config });
    expect(system.control.options.identity.development).toBe(false);
    expect(system.local.chatIdentity.development).toBe(false);
    system.control.options.identity = identity;
    await system.app.ready();
  });
  afterAll(async () => {
    await system?.app.close();
    await fixture?.app.close();
    await fixture?.pool.end();
  });
  async function invite(email = randomUUID() + "@gmail.com", bound?: string) {
    const id = randomUUID().replaceAll("-", "");
    await fixture.pool.query(
      `INSERT INTO customer_members(id,customer_id,email,role,identity,created_at)
      VALUES($1,'default',$2,'admin',$3,1)`,
      [id, email, bound ? googleIssuer + "|" + bound : null],
    );
    return { id, email };
  }
  async function begin(
    email: string,
    portal: "customer" | "operator" = "customer",
    claims: Record<string, unknown> = {},
  ) {
    const source = {
      code: randomUUID(),
      verifier: randomBytes(48).toString("base64url"),
      state: randomBytes(32).toString("base64url"),
      nonce: randomBytes(32).toString("base64url"),
      portal,
    };
    const start = await request("/auth/start", undefined, {
      portal,
      state: source.state,
      nonce: source.nonce,
      challenge: createHash("sha256")
        .update(source.verifier)
        .digest("base64url"),
    });
    expect(start.statusCode).toBe(200);
    expect(
      new URL(start.json().authorization_url).searchParams.get("redirect_uri"),
    ).toBe(config.redirects[portal]);
    const payload = {
      sub: "subject-" + source.code,
      iss: googleIssuer,
      aud: config.clientId,
      email,
      email_verified: true,
      nonce: source.nonce,
      iat: now,
      exp: now + 3600,
      ...claims,
    };
    const unsigned =
      Buffer.from(JSON.stringify({ alg: "RS256", kid: "synthetic" })).toString(
        "base64url",
      ) +
      "." +
      Buffer.from(JSON.stringify(payload)).toString("base64url");
    tokens.set(
      source.code,
      unsigned +
        "." +
        sign("RSA-SHA256", Buffer.from(unsigned), privateKey).toString(
          "base64url",
        ),
    );
    return source;
  }
  async function login(
    email: string,
    portal: "customer" | "operator" = "customer",
    claims: Record<string, unknown> = {},
  ) {
    const response = await request(
      "/auth/exchange",
      undefined,
      await begin(email, portal, claims),
    );
    expect(response.statusCode).toBe(200);
    return response.json().token as string;
  }
  const browser = {
    origin: "https://servinexa.example.test",
    "sec-fetch-site": "same-origin",
  };
  it.each(["customer", "operator"] as const)(
    "restores a durable %s browser session without extending expiry and revokes it on cookie-only logout",
    async (portal) => {
      const email =
        portal === "customer"
          ? (await invite()).email
          : "operator@example.test";
      const source = await begin(
        email,
        portal,
        portal === "operator"
          ? { sub: "authorized-operator", hd: "example.test" }
          : {},
      );
      const exchanged = await request(
        "/auth/exchange",
        undefined,
        source,
        browser,
      );
      expect(exchanged.statusCode).toBe(200);
      const token = exchanged.json().token as string;
      const expires = (await identity.verify(token)).session_expires_at!;
      const issued = String(exchanged.headers["set-cookie"]);
      expect(issued).toBe(
        `__Host-servinexa-${portal}-session=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Expires=${new Date(expires * 1000).toUTCString()}`,
      );
      const cookie = issued.split(";")[0]!;
      const headers = { ...browser, cookie };
      expect((await request("/auth/config")).json().session_restore).toBe(true);
      for (let attempt = 0; attempt < 2; attempt++) {
        const restored = await request(
          "/auth/session",
          undefined,
          { portal },
          headers,
        );
        expect(restored.statusCode).toBe(200);
        expect(restored.json()).toEqual({ token, expires_at: expires });
        expect(restored.headers["cache-control"]).toBe("no-store");
        expect(restored.headers["set-cookie"]).toBeUndefined();
      }
      expect(
        (await request("/platform/me", undefined, undefined, headers))
          .statusCode,
      ).toBe(401);
      const other = portal === "customer" ? "operator" : "customer";
      expect(
        (await request("/auth/session", undefined, { portal: other }, headers))
          .statusCode,
      ).toBe(401);
      expect(
        (
          await request(
            "/auth/session",
            undefined,
            { portal: other },
            {
              ...browser,
              cookie: `__Host-servinexa-${other}-session=${token}`,
            },
          )
        ).statusCode,
      ).toBe(401);
      const logout = await request(
        "/auth/logout",
        undefined,
        { portal },
        headers,
      );
      expect(logout.statusCode).toBe(200);
      expect(logout.headers["set-cookie"]).toContain("Max-Age=0");
      expect(logout.headers["set-cookie"]).toContain(`-${portal}-session=`);
      expect(
        (await request("/auth/session", undefined, { portal }, headers))
          .statusCode,
      ).toBe(401);
      await expect(identity.verify(token)).rejects.toMatchObject({
        status: 401,
      });
    },
  );
  it("fails closed on untrusted origins, ambiguous cookies, changed membership and expiry, without discarding sessions on infrastructure errors", async () => {
    const member = await invite();
    const exchanged = await request(
      "/auth/exchange",
      undefined,
      await begin(member.email),
      browser,
    );
    const token = exchanged.json().token as string;
    const cookie = String(exchanged.headers["set-cookie"]).split(";")[0]!;
    const headers = { ...browser, cookie };
    for (const invalid of [
      { cookie },
      { ...headers, origin: "https://foreign.example.test" },
      { ...headers, "sec-fetch-site": "same-site" },
      { ...headers, "sec-fetch-site": "cross-site" },
    ]) {
      const result = await request(
        "/auth/session",
        undefined,
        { portal: "customer" },
        invalid,
      );
      expect(result.statusCode).toBe(403);
      expect(result.headers["set-cookie"]).toBeUndefined();
    }
    for (const value of ["", cookie + "; " + cookie]) {
      const result = await request(
        "/auth/session",
        undefined,
        { portal: "customer" },
        {
          ...browser,
          cookie: value,
        },
      );
      expect(result.statusCode).toBe(401);
      expect(result.headers["set-cookie"]).toContain("Max-Age=0");
    }
    const verification = vi
      .spyOn(identity, "verify")
      .mockRejectedValueOnce(new Error("Synthetic database unavailable"));
    try {
      const unavailable = await request(
        "/auth/session",
        undefined,
        { portal: "customer" },
        headers,
      );
      expect(unavailable.statusCode).toBe(503);
      expect(unavailable.headers["set-cookie"]).toBeUndefined();
    } finally {
      verification.mockRestore();
    }
    await fixture.pool.query(
      "UPDATE customer_members SET role='viewer' WHERE id=$1",
      [member.id],
    );
    expect(
      (
        await request(
          "/auth/session",
          undefined,
          { portal: "customer" },
          headers,
        )
      ).statusCode,
    ).toBe(200);
    expect((await request("/platform/me", token)).json().role).toBe("viewer");
    now += 301;
    try {
      const expired = await request(
        "/auth/session",
        undefined,
        { portal: "customer" },
        headers,
      );
      expect(expired.statusCode).toBe(401);
      expect(expired.headers["set-cookie"]).toContain("Max-Age=0");
    } finally {
      now -= 301;
    }
    await fixture.pool.query("DELETE FROM customer_members WHERE id=$1", [
      member.id,
    ]);
    expect(
      (
        await request(
          "/auth/session",
          undefined,
          { portal: "customer" },
          headers,
        )
      ).statusCode,
    ).toBe(401);
  });
  it("persists hashed proofs and opaque sessions; restart retains roles while logout and expiry revoke access", async () => {
    const member = await invite(),
      source = await begin(member.email);
    const rows = (
      await fixture.pool.query("SELECT * FROM servinexa_auth_transactions")
    ).rows;
    expect(JSON.stringify(rows)).not.toContain(source.state);
    expect(JSON.stringify(rows)).not.toContain(source.nonce);
    const result = await request("/auth/exchange", undefined, source);
    expect(result.statusCode).toBe(200);
    expect(result.headers["cache-control"]).toBe("no-store");
    const token = result.json().token as string;
    expect(token).toMatch(/^svx_session_[A-Za-z0-9_-]{43}$/);
    expect(
      JSON.stringify(
        (await fixture.pool.query("SELECT * FROM servinexa_auth_sessions"))
          .rows,
      ),
    ).not.toContain(token);
    const restarted = new GoogleControlIdentity(
      config,
      new PostgresGoogleAuthStore(fixture.pool),
      provider,
      () => now,
    );
    expect(await restarted.verify(token)).toMatchObject({
      tenant_id: "default",
      role: "admin",
      development: false,
    });
    expect(
      (await request("/auth/exchange", undefined, source)).statusCode,
    ).toBe(401);
    await fixture.pool.query(
      "UPDATE customer_members SET role='viewer' WHERE id=$1",
      [member.id],
    );
    expect(await restarted.verify(token)).toMatchObject({ role: "viewer" });
    expect(
      (
        await request("/studio/apps", token, {
          name: "Blocked write",
          description: "",
        })
      ).statusCode,
    ).toBe(403);
    expect((await request("/platform/tenants", token)).statusCode).toBe(403);
    expect((await request("/auth/logout", token, {})).statusCode).toBe(200);
    expect((await request("/auth/logout", token, {})).statusCode).toBe(200);
    await expect(restarted.verify(token)).rejects.toMatchObject({
      status: 401,
    });
    const expiry = await login(member.email, "customer", {
      sub: "subject-" + source.code,
    });
    now += 301;
    await expect(restarted.verify(expiry)).rejects.toMatchObject({
      status: 401,
    });
    now -= 301;
    const deleted = await login(member.email, "customer", {
      sub: "subject-" + source.code,
    });
    await fixture.pool.query("DELETE FROM customer_members WHERE id=$1", [
      member.id,
    ]);
    await expect(restarted.verify(deleted)).rejects.toMatchObject({
      status: 401,
    });
  });
  it("rejects foreign state, PKCE, nonce, portal and transaction expiry without consuming the valid proof", async () => {
    const member = await invite(),
      source = await begin(member.email);
    for (const invalid of [
      { state: randomBytes(32).toString("base64url") },
      { verifier: "v".repeat(64) },
      { nonce: "n".repeat(43) },
      { portal: "operator" },
    ]) {
      const result = await request("/auth/exchange", undefined, {
        ...source,
        ...invalid,
      });
      expect(result.statusCode).toBe(401);
      expect(result.headers["cache-control"]).toBe("no-store");
    }
    expect(
      (await request("/auth/exchange", undefined, source)).statusCode,
    ).toBe(200);
    const expired = await begin(member.email);
    now += 601;
    expect(
      (await request("/auth/exchange", undefined, expired)).statusCode,
    ).toBe(401);
    now -= 601;
    const race = await begin((await invite()).email);
    const results = await Promise.all([
      request("/auth/exchange", undefined, race),
      request("/auth/exchange", undefined, race),
    ]);
    expect(results.map((result) => result.statusCode).sort()).toEqual([
      200, 401,
    ]);
  });
  it("requires existing unambiguous membership and does not trust third-party email or role claims", async () => {
    expect(
      (
        await request(
          "/auth/exchange",
          undefined,
          await begin("uninvited@gmail.com"),
        )
      ).statusCode,
    ).toBe(403);
    const thirdParty = await invite("third-party@example.test");
    expect(
      (
        await request(
          "/auth/exchange",
          undefined,
          await begin(thirdParty.email),
        )
      ).statusCode,
    ).toBe(403);
    const token = await login(thirdParty.email, "customer", {
      hd: "example.test",
      role: "operator",
      tenant_id: "foreign",
    });
    expect(await identity.verify(token)).toMatchObject({
      role: "admin",
      tenant_id: "default",
    });
    const bound = await invite("bound@example.test", "bound-subject");
    expect(
      await identity.verify(
        await login(bound.email, "customer", { sub: "bound-subject" }),
      ),
    ).toMatchObject({ tenant_id: "default" });
    const ambiguous = await invite("Ambiguous@gmail.com");
    await invite("ambiguous@gmail.com");
    expect(
      (
        await request(
          "/auth/exchange",
          undefined,
          await begin(ambiguous.email.toLowerCase()),
        )
      ).statusCode,
    ).toBe(403);
    const changed = await invite();
    const issued = await login(changed.email);
    await fixture.pool.query(
      "UPDATE customer_members SET identity=NULL WHERE id=$1",
      [changed.id],
    );
    await expect(identity.verify(issued)).rejects.toMatchObject({
      status: 401,
    });
  });
  it("allows explicit first Google signup into an isolated unverified workspace, not an existing tenant or Admin", async () => {
    const signup = new GoogleControlIdentity(
      config,
      store,
      provider,
      () => now,
      true,
    );
    expect(await signup.configuration("customer")).toMatchObject({
      signup_enabled: true,
    });
    expect(await signup.configuration("operator")).toMatchObject({
      signup_enabled: false,
    });
    expect(await identity.configuration("customer")).toMatchObject({
      signup_enabled: false,
    });
    const actorIdentity = system.control.options.identity;
    system.control.options.identity = signup;
    try {
      for (const email of [
        randomUUID() + "@gmail.com",
        randomUUID() + "@outside.example",
      ]) {
        const source = await begin(email, "customer", {
          role: "operator",
          tenant_id: "default",
        });
        const response = await request("/auth/exchange", undefined, source);
        expect(response.statusCode).toBe(200);
        const token = response.json().token as string;
        const actor = await signup.verify(token);
        expect(actor).toMatchObject({
          role: "admin",
          development: false,
          production_allowed: false,
        });
        expect(actor.tenant_id).toMatch(/^[a-f0-9]{32}$/);
        expect(actor.tenant_id).not.toBe("default");
        const onboarding = await request("/platform/onboarding", token);
        expect(onboarding.statusCode).toBe(200);
        expect(onboarding.json()).toMatchObject({
          status: "draft",
          revision: 1,
          review_due_at: null,
          production_allowed: false,
          documents: [],
          members: [{ email, role: "admin" }],
        });
        expect((await request("/platform/tenants", token)).statusCode).toBe(
          403,
        );
        expect(
          (await request("/platform/tenants/default/onboarding", token))
            .statusCode,
        ).toBe(403);
        expect(
          (
            await request("/studio/apps", token, {
              name: "Own draft application",
              description: "",
            })
          ).statusCode,
        ).toBe(201);
        const events = await fixture.pool.query(
          "SELECT action FROM customer_review_events WHERE customer_id=$1",
          [actor.tenant_id],
        );
        expect(events.rows).toEqual([
          { action: "onboarding.registered.google" },
        ]);
      }
    } finally {
      system.control.options.identity = actorIdentity;
    }
  });
  it("serializes concurrent signup and preserves bound roles, invitations and Google subject ownership", async () => {
    const signup = new GoogleControlIdentity(
      config,
      store,
      provider,
      () => now,
      true,
    );
    const email = randomUUID() + "@gmail.com",
      subject = "signup-" + randomUUID();
    const sources = await Promise.all([
      begin(email, "customer", { sub: subject }),
      begin(email, "customer", { sub: subject }),
    ]);
    const sessions = await Promise.all(
      sources.map((source) => signup.exchange(source)),
    );
    const actors = await Promise.all(
      sessions.map((session) => signup.verify(session.token)),
    );
    expect(actors[0]!.tenant_id).toBe(actors[1]!.tenant_id);
    expect(
      (
        await fixture.pool.query(
          "SELECT id FROM customer_members WHERE email=$1",
          [email],
        )
      ).rowCount,
    ).toBe(1);
    expect(
      (
        await fixture.pool.query(
          "SELECT id FROM customer_review_events WHERE customer_id=$1",
          [actors[0]!.tenant_id],
        )
      ).rowCount,
    ).toBe(1);
    await fixture.pool.query(
      "UPDATE customer_members SET role='viewer' WHERE identity=$1",
      [googleIssuer + "|" + subject],
    );
    expect(
      await signup.verify(
        (
          await signup.exchange(
            await begin(email, "customer", { sub: subject }),
          )
        ).token,
      ),
    ).toMatchObject({ role: "viewer", tenant_id: actors[0]!.tenant_id });
    const count = Number(
      (await fixture.pool.query("SELECT count(*) FROM customers")).rows[0]
        .count,
    );
    await expect(
      signup.exchange(
        await begin(email, "customer", { sub: "different-subject" }),
      ),
    ).rejects.toMatchObject({ status: 403 });
    const invited = await invite(randomUUID() + "@outside.example");
    await expect(
      signup.exchange(await begin(invited.email)),
    ).rejects.toMatchObject({ status: 403 });
    expect(
      await signup.verify(
        (
          await signup.exchange(
            await begin(invited.email, "customer", { hd: "outside.example" }),
          )
        ).token,
      ),
    ).toMatchObject({ tenant_id: "default" });
    await expect(
      signup.exchange(
        await begin(randomUUID() + "@gmail.com", "customer", {
          email_verified: false,
        }),
      ),
    ).rejects.toMatchObject({ status: 401 });
    await expect(
      signup.exchange(await begin(randomUUID() + "@gmail.com", "operator")),
    ).rejects.toMatchObject({ status: 403 });
    expect(
      Number(
        (await fixture.pool.query("SELECT count(*) FROM customers")).rows[0]
          .count,
      ),
    ).toBe(count);
  });
  it("requires both operator subject and signed Workspace domain, segregating customer access", async () => {
    for (const claims of [
      {},
      { sub: "authorized-operator" },
      { hd: "example.test" },
      { sub: "authorized-operator", hd: "foreign.test" },
    ])
      expect(
        (
          await request(
            "/auth/exchange",
            undefined,
            await begin("op@example.test", "operator", claims),
          )
        ).statusCode,
      ).toBe(403);
    const token = await login("op@example.test", "operator", {
      sub: "authorized-operator",
      hd: "example.test",
    });
    expect((await request("/platform/tenants", token)).statusCode).toBe(200);
    expect((await request("/studio/apps", token)).statusCode).toBe(403);
    expect(
      (
        await request(
          "/auth/exchange",
          undefined,
          await begin("op@example.test", "customer", {
            sub: "authorized-operator",
            hd: "example.test",
          }),
        )
      ).statusCode,
    ).toBe(403);
    const restricted = new GoogleControlIdentity(
      { ...config, operatorSubjects: [] },
      store,
      provider,
      () => now,
    );
    await expect(restricted.verify(token)).rejects.toMatchObject({
      status: 401,
    });
  });
  it("restricts HonestyTech Admin to approved exact-domain identities, not Gmail or lookalike domains", async () => {
    const adminIdentity = new GoogleControlIdentity(
      { ...config, operatorDomains: ["honestytech.cd"] },
      store,
      provider,
      () => now,
    );
    for (const [email, claims] of [
      ["operator@gmail.com", { sub: "authorized-operator" }],
      [
        "operator@example.test",
        { sub: "authorized-operator", hd: "example.test" },
      ],
      [
        "operator@sub.honestytech.cd",
        { sub: "authorized-operator", hd: "sub.honestytech.cd" },
      ],
      [
        "operator@honestytech.cd.evil.test",
        { sub: "authorized-operator", hd: "honestytech.cd.evil.test" },
      ],
      ["operator@honestytech.cd", { sub: "authorized-operator" }],
      [
        "operator@honestytech.cd",
        { sub: "unapproved-operator", hd: "honestytech.cd" },
      ],
    ] as const)
      await expect(
        adminIdentity.exchange(await begin(email, "operator", claims)),
      ).rejects.toMatchObject({ status: 403 });
    const session = await adminIdentity.exchange(
      await begin("operator@honestytech.cd", "operator", {
        sub: "authorized-operator",
        hd: "honestytech.cd",
      }),
    );
    expect(await adminIdentity.verify(session.token)).toMatchObject({
      role: "operator",
      tenant_id: null,
    });
  });
  it("allows Studio members from any Google email domain without inheriting the Admin domain restriction", async () => {
    const studioIdentity = new GoogleControlIdentity(
      { ...config, operatorDomains: ["honestytech.cd"] },
      store,
      provider,
      () => now,
    );
    for (const [email, claims, bound] of [
      ["studio.customer@gmail.com", { sub: "gmail-studio-customer" }, false],
      [
        "studio.customer@outside.example",
        { sub: "workspace-studio-customer", hd: "outside.example" },
        false,
      ],
      [
        "studio.customer@outlook.com",
        { sub: "external-studio-customer" },
        true,
      ],
    ] as const) {
      await invite(email, bound ? claims.sub : undefined);
      const session = await studioIdentity.exchange(
        await begin(email, "customer", claims),
      );
      expect(await studioIdentity.verify(session.token)).toMatchObject({
        tenant_id: "default",
        role: "admin",
      });
      expect(
        (await request("/platform/tenants", session.token)).statusCode,
      ).toBe(403);
    }
  });
  it("enforces optional tenant Workspace domains from verified Google claims and fences older policy sessions", async () => {
    const invited = await invite(
      "managed-customer@enterprise.test",
      "managed-customer",
    );
    const legacy = await identity.exchange(
      await begin(invited.email, "customer", {
        sub: "managed-customer",
      }),
    );
    const policy = googleAuthConfiguration({
      ...config,
      tenantDomains: { default: ["enterprise.test", "another.test"] },
    });
    const managed = new GoogleControlIdentity(
      policy,
      store,
      provider,
      () => now,
    );
    await expect(managed.verify(legacy.token)).rejects.toMatchObject({
      status: 401,
    });
    for (const claims of [
      { sub: "managed-customer" },
      { sub: "managed-customer", hd: "enterprise.test.evil.test" },
      { sub: "managed-customer", hd: "foreign.test" },
    ])
      await expect(
        managed.exchange(await begin(invited.email, "customer", claims)),
      ).rejects.toMatchObject({ status: 403, code: "WORKSPACE_SSO_REQUIRED" });
    const valid = await managed.exchange(
      await begin(invited.email, "customer", {
        sub: "managed-customer",
        hd: "enterprise.test",
      }),
    );
    const restarted = new GoogleControlIdentity(
      {
        ...policy,
        tenantDomains: { default: ["another.test", "enterprise.test"] },
      },
      store,
      provider,
      () => now,
    );
    expect(await restarted.verify(valid.token)).toMatchObject({
      tenant_id: "default",
      role: "admin",
      actor_id: "member." + invited.id,
    });
    const changed = new GoogleControlIdentity(
      {
        ...policy,
        tenantDomains: { default: ["another.test"] },
      },
      store,
      provider,
      () => now,
    );
    await expect(changed.verify(valid.token)).rejects.toMatchObject({
      status: 401,
    });
    await managed.revoke(valid.token);
    await expect(restarted.verify(valid.token)).rejects.toMatchObject({
      status: 401,
    });
    for (const tenantDomains of [
      { default: [] },
      { default: ["Enterprise.test"] },
      { default: ["enterprise.test", "enterprise.test"] },
      { default: ["https://enterprise.test"] },
    ])
      expect(() =>
        googleAuthConfiguration({ ...config, tenantDomains }),
      ).toThrow();
  });
  it("disables static demo and JWT authentication everywhere, including Web Chat", async () => {
    for (const token of [
      deployment.adminToken,
      deployment.operatorToken,
      deployment.chatToken,
      "eyJ.eyJ.invalid",
    ]) {
      expect((await request("/studio/apps", token)).statusCode).toBe(401);
      expect(
        (
          await request(
            "/channels/web-chat/conversations/" + "a".repeat(32),
            token,
          )
        ).statusCode,
      ).toBe(401);
    }
    const customer = await request("/auth/config"),
      operator = await request("/auth/config?portal=operator");
    expect(customer.json()).toMatchObject({
      provider: "google",
      development: false,
      redirect_uri: config.redirects.customer,
    });
    expect(operator.json()).toMatchObject({
      redirect_uri: config.redirects.operator,
    });
    expect(JSON.stringify(customer.json())).not.toContain(config.clientSecret);
    expect((await request("/auth/config?portal=foreign")).statusCode).toBe(422);
  });
});
