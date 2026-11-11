import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  canonicalJson,
  parseJson,
  type ChannelBinding,
  type StudioDraft,
  type StudioVersion,
} from "@servinexa/contracts";
import { controlFor, controlSystem } from "../control/support.js";
import { CARRIER_TOKEN, CONTROL_TOKENS } from "../control/fixture-data.js";
import { poolFor } from "./support.js";
import {
  CanonicalUssd,
  UssdFault,
  type UssdRequest,
} from "../../apps/api/src/application/ussd.js";
import { parseUssdXml, ussdXml } from "../../apps/api/src/http/ussd.js";

const escape = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
export function requestXml(fields: Record<string, string>) {
  return `<?xml version="1.0"?><methodCall><methodName>USSD_MESSAGE</methodName><params><param><value><struct>\n${Object.entries(
    fields,
  )
    .map(
      ([key, value]) =>
        `<member><name>${key}</name><value><string>${escape(value)}</string></value></member>\n`,
    )
    .join("")}</struct></value></param></params></methodCall>`;
}
const fields = (changes: Partial<UssdRequest> = {}): UssdRequest => ({
  SEQUENCE: "0",
  END_OF_SESSION: "FALSE",
  LANGUAGE: "ENG",
  SESSION_ID: "fixture-session",
  SERVICE_KEY: "777",
  USSD_BODY: "",
  MOBILE_NUMBER: "24399903040",
  ...changes,
});

describe("canonical USSD on actual PostgreSQL", () => {
  let s: Awaited<ReturnType<typeof controlSystem>>;
  let appId: string, binding: ChannelBinding, version: StudioVersion;
  beforeAll(async () => {
    s = await controlSystem();
    await s.app.ready();
    const actor = await s.identity.verify(CONTROL_TOKENS.admin);
    appId = (
      await s.control.createApplication(actor, "Canonical USSD fixture", "")
    ).id;
    const template = s.templates[0]!,
      raw = parseJson(template.capabilities) as unknown[];
    for (const cap of raw) {
      const value = cap as { id: string; contract_version: string };
      await s.control.integration(actor, appId, {
        name: "Fixture mock",
        mode: "mock",
        capability: canonicalJson(cap),
        response: template.responses[value.id + ":" + value.contract_version]!,
        configuration: "{}",
      });
    }
    const draft = await s.control.saveDraft(actor, appId, {
      ...template,
      title: "Fixture",
      base_version: 0,
    });
    version = await s.control.publish(actor, appId, draft.id, draft.revision);
    binding = await s.ussd.bind(actor, appId, {
      name: "Local carrier",
      service_key: "777",
      version_id: version.id,
    });
  });
  afterAll(async () => {
    await s?.app.close();
    await s?.pool.end();
  });
  const api = (path: string, token = CONTROL_TOKENS.admin, payload?: object) =>
    s.app.inject({
      url: "/control/api" + path,
      method: payload ? "POST" : "GET",
      headers: { authorization: "Bearer " + token },
      ...(payload ? { payload } : {}),
    });
  const carrier = (request: UssdRequest, token = CARRIER_TOKEN) =>
    s.app.inject({
      method: "POST",
      url: "/api/v1/ussd/endpoint",
      headers: {
        authorization: "Bearer " + token,
        "content-type": "application/xml",
      },
      payload: requestXml(request),
    });
  it("preserves actual Python XML-RPC field and transport fault behavior", async () => {
    const normal = requestXml(fields());
    const samples = [
      { xml: normal, auth: "wrong", content: "application/xml" },
      { xml: normal, auth: "valid", content: "application/json" },
      { xml: "<methodCall>", auth: "valid", content: "text/xml" },
      {
        xml: "<!DOCTYPE methodCall><methodCall/>",
        auth: "valid",
        content: "text/xml",
      },
      {
        xml: requestXml(fields({ MOBILE_NUMBER: "short" })),
        auth: "valid",
        content: "text/xml",
      },
      {
        xml: requestXml(fields({ LANGUAGE: "FRA" })),
        auth: "valid",
        content: "text/xml",
      },
      {
        xml: requestXml(fields({ SEQUENCE: "-1" })),
        auth: "valid",
        content: "text/xml",
      },
      {
        xml: requestXml(fields({ USSD_BODY: "😀".repeat(257) })),
        auth: "valid",
        content: "text/xml",
      },
      {
        xml: normal.replace("<string>ENG</string>", "<int>1</int>"),
        auth: "valid",
        content: "text/xml",
      },
      {
        xml: normal.replace("USSD_MESSAGE", "OTHER"),
        auth: "valid",
        content: "text/xml",
      },
      {
        xml: "<methodCall><methodName>USSD_MESSAGE</methodName><params/></methodCall>",
        auth: "valid",
        content: "text/xml",
      },
      {
        xml: "<methodCall><methodName>USSD_MESSAGE</methodName><params><param><value><struct/></value></param></params></methodCall>",
        auth: "valid",
        content: "text/xml",
      },
      {
        xml: "<methodCall><methodName>USSD_MESSAGE</methodName><params><param><value><string>not a struct</string></value></param></params></methodCall>",
        auth: "valid",
        content: "text/xml",
      },
    ];
    const oracle = JSON.parse(
      execFileSync(".venv/bin/python", ["-m", "tests.control.ussd_reference"], {
        encoding: "utf8",
        input: JSON.stringify(
          samples.map((sample) => ({
            body: Buffer.from(sample.xml).toString("base64"),
            headers: {
              authorization:
                sample.auth === "valid"
                  ? "Bearer fixture-protocol-token-" + "p".repeat(40)
                  : "wrong",
              "content-type": sample.content,
            },
          })),
        ),
      }),
    ) as { status: number; fault: [number, string] }[];
    for (const [index, sample] of samples.entries()) {
      const response = await s.app.inject({
        url: "/api/v1/ussd/endpoint",
        method: "POST",
        headers: {
          authorization:
            sample.auth === "valid" ? "Bearer " + CARRIER_TOKEN : "wrong",
          "content-type": sample.content,
        },
        payload: sample.xml,
      });
      const expected = oracle[index]!;
      expect(response.statusCode).toBe(expected.status);
      expect(response.body).toBe(ussdXml(new UssdFault(...expected.fault)));
    }
    expect(parseUssdXml(Buffer.from(normal))).toEqual(fields());
    for (const payload of [
      Buffer.from([0xff]),
      Buffer.from("x".repeat(16385)),
    ]) {
      const response = await s.app.inject({
        method: "POST",
        url: "/api/v1/ussd/endpoint",
        headers: {
          authorization: "Bearer " + CARRIER_TOKEN,
          "content-type": "application/xml",
        },
        payload,
      });
      expect(response.statusCode).toBe(payload.length > 16384 ? 413 : 400);
      expect(response.headers["content-type"]).toContain("application/xml");
    }
  });
  it("separates carrier credentials, tenant authorization and immutable publications", async () => {
    expect((await carrier(fields(), CONTROL_TOKENS.admin)).statusCode).toBe(
      401,
    );
    expect(
      (
        await api(
          `/connect/apps/${appId}/ussd-bindings`,
          CONTROL_TOKENS.editor,
          { name: "Denied", service_key: "778", version_id: version.id },
        )
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await api(
          `/connect/apps/${appId}/ussd-bindings`,
          CONTROL_TOKENS.admin,
          {
            name: "Draft is not a version",
            service_key: "778",
            version_id: version.draft_id,
          },
        )
      ).statusCode,
    ).toBe(404);
    expect(
      (await api(`/studio/apps/${appId}/usage`, CONTROL_TOKENS.outsider))
        .statusCode,
    ).toBe(404);
    expect(binding).toMatchObject({
      enabled: false,
      local_active: true,
      version_id: version.id,
    });
    for (const value of [
      CONTROL_TOKENS.admin,
      CARRIER_TOKEN,
      "Bearer arbitrary-credential",
    ]) {
      await expect(
        s.ussd.process(
          "default",
          fields({ SESSION_ID: "secret-input", USSD_BODY: value }),
        ),
      ).rejects.toMatchObject({ code: 400 });
      expect(
        (
          await s.pool.query("SELECT document FROM connect_ussd_sessions")
        ).rows.some((row) => row.document.includes(value)),
      ).toBe(false);
    }
    expect(
      (
        await api(
          `/connect/apps/${appId}/ussd-bindings`,
          CONTROL_TOKENS.admin,
          {
            name: "Duplicate code",
            service_key: "777",
            version_id: version.id,
          },
        )
      ).json(),
    ).toEqual({ error: "USSD_CODE_IN_USE" });
  });
  it("runs published canonical workflow, rejects changed replays and meters exactly one receipt per sequence", async () => {
    const first = await s.ussd.process("default", fields());
    expect(first.response).toMatchObject({ END_OF_SESSION: "FALSE" });
    const result = await s.ussd.process(
      "default",
      fields({ SEQUENCE: "1", USSD_BODY: "synthetic" }),
    );
    expect(result.response.END_OF_SESSION).toBe("TRUE");
    expect(
      await s.ussd.process(
        "default",
        fields({ SEQUENCE: "1", USSD_BODY: "synthetic" }),
      ),
    ).toEqual(result);
    await expect(
      s.ussd.process(
        "default",
        fields({ SEQUENCE: "1", USSD_BODY: "changed" }),
      ),
    ).rejects.toMatchObject({ code: 409 });
    await expect(
      s.ussd.process(
        "default",
        fields({ SEQUENCE: "2", USSD_BODY: "synthetic" }),
      ),
    ).rejects.toMatchObject({ code: 409 });
    await expect(
      s.ussd.process("default", fields({ MOBILE_NUMBER: "24399903041" })),
    ).rejects.toMatchObject({ code: 409 });
    const actor = await s.identity.verify(CONTROL_TOKENS.admin),
      inspected = await s.ussd.inspect(actor, appId, result.id);
    expect(inspected.version_id).toBe(version.id);
    expect(inspected.view).toContain('"status":"available"');
    expect(await s.ussd.usage(actor, appId)).toMatchObject({
      requests: "2",
      sessions: "1",
      billing_enabled: false,
    });
    expect(
      (
        await s.pool.query(
          "SELECT attempts FROM runtime_invocations WHERE conversation_id=$1",
          [result.id],
        )
      ).rows,
    ).toEqual([{ attempts: 1 }]);
    await expect(
      s.pool.query("DELETE FROM channel_usage_receipts"),
    ).rejects.toThrow("immutable");
    expect(
      (
        await s.pool.query(
          "SELECT document FROM connect_ussd_sessions WHERE id=$1",
          [result.id],
        )
      ).rows[0].document,
    ).not.toContain(fields().MOBILE_NUMBER);
  });
  it("renders validation failures without mutating Runtime and pins sessions across new publications", async () => {
    const request = fields({ SESSION_ID: "validation" });
    await s.ussd.process("default", request);
    const invalid = await s.ussd.process("default", {
      ...request,
      SEQUENCE: "1",
      USSD_BODY: "",
    });
    expect(invalid.response.USSD_BODY).toContain("Invalid input");
    const actor = await s.identity.verify(CONTROL_TOKENS.admin);
    const draft: StudioDraft = await s.control.saveDraft(actor, appId, {
      ...s.templates[0]!,
      title: "Later publication",
      base_version: 1,
    });
    await s.control.publish(actor, appId, draft.id, draft.revision);
    const result = await s.ussd.process("default", {
      ...request,
      SEQUENCE: "2",
      USSD_BODY: "synthetic",
    });
    expect((await s.ussd.inspect(actor, appId, result.id)).version_id).toBe(
      version.id,
    );
  });
  it("survives fresh application instances and competing independent database connections", async () => {
    const request = fields({ SESSION_ID: "restart" }),
      started = await s.ussd.process("default", request);
    const otherPool = poolFor(s.schema),
      restarted = controlFor(otherPool, Buffer.from(s.key));
    try {
      const next = { ...request, SEQUENCE: "1", USSD_BODY: "synthetic" };
      const results = await Promise.all([
        s.ussd.process("default", next),
        restarted.ussd.process("default", next),
      ]);
      expect(results[0]).toEqual(results[1]);
      expect(
        (
          await s.pool.query(
            "SELECT count(*)::int n FROM channel_usage_receipts WHERE session_id=$1",
            [started.id],
          )
        ).rows[0].n,
      ).toBe(2);
      expect(
        (
          await restarted.ussd.inspect(
            await restarted.identity.verify(CONTROL_TOKENS.admin),
            appId,
            started.id,
          )
        ).view,
      ).toContain("available");
    } finally {
      await restarted.app.close();
      await otherPool.end();
    }
  });
  it("enforces absolute timeout and turn limits without reopening or advancing expired sessions", async () => {
    let now = 1000;
    const limited = new CanonicalUssd({
      ...s.ussd.options,
      clock: () => now,
      ttlSeconds: 10,
      maxTurns: 1,
    });
    const request = fields({ SESSION_ID: "limits" });
    await limited.process("default", request);
    await expect(
      limited.process("default", {
        ...request,
        SEQUENCE: "1",
        USSD_BODY: "synthetic",
      }),
    ).rejects.toMatchObject({ code: 409 });
    now = 1010;
    await expect(limited.process("default", request)).rejects.toMatchObject({
      code: 409,
    });
  });
  it("recovers interruption between committed Runtime effects and the atomic wire receipt/meter", async () => {
    const request = fields({ SESSION_ID: "wire-interruption" });
    const started = await s.ussd.process("default", request);
    const failing = new CanonicalUssd({
      ...s.ussd.options,
      store: {
        resolve: (tenant, code) => s.ussd.options.store.resolve(tenant, code),
        usage: (tenant, app) => s.ussd.options.store.usage(tenant, app),
        session: (id, work) =>
          s.ussd.options.store.session(id, (session, save) =>
            work(session, async (record, sequence) => {
              if (sequence === 1)
                throw new Error("Injected receipt interruption");
              await save(record, sequence);
            }),
          ),
      },
    });
    const next = { ...request, SEQUENCE: "1", USSD_BODY: "synthetic" };
    await expect(failing.process("default", next)).rejects.toThrow(
      "Injected receipt interruption",
    );
    const otherPool = poolFor(s.schema),
      restored = controlFor(otherPool, Buffer.from(s.key));
    try {
      const result = await restored.ussd.process("default", next);
      expect(result.response.END_OF_SESSION).toBe("TRUE");
      expect(
        (
          await s.pool.query(
            "SELECT attempts FROM runtime_invocations WHERE conversation_id=$1",
            [started.id],
          )
        ).rows,
      ).toEqual([{ attempts: 1 }]);
      expect(
        (
          await s.pool.query(
            "SELECT count(*)::int n FROM channel_usage_receipts WHERE session_id=$1",
            [started.id],
          )
        ).rows[0].n,
      ).toBe(2);
    } finally {
      await restored.app.close();
      await otherPool.end();
    }
  });
  it("SIGKILL after a trusted claim releases channel locking and preserves unknown without redispatch", async () => {
    const request = fields({ SESSION_ID: "process-interruption" }),
      started = await s.ussd.process("default", request);
    const child = spawn(process.execPath, ["tests/postgres/ussd-worker.ts"], {
      env: { ...process.env, NODE_ENV: "test" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let output = "";
    const committed = new Promise<void>((resolve, reject) => {
      child.stdout.on("data", (chunk: Buffer) => {
        output += chunk.toString();
        if (output.includes("claim-committed")) resolve();
      });
      child.once("error", reject);
      child.once("exit", () => {
        if (!output.includes("claim-committed"))
          reject(new Error("Worker exited before committed claim"));
      });
    });
    const next = { ...request, SEQUENCE: "1", USSD_BODY: "synthetic" };
    child.stdin.end(
      JSON.stringify({
        schema: s.schema,
        key: Buffer.from(s.key).toString("base64"),
        request: next,
      }),
    );
    try {
      await Promise.race([
        committed,
        new Promise<never>((_, reject) => {
          const timer = setTimeout(
            () => reject(new Error("Claim marker timed out")),
            10000,
          );
          timer.unref();
        }),
      ]);
      const exited = once(child, "exit");
      child.kill("SIGKILL");
      await exited;
      const otherPool = poolFor(s.schema),
        restored = controlFor(
          otherPool,
          Buffer.from(s.key),
          () => s.control.options.clock() + 31,
        );
      try {
        const result = await restored.ussd.process("default", next);
        expect(result.response.END_OF_SESSION).toBe("FALSE");
        expect(result.response.USSD_BODY).toContain("unknown outcome");
        expect(
          (
            await s.pool.query(
              "SELECT attempts,status FROM runtime_invocations WHERE conversation_id=$1",
              [started.id],
            )
          ).rows,
        ).toEqual([{ attempts: 1, status: "unknown" }]);
        expect(await restored.ussd.process("default", next)).toEqual(result);
      } finally {
        await restored.app.close();
        await otherPool.end();
      }
    } finally {
      if (child.exitCode === null && child.signalCode === null) {
        const exited = once(child, "exit");
        child.kill("SIGKILL");
        await exited;
      }
    }
  });
  it("maps numbered menu choices and preserves confirmed and declined writes", async () => {
    const actor = await s.identity.verify(CONTROL_TOKENS.admin);
    const publish = async (
      templateIndex: number,
      code: string,
      menu = false,
    ) => {
      const template = s.templates[templateIndex]!,
        app = (
          await s.control.createApplication(
            actor,
            "Channel semantics " + code,
            "",
          )
        ).id;
      for (const source of parseJson(template.capabilities) as unknown[]) {
        const cap = source as { id: string; contract_version: string };
        await s.control.integration(actor, app, {
          name: "Fixture",
          mode: "mock",
          capability: canonicalJson(source),
          response: template.responses[cap.id + ":" + cap.contract_version]!,
          configuration: "{}",
        });
      }
      const source = parseJson(template.definition) as {
        entry: string;
        messages: Record<string, string>;
        nodes: Record<string, unknown>;
      };
      if (menu) {
        source.nodes.channel_menu = {
          type: "menu",
          message: "channel_menu",
          choices: [
            {
              id: "lookup",
              label: "Lookup",
              target: source.entry,
              enabled: true,
            },
          ],
        };
        source.messages.channel_menu = "Choose a route.";
        source.entry = "channel_menu";
      }
      const draft = await s.control.saveDraft(actor, app, {
        ...template,
        definition: canonicalJson(source),
        title: "Channel semantics",
        base_version: 0,
      });
      const version = await s.control.publish(
        actor,
        app,
        draft.id,
        draft.revision,
      );
      await s.ussd.bind(actor, app, {
        name: "Fixture",
        service_key: code,
        version_id: version.id,
      });
      return app;
    };
    await publish(0, "900", true);
    const menu = fields({ SERVICE_KEY: "900", SESSION_ID: "numbered-menu" });
    expect(
      (await s.ussd.process("default", menu)).response.USSD_BODY,
    ).toContain("1. Lookup");
    expect(
      (
        await s.ussd.process("default", {
          ...menu,
          SEQUENCE: "1",
          USSD_BODY: "0",
        })
      ).response.USSD_BODY,
    ).toContain("Invalid input");
    expect(
      (
        await s.ussd.process("default", {
          ...menu,
          SEQUENCE: "2",
          USSD_BODY: "1",
        })
      ).response.USSD_BODY,
    ).toContain("identifier");
    await publish(1, "901");
    for (const confirmation of ["1", "2"]) {
      const write = fields({
        SERVICE_KEY: "901",
        SESSION_ID: "confirmed-write-" + confirmation,
      });
      await s.ussd.process("default", write);
      await s.ussd.process("default", {
        ...write,
        SEQUENCE: "1",
        USSD_BODY: "synthetic",
      });
      const waiting = await s.ussd.process("default", {
        ...write,
        SEQUENCE: "2",
        USSD_BODY: "Fixture description",
      });
      expect(waiting.response.USSD_BODY).toContain("1. Confirm");
      expect(waiting.response.USSD_BODY).toContain("2. Cancel");
      expect(waiting.response.USSD_BODY).toContain("category: synthetic");
      expect(waiting.response.USSD_BODY).toContain(
        "description: Fixture description",
      );
      const next = { ...write, SEQUENCE: "3", USSD_BODY: confirmation },
        result = await s.ussd.process("default", next);
      expect(result.response.END_OF_SESSION).toBe("TRUE");
      expect(await s.ussd.process("default", next)).toEqual(result);
      expect(
        (
          await s.pool.query(
            "SELECT attempts,status FROM runtime_invocations WHERE conversation_id=$1",
            [result.id],
          )
        ).rows,
      ).toEqual([
        {
          attempts: confirmation === "1" ? 1 : 0,
          status: confirmation === "1" ? "succeeded" : "failed",
        },
      ]);
    }
  });
  it("serves successful canonical sessions through the actual XML-RPC endpoint", async () => {
    const request = fields({ SESSION_ID: "wire-success" });
    const initial = await carrier(request);
    expect(initial.statusCode).toBe(200);
    expect(initial.body).toContain("<string>FALSE</string>");
    const final = await carrier({
      ...request,
      SEQUENCE: "1",
      USSD_BODY: "synthetic",
    });
    expect(final.statusCode).toBe(200);
    expect(final.body).toContain("<string>TRUE</string>");
    expect(
      (await carrier({ ...request, SEQUENCE: "1", USSD_BODY: "synthetic" }))
        .body,
    ).toBe(final.body);
  });
});
