import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { canonicalJson, digest, parseJson } from "@servinexa/contracts";
import { rentTenantCapabilities } from "../../apps/api/src/integrations/rent-tenant/contracts.js";
import { rentTenantSystem } from "../control/rent-tenant-fixture.js";
import { CONTROL_TOKENS } from "../control/fixture-data.js";
import { VerifiedOperationAdmissions } from "../../apps/api/dist/integrations/rent-tenant/verified-admission.js";
import { createRentTenantOperationRuns } from "../../apps/api/dist/integrations/rent-tenant/bootstrap.js";
import { PostgresInvocationJournal } from "../../apps/api/dist/infrastructure/postgres-journal.js";
import { LocalRentTenantAdmissions } from "../../apps/api/dist/integrations/rent-tenant/local-admission.js";
import { DevelopmentControlIdentity } from "../../apps/api/dist/infrastructure/control-identity.js";
import { ControlPlane } from "../../apps/api/dist/application/control-plane.js";
import { createApp } from "../../apps/api/dist/app.js";
import { reserveLocalRentEnrollment } from "../../apps/api/dist/integrations/rent-tenant/local.js";
import { signHttpRequestProof } from "../../apps/api/src/infrastructure/http-request-proof.js";
import type {
  OperationRunRequest,
  OperationRunView,
} from "@servinexa/contracts";

describe.skipIf(!process.env.SERVINEXA_RENT_SERVICE_FIXTURE)(
  "connected tenant menu through real local rent-service HTTP and durable dispatcher",
  () => {
    let f: Awaited<ReturnType<typeof rentTenantSystem>> | undefined;
    afterEach(async () => {
      vi.restoreAllMocks();
      await f?.close();
      f = undefined;
    });
    const setup = async (options?: Parameters<typeof rentTenantSystem>[0]) =>
      (f = await rentTenantSystem(options));
    it("uses the exact opted-in contracts and preserves the two opening choices without a provider call", async () => {
      const f = await setup();
      expect(parseJson(f.document.capabilities)).toEqual(
        expect.arrayContaining(rentTenantCapabilities({ support_enabled: true })),
      );
      expect(parseJson(f.document.capabilities)).toHaveLength(8);
      const session = f.session();
      const view = await session.start();
      expect(view.interaction.choices?.map((row) => row.label)).toEqual([
        "Add my rental",
        "My rentals",
      ]);
      expect(f.calls).toHaveLength(0);
      await session.choose("Add my rental");
      await session.value("0");
      expect(session.view.interaction.node_id).toBe("home");
      expect(f.calls).toHaveLength(0);
    });
    it("rejects subject-only requests, retargeted request proofs and unconfirmed enrollment at the real provider verifier", async () => {
      const f = await setup();
      const binding = f.bindings.find(
        (binding) => binding.capability_id === "rent.tenant.enroll",
      )!;
      const alias = f.configuration.secret_references![0]!;
      const body = { invitation_code: randomBytes(32).toString("base64url") };
      const subject = "owned-verified-proof-negative-fixture";
      const headers = {
        authorization: "Bearer " + f.rental.roles.gateway.token,
        "x-rent-tenant-subject": subject,
        "x-rent-operation-version": "1.0",
        "x-rent-contract-version": "1.0",
      };
      const send = (payload: object, proof?: string) =>
        f.rental.app.inject({
          method: "POST",
          url: binding.transport!.path,
          payload,
          headers: {
            ...headers,
            ...(proof ? { "x-rent-tenant-admission": proof } : {}),
          },
        });
      expect((await send(body)).statusCode).toBe(401);
      const unsigned = {
        privateKey: process.env[alias.environment]!,
        subject,
        method: "POST",
        target: binding.transport!.path,
        body: Buffer.from(JSON.stringify(body)),
        now: f.clock.now,
        confirmed: false,
      };
      const unconfirmed = signHttpRequestProof(
        binding.request_proof!,
        unsigned,
      );
      expect((await send(body, unconfirmed.token)).statusCode).toBe(409);
      const confirmed = signHttpRequestProof(binding.request_proof!, {
        ...unsigned,
        confirmed: true,
      });
      expect(
        (await send({ invitation_code: "altered" }, confirmed.token))
          .statusCode,
      ).toBe(401);
      expect(f.calls).toHaveLength(0);
    });

    it("classifies a normalized enrollment admission rejection as definitive without a rental write", async () => {
      const f = await setup({ unapprovedRequestKeyId: true });
      const session = f.session();
      await session.start();
      await session.choose("Add my rental");
      await session.value(randomBytes(32).toString("base64url"));
      await session.confirm();
      expect(session.view.last_operation).toMatchObject({
        status: "failed",
        dispatched: true,
        error_code: "FORBIDDEN",
      });
      expect(f.calls).toHaveLength(0);
    });

    it("keeps a proxy 400 after committed enrollment unknown instead of reporting a definitive rejection", async () => {
      const f = await setup({ enrollmentProxyRejection: true });
      const lease = await f.rental.lease();
      const invitation = await f.rental.invite(lease.id!);
      const session = f.session();
      await session.start();
      await session.choose("Add my rental");
      await session.value(invitation.invitation_token!);
      await session.confirm();
      await session.send("execute", { confirmed: true });
      expect(session.view.pending).toMatchObject({ status: "unknown" });
      const writes = f.calls.filter((call) => call.method === "POST").length;
      expect(writes).toBe(1);
      await session.send("recover");
      expect(f.calls.filter((call) => call.method === "POST")).toHaveLength(
        writes,
      );
    });
    it("executes all seven operations through authenticated loopback admission and denies an approved unlinked identity", async () => {
      const f = await setup();
      const lease = await f.rental.lease();
      const charge = await f.rental.charge(lease.id!);
      await f.rental.payment(charge.id!);
      const invitation = await f.rental.invite(lease.id!);
      const primary = randomBytes(32).toString("base64url");
      const secondary = randomBytes(32).toString("base64url");
      const identity = new DevelopmentControlIdentity(
        new Map(
          [primary, secondary].map((token) => [
            token,
            {
              actor_id: f.actor.actor_id,
              tenant_id: f.actor.tenant_id,
              role: "admin" as const,
            },
          ]),
        ),
        "test",
      );
      const control = new ControlPlane({ ...f.s.control.options, identity });
      f.configuration.connections[0]!.access_mode = "enrollment";
      const connection = f.configuration.connections[0]!;
      const approval = {
        schema_version: 1 as const,
        approval_ref: "isolated-local-operator-approval",
        approved_at: f.clock.now,
        expires_at: f.clock.now + 600,
        tenant_id: f.actor.tenant_id!,
        application_id: f.application.id,
        actor_id: f.actor.actor_id,
        landlord_reference: connection.landlord_reference,
        tenant_issuer: connection.tenant_issuer,
        api_origin: connection.egress.origin,
        subject: "synthetic-operator-approved-renter",
        unlinked_subject: "synthetic-operator-approved-unlinked",
        enrollment: {
          lease_id: lease.id!,
          invitation_sha256: createHash("sha256")
            .update(invitation.invitation_token!)
            .digest("hex"),
        },
      };
      const admissions = new LocalRentTenantAdmissions(approval, {
        clock: () => f.clock.now,
        accessToken: primary,
        unlinkedAccessToken: secondary,
        allowLocalFixture: true,
        reserveEnrollment: (value, invocation) =>
          reserveLocalRentEnrollment(control, value, invocation),
      });
      const operations = createRentTenantOperationRuns({
        control,
        configuration: f.configuration,
        bindings: f.bindings,
        journal: new PostgresInvocationJournal(f.s.pool),
        key: f.s.key,
        clock: () => f.clock.now,
        localAdmission: admissions,
      });
      const api = createApp(control, {
        ...f.s.local,
        operationRuns: operations,
        operationAdmission: admissions.issue.bind(admissions),
      });
      const origin = await api.listen({ host: "127.0.0.1", port: 0 });
      const run = randomBytes(16).toString("hex");
      let view: OperationRunView;
      async function send(
        operation: OperationRunRequest["operation"],
        extra: Partial<OperationRunRequest> = {},
      ) {
        const reply = await fetch(
          `${origin}/api/v1/control/studio/apps/${f.application.id}/operation-runs/${run}`,
          {
            method: "POST",
            headers: {
              authorization: "Bearer " + primary,
              "content-type": "application/json",
              "x-rent-tenant-subject": "forged-subject",
            },
            body: JSON.stringify({
              document: f.document,
              operation,
              ...(view ? { revision: view.revision } : {}),
              ...extra,
            }),
          },
        );
        expect(reply.status).toBe(200);
        view = (await reply.json()) as OperationRunView;
        return view;
      }
      async function choose(label: string) {
        const choice = view.interaction.choices!.find((choice) =>
          choice.label.startsWith(label),
        )!;
        expect(choice).toBeDefined();
        await send("input", {
          turn_id: randomBytes(16).toString("hex"),
          event: JSON.stringify({ type: "selection", choice_id: choice.id }),
        });
        let remaining = 8;
        while (view.pending?.status === "ready") {
          expect(remaining--).toBeGreaterThan(0);
          expect(view.pending.capability_id).not.toBe("rent.tenant.enroll");
          await send("execute", { confirmed: true });
        }
      }
      try {
        await send("create");
        await choose("Add my rental");
        await send("input", {
          turn_id: randomBytes(16).toString("hex"),
          event: JSON.stringify({
            type: "value",
            value: invitation.invitation_token,
          }),
        });
        expect(view!.interaction.type).toBe("confirmation");
        expect(f.calls).toHaveLength(0);
        await send("confirm", {
          confirmed: true,
          input_digest: view!.pending!.input_digest,
        });
        expect(f.calls).toHaveLength(0);
        const enrollmentInvocation = view!.pending!.invocation_id;
        await send("execute", { confirmed: true });
        expect(view!.interaction.node_id).toBe("linked");
        await send("get", { invocation_id: enrollmentInvocation });
        expect(view!.last_operation).toEqual({
          capability_id: "rent.tenant.enroll",
          status: "succeeded",
          dispatched: true,
        });
        expect(f.calls).toHaveLength(1);
        expect(JSON.stringify(view!)).not.toContain(
          invitation.invitation_token,
        );
        await choose("My rentals");
        await choose("Apartment B");
        await choose("View rent balance");
        await choose("2026-12");
        expect(view!.interaction.message).toContain("9999999999999999.98 CDF");
        await choose("Refresh balance");
        await choose("Back to rental");
        await choose("My payments");
        await choose("Rent payments");
        await choose("2026-12");
        expect(view!.interaction.message).toContain("Confirmed");
        await choose("Back to rental");
        await choose("My payments");
        await choose("Deposit / advance payments");
        expect(f.calls.some((call) => call.path.includes("/receipts"))).toBe(
          true,
        );
        expect(f.calls.filter((call) => call.method === "POST")).toHaveLength(
          1,
        );
        await expect(
          reserveLocalRentEnrollment(
            new ControlPlane({ ...f.s.control.options, identity }),
            approval,
            {
              invocation_id: enrollmentInvocation,
              conversation_id:
                "operations." +
                digest([
                  f.actor.tenant_id,
                  f.application.id,
                  f.actor.actor_id,
                  run,
                ]).slice(0, 48),
            },
          ),
        ).rejects.toMatchObject({ code: "LOCAL_ENROLLMENT_ALREADY_ATTEMPTED" });
        const attack = JSON.parse(f.document.definition);
        attack.entry = "load_lease";
        attack.variables.lease_key.default = lease.id;
        const isolatedRun = randomBytes(16).toString("hex");
        const path = `${origin}/api/v1/control/studio/apps/${f.application.id}/operation-runs/${isolatedRun}`;
        const headers = {
          authorization: "Bearer " + secondary,
          "content-type": "application/json",
        };
        const document = { ...f.document, definition: JSON.stringify(attack) };
        const created = await fetch(path, {
          method: "POST",
          headers,
          body: JSON.stringify({ document, operation: "create" }),
        });
        expect(created.status).toBe(200);
        const initial = (await created.json()) as OperationRunView;
        const denied = await fetch(path, {
          method: "POST",
          headers,
          body: JSON.stringify({
            document,
            operation: "execute",
            revision: initial.revision,
            confirmed: true,
          }),
        });
        expect(denied.status).toBe(200);
        const rejected = (await denied.json()) as OperationRunView;
        expect(rejected.interaction.node_id).toBe("unavailable");
        expect(rejected.last_operation).toMatchObject({
          status: "failed",
          dispatched: true,
          error_code: "FORBIDDEN",
        });
        expect(f.calls.filter((call) => call.method === "POST")).toHaveLength(
          1,
        );
      } finally {
        await api.close();
      }
    });
    it("requires signed verified identity scoped to tenant, app, actor and run; raw headers and forged proof do not authenticate", async () => {
      const f = await setup();
      const run = randomBytes(16).toString("hex");
      const body = { document: f.document, operation: "create" as const };
      for (const proof of [
        undefined,
        "+243000000000",
        await f.proof(run, { admission: "unverified" }),
        await f.proof(run, { application_id: "f".repeat(32) }),
        await f.proof(run, { tenant_id: "foreign" }),
        await f.proof(run, { actor_id: "foreign" }),
        await f.proof("f".repeat(32)),
        await f.proof(run, {}, generateKeyPairSync("ed25519").privateKey),
        await f.proof(run, { sub: "2430000000000000" }),
      ]) {
        const response = await f.request(run, body, proof);
        expect(response.statusCode, response.body).toBe(403);
        expect(response.json()).toEqual({
          error: "VERIFIED_TENANT_ADMISSION_REQUIRED",
        });
      }
      expect(f.calls).toHaveLength(0);
      expect(
        (await f.request(run, body, await f.proof(run), CONTROL_TOKENS.viewer))
          .statusCode,
      ).toBe(403);
    });
    it("blocks enrollment and forged write consent in read-only mode but reads an already-linked rental", async () => {
      const f = await setup({ readOnly: true });
      const lease = await f.rental.lease("Already linked rental");
      const invitation = await f.rental.invite(lease.id!);
      let session = f.session();
      expect(
        await f.operations.policy(f.actor, f.application.id),
      ).toMatchObject({
        enabled: true,
        read_only: true,
      });
      await session.start();
      await session.choose("Add my rental");
      await session.value(invitation.invitation_token!);
      expect(session.view.pending?.execution_allowed).toBe(false);
      for (const operation of ["confirm", "execute"] as const) {
        const response = await f.request(
          session.id,
          {
            document: f.document,
            operation,
            revision: session.view.revision,
            confirmed: true,
            input_digest: session.view.pending!.input_digest,
          },
          await f.proof(session.id),
        );
        if (operation === "confirm") {
          expect(response.statusCode).toBe(403);
          expect(response.json().error).toBe("READ_ONLY_OPERATION_INTEGRATION");
        } else {
          expect(response.statusCode).toBe(200);
          expect(response.json()).toMatchObject({
            status: "completed",
            last_operation: { dispatched: false },
          });
        }
      }
      expect(f.calls).toHaveLength(0);
      session = f.session();
      await session.start();
      const verifier = new VerifiedOperationAdmissions(
        f.configuration.connections[0]!,
        () => f.clock.now,
      );
      const { subject } = await verifier.verify(await f.proof(session.id), {
        tenant_id: f.actor.tenant_id!,
        application_id: f.application.id,
        actor_id: f.actor.actor_id,
        run_id: session.id,
        conversation_id: "fixture",
      });
      const linked = await f.rental.request(
        "POST",
        "/api/v1/tenant/enrollments",
        { invitation_token: invitation.invitation_token },
        "gateway",
        subject,
      );
      expect(linked.statusCode).toBe(200);
      const setupCalls = f.calls.length;
      await session.choose("My rentals");
      expect(
        session.view.interaction.choices?.some((choice) =>
          choice.label.includes("Already linked rental"),
        ),
      ).toBe(true);
      expect(f.calls.slice(setupCalls).map((call) => call.method)).toEqual([
        "GET",
      ]);
    });
    it("cannot execute an already-confirmed write after switching a fixture connection to read-only", async () => {
      const f = await setup();
      const lease = await f.rental.lease();
      const invitation = await f.rental.invite(lease.id!);
      const session = f.session();
      await session.start();
      await session.choose("Add my rental");
      await session.value(invitation.invitation_token!);
      await session.send("confirm", {
        confirmed: true,
        input_digest: session.view.pending!.input_digest,
      });
      expect(session.view.pending?.status).toBe("ready");
      f.configuration.connections[0]!.access_mode = "read_only";
      const operations = f.restart();
      await expect(
        operations.run(
          f.actor,
          f.application.id,
          session.id,
          {
            document: f.document,
            operation: "execute",
            revision: session.view.revision,
            confirmed: true,
          },
          await f.proof(session.id),
        ),
      ).resolves.toMatchObject({
        status: "completed",
        last_operation: { dispatched: false },
      });
      expect(f.calls).toHaveLength(0);
    });
    it("confirms enrollment, cancels without dispatch and clears private inputs while recovering non-secret outcomes", async () => {
      const f = await setup();
      const lease = await f.rental.lease();
      const invitation = await f.rental.invite(lease.id!);
      const session = f.session();
      await session.start();
      await session.choose("Add my rental");
      await session.value(invitation.invitation_token!);
      expect(session.view.interaction.type).toBe("confirmation");
      expect(f.calls).toHaveLength(0);
      expect(JSON.stringify(session.view)).not.toContain(
        invitation.invitation_token,
      );
      const resumed = await f.operations.run(
        f.actor,
        f.application.id,
        session.id,
        { document: f.document, operation: "get" },
        await f.proof(session.id),
      );
      expect(resumed.pending?.input_digest).toBe(
        session.view.pending?.input_digest,
      );
      expect(JSON.stringify(resumed)).not.toContain(
        invitation.invitation_token,
      );
      await session.cancel();
      expect(f.calls).toHaveLength(0);
      await session.choose("Add my rental");
      await session.value("A".repeat(43));
      await session.confirm();
      expect(session.view.interaction.node_id).toBe("invalid_code");
      await session.choose("Enter another code");
      await session.value(invitation.invitation_token!);
      const confirmed = await session.send("confirm", {
        confirmed: true,
        input_digest: session.view.pending!.input_digest,
      });
      expect(f.calls.filter((call) => call.method === "POST")).toHaveLength(1);
      const createAudit = f.s.control.audit.bind(f.s.control);
      const crash = vi
        .spyOn(f.s.control, "audit")
        .mockImplementation((actor, action, resource) => {
          if (action === "operation.test.succeeded")
            throw new Error("Synthetic outcome projector interruption");
          return createAudit(actor, action, resource);
        });
      const interrupted = await f.request(
        session.id,
        {
          document: f.document,
          operation: "execute",
          revision: confirmed.revision,
          confirmed: true,
        },
        await f.proof(session.id),
      );
      crash.mockRestore();
      expect(interrupted.statusCode).toBe(503);
      const callsBeforeRecovery = f.calls.length;
      const recoveredAuditRun = await f
        .restart()
        .run(
          f.actor,
          f.application.id,
          session.id,
          { document: f.document, operation: "get" },
          await f.proof(session.id),
        );
      expect(recoveredAuditRun.interaction.node_id).toBe("linked");
      expect(f.calls).toHaveLength(callsBeforeRecovery);
      await session.send("get");
      expect(session.view.interaction.node_id).toBe("linked");
      expect(f.calls.filter((call) => call.method === "POST")).toHaveLength(2);
      expect(JSON.stringify(session.view)).not.toContain(
        invitation.invitation_token,
      );
      const repeated = await f.request(
        session.id,
        {
          document: f.document,
          operation: "execute",
          revision: confirmed.revision,
          confirmed: true,
        },
        await f.proof(session.id),
      );
      expect(repeated.statusCode).toBe(409);
      expect(f.calls.filter((call) => call.method === "POST")).toHaveLength(2);
      const repaired = await f.s.control.workspace(
        f.actor,
        f.application.id,
        (workspace) =>
          workspace.audit.filter(
            (record) =>
              record.operation?.invocation_id ===
                confirmed.pending!.invocation_id &&
              record.operation.status === "succeeded",
          ),
      );
      expect(repaired).toHaveLength(1);
      const rows = await f.s.pool.query(
        "SELECT state FROM runtime_conversations",
      );
      const invocations = await f.s.pool.query(
        "SELECT request,result FROM runtime_invocations",
      );
      const turns = await f.s.pool.query("SELECT outcome FROM runtime_turns");
      const persisted = JSON.stringify([
        rows.rows,
        invocations.rows,
        turns.rows,
      ]);
      expect(persisted).not.toContain(invitation.invitation_token);
      expect(persisted).not.toContain(f.rental.roles.gateway.token);
      expect(persisted).toContain("private1.");
      const exported = await f.s.control.workspace(
        f.actor,
        f.application.id,
        (workspace) => canonicalJson(workspace),
      );
      expect(exported).not.toContain(invitation.invitation_token);
      expect(exported).not.toContain(f.rental.roles.gateway.token);
    });
    it("reads exact balances and review receipts, paginates periods and receipts, and revokes backend access on refresh", async () => {
      const f = await setup();
      const lease = await f.rental.lease();
      const charge = await f.rental.charge(lease.id!);
      const invitation = await f.rental.invite(lease.id!);
      const session = f.session();
      await session.start();
      await session.choose("Add my rental");
      await session.value(invitation.invitation_token!);
      await session.confirm();
      await session.choose("My rentals");
      await session.choose("Apartment B");
      await session.choose("View rent balance");
      await session.choose("2026-12");
      expect(session.view.interaction.message).toContain(
        "9999999999999999.99 CDF",
      );
      await f.rental.payment(charge.id!);
      await f.rental.payment(charge.id!, "USD");
      await session.choose("Refresh balance");
      expect(session.view.interaction.message).toContain(
        "9999999999999999.98 CDF",
      );
      await session.choose("Back to rental");
      await session.choose("My payments");
      await session.choose("Rent payments");
      await session.choose("2026-12");
      const first = session.view.interaction.message;
      await session.choose("Next payment");
      expect(first + session.view.interaction.message).toContain(
        "Not applied - contact your landlord",
      );
      expect(first + session.view.interaction.message).toContain("Confirmed");
      expect(first + session.view.interaction.message).toMatch(
        /Receipt: [a-f0-9-]{36}/,
      );
      await session.choose("Back to rental");
      for (let i = 0; i < 5; i++)
        await f.rental.charge(lease.id!, `period-${i}`);
      await session.choose("View rent balance");
      await session.choose("More periods");
      await session.choose("First periods");
      await session.choose("Back to rental");
      const admissions = new VerifiedOperationAdmissions(
        f.configuration.connections[0]!,
        () => f.clock.now,
      );
      const subject = (
        await admissions.verify(await f.proof(session.id), {
          tenant_id: f.actor.tenant_id!,
          application_id: f.application.id,
          actor_id: f.actor.actor_id,
          run_id: session.id,
          conversation_id: "fixture",
        })
      ).subject;
      const linked = await f.rental.request(
        "GET",
        "/api/v1/tenant/leases",
        undefined,
        "gateway",
        subject,
      );
      const link = (
        linked.json().leases as { lease_id: string; link_id: string }[]
      ).find((row) => row.lease_id === lease.id)!;
      await f.rental.create(
        `/api/v1/leases/${lease.id}/tenant-links/${link.link_id}/revoke`,
        {},
      );
      await session.choose("View rent balance");
      expect(session.view.interaction.node_id).toBe("unavailable");
      expect(session.view.interaction.message).not.toContain(
        "9999999999999999.98",
      );
      await session.choose("My rentals");
      expect(session.view.interaction.node_id).toBe("welcome");
    });
    it("keeps rental discovery scoped to the verified subject and landlord and preserves lease pagination", async () => {
      const f = await setup();
      const session = f.session();
      await session.start();
      for (let i = 0; i < 5; i++) {
        const lease = await f.rental.lease("Rental " + i);
        const invitation = await f.rental.invite(lease.id!);
        await session.choose(i === 0 ? "Add my rental" : "Add another rental");
        await session.value(invitation.invitation_token!);
        await session.confirm();
      }
      await session.choose("My rentals");
      expect(session.view.interaction.choices!.length).toBeLessThanOrEqual(8);
      await session.choose("More rentals");
      await session.choose("First rentals");
      const outsider = f.session();
      const response = await f.request(
        outsider.id,
        { document: f.document, operation: "create" },
        await f.proof(outsider.id, { sub: "synthetic-verified-person-b" }),
      );
      expect(response.statusCode, response.body).toBe(200);
      const forbiddenSwitch = await f.request(
        outsider.id,
        { document: f.document, operation: "get" },
        await f.proof(outsider.id),
      );
      expect(forbiddenSwitch.statusCode).toBe(403);
      const foreign = await f.rental.lease("Foreign landlord", "foreignAdmin");
      await session.choose("Rental");
      const modified = JSON.parse(f.document.definition);
      modified.variables.lease_key.default = foreign.id;
      const changed = await f.request(
        session.id,
        {
          document: { ...f.document, definition: JSON.stringify(modified) },
          operation: "get",
        },
        await f.proof(session.id),
      );
      expect(changed.statusCode).toBe(409);
      modified.entry = "load_lease";
      const probe = randomBytes(16).toString("hex");
      const probeDocument = {
        ...f.document,
        definition: JSON.stringify(modified),
      };
      const created = await f.request(
        probe,
        { document: probeDocument, operation: "create" },
        await f.proof(probe),
      );
      expect(created.statusCode, created.body).toBe(200);
      const denied = await f.request(
        probe,
        {
          document: probeDocument,
          operation: "execute",
          revision:
            created.json<import("@servinexa/contracts").OperationRunView>()
              .revision,
          confirmed: true,
        },
        await f.proof(probe),
      );
      expect(denied.statusCode, denied.body).toBe(200);
      expect(
        denied.json<import("@servinexa/contracts").OperationRunView>()
          .interaction.node_id,
      ).toBe("unavailable");
      const outsiderDocument = f.document;
      const outsiderView =
        response.json<import("@servinexa/contracts").OperationRunView>();
      const selected = await f.request(
        outsider.id,
        {
          document: outsiderDocument,
          operation: "input",
          revision: outsiderView.revision,
          turn_id: randomBytes(16).toString("hex"),
          event: JSON.stringify({ type: "selection", choice_id: "2" }),
        },
        await f.proof(outsider.id, { sub: "synthetic-verified-person-b" }),
      );
      const empty = await f.request(
        outsider.id,
        {
          document: outsiderDocument,
          operation: "execute",
          revision:
            selected.json<import("@servinexa/contracts").OperationRunView>()
              .revision,
          confirmed: true,
        },
        await f.proof(outsider.id, { sub: "synthetic-verified-person-b" }),
      );
      expect(empty.statusCode, empty.body).toBe(200);
      expect(
        empty.json<import("@servinexa/contracts").OperationRunView>()
          .interaction.node_id,
      ).toBe("welcome");
    });
    it("rechecks protected credentials and admission approval before each real dispatch", async () => {
      const f = await setup();
      const session = f.session();
      await session.start();
      await session.send("input", {
        turn_id: randomBytes(16).toString("hex"),
        event: JSON.stringify({ type: "selection", choice_id: "2" }),
      });
      delete process.env[f.prefix + "_TOKEN"];
      const missing = await f.request(
        session.id,
        {
          document: f.document,
          operation: "execute",
          revision: session.view.revision,
          confirmed: true,
        },
        await f.proof(session.id),
      );
      expect(missing.statusCode).toBe(503);
      expect(missing.json().error).toBe("SCOPED_RENT_CREDENTIAL_REQUIRED");
      expect(f.calls).toHaveLength(0);
      process.env[f.prefix + "_TOKEN"] = f.rental.roles.gateway.token;
      f.clock.now = f.configuration.connections[0]!.expires_at;
      const expired = await f.request(
        session.id,
        {
          document: f.document,
          operation: "execute",
          revision: session.view.revision,
          confirmed: true,
        },
        await f.proof(session.id),
      );
      expect(expired.statusCode).toBe(403);
      expect(f.calls).toHaveLength(0);
      expect(() => f.restart()).not.toThrow();
      expect(
        (await f.api.inject({ method: "GET", url: "/health" })).statusCode,
      ).toBe(200);
    });
    it("does not allow development identities to authorize real non-fixture egress", async () => {
      const f = await setup();
      const configuration = structuredClone(f.configuration);
      configuration.connections[0]!.access_mode = "read_only";
      configuration.connections[0]!.egress = {
        origin: "https://rent.example.invalid",
        addresses: ["93.184.216.34"],
      };
      const operations = createRentTenantOperationRuns({
        control: f.s.control,
        configuration,
        bindings: f.bindings.map((binding) => ({
          ...binding,
          egress: configuration.connections[0]!.egress,
          connector: {
            ...binding.connector,
            base_url: configuration.connections[0]!.egress.origin,
          },
          request_proof: {
            ...binding.request_proof!,
            audience: configuration.connections[0]!.egress.origin,
          },
        })),
        journal: new PostgresInvocationJournal(f.s.pool),
        key: f.s.key,
        clock: () => f.clock.now,
      });
      const id = randomBytes(16).toString("hex");
      await expect(
        operations.run(
          f.actor,
          f.application.id,
          id,
          { document: f.document, operation: "create" },
          await f.proof(id),
        ),
      ).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
      expect(f.calls).toHaveLength(0);
    });
    it("retains a real write's symbolic intent and outcome if the application is offboarded after backend commit", async () => {
      const fixture = await setup({
        afterEnrollment: async () => {
          const current = f!;
          await current.s.local.applicationOffboarding.offboard(
            current.actor,
            current.application.id,
            {
              confirmation_name: current.application.name,
              reason: "Synthetic after-dispatch offboarding",
              revoke_credentials: true,
            },
          );
        },
      });
      const lease = await fixture.rental.lease();
      const invitation = await fixture.rental.invite(lease.id!);
      const session = fixture.session();
      await session.start();
      await session.choose("Add my rental");
      await session.value(invitation.invitation_token!);
      await session.confirm();
      expect(session.view.interaction.node_id).toBe("linked");
      const audit = await fixture.s.control.workspace(
        fixture.actor,
        fixture.application.id,
        (workspace) => workspace.audit,
      );
      const effects = audit.filter(
        (record) => record.operation?.capability_id === "rent.tenant.enroll",
      );
      expect(effects.map((record) => record.operation!.status).sort()).toEqual([
        "dispatching",
        "succeeded",
      ]);
      expect(
        new Set(effects.map((record) => record.operation!.invocation_id)).size,
      ).toBe(1);
      expect(JSON.stringify(audit)).not.toContain(invitation.invitation_token);
      expect(JSON.stringify(audit)).not.toContain(
        fixture.rental.roles.gateway.token,
      );
      const blocked = await fixture.request(
        session.id,
        { document: fixture.document, operation: "get" },
        await fixture.proof(session.id),
      );
      expect([403, 409]).toContain(blocked.statusCode);
    });
    it("reserves shared Sandbox start and request allowances before dispatch, without charging a duplicate create as another start", async () => {
      const f = await setup({
        limits: { preview_starts_per_day: 1, preview_requests_per_minute: 3 },
      });
      const session = f.session();
      await session.start();
      await session.start();
      const another = f.session();
      const deniedStart = await f.request(
        another.id,
        { document: f.document, operation: "create" },
        await f.proof(another.id),
      );
      expect(deniedStart.statusCode, deniedStart.body).toBe(429);
      expect(deniedStart.json().error).toBe("SANDBOX_PREVIEW_LIMIT");
      await session.send("input", {
        turn_id: randomBytes(16).toString("hex"),
        event: JSON.stringify({ type: "selection", choice_id: "2" }),
      });
      const deniedCall = await f.request(
        session.id,
        {
          document: f.document,
          operation: "execute",
          revision: session.view.revision,
          confirmed: true,
        },
        await f.proof(session.id),
      );
      expect(deniedCall.statusCode, deniedCall.body).toBe(429);
      expect(deniedCall.json().error).toBe("SANDBOX_RATE_LIMIT");
      expect(f.calls).toHaveLength(0);
    });
    it("keeps deposit gating authoritative and collection unavailable, including receipt reads", async () => {
      const f = await setup();
      const property = await f.rental.create("/api/v1/properties", {
        name: "Synthetic property",
        address: "Fixture only",
      });
      const unit = await f.rental.create(
        `/api/v1/properties/${property.id}/units`,
        { label: "Pending deposit unit" },
      );
      const tenant = await f.rental.create("/api/v1/tenants", {
        full_name: "Synthetic tenant",
        email: "fixture-tenant@example.invalid",
      });
      const lease = await f.rental.create("/api/v1/leases/assign", {
        unit_id: unit.id,
        tenant_id: tenant.id,
        currency: "CDF",
        terms: {
          monthly_amount_minor: "999999999999999999",
          starts_on: "2026-12-01",
          security_deposit_months: 1,
          allow_partial: true,
        },
      });
      const invitation = await f.rental.invite(lease.id!);
      const session = f.session();
      await session.start();
      await session.choose("Add my rental");
      await session.value(invitation.invitation_token!);
      await session.confirm();
      await session.choose("My rentals");
      await session.choose("Pending deposit");
      expect(session.view.interaction.node_id).toBe("deposit_menu");
      expect(session.view.interaction.message).toContain(
        "9999999999999999.99 CDF",
      );
      expect(
        session.view.interaction.choices?.some(
          (choice) => choice.label === "View rent balance",
        ),
      ).toBe(false);
      const before = f.calls.length;
      await session.choose("Pay security deposit");
      await session.choose("Security deposit + rent");
      expect(session.view.interaction.message).toContain(
        "Paying here is not available yet",
      );
      expect(f.calls).toHaveLength(before);
      await session.choose("Check my deposit");
      expect(session.view.interaction.node_id).toBe("deposit_menu");
      for (let i = 0; i < 2; i++)
        await f.rental.create("/api/v1/cash-payments", {
          lease_id: lease.id,
          currency: "CDF",
          amount_minor: i === 0 ? "1" : "999999999999999998",
          received_on: "2026-12-01",
          deposit_amount_minor: i === 0 ? "1" : "999999999999999998",
        });
      await session.choose("Check my deposit");
      expect(session.view.interaction.node_id).toBe("lease_menu");
      await session.choose("My payments");
      await session.choose("Deposit / advance payments");
      const firstReceipt = session.view.interaction.message;
      expect(firstReceipt).toContain("Confirmed");
      await session.choose("Next payment");
      expect(session.view.interaction.message).not.toBe(firstReceipt);
      expect(session.view.interaction.message).toContain("Confirmed");
      expect(f.calls.some((call) => call.path.includes("/receipts"))).toBe(
        true,
      );
    });
    it("fences an uncertain enrollment across restart and reconciles only through a fresh authorized discovery", async () => {
      const f = await setup({ timeout_ms: 100, delayEnrollment: true });
      const lease = await f.rental.lease();
      const invitation = await f.rental.invite(lease.id!);
      const session = f.session();
      await session.start();
      await session.choose("Add my rental");
      await session.value(invitation.invitation_token!);
      await session.confirm();
      expect(
        session.view.pending?.status,
        JSON.stringify({
          status: session.view.status,
          last_operation: session.view.last_operation,
          node_id: session.view.interaction.node_id,
        }),
      ).toBe("unknown");
      const before = f.calls.length;
      await session.send("execute", { confirmed: true });
      expect(f.calls).toHaveLength(before);
      await session.send("recover");
      expect(f.calls).toHaveLength(before);
      const restarted = f.restart();
      const recovered = await restarted.run(
        f.actor,
        f.application.id,
        session.id,
        { document: f.document, operation: "get" },
        await f.proof(session.id),
      );
      expect(recovered.pending?.status).toBe("unknown");
      const discovery = f.session();
      await discovery.start();
      await discovery.choose("My rentals");
      expect(
        discovery.view.interaction.choices?.some((choice) =>
          choice.label.includes("Apartment B"),
        ),
      ).toBe(true);
      expect(f.calls.filter((call) => call.method === "POST")).toHaveLength(1);
      const rows = await f.s.pool.query(
        "SELECT attempts,status FROM runtime_invocations WHERE status='unknown'",
      );
      expect(rows.rows).toEqual([{ attempts: 1, status: "unknown" }]);
    });
  },
);
