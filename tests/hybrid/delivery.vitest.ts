import { execFileSync, spawnSync } from "node:child_process";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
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
    const app = Fastify({
      logger: false,
      https: { key: readFileSync(key), cert: readFileSync(cert) },
    });
    try {
      await registerHybridDelivery(app, f.service, async (request) => {
        if (request.headers.authorization !== "synthetic-operator-proof")
          throw new Error("Fixture operator auth required");
        return hybridOperator;
      });
      const operator = (url: string, body: unknown) =>
        app.inject({
          method: "POST",
          url,
          headers: { authorization: "synthetic-operator-proof" },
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
      const address = await app.listen({ host: "127.0.0.1", port: 0 });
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
      const transfer = await retrieveHybrid(
        address,
        signedRequest(1),
        readFileSync(cert),
      );
      expect(transfer.release!.payload.publicationId).toBe("publication-1");
      expect(transfer.payload!.experience.variables.amount?.default).toBe(
        9007199254740993n,
      );
      await expect(retrieveHybrid(address, signedRequest(2))).rejects.toThrow();
      const file = (name: string, value: unknown) => {
        const path = join(output, name);
        writeFileSync(path, canonicalJson(value, false), { mode: 0o600 });
        return path;
      };
      const trust = file("trust.json", { ...f.f.trustFile, scope: f.scope });
      const state = join(output, "runtime-state.json");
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
        file("enrollment.json", transfer.enrollment),
        file("authority.json", transfer.authority),
      ]);
      run("install", [
        file("release.json", transfer.release),
        file("payload.json", transfer.payload),
      ]);
      expect(parseJson(run("start", []))).toMatchObject({ status: "waiting" });
      f.entitlement.state = "suspended";
      const stop = await retrieveHybrid(
        address,
        signedRequest(2),
        readFileSync(cert),
      );
      run("refresh", [file("revocation.json", stop.authority)]);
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
              "Runtime-only package admits retrieved signed publication into durable checkpoint",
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
      await app.close();
      rmSync(key, { force: true });
    }
  });
});
