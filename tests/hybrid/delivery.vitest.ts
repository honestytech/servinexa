import { execFile, execFileSync, spawnSync } from "node:child_process";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import {
  chmodSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import Fastify from "../../apps/api/node_modules/fastify/fastify.js";
import { afterEach, describe, expect, inject, it } from "vitest";
import {
  canonicalJson,
  cloneJson,
  digest,
  parseExperience,
  parseJson,
  type ControlIdentity,
} from "@servinexa/contracts";
import {
  authorizeHybridExecution,
  updateHybridAuthority,
  type HybridDeliveryRequest,
} from "@servinexa/runtime";
import { HybridDeliveryService } from "../../apps/api/src/application/hybrid-delivery.js";
import { FileHybridDeliveryRepository } from "../../apps/api/src/infrastructure/hybrid-repository.js";
import { registerHybridDelivery } from "../../apps/api/src/http/hybrid-delivery.js";
import { packageHybrid } from "../../scripts/hybrid/package.ts";
import { signHybrid } from "../../scripts/hybrid/crypto.ts";
import { retrieveHybrid } from "../../scripts/hybrid/retrieve.ts";
import { deliveryFixture, hybridOperator } from "./delivery-fixture.ts";
import { hybridDeliveryConfiguration } from "../../apps/api/src/config/hybrid-delivery.js";
import { createHybridDelivery } from "../../apps/api/src/bootstrap/hybrid-delivery.js";
import { ControlRejected } from "../../apps/api/src/application/control-policy.js";
import { publicKeyId } from "../../scripts/hybrid/crypto.ts";
import { Ed25519HybridSigning } from "../../apps/api/src/infrastructure/hybrid-signing.js";

const owned: string[] = [];
declare module "vitest" {
  export interface ProvidedContext {
    hybridProofOutput?: string;
  }
}
function directory() {
  const path = resolve("scripts/hybrid-artifacts", `delivery-${randomUUID()}`);
  mkdirSync(path, { recursive: true, mode: 0o700 });
  owned.push(path);
  return path;
}
afterEach(() => {
  for (const path of owned.splice(0))
    rmSync(path, { recursive: true, force: true });
});
const advance = {
  revision: 1,
  mode: "advance" as const,
  rollbackFrom: null,
  reason: "Synthetic explicit issue",
};
async function enrolled() {
  const f = await deliveryFixture(join(directory(), "store"));
  const enrollment = await f.service.enroll(hybridOperator, f.input);
  return { ...f, enrollment };
}
function request(f: Awaited<ReturnType<typeof enrolled>>, sequence: number) {
  return signHybrid<HybridDeliveryRequest>(
    {
      kind: "servinexa.delivery-request/1",
      scope: { ...f.scope },
      enrollmentId: f.enrollment.enrollment.payload.enrollmentId,
      sequence,
      issuedAt: f.f.now,
      expiresAt: f.f.now + 60,
    },
    f.runtime.privateKey,
  );
}
describe("approval-gated hybrid handoff", () => {
  it("defaults the composition off and rejects implicit enablement and unbounded signing rings", () => {
    expect(hybridDeliveryConfiguration({})).toBeUndefined();
    expect(
      hybridDeliveryConfiguration({ SERVINEXA_HYBRID: "disabled" }),
    ).toBeUndefined();
    expect(() =>
      hybridDeliveryConfiguration({ SERVINEXA_HYBRID: "delivery" }),
    ).toThrow(/approval/);
    const root = generateKeyPairSync("ed25519").privateKey;
    const release = generateKeyPairSync("ed25519").privateKey;
    expect(
      () =>
        new Ed25519HybridSigning(root, release, {
          roots: [root],
          releases: [],
        }),
    ).toThrow(/unique/);
    expect(
      () =>
        new Ed25519HybridSigning(root, release, {
          roots: [],
          releases: [root],
        }),
    ).toThrow(/unique/);
    const rotated = new Ed25519HybridSigning(release, root);
    expect(() =>
      rotated.root({}, publicKeyId(generateKeyPairSync("ed25519").publicKey)),
    ).toThrow(/Retired/);
  });
  it("uses real external workspace, exact fingerprint and separate commercial gates before signing", async () => {
    for (const change of [
      "workspace",
      "grant",
      "fingerprint",
      "commercial",
    ] as const) {
      const f = await enrolled();
      if (change === "workspace")
        f.record.workspace_approval!.state = "revoked";
      if (change === "grant") f.record.activation!.grants = [];
      if (change === "fingerprint")
        f.workspace.bindings[0]!.name = "Changed after approval";
      if (change === "commercial") f.entitlement.state = "suspended";
      await expect(
        f.service.issue(hybridOperator, f.scope, advance),
      ).rejects.toMatchObject({ status: 403 });
      expect((await f.repository.read(f.scope))!.guard.active).toBeNull();
    }
  });
  it("rejects Developer issuance, revoked operator sessions, caller approvals and revision replay", async () => {
    const f = await enrolled();
    const developer: ControlIdentity = {
      ...hybridOperator,
      role: "admin",
      tenant_id: f.scope.tenantId,
    };
    await expect(
      f.service.issue(developer, f.scope, advance),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      f.service.issue(hybridOperator, f.scope, {
        ...advance,
        approval: true,
      } as typeof advance),
    ).rejects.toMatchObject({ status: 422 });
    const issued = await f.service.issue(hybridOperator, f.scope, advance);
    expect(issued.release!.payload.publicationId).toBe("publication-1");
    await expect(
      f.service.issue(hybridOperator, f.scope, advance),
    ).rejects.toMatchObject({ code: "HYBRID_REVISION_CONFLICT" });
    f.invalidateActor();
    await expect(
      f.service.issue(hybridOperator, f.scope, { ...advance, revision: 2 }),
    ).rejects.toMatchObject({ status: 403 });
  });
  it("allows authenticated pending retrieval without revoking an enrollment before issuance", async () => {
    const f = await enrolled();
    expect((await f.service.retrieve(request(f, 1))).release).toBeNull();
    expect((await f.repository.read(f.scope))!.revoked).toBe(false);
    expect(
      (await f.service.issue(hybridOperator, f.scope, advance)).release,
    ).not.toBeNull();
  });
  it("uses retained enrollment signers during staged rotation and refuses retired keys without resetting replay state", async () => {
    const f = await enrolled();
    const nextRoot = generateKeyPairSync("ed25519");
    const nextRelease = generateKeyPairSync("ed25519");
    const current = new Ed25519HybridSigning(
      nextRoot.privateKey,
      nextRelease.privateKey,
      {
        roots: [f.f.root.privateKey],
        releases: [f.f.releaseKey.privateKey],
      },
    );
    f.service.ports.signing = current;
    const issued = await f.service.issue(hybridOperator, f.scope, advance);
    expect(issued.enrollment.keyId).toBe(f.f.trustFile.rootKeyId);
    expect(issued.authority.keyId).toBe(f.f.trustFile.rootKeyId);
    expect(issued.release!.keyId).toBe(f.f.enrolled.releaseKeyId);
    await expect(
      f.service.enroll(hybridOperator, {
        ...f.input,
        scope: { ...f.scope, runtimeId: "retained-key-as-runtime" },
        runtimePublicKey: f.f.root.publicKey
          .export({ type: "spki", format: "pem" })
          .toString(),
      }),
    ).rejects.toMatchObject({ code: "INVALID_HYBRID_KEY" });
    f.service.ports.signing = new Ed25519HybridSigning(
      nextRoot.privateKey,
      nextRelease.privateKey,
    );
    await expect(f.service.retrieve(request(f, 1))).rejects.toThrow(/Retired/);
    const record = (await f.repository.read(f.scope))!;
    expect(record.requestSequence).toBe(0);
    expect(record.guard.authority.payload.sequence).toBe(
      issued.authority.payload.sequence,
    );
  });
  it("requires renewed production/commercial admission and a live, non-revoked enrollment before extending leases", async () => {
    const f = await enrolled();
    await f.service.issue(hybridOperator, f.scope, advance);
    const input = { revision: 2, reason: "Synthetic renewal" };
    f.entitlement.state = "suspended";
    await expect(
      f.service.renew(hybridOperator, f.scope, input),
    ).rejects.toMatchObject({ status: 403 });
    f.entitlement.state = "active";
    await expect(
      f.service.renew(hybridOperator, f.scope, input),
    ).rejects.toMatchObject({ code: "HYBRID_RENEWAL_REFUSED" });
    f.setTime(f.enrollment.enrollment.payload.expiresAt);
    await f.approve();
    await expect(
      f.service.renew(hybridOperator, f.scope, input),
    ).rejects.toMatchObject({ code: "HYBRID_RENEWAL_REFUSED" });
    expect((await f.repository.read(f.scope))!.revision).toBe(2);
  });
  it("never signs enrollment, freshness or release authority past the admitted commercial period", async () => {
    const f = await deliveryFixture(join(directory(), "store"));
    f.entitlement.period.ends_at = f.f.now + 2;
    const enrollment = await f.service.enroll(hybridOperator, f.input);
    const issued = await f.service.issue(hybridOperator, f.scope, advance);
    expect(enrollment.enrollment.payload.expiresAt).toBe(
      f.entitlement.period.ends_at,
    );
    expect(issued.authority.payload.expiresAt).toBe(
      f.entitlement.period.ends_at,
    );
    expect(issued.release!.payload.expiresAt).toBe(
      f.entitlement.period.ends_at,
    );
    f.setTime(f.entitlement.period.ends_at);
    await expect(
      f.service.retrieve(request({ ...f, enrollment }, 1)),
    ).rejects.toMatchObject({ status: 403 });
  });
  it("never persists supplied private keys or enrolls control-plane signing keys as Runtime keys", async () => {
    const f = await deliveryFixture(join(directory(), "store"));
    for (const runtimePublicKey of [
      f.runtime.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
      f.input.runtimePublicKey +
        f.runtime.privateKey
          .export({ type: "pkcs8", format: "pem" })
          .toString(),
      f.f.root.publicKey.export({ type: "spki", format: "pem" }).toString(),
    ]) {
      await expect(
        f.service.enroll(hybridOperator, { ...f.input, runtimePublicKey }),
      ).rejects.toMatchObject({ code: "INVALID_HYBRID_KEY" });
      expect(await f.repository.read(f.scope)).toBeNull();
    }
  });
  it("authenticates enrolled Runtime requests, fences concurrent/restarted replay and rejects all scope substitutions", async () => {
    const f = await enrolled();
    await f.service.issue(hybridOperator, f.scope, advance);
    for (const key of ["tenantId", "applicationId", "runtimeId"] as const) {
      const value = request(f, 1);
      value.payload.scope[key] = "other";
      const signed = signHybrid(value.payload, f.runtime.privateKey);
      await expect(f.service.retrieve(signed)).rejects.toMatchObject({
        status: 403,
      });
    }
    await expect(
      f.service.retrieve(
        signHybrid(
          {
            ...request(f, 1).payload,
            scope: { ...f.scope, environment: "sandbox" },
          },
          f.runtime.privateKey,
        ),
      ),
    ).rejects.toMatchObject({ status: 422 });
    const tampered = request(f, 1);
    tampered.payload.sequence = 2;
    await expect(f.service.retrieve(tampered)).rejects.toMatchObject({
      status: 403,
    });
    const stranger = generateKeyPairSync("ed25519");
    await expect(
      f.service.retrieve(
        signHybrid(request(f, 1).payload, stranger.privateKey),
      ),
    ).rejects.toMatchObject({ status: 403 });
    const attempts = await Promise.allSettled([
      f.service.retrieve(request(f, 1)),
      f.service.retrieve(request(f, 1)),
    ]);
    expect(
      attempts.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    await expect(f.service.retrieve(request(f, 1))).rejects.toMatchObject({
      status: 403,
    });
    const restarted = new FileHybridDeliveryRepository(f.directory);
    expect((await restarted.read(f.scope))!.requestSequence).toBe(1);
    await expect(
      new HybridDeliveryService({
        ...f.service.ports,
        repository: restarted,
      }).retrieve(request(f, 1)),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      f.service.retrieve(
        signHybrid(
          { ...request(f, 2).payload, expiresAt: f.f.now },
          f.runtime.privateKey,
        ),
      ),
    ).rejects.toMatchObject({ status: 403 });
  });
  it("only rolls back to a server-selected, freshly approved exact publication with the current release digest", async () => {
    const f = await enrolled();
    await f.service.issue(hybridOperator, f.scope, advance);
    const secondVersion = {
      ...cloneJson(f.workspace.versions[0]!),
      id: "publication-2",
      version: 2,
    };
    f.workspace.versions.push(secondVersion);
    f.workspace.bindings[0]!.version_id = secondVersion.id;
    await f.approve();
    const forward = await f.service.issue(hybridOperator, f.scope, {
      ...advance,
      revision: 2,
    });
    f.workspace.bindings[0]!.version_id = "publication-1";
    await f.approve();
    const rollback = {
      revision: 3,
      mode: "rollback" as const,
      rollbackFrom: digest(forward.release),
      reason: "Synthetic approved rollback",
    };
    await expect(
      f.service.issue(hybridOperator, f.scope, {
        ...rollback,
        rollbackFrom: "0".repeat(64),
      }),
    ).rejects.toMatchObject({ code: "HYBRID_RELEASE_REFUSED" });
    const restored = await f.service.issue(hybridOperator, f.scope, rollback);
    expect(restored.release!.payload).toMatchObject({
      publicationId: "publication-1",
      sequence: 3,
      publicationSequence: 1,
      rollbackFrom: digest(forward.release),
    });
    await expect(
      f.service.issue(hybridOperator, f.scope, rollback),
    ).rejects.toMatchObject({ status: 409 });
  });
  it("delivers durable signed revocation after commercial withdrawal without another payload", async () => {
    const f = await enrolled();
    const issued = await f.service.issue(hybridOperator, f.scope, advance);
    const runtimeRecord = (await f.repository.read(f.scope))!;
    f.entitlement.state = "suspended";
    const transfer = await f.service.retrieve(request(f, 1));
    expect(transfer.release).toBeNull();
    expect(transfer.payload).toBeNull();
    const guard = updateHybridAuthority(
      f.enrollment.enrollment,
      transfer.authority,
      runtimeRecord.guard,
      f.service.ports.signing.trust(f.scope, f.input.runtimeDigest),
      f.f.now,
    );
    expect(() =>
      authorizeHybridExecution(
        f.enrollment.enrollment,
        guard,
        issued.payload!,
        f.service.ports.signing.trust(f.scope, f.input.runtimeDigest),
        f.f.now,
      ),
    ).toThrow(/revoked/);
    f.entitlement.state = "active";
    expect((await f.service.retrieve(request(f, 2))).release).toBeNull();
  });
  it("permits emergency Operator revocation despite expired business/commercial authority", async () => {
    const f = await enrolled();
    await f.service.issue(hybridOperator, f.scope, advance);
    f.entitlement.state = "suspended";
    f.record.workspace_approval!.state = "revoked";
    const revoked = await f.service.revoke(hybridOperator, f.scope, {
      revision: 2,
      reason: "Emergency synthetic stop",
    });
    expect(revoked.authority.payload.revokedEnrollmentIds).toContain(
      f.enrollment.enrollment.payload.enrollmentId,
    );
    expect((await f.service.retrieve(request(f, 1))).release).toBeNull();
  });
  it("rejects forged forwarded TLS and disallows plaintext retrieval origins", async () => {
    const f = await enrolled();
    const app = Fastify({ logger: false });
    try {
      await registerHybridDelivery(app, f.service, async () => hybridOperator);
      const response = await app.inject({
        method: "POST",
        url: "/runtime/api/hybrid/delivery",
        headers: { "x-forwarded-proto": "https" },
        payload: request(f, 1),
      });
      expect(response.statusCode).toBe(403);
      expect(response.json()).toEqual({ error: "HYBRID_TLS_REQUIRED" });
    } finally {
      await app.close();
    }
    expect(() => retrieveHybrid("http://127.0.0.1:1", request(f, 1))).toThrow(
      /HTTPS/,
    );
  });
  it("performs a real loopback TLS handoff into the packaged persistent checkpoint and stops it on revocation", async () => {
    const retained = inject("hybridProofOutput");
    const output = retained ? resolve(retained) : directory();
    if (retained) mkdirSync(output, { recursive: false, mode: 0o700 });
    const packaged = packageHybrid(join(output, "runtime"));
    const f = await deliveryFixture(
      join(output, "store"),
      packaged.runtimeDigest,
    );
    const definition = parseExperience({
      ...f.f.payload.experience,
      variables: {
        amount: {
          type: "integer",
          minimum: 0,
          maximum: 999999999999999999n,
          default: 9007199254740993n,
          sensitivity: "public",
          persistence: "conversation",
        },
      },
    });
    f.workspace.versions[0]!.definition = canonicalJson(definition);
    f.workspace.versions[0]!.fingerprint = digest(definition);
    await f.approve();
    const cert = join(output, "loopback-cert.pem"),
      key = join(output, "loopback-key.pem");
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
    const signingFiles: string[] = [];
    const privateFile = (
      name: string,
      privateKey: typeof f.runtime.privateKey,
    ) => {
      const path = join(output, name);
      writeFileSync(path, privateKey.export({ type: "pkcs8", format: "pem" }), {
        mode: 0o600,
      });
      signingFiles.push(path);
      return path;
    };
    const oldRoot = {
      path: privateFile("old-root.pem", f.f.root.privateKey),
      keyId: publicKeyId(f.f.root.publicKey),
    };
    const oldRelease = {
      path: privateFile("old-release.pem", f.f.releaseKey.privateKey),
      keyId: publicKeyId(f.f.releaseKey.publicKey),
    };
    const config = hybridDeliveryConfiguration({
      SERVINEXA_HYBRID: "delivery",
      DEPLOY_ID: "synthetic-hybrid-fixture",
      SERVINEXA_HYBRID_APPROVED: "synthetic-hybrid-fixture",
      SERVINEXA_HYBRID_STORE_DIRECTORY: f.directory,
      SERVINEXA_HYBRID_ROOT_KEY_FILE: oldRoot.path,
      SERVINEXA_HYBRID_ROOT_KEY_ID: oldRoot.keyId,
      SERVINEXA_HYBRID_RELEASE_KEY_FILE: oldRelease.path,
      SERVINEXA_HYBRID_RELEASE_KEY_ID: oldRelease.keyId,
      SERVINEXA_HYBRID_TLS_KEY_FILE: key,
      SERVINEXA_HYBRID_TLS_CERTIFICATE_FILE: cert,
      SERVINEXA_HYBRID_CONCURRENCY: "1",
    })!;
    let operatorGate: Promise<void> | undefined;
    let operatorEntered: (() => void) | undefined;
    const dependencies = {
      production: f.service.ports.production,
      commercial: f.service.ports.commercial,
      control: {
        workspace: async <T>(
          tenant: string,
          application: string,
          work: (value: typeof f.workspace) => Promise<T> | T,
        ) => {
          if (
            tenant !== f.scope.tenantId ||
            application !== f.scope.applicationId
          )
            throw new ControlRejected(404, "APPLICATION_NOT_FOUND");
          return work(cloneJson(f.workspace));
        },
      },
      identity: {
        verify: async (token: unknown) => {
          if (operatorGate) {
            operatorEntered?.();
            await operatorGate;
          }
          if (token !== "synthetic-operator-proof")
            throw new ControlRejected(401, "AUTH_REQUIRED");
          return hybridOperator;
        },
      },
      clock: () => Math.floor(Date.now() / 1000),
      newId: () => randomUUID(),
    };
    expect(createHybridDelivery(undefined, dependencies)).toBeUndefined();
    expect(() =>
      createHybridDelivery(config, { ...dependencies, commercial: undefined }),
    ).toThrow(/commercial/);
    chmodSync(oldRoot.path, 0o644);
    expect(() => createHybridDelivery(config, dependencies)).toThrow(
      /Protected/,
    );
    chmodSync(oldRoot.path, 0o600);
    expect(() =>
      createHybridDelivery(
        { ...config, root: { ...oldRoot, keyId: "0".repeat(64) } },
        dependencies,
      ),
    ).toThrow(/pin/);
    let composition = createHybridDelivery(config, dependencies)!;
    let app = composition.app;
    let refuseNextDelivery = true;
    app.addHook("onSend", async (request, reply, payload) => {
      if (
        request.url === "/runtime/api/hybrid/delivery" &&
        reply.statusCode === 200 &&
        refuseNextDelivery
      ) {
        refuseNextDelivery = false;
        reply.code(503);
      }
      return payload;
    });
    try {
      const operator = (url: string, body: unknown) =>
        app.inject({
          method: "POST",
          url,
          headers: { authorization: "Bearer synthetic-operator-proof" },
          payload: body,
        });
      const enrollmentResponse = await operator(
        "/control/api/hybrid/enrollments",
        f.input,
      );
      expect(enrollmentResponse.statusCode).toBe(200);
      const enrollment = enrollmentResponse.json();
      const root = `/control/api/hybrid/tenants/${f.scope.tenantId}/applications/${f.scope.applicationId}/runtimes/${f.scope.runtimeId}`;
      expect((await operator(root + "/releases", advance)).statusCode).toBe(
        200,
      );
      let unblock!: () => void;
      const entered = new Promise<void>((resolve) => {
        operatorEntered = resolve;
      });
      operatorGate = new Promise<void>((resolve) => {
        unblock = resolve;
      });
      const held = operator(root + "/renewals", {
        revision: 2,
        reason: "Synthetic held admission",
      });
      const pending = held.then((response) => response);
      await entered;
      try {
        expect(
          (
            await operator(root + "/renewals", {
              revision: 2,
              reason: "Overflow",
            })
          ).statusCode,
        ).toBe(503);
      } finally {
        operatorGate = undefined;
        unblock();
      }
      expect((await pending).statusCode).toBe(409);
      let address = await app.listen({ host: "127.0.0.1", port: 0 });
      const signedRequest = (sequence: number) =>
        signHybrid<HybridDeliveryRequest>(
          {
            kind: "servinexa.delivery-request/1",
            scope: f.scope,
            enrollmentId: enrollment.enrollment.payload.enrollmentId,
            sequence,
            issuedAt: f.f.now,
            expiresAt: f.f.now + 60,
          },
          f.runtime.privateKey,
        );
      await expect(retrieveHybrid(address, signedRequest(1))).rejects.toThrow();
      const file = (name: string, value: unknown) => {
        const path = join(output, name);
        writeFileSync(path, canonicalJson(value, false), { mode: 0o600 });
        return path;
      };
      const trust = file("trust.json", { ...f.f.trustFile, scope: f.scope });
      const state = join(output, "runtime-state.json");
      const requestKey = join(output, "runtime-request-key.pem");
      writeFileSync(
        requestKey,
        f.runtime.privateKey.export({ type: "pkcs8", format: "pem" }),
        { mode: 0o600 },
      );
      const synchronize = async () => {
        const { stdout } = await promisify(execFile)(
          process.execPath,
          [
            join(output, "runtime/sync.ts"),
            trust,
            state,
            address,
            requestKey,
            cert,
          ],
          { env: { PATH: "/usr/bin:/bin" } },
        );
        return parseJson(stdout);
      };
      const run = (command: string, inputs: string[], expected = 0) => {
        const result = spawnSync(
          process.execPath,
          [join(output, "runtime/runner.ts"), command, trust, state, ...inputs],
          {
            encoding: "utf8",
            env: { PATH: "/usr/bin:/bin" },
          },
        );
        expect(result.status, result.stderr).toBe(expected);
        return result.stdout;
      };
      run("enroll", [
        file("enrollment.json", enrollment.enrollment),
        file("authority.json", enrollment.authority),
      ]);
      await expect(synchronize()).rejects.toThrow();
      expect((await f.repository.read(f.scope))!.requestSequence).toBe(1);
      await composition.close();
      const nextRoot = generateKeyPairSync("ed25519");
      const nextRelease = generateKeyPairSync("ed25519");
      const rotatedConfig = {
        ...config,
        root: {
          path: privateFile("next-root.pem", nextRoot.privateKey),
          keyId: publicKeyId(nextRoot.publicKey),
        },
        release: {
          path: privateFile("next-release.pem", nextRelease.privateKey),
          keyId: publicKeyId(nextRelease.publicKey),
        },
        retainedRoots: [oldRoot],
        retainedReleases: [oldRelease],
      };
      composition = createHybridDelivery(rotatedConfig, dependencies)!;
      app = composition.app;
      address = await app.listen({ host: "127.0.0.1", port: 0 });
      expect(await synchronize()).toMatchObject({
        releaseStatus: "installed",
        deliverySequence: 2,
      });
      const newEnrollment = await operator("/control/api/hybrid/enrollments", {
        ...f.input,
        scope: { ...f.scope, runtimeId: "new-key-runtime" },
      });
      expect(newEnrollment.statusCode).toBe(200);
      expect(newEnrollment.json().enrollment.keyId).toBe(
        rotatedConfig.root.keyId,
      );
      expect(newEnrollment.json().enrollment.payload.releaseKeyId).toBe(
        rotatedConfig.release.keyId,
      );
      expect(parseJson(readFileSync(state, "utf8"))).toMatchObject({
        payload: {
          experience: { variables: { amount: { default: 9007199254740993n } } },
        },
      });
      expect(parseJson(run("start", []))).toMatchObject({ status: "waiting" });
      const beforeRenewal = parseJson(
        readFileSync(state, "utf8"),
      ) as unknown as {
        checkpoint: { outcome: unknown; releaseDigest: string };
      };
      f.setTime(f.f.now + 60);
      await f.approve();
      const renewed = await operator(root + "/renewals", {
        revision: 2,
        reason: "Synthetic approved lease renewal",
      });
      expect(renewed.statusCode).toBe(200);
      expect(renewed.json().enrollment.keyId).toBe(oldRoot.keyId);
      expect(renewed.json().enrollment.payload.enrollmentId).toBe(
        enrollment.enrollment.payload.enrollmentId,
      );
      expect(await synchronize()).toMatchObject({
        releaseStatus: "unchanged",
        deliverySequence: 3,
      });
      const afterRenewal = parseJson(
        readFileSync(state, "utf8"),
      ) as unknown as {
        checkpoint: { outcome: unknown; releaseDigest: string };
      };
      expect(afterRenewal.checkpoint.outcome).toEqual(
        beforeRenewal.checkpoint.outcome,
      );
      expect(afterRenewal.checkpoint.releaseDigest).not.toBe(
        beforeRenewal.checkpoint.releaseDigest,
      );
      expect(
        (await operator(root + "/renewals", { revision: 2, reason: "Replay" }))
          .statusCode,
      ).toBe(409);
      f.entitlement.state = "suspended";
      expect(await synchronize()).toMatchObject({
        releaseStatus: "no-release",
        deliverySequence: 4,
      });
      run(
        "step",
        [file("event.json", { type: "selection", choice_id: "1" })],
        1,
      );
      expect((await f.repository.read(f.scope))!.revoked).toBe(true);
      writeFileSync(
        join(output, "proof.json"),
        JSON.stringify(
          {
            qualification:
              "loopback TLS and local filesystem only; not deployed or customer-network qualified",
            runtimeDigest: packaged.runtimeDigest,
            archive: packaged.archive,
            scope: f.scope,
            evidence: [
              "real ProductionService external workspace/exact publication guards and real scoped BillingService admission",
              "Operator issuance over registered HTTP adapter; no caller-provided approval",
              "authenticated Ed25519 Runtime request over certificate-verified loopback HTTPS",
              "packaged sync CLI reserves monotonic requests, verifies HTTPS and admits signed publication into durable checkpoint",
              "synthetic post-commit HTTP failure consumes a sequence; fresh CLI process recovers with a higher reservation",
              "dedicated protected-key TLS factory restarts against durable store; staged root/release rotation preserves existing pins and applies new pins only to new enrollments",
              "freshly approved root-signed renewal preserves Runtime identity, request sequence and waiting checkpoint while extending exact leases",
              "dedicated composition refuses excess concurrent admission while an authenticated operation remains pending",
              "commercial suspension yields signed enrollment revocation; checkpoint transition then refused",
            ],
          },
          null,
          2,
        ),
      );
      if (retained)
        console.info(`Hybrid HTTPS proof: ${join(output, "proof.json")}`);
    } finally {
      await composition.close();
      rmSync(key, { force: true });
      rmSync(join(output, "runtime-request-key.pem"), { force: true });
      for (const path of signingFiles) rmSync(path, { force: true });
    }
  });
});
