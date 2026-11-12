import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:https";
import { once } from "node:events";
import { promisify } from "node:util";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  rmdirSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import {
  canonicalJson,
  digest,
  parseCapability,
  parseExperience,
  parseJson,
  type InvocationRequest,
} from "@servinexa/contracts";
import {
  hybridPayloadFromDocument,
  validateHybridPayload,
  type HybridPayload,
} from "@servinexa/runtime";
import { packageHybrid } from "../../scripts/hybrid/package.ts";
import { publicKeyId, signHybrid } from "../../scripts/hybrid/crypto.ts";
import { fixture } from "./fixtures.ts";

test("packaged governed operation: confirmation, exact machine authority, pinned HTTPS, validated output, fresh sessions and restart-safe unknown fencing", async () => {
  const retained = process.env.SERVINEXA_HYBRID_ACTION_PROOF_OUTPUT;
  const output = retained
    ? resolve(retained)
    : resolve("scripts/hybrid-artifacts", `actions-${randomUUID()}`);
  assert(output.startsWith(resolve("scripts/hybrid-artifacts") + "/"));
  assert(!existsSync(output));
  mkdirSync(output, { recursive: true, mode: 0o700 });
  const packaged = packageHybrid(join(output, "build", "runtime"));
  const extracted = join(output, "extracted");
  mkdirSync(extracted);
  execFileSync("tar", ["-xzf", packaged.archive, "-C", extracted]);
  const root = join(extracted, "runtime");
  const f = fixture(packaged.runtimeDigest, Math.floor(Date.now() / 1000));
  const machine = generateKeyPairSync("ed25519");
  const file = (name: string, value: unknown) => {
    const path = join(output, name);
    writeFileSync(path, canonicalJson(value, false), { mode: 0o600 });
    return path;
  };
  const cert = join(output, "cert.pem"),
    key = join(output, "tls-key.pem");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=127.0.0.1",
      "-addext",
      "subjectAltName=IP:127.0.0.1",
      "-keyout",
      key,
      "-out",
      cert,
    ],
    { stdio: "ignore" },
  );
  let calls = 0,
    mode: "success" | "invalid" | "hold" = "success";
  let entered!: () => void;
  const received = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const server = createServer(
    { key: readFileSync(key), cert: readFileSync(cert) },
    (request, response) => {
      calls++;
      assert.equal(request.method, "POST");
      assert.equal(request.url, "/business-operation");
      assert.equal(
        request.headers.authorization,
        "Bearer synthetic-local-secret",
      );
      assert.equal(
        typeof request.headers["x-servinexa-invocation-id"],
        "string",
      );
      let body = "";
      request.on("data", (chunk) => {
        body += chunk;
      });
      request.on("end", () => {
        assert.deepEqual(JSON.parse(body), {
          amount: 7,
          note: "{secret:CONNECTOR_BUSINESS}",
        });
        if (mode === "hold") {
          entered();
          return;
        }
        response.writeHead(200, { "content-type": "application/json" });
        response.end(
          mode === "invalid"
            ? '{"receipt":123}'
            : '{"receipt":"synthetic-approved"}',
        );
      });
    },
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert(address && typeof address !== "string");
  const origin = `https://127.0.0.1:${address.port}`;
  const cap = parseCapability({
    id: "business_action",
    contract_version: "1.0",
    inputs: {
      type: "object",
      properties: {
        amount: { type: "integer", minimum: 1, maximum: 100 },
        note: { type: "string", maxLength: 64 },
      },
      required: ["amount", "note"],
      additionalProperties: false,
    },
    outputs: {
      type: "object",
      properties: { receipt: { type: "string", maxLength: 64 } },
      required: ["receipt"],
      additionalProperties: false,
    },
    execution: {
      kind: "generic_operation",
      operation_id: "business_operation",
      operation_version: "1.0",
    },
    policy: { effect: "write", risk: "R1", confirmation_required: true },
  });
  const payload: HybridPayload = {
    experience: parseExperience({
      schema_version: "1.1",
      id: f.scope.applicationId,
      name: "Synthetic approved machine workflow",
      entry: "action",
      default_locale: "en",
      messages: { confirm: "Confirm", done: "Done", fail: "Failed" },
      variables: {
        amount: {
          type: "integer",
          minimum: 1,
          maximum: 100,
          default: 7,
          sensitivity: "public",
          persistence: "conversation",
        },
        receipt: {
          type: "string",
          max_length: 64,
          sensitivity: "internal",
          persistence: "conversation",
        },
        note: {
          type: "string",
          max_length: 64,
          default: "{secret:CONNECTOR_BUSINESS}",
          sensitivity: "internal",
          persistence: "conversation",
        },
      },
      capability_refs: {
        business: { id: cap.id, version: cap.contract_version },
      },
      nodes: {
        action: {
          type: "action",
          message: "confirm",
          capability: "business",
          inputs: { amount: "amount", note: "note" },
          outputs: { receipt: "receipt" },
          success: "done",
          failure: "fail",
          authorization: { permission: "business_execute" },
          confirmation_required: true,
        },
        done: { type: "end", message: "done" },
        fail: { type: "end", message: "fail" },
      },
    }),
    capabilities: [cap],
    operations: [
      {
        operationId: "business_operation",
        version: "1.0",
        capabilityDigest: digest(cap),
        permission: "business_execute",
        authority: "operator-machine",
        phonePolicy: "not-applicable-machine",
        machineKeyId: publicKeyId(machine.publicKey),
        credentialReference: "CONNECTOR_BUSINESS",
        origin,
        addresses: ["127.0.0.1"],
        method: "POST",
        path: "/business-operation",
        timeoutMilliseconds: 3000,
        requestLimit: 8192,
        responseLimit: 8192,
      },
    ],
  };
  validateHybridPayload(payload, digest(payload));
  const document = {
    definition: canonicalJson(payload.experience),
    capabilities: canonicalJson(payload.capabilities),
  };
  assert.throws(() => hybridPayloadFromDocument(document), /approval/);
  assert.equal(
    digest(hybridPayloadFromDocument(document, payload.operations)),
    digest(payload),
  );
  for (const change of [
    { version: "2.0" },
    { permission: "other" },
    { phonePolicy: "verified" },
    { authority: "whatsapp" },
    { timeoutMilliseconds: 5001 },
    { responseLimit: 65537 },
  ]) {
    const changed = {
      ...payload,
      operations: [{ ...payload.operations![0]!, ...change }],
    } as HybridPayload;
    assert.throws(() => validateHybridPayload(changed, digest(changed)));
  }
  const trust = file("trust.json", f.trustFile),
    state = join(output, "state.json");
  const credential = join(output, "credential.txt");
  writeFileSync(credential, "synthetic-local-secret", { mode: 0o600 });
  const configuration = file("actions.json", {
    scope: f.scope,
    payloadDigest: digest(payload),
    resultKey: randomBytes(32).toString("hex"),
    machinePublicKey: machine.publicKey
      .export({ type: "spki", format: "pem" })
      .toString(),
    credentials: { CONNECTOR_BUSINESS: credential },
  });
  const runner = join(root, "runner.ts");
  const invoke = async (command: string, ...inputs: string[]) => {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [runner, command, trust, state, ...inputs],
      { env: { PATH: "/usr/bin:/bin" } },
    );
    return JSON.parse(stdout);
  };
  const readState = () =>
    parseJson(readFileSync(state, "utf8")) as unknown as {
      checkpoint: {
        releaseDigest: string;
        outcome: {
          state: { values: Record<string, unknown> };
          invocation: InvocationRequest;
        };
      };
      actionSequence?: number;
      conversationUsage: { eventId: string }[];
    };
  const proof = (changes = {}, signer = machine.privateKey) => {
    const installation = readState(),
      request = installation.checkpoint.outcome.invocation;
    const now = Math.floor(Date.now() / 1000);
    return file(
      `proof-${randomUUID()}.json`,
      signHybrid(
        {
          kind: "servinexa.machine-action/1",
          scope: f.scope,
          enrollmentId: f.enrolled.enrollmentId,
          releaseDigest: installation.checkpoint.releaseDigest,
          invocationId: request.invocation_id,
          requestDigest: digest(request),
          sequence: (installation.actionSequence ?? 0) + 1,
          issuedAt: now,
          expiresAt: now + 60,
          ...changes,
        },
        signer,
      ),
    );
  };
  const fixtureCode = `
    import {readFileSync} from "node:fs";
    const {executeHybrid} = await import(${JSON.stringify(pathToFileURL(runner).href)});
    try { console.log(JSON.stringify(await executeHybrid(process.argv.slice(1), ${JSON.stringify(root)},
      {certificate:readFileSync(${JSON.stringify(cert)},"utf8")}))); }
    catch { process.exitCode = 1; }
  `;
  const fixtureArgs = (signed: string) => [
    "--input-type=module",
    "-e",
    fixtureCode,
    trust,
    state,
    configuration,
    signed,
  ];
  const execute = async (signed: string) => {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      fixtureArgs(signed),
      { env: { PATH: "/usr/bin:/bin" } },
    );
    return JSON.parse(stdout);
  };
  let child: ReturnType<typeof spawn> | undefined;
  try {
    await invoke(
      "enroll",
      file("enrollment.json", f.enrollment),
      file("authority.json", f.authority),
    );
    const release = signHybrid(
      { ...f.release, payloadDigest: digest(payload) },
      f.releaseKey.privateKey,
    );
    await invoke(
      "install",
      file("release.json", release),
      file("payload.json", payload),
    );
    assert.equal((await invoke("start", configuration)).status, "waiting");
    await assert.rejects(
      invoke("execute", configuration, file("unconfirmed.json", {})),
    );
    assert.equal(calls, 0);
    await invoke(
      "step",
      file("confirm.json", { type: "confirmation", confirmed: true }),
      configuration,
    );
    for (const change of [
      { scope: { ...f.scope, tenantId: "other" } },
      { channel: "whatsapp" },
      { expiresAt: Math.floor(Date.now() / 1000) },
      { requestDigest: "0".repeat(64) },
    ])
      await assert.rejects(execute(proof(change)));
    await assert.rejects(
      execute(proof({}, generateKeyPairSync("ed25519").privateKey)),
    );
    chmodSync(credential, 0o644);
    await assert.rejects(execute(proof()));
    chmodSync(credential, 0o600);
    assert.equal(calls, 0);
    // The real CLI never accepts loopback fixture authority, even with a valid machine proof.
    await assert.rejects(invoke("execute", configuration, proof()));
    assert.equal(calls, 0);
    const machineFile = join(output, "machine-key.pem");
    writeFileSync(
      machineFile,
      machine.privateKey.export({ type: "pkcs8", format: "pem" }),
      { mode: 0o600 },
    );
    const authorized = await invoke("authorize", configuration, machineFile);
    assert.equal(
      authorized.proof.payload.requestDigest,
      digest(readState().checkpoint.outcome.invocation),
    );
    const first = file("cli-proof.json", authorized.proof);
    assert.deepEqual(authorized.proof.payload.scope, f.scope);
    assert.equal((await execute(first)).invocationStatus, "succeeded");
    assert.equal(calls, 1);
    const firstUsage = (await invoke("usage", configuration, machineFile))
      .report;
    assert.equal(firstUsage.payload.metric, "conversation");
    assert.equal(firstUsage.payload.purpose, "nonbillable-telemetry");
    assert.equal(firstUsage.payload.events.length, 1);
    assert.deepEqual(
      (await invoke("usage", configuration, machineFile)).report,
      firstUsage,
    );
    file("usage-export.json", firstUsage);
    file("machine-public.json", {
      keyId: publicKeyId(machine.publicKey),
      publicKey: machine.publicKey
        .export({ type: "spki", format: "pem" })
        .toString(),
    });
    assert(!canonicalJson(firstUsage).includes("synthetic-local-secret"));
    assert(!canonicalJson(firstUsage).includes("synthetic-approved"));
    assert.equal(
      readState().checkpoint.outcome.state.values.receipt,
      "synthetic-approved",
    );
    await assert.rejects(execute(first));
    assert.equal(calls, 1);
    const firstId = readState().checkpoint.outcome.state;
    await invoke("start", configuration);
    await invoke(
      "step",
      file("confirm-second.json", { type: "confirmation", confirmed: true }),
      configuration,
    );
    mode = "invalid";
    assert.equal((await execute(proof())).invocationStatus, "unknown");
    assert.equal(calls, 2);
    assert.equal((await execute(proof())).invocationStatus, "unknown");
    assert.equal(calls, 2);
    assert.equal(readState().conversationUsage.length, 2);
    assert.equal(
      new Set(readState().conversationUsage.map((event) => event.eventId)).size,
      2,
    );
    assert.notDeepEqual(readState().checkpoint.outcome.state, firstId);
    const acknowledgement = {
      kind: "servinexa.hybrid-usage-ack/1",
      scope: f.scope,
      enrollmentId: f.enrollment.payload.enrollmentId,
      exportDigest: digest(firstUsage),
      receiptId: "synthetic-central-receipt",
      acceptedAt: Math.floor(Date.now() / 1000),
      purpose: "nonbillable-telemetry",
      acceptedEventIds: firstUsage.payload.events.map(
        (event: { eventId: string }) => event.eventId,
      ),
    };
    const exportedPath = join(output, "usage-export.json");
    for (const refused of [
      signHybrid(acknowledgement, machine.privateKey),
      signHybrid(
        { ...acknowledgement, exportDigest: "0".repeat(64) },
        f.root.privateKey,
      ),
      signHybrid(
        { ...acknowledgement, acceptedEventIds: [] },
        f.root.privateKey,
      ),
    ]) {
      await assert.rejects(
        invoke("usage-ack", exportedPath, file("refused-ack.json", refused)),
      );
      assert.equal(readState().conversationUsage.length, 2);
    }
    const ackPath = file(
      "accepted-ack.json",
      signHybrid(acknowledgement, f.root.privateKey),
    );
    assert.equal(
      (await invoke("usage-ack", exportedPath, ackPath)).removedEvents,
      1,
    );
    assert.equal(readState().conversationUsage.length, 1);
    assert.equal(
      (await invoke("usage-ack", exportedPath, ackPath)).removedEvents,
      0,
    );
    assert.equal(
      (await invoke("usage", configuration, machineFile)).report.payload.events
        .length,
      1,
    );
    // Use a separate owned installation for an actual process death after the remote mutation.
    const crashState = join(output, "crash-state.json");
    execFileSync(process.execPath, [
      runner,
      "enroll",
      trust,
      crashState,
      join(output, "enrollment.json"),
      join(output, "authority.json"),
    ]);
    execFileSync(process.execPath, [
      runner,
      "install",
      trust,
      crashState,
      join(output, "release.json"),
      join(output, "payload.json"),
    ]);
    execFileSync(process.execPath, [
      runner,
      "start",
      trust,
      crashState,
      configuration,
    ]);
    execFileSync(process.execPath, [
      runner,
      "step",
      trust,
      crashState,
      join(output, "confirm.json"),
      configuration,
    ]);
    const preserved = readFileSync(state, "utf8");
    writeFileSync(state, readFileSync(crashState));
    mode = "hold";
    child = spawn(process.execPath, fixtureArgs(proof()), {
      env: { PATH: "/usr/bin:/bin" },
      stdio: "ignore",
    });
    await Promise.race([
      received,
      once(child, "exit").then(() => {
        throw new Error(
          "Action process exited before owned service received it",
        );
      }),
    ]);
    assert.equal(calls, 3);
    child.kill("SIGKILL");
    await once(child, "exit");
    child = undefined;
    assert(existsSync(`${state}.lock`));
    await assert.rejects(execute(proof()));
    // Explicit isolated operator recovery after proving that this writer has exited.
    rmdirSync(`${state}.lock`);
    assert.equal((await execute(proof())).invocationStatus, "unknown");
    assert.equal(calls, 3);
    assert.equal(readState().conversationUsage.length, 1);
    assert.equal((await execute(proof())).invocationStatus, "unknown");
    assert.equal(calls, 3);
    assert(!readFileSync(state, "utf8").includes("synthetic-local-secret"));
    assert(
      !readFileSync(join(root, "runtime-manifest.json"), "utf8").includes(
        "synthetic-local-secret",
      ),
    );
    assert(preserved.length > 0);
    if (retained) {
      writeFileSync(
        join(output, "proof.json"),
        JSON.stringify(
          {
            qualification:
              "synthetic sandbox operator-machine only; no customer/end-user/channel/phone authority, production activation or network acceptance",
            runtimeDigest: packaged.runtimeDigest,
            archive: packaged.archive,
            evidence: [
              "Runtime-only package reuses canonical TransitionEngine and existing pinned HTTP transport/connector",
              "signed exact generic-operation/capability version, credential reference, scope, permission and bounded HTTPS pins",
              "confirmation plus enrolled machine signature required; forged channel, scope, expiry and signer proofs refuse before dispatch",
              "customer-local owner-private credential/config only; user values never expand credential templates",
              "real loopback certificate-verified HTTPS synthetic business mutation produces schema-validated signed result and workflow completion",
              "fresh workflow session receives a distinct canonical invocation identity",
              "invalid response remains unknown and cannot redispatch on repeated invocations",
              "process killed after actual remote request; durable pre-send fence survives restart; explicit owned lock recovery never resends",
              "one durable conversation event per successful start, never per HTTP action/retry; repeatable signed nonbillable telemetry export",
            ],
          },
          null,
          2,
        ),
        { mode: 0o600 },
      );
      console.log(`Hybrid action proof: ${join(output, "proof.json")}`);
    }
  } finally {
    if (child) {
      child.kill("SIGKILL");
      await once(child, "exit");
    }
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    for (const path of [
      key,
      credential,
      configuration,
      join(output, "machine-key.pem"),
    ])
      rmSync(path, { force: true });
    if (!retained) rmSync(output, { recursive: true, force: true });
  }
});
