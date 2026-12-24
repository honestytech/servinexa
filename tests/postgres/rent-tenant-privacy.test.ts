import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { digest } from "@servinexa/contracts";
import { rentTenantSystem } from "../control/rent-tenant-fixture.js";
import { PrivateJournalValues } from "../../apps/api/dist/infrastructure/private-invocation-journal.js";
import { NonRetainingJournalValues } from "../../apps/api/dist/infrastructure/non-retaining-journal.js";
import { RetentionJournalEligibility } from "../../apps/api/dist/infrastructure/operation-retention.js";
import { createLegacyRentTenantOperationRuns } from "../../apps/api/dist/integrations/rent-tenant/legacy.js";
import { PostgresInvocationJournal } from "../../apps/api/dist/infrastructure/postgres-journal.js";
import { TrustedExecutionService } from "../../apps/api/dist/application/execution.js";
import { HttpCapabilityExecutor } from "../../apps/api/dist/infrastructure/http-capabilities.js";
import { loadRentTenantDemo } from "../../scripts/rent-tenant-demo.ts";

describe.skipIf(!process.env.SERVINEXA_RENT_SERVICE_FIXTURE)(
  "non-retained invitation lifecycle",
  () => {
    let fixture: Awaited<ReturnType<typeof rentTenantSystem>> | undefined;
    afterEach(async () => {
      vi.restoreAllMocks();
      await fixture?.close();
      fixture = undefined;
    });
    const setup = async (options?: Parameters<typeof rentTenantSystem>[0]) =>
      (fixture = await rentTenantSystem(options));
    const cid = (f: NonNullable<typeof fixture>, run: string) =>
      "operations." +
      digest([
        f.actor.tenant_id,
        f.application.id,
        f.actor.actor_id,
        run,
      ]).slice(0, 48);
    it.each([
      "success",
      "cancellation",
      "rejection",
      "timeout",
      "ambiguous",
    ] as const)(
      "erases %s input across restart, cached history and restored older checkpoints without losing fences",
      async (mode) => {
        const f = await setup({
          ...(mode === "timeout"
            ? { delayEnrollment: true, timeout_ms: 1000 }
            : {}),
          ...(mode === "ambiguous" ? { enrollmentProxyRejection: true } : {}),
        });
        const lease = await f.rental.lease();
        const invitation = await f.rental.invite(lease.id!);
        const secret =
          mode === "rejection"
            ? randomBytes(32).toString("base64url")
            : invitation.invitation_token!;
        const session = f.session();
        await session.start();
        await session.choose("Add my rental");
        await session.value(secret);
        const conversation = cid(f, session.id);
        const checkpoint = (
          await f.s.pool.query(
            "SELECT * FROM runtime_conversations WHERE id=$1",
            [conversation],
          )
        ).rows[0]!;
        const intent = (
          await f.s.pool.query(
            "SELECT * FROM runtime_invocations WHERE conversation_id=$1",
            [conversation],
          )
        ).rows[0]!;
        const durableKey = new PrivateJournalValues(f.s.key);
        const envelope = JSON.parse(
          durableKey.open(
            conversation,
            "nonretained:state",
            checkpoint.state.slice("nonretained1.".length),
          ),
        );
        expect(JSON.stringify(envelope)).not.toContain(secret);
        expect(envelope.generation).toBeTypeOf("string");
        expect(envelope.sealed).toBeTypeOf("string");
        expect(envelope.key).toBeUndefined();
        const turns = (
          await f.s.pool.query(
            "SELECT * FROM runtime_turns WHERE conversation_id=$1",
            [conversation],
          )
        ).rows;
        for (const turn of turns) {
          const history = JSON.parse(
            durableKey.open(
              conversation + ":" + turn.id,
              "nonretained:turn",
              turn.outcome.slice("nonretained1.".length),
            ),
          );
          expect(history.fallback.value).toBe('{"redacted":true}');
          expect(history.sealed).toBeUndefined();
        }
        if (mode === "cancellation") await session.cancel();
        else await session.confirm();
        const writes = f.calls.filter((call) => call.method === "POST").length;
        expect(writes).toBe(mode === "cancellation" ? 0 : 1);
        f.restart();
        const recovered = await f.operations.run(
          f.actor,
          f.application.id,
          session.id,
          { document: f.document, operation: "get" },
          await f.proof(session.id),
        );
        expect(JSON.stringify(recovered)).not.toContain(secret);
        const protection = new NonRetainingJournalValues(
          f.s.key,
          () => f.clock.now,
        );
        protection.configure(
          conversation,
          JSON.parse(f.document.definition),
          JSON.parse(f.document.capabilities),
        );
        const latest = (
          await f.s.pool.query(
            "SELECT state FROM runtime_conversations WHERE id=$1",
            [conversation],
          )
        ).rows[0]!.state;
        if (mode === "timeout" || mode === "ambiguous") {
          expect(recovered.pending).toMatchObject({
            status: "unknown",
            execution_allowed: false,
          });
          expect(() => protection.open(conversation, "state", latest)).toThrow(
            "PRIVATE_INPUT_EXPIRED",
          );
        } else {
          const state = JSON.parse(
            protection.open(conversation, "state", latest),
          );
          expect(state.values.invite_code).toBeUndefined();
          expect(JSON.stringify(state)).not.toContain(secret);
        }
        await f.s.pool.query(
          "UPDATE runtime_conversations SET state=$2 WHERE id=$1",
          [conversation, checkpoint.state],
        );
        const restored = await f.operations.run(
          f.actor,
          f.application.id,
          session.id,
          { document: f.document, operation: "recover" },
          await f.proof(session.id),
        );
        expect(JSON.stringify(restored)).not.toContain(secret);
        expect(restored.pending?.execution_allowed ?? false).toBe(false);
        await f.operations.run(
          f.actor,
          f.application.id,
          session.id,
          {
            document: f.document,
            operation: "execute",
            revision: restored.revision,
            confirmed: true,
          },
          await f.proof(session.id),
        );
        expect(f.calls.filter((call) => call.method === "POST")).toHaveLength(
          writes,
        );
        const retained = (
          await f.s.pool.query(
            "SELECT request_digest,attempts FROM runtime_invocations WHERE id=$1",
            [intent.id],
          )
        ).rows[0]!;
        expect(retained.request_digest).toBe(intent.request_digest);
        expect(retained.attempts).toBe(writes);
        const forbidden = [secret, f.rental.roles.gateway.token];
        const rows = await Promise.all(
          [
            "runtime_conversations",
            "runtime_invocations",
            "runtime_turns",
            "studio_audit",
          ].map((table) => f.s.pool.query(`SELECT * FROM ${table}`)),
        );
        for (const value of forbidden)
          expect(
            JSON.stringify(rows.map((result) => result.rows)),
          ).not.toContain(value);
      },
    );
    it("expires pending confirmation on restart rather than recovering or executing its invitation", async () => {
      const f = await setup();
      const session = f.session();
      await session.start();
      await session.choose("Add my rental");
      const secret = randomBytes(32).toString("base64url");
      await session.value(secret);
      f.restart();
      const view = await session.send("get");
      expect(view.status).toBe("completed");
      expect(view.last_operation).toMatchObject({
        status: "failed",
        dispatched: false,
      });
      expect(JSON.stringify(view)).not.toContain(secret);
      const conversation = cid(f, session.id);
      const checkpoint = (
        await f.s.pool.query(
          "SELECT state FROM runtime_conversations WHERE id=$1",
          [conversation],
        )
      ).rows[0]!;
      const invocation = (
        await f.s.pool.query(
          "SELECT * FROM runtime_invocations WHERE conversation_id=$1",
          [conversation],
        )
      ).rows[0]!;
      const eligibility = new RetentionJournalEligibility(f.s.key);
      expect(eligibility.completed(conversation, checkpoint.state)).toBe(true);
      expect(eligibility.known(conversation, invocation)).toBe(true);
      await session.send("execute", { confirmed: true });
      expect(f.calls).toHaveLength(0);
    });
    it("rejects a workflow that downgrades protected invitation input to public sensitivity", async () => {
      const f = await setup();
      const document = structuredClone(f.document);
      const definition = JSON.parse(document.definition);
      definition.variables.invite_code.sensitivity = "public";
      document.definition = JSON.stringify(definition);
      const session = f.session();
      const response = await f.request(
        session.id,
        { document, operation: "create" },
        await f.proof(session.id),
      );
      expect(response.statusCode).toBe(422);
      expect(f.calls).toHaveLength(0);
    });
    it("also rejects a legacy compatibility workflow that downgrades invitation sensitivity", async () => {
      const f = await setup();
      const configuration = structuredClone(f.configuration);
      configuration.connections[0]!.contract_mode = "legacy_raw_api";
      configuration.connections[0]!.support_enabled = false;
      const operations = createLegacyRentTenantOperationRuns({
        control: f.s.control,
        configuration,
        journal: new PostgresInvocationJournal(f.s.pool),
        key: f.s.key,
        clock: () => f.clock.now,
        allowLocalFixture: true,
      });
      const document = loadRentTenantDemo(configuration.connections[0]!);
      const definition = JSON.parse(document.definition);
      definition.variables.invite_code.sensitivity = "public";
      document.definition = JSON.stringify(definition);
      const run = f.session().id;
      await expect(
        operations.run(
          f.actor,
          f.application.id,
          run,
          { document, operation: "create" },
          await f.proof(run),
        ),
      ).rejects.toMatchObject({
        message: "SENSITIVE_OPERATION_INPUT_REQUIRED",
      });
      expect(f.calls).toHaveLength(0);
    });
    it("accepts draft API metadata without executing a provider call", async () => {
      const f = await setup();
      f.document.api_imports = {};
      f.document.api_connections = {};
      expect((await f.session().start()).interaction.node_id).toBe("home");
      expect(f.calls).toHaveLength(0);
    });
    it.each([false, true])(
      "preserves private input across a successful intermediate read with rejected duplicate %s until its later confirmed write",
      async (duplicate) => {
        const f = await setup();
        const definition = JSON.parse(f.document.definition);
        definition.nodes.code_navigation.default = "private_input_read";
        definition.variables.read_cleared_code = {
          ...definition.variables.invite_code,
        };
        definition.nodes.private_input_read = {
          ...definition.nodes.load_leases,
          outputs: {
            ...definition.nodes.load_leases.outputs,
            cleared_code: "read_cleared_code",
          },
          success: "enroll",
        };
        f.document.definition = JSON.stringify(definition);
        const lease = await f.rental.lease();
        const invitation = await f.rental.invite(lease.id!);
        const session = f.session();
        await session.start();
        await session.choose("Add my rental");
        await session.send("input", {
          event: JSON.stringify({
            type: "value",
            value: invitation.invitation_token!,
          }),
          turn_id: randomBytes(16).toString("hex"),
        });
        if (duplicate) {
          let bothEntered!: () => void;
          const both = new Promise<void>((resolve) => {
            bothEntered = resolve;
          });
          let claimed!: () => void;
          const hasClaim = new Promise<void>((resolve) => {
            claimed = resolve;
          });
          let release!: () => void;
          const released = new Promise<void>((resolve) => {
            release = resolve;
          });
          const execute = TrustedExecutionService.prototype.executeHttp;
          let entered = 0;
          vi.spyOn(
            TrustedExecutionService.prototype,
            "executeHttp",
          ).mockImplementation(async function (
            this: TrustedExecutionService,
            ...args
          ) {
            entered++;
            if (entered === 1) await both;
            else if (entered === 2) {
              bothEntered();
              await hasClaim;
            }
            return execute.apply(this, args);
          });
          const forClaim = HttpCapabilityExecutor.prototype.forClaim;
          vi.spyOn(
            HttpCapabilityExecutor.prototype,
            "forClaim",
          ).mockImplementation(function (
            this: HttpCapabilityExecutor,
            ...args
          ) {
            const executor = forClaim.apply(this, args);
            return {
              ...executor,
              execute: async (request) => {
                if (request.policy.effect === "read") {
                  claimed();
                  await released;
                }
                return executor.execute(request);
              },
            };
          });
          const winner = session.send("execute", { confirmed: true });
          try {
            const loser = await f.request(
              session.id,
              {
                document: f.document,
                operation: "execute",
                revision: session.view.revision,
                confirmed: true,
              },
              await f.proof(session.id),
            );
            expect(loser.statusCode).not.toBe(200);
            expect(entered).toBe(2);
          } finally {
            release();
            await winner;
          }
        } else await session.send("execute", { confirmed: true });
        expect(session.view.pending).toMatchObject({
          capability_id: "rent.tenant.enroll",
          status: "awaiting_confirmation",
        });
        await session.confirm();
        expect(session.view.interaction.node_id).toBe("linked");
        expect(f.calls.map((call) => call.method)).toEqual(["GET", "POST"]);
      },
    );
    it("records the already-dispatched outcome after its caller admission expires", async () => {
      const f = await setup({
        afterEnrollment: async () => {
          f.clock.now += 61;
        },
      });
      vi.spyOn(Date, "now").mockImplementation(() => f.clock.now * 1000);
      const lease = await f.rental.lease();
      const invitation = await f.rental.invite(lease.id!);
      const session = f.session();
      await session.start();
      await session.choose("Add my rental");
      await session.value(invitation.invitation_token!);
      await session.confirm();
      expect(session.view.interaction.node_id).toBe("linked");
      expect(session.view.last_operation).toMatchObject({
        status: "succeeded",
        dispatched: true,
      });
      f.restart();
      expect((await session.send("get")).pending).toBeUndefined();
      expect(f.calls).toHaveLength(1);
    });
    it("preserves confirmation through stale or malformed client requests and key expiry during an in-flight provider call", async () => {
      const f = await setup({
        afterEnrollment: async () => {
          f.clock.now += 2;
        },
      });
      vi.spyOn(Date, "now").mockImplementation(() => f.clock.now * 1000);
      const lease = await f.rental.lease();
      const invitation = await f.rental.invite(lease.id!);
      const session = f.session();
      await session.start();
      await session.choose("Add my rental");
      await session.value(invitation.invitation_token!);
      for (const [revision, event] of [
        [
          session.view.revision - 1,
          JSON.stringify({ type: "confirmation", confirmed: false }),
        ],
        [session.view.revision, "malformed synthetic input"],
        [
          session.view.revision,
          JSON.stringify({
            type: "confirmation",
            confirmed: false,
            extra: true,
          }),
        ],
      ] as const) {
        const rejected = await f.request(
          session.id,
          {
            document: f.document,
            operation: "input",
            revision,
            event,
            turn_id: randomBytes(16).toString("hex"),
          },
          await f.proof(session.id),
        );
        expect(rejected.statusCode).not.toBe(200);
      }
      await session.send("get");
      expect(session.view.pending?.status).toBe("awaiting_confirmation");
      f.clock.now += 299;
      await session.confirm();
      expect(session.view.interaction.node_id).toBe("linked");
      expect(session.view.last_operation?.status).toBe("succeeded");
      expect(f.calls.filter((call) => call.method === "POST")).toHaveLength(1);
    });
  },
);
