import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { digest, type PrivacyRequest } from "@servinexa/contracts";
import {
  rentTenantSystem,
  type RentTenantSystem,
} from "../control/rent-tenant-fixture.js";
import { PostgresRuntimeRetention } from "../../apps/api/dist/infrastructure/runtime-retention.js";
import { PrivateJournalValues } from "../../apps/api/dist/infrastructure/private-invocation-journal.js";
import { retainedJournalFallback } from "../../apps/api/dist/infrastructure/non-retaining-journal.js";
import { PostgresPrivacyRepository } from "../../apps/api/dist/infrastructure/privacy-repository.js";
import {
  PrivacyMaintenance,
  type PrivacyCommand,
} from "../../apps/api/dist/application/privacy.js";
import { parsePrivacyPolicy } from "../../apps/api/dist/config/privacy.js";
import { privacyOperators, privacyPolicySource } from "../fixtures/privacy.js";

describe.skipIf(!process.env.SERVINEXA_RENT_SERVICE_FIXTURE)(
  "encrypted operation preview retention with the owned rental service",
  () => {
    let f: RentTenantSystem | undefined;
    afterEach(async () => {
      await f?.close();
      f = undefined;
    });
    async function setup(
      options?: Parameters<typeof rentTenantSystem>[0],
      sensitiveOutput = false,
    ) {
      f = await rentTenantSystem(options);
      if (sensitiveOutput) {
        const definition = JSON.parse(f.document.definition);
        definition.variables.enrollment_result.sensitivity = "sensitive";
        f.document.definition = JSON.stringify(definition);
      }
      for (const migration of [
        "runtime/0002_journal_retention",
        "privacy/0001_requests",
      ])
        await f.s.pool.query(
          readFileSync(`apps/api/migrations/${migration}.sql`, "utf8"),
        );
      return f;
    }
    function policy(f: RentTenantSystem) {
      const source = privacyPolicySource();
      const market = source.retention.markets[0]!;
      market.approval.expiresAt = f.clock.now + 7200;
      market.assignments[0]!.applicationId = f.application.id;
      return parsePrivacyPolicy(JSON.stringify(source), f.clock.now)!;
    }
    function maintenance(
      f: RentTenantSystem,
      key: Uint8Array | null = f.s.key,
    ) {
      const repository = new PostgresPrivacyRepository(
        f.s.pool,
        () => f.clock.now,
        key ?? undefined,
      );
      return (command: PrivacyCommand, operator = 0) =>
        new PrivacyMaintenance(
          repository,
          policy(f),
          () => privacyOperators[operator]!.uid,
          () => f.clock.now,
        ).execute(command) as Promise<PrivacyRequest>;
    }
    async function verified(f: RentTenantSystem) {
      const run = maintenance(f);
      const request = await run({
        action: "create",
        requestId: randomUUID(),
        evidenceRef: randomUUID(),
        scope: {
          tenantId: f.actor.tenant_id!,
          applicationId: f.application.id,
          environment: "sandbox",
        },
      });
      return run(
        {
          action: "verify",
          requestId: request.requestId,
          revision: request.revision,
          evidenceRef: randomUUID(),
        },
        1,
      );
    }
    const cid = (f: RentTenantSystem, run: string) =>
      "operations." +
      digest([
        f.actor.tenant_id,
        f.application.id,
        f.actor.actor_id,
        run,
      ]).slice(0, 48);
    async function terminal(f: RentTenantSystem, enrollment = false) {
      const session = f.session();
      await session.start();
      if (enrollment) {
        const lease = await f.rental.lease();
        const invitation = await f.rental.invite(lease.id!);
        await session.choose("Add my rental");
        await session.value(invitation.invitation_token!);
        await session.confirm();
      }
      await session.choose("My rentals");
      await session.choose("Exit");
      expect(session.view.interaction.type).toBe("end");
      return session;
    }
    async function retained(f: RentTenantSystem, id: string) {
      return (
        await f.s.pool.query(
          "SELECT * FROM runtime_conversations WHERE id=$1",
          [id],
        )
      ).rows[0];
    }

    it.each([false, true])(
      "deletes completed encrypted payloads with sensitive output %s, preserves authored/publication/audit history and permanently rejects replay",
      async (sensitiveOutput) => {
        const f = await setup(undefined, sensitiveOutput);
        const session = await terminal(f, true);
        const id = cid(f, session.id);
        const draft = await f.s.control.saveDraft(f.actor, f.application.id, {
          ...f.document,
          title: "Synthetic retained rental publication",
          base_version: 0,
        });
        await f.s.control.publish(
          f.actor,
          f.application.id,
          draft.id,
          draft.revision,
        );
        const history = async () =>
          Promise.all(
            ["studio_audit", "studio_drafts", "studio_versions"].map(
              async (table) =>
                (await f.s.pool.query(`SELECT * FROM ${table} ORDER BY id`))
                  .rows,
            ),
          );
        const preserved = await history();
        const conversation = await retained(f, id);
        const invocations = (
          await f.s.pool.query(
            "SELECT * FROM runtime_invocations WHERE conversation_id=$1 ORDER BY id",
            [id],
          )
        ).rows;
        expect(conversation.state).toMatch(/^nonretained1\.private1\./);
        expect(invocations.length).toBeGreaterThan(1);
        expect(
          invocations.every((row) =>
            row.result.startsWith("nonretained1.private1."),
          ),
        ).toBe(true);
        if (sensitiveOutput)
          for (const row of invocations)
            expect(
              JSON.parse(
                retainedJournalFallback(
                  new PrivateJournalValues(f.s.key),
                  row.id,
                  "result",
                  row.result,
                ),
              ).outputs.result,
            ).toBeUndefined();
        expect(
          (
            await f.s.pool.query(
              "SELECT document::jsonb->>'resource_id' resource FROM studio_audit WHERE id=$1",
              [id.slice(11, 43)],
            )
          ).rows,
        ).toEqual([{ resource: id }]);
        f.clock.now += 1200;
        const result = await new PostgresRuntimeRetention(
          f.s.pool,
          policy(f).retention,
          () => f.clock.now,
          f.s.key,
        ).purge();
        expect(result).toMatchObject({
          purged: 1,
          replayFences: 2 + 2 * invocations.length,
        });
        for (const table of [
          "runtime_conversations",
          "runtime_invocations",
          "runtime_confirmations",
          "runtime_turns",
        ])
          expect(
            (await f.s.pool.query(`SELECT count(*)::int count FROM ${table}`))
              .rows[0].count,
          ).toBe(0);
        expect(await history()).toEqual(preserved);
        await expect(
          f.s.pool.query(
            "INSERT INTO runtime_conversations SELECT * FROM json_populate_record(NULL::runtime_conversations,$1::json)",
            [JSON.stringify(conversation)],
          ),
        ).rejects.toThrow("replay refused");
        const calls = f.calls.length;
        const replay = await f.request(
          session.id,
          { document: f.document, operation: "create" },
          await f.proof(session.id),
        );
        expect(replay.statusCode).toBe(409);
        expect(f.calls).toHaveLength(calls);
        expect(
          (
            await new PostgresRuntimeRetention(
              f.s.pool,
              policy(f).retention,
              () => f.clock.now,
              f.s.key,
            ).purge()
          ).purged,
        ).toBe(0);
      },
    );

    it("retains encrypted history without the exact key, authenticated field identities and unambiguous actor/app association", async () => {
      const f = await setup();
      const session = await terminal(f);
      const id = cid(f, session.id);
      const conversation = await retained(f, id);
      const invocation = (
        await f.s.pool.query(
          "SELECT * FROM runtime_invocations WHERE conversation_id=$1",
          [id],
        )
      ).rows[0];
      f.clock.now += 1200;
      const purge = (key?: Uint8Array) =>
        new PostgresRuntimeRetention(
          f.s.pool,
          policy(f).retention,
          () => f.clock.now,
          key,
        ).purge();
      expect((await purge()).purged).toBe(0);
      expect((await purge(randomBytes(32))).purged).toBe(0);
      const values = new PrivateJournalValues(f.s.key);
      await f.s.pool.query(
        "UPDATE runtime_conversations SET state=$2 WHERE id=$1",
        [
          id,
          values.seal(
            "another-conversation",
            "state",
            retainedJournalFallback(values, id, "state", conversation.state),
          ),
        ],
      );
      expect((await purge(f.s.key)).purged).toBe(0);
      await f.s.pool.query(
        "UPDATE runtime_conversations SET state=$2,actor_id='unbound-actor' WHERE id=$1",
        [id, conversation.state],
      );
      expect((await purge(f.s.key)).purged).toBe(0);
      await f.s.pool.query(
        "UPDATE runtime_conversations SET actor_id=$2 WHERE id=$1",
        [id, conversation.actor_id],
      );
      await f.s.pool.query(
        "UPDATE runtime_invocations SET result=$2 WHERE id=$1",
        [
          invocation.id,
          values.seal(
            invocation.id,
            "request",
            retainedJournalFallback(
              values,
              invocation.id,
              "result",
              invocation.result,
            ),
          ),
        ],
      );
      expect((await purge(f.s.key)).purged).toBe(0);
      expect(await retained(f, id)).toBeDefined();
      const request = await verified(f);
      await expect(
        maintenance(f)({
          action: "plan",
          requestId: request.requestId,
          revision: request.revision,
        }),
      ).rejects.toThrow("pending_unknown_or_active_history");
      await f.s.pool.query(
        "UPDATE runtime_invocations SET result=$2 WHERE id=$1",
        [invocation.id, invocation.result],
      );
      for (const key of [null, randomBytes(32)])
        await expect(
          maintenance(
            f,
            key,
          )({
            action: "plan",
            requestId: request.requestId,
            revision: request.revision,
          }),
        ).rejects.toThrow("pending_unknown_or_active_history");
      expect((await purge(f.s.key)).purged).toBe(1);
    });

    it("preserves holds, active work and a real uncertain enrollment without redispatch", async () => {
      const f = await setup({ timeout_ms: 100, delayEnrollment: true });
      const complete = await terminal(f);
      const active = f.session();
      await active.start();
      const lease = await f.rental.lease();
      const invitation = await f.rental.invite(lease.id!);
      const unknown = f.session();
      await unknown.start();
      await unknown.choose("Add my rental");
      await unknown.value(invitation.invitation_token!);
      await unknown.confirm();
      expect(unknown.view.pending?.status).toBe("unknown");
      f.clock.now += 1200;
      const run = maintenance(f);
      const request = await verified(f);
      const held = await run({
        action: "hold",
        requestId: request.requestId,
        revision: request.revision,
        hold: true,
        evidenceRef: randomUUID(),
      });
      const purge = () =>
        new PostgresRuntimeRetention(
          f.s.pool,
          policy(f).retention,
          () => f.clock.now,
          f.s.key,
        ).purge();
      expect((await purge()).purged).toBe(0);
      await expect(
        run({
          action: "plan",
          requestId: held.requestId,
          revision: held.revision,
        }),
      ).rejects.toThrow("legal_hold");
      const released = await run({
        action: "hold",
        requestId: held.requestId,
        revision: held.revision,
        hold: false,
        evidenceRef: randomUUID(),
      });
      expect((await purge()).purged).toBe(1);
      expect(await retained(f, cid(f, complete.id))).toBeUndefined();
      expect(await retained(f, cid(f, active.id))).toBeDefined();
      expect(await retained(f, cid(f, unknown.id))).toBeDefined();
      await expect(
        run({
          action: "plan",
          requestId: released.requestId,
          revision: released.revision,
        }),
      ).rejects.toThrow("pending_unknown_or_active_history");
      const calls = f.calls.length;
      await unknown.send("execute", { confirmed: true });
      expect(f.calls).toHaveLength(calls);
      expect(
        (
          await f.s.pool.query(
            "SELECT status,attempts FROM runtime_invocations WHERE status='unknown'",
          )
        ).rows,
      ).toEqual([{ status: "unknown", attempts: 1 }]);
    });

    it.each([false, true])(
      "plans and applies exact scoped privacy cleanup with sensitive output %s while retaining immutable creation audits and other app history",
      async (sensitiveOutput) => {
        const f = await setup(undefined, sensitiveOutput);
        const session = await terminal(f, true);
        const id = cid(f, session.id);
        const conversation = await retained(f, id);
        const other = await f.s.control.createApplication(
          f.actor,
          "Other synthetic scope",
          "",
          "sandbox",
        );
        const foreign = "operations." + randomBytes(24).toString("hex");
        const values = new PrivateJournalValues(f.s.key);
        await f.s.pool.query(
          "INSERT INTO runtime_conversations SELECT * FROM json_populate_record(NULL::runtime_conversations,$1::json)",
          [
            JSON.stringify({
              ...conversation,
              id: foreign,
              execution_id: randomBytes(16).toString("hex"),
              state: values.seal(
                foreign,
                "state",
                retainedJournalFallback(
                  values,
                  id,
                  "state",
                  conversation.state,
                ),
              ),
            }),
          ],
        );
        await f.s.pool.query("INSERT INTO studio_audit VALUES($1,$2,$3)", [
          foreign.slice(11, 43),
          other.id,
          JSON.stringify({
            id: foreign.slice(11, 43),
            action: "operation.test.created",
            actor_id: f.actor.actor_id,
            resource_id: foreign,
            created_at: f.clock.now,
          }),
        ]);
        const before = (
          await f.s.pool.query("SELECT * FROM studio_audit ORDER BY id")
        ).rows;
        f.clock.now += 1200;
        const request = await verified(f);
        const run = maintenance(f);
        const planned = await run({
          action: "plan",
          requestId: request.requestId,
          revision: request.revision,
        });
        expect(planned.plan!.report.deleteCounts).toMatchObject({
          conversations: 1,
          simulations: 0,
        });
        expect(await retained(f, id)).toBeDefined();
        await f.s.pool.query(
          "UPDATE runtime_conversations SET state=$2 WHERE id=$1",
          [
            id,
            values.seal(
              id,
              "state",
              retainedJournalFallback(values, id, "state", conversation.state),
            ),
          ],
        );
        await expect(
          run({
            action: "apply",
            requestId: planned.requestId,
            revision: planned.revision,
            confirmDigest: planned.plan!.digest,
          }),
        ).rejects.toThrow("stale_plan");
        await f.s.pool.query(
          "UPDATE runtime_conversations SET state=$2 WHERE id=$1",
          [id, conversation.state],
        );
        const applied = await run({
          action: "apply",
          requestId: planned.requestId,
          revision: planned.revision,
          confirmDigest: planned.plan!.digest,
        });
        expect(applied.status).toBe("partial");
        expect(await retained(f, id)).toBeUndefined();
        expect(await retained(f, foreign)).toBeDefined();
        expect(
          (await f.s.pool.query("SELECT * FROM studio_audit ORDER BY id")).rows,
        ).toEqual(before);
        expect(
          (
            await f.s.pool.query(
              "SELECT id FROM servinexa_runtime_replay_fences WHERE kind='c'",
            )
          ).rows,
        ).toEqual([{ id }]);
        expect(
          await run({
            action: "apply",
            requestId: planned.requestId,
            revision: planned.revision,
            confirmDigest: planned.plan!.digest,
          }),
        ).toEqual(applied);
        const again = await verified(f);
        const empty = await run({
          action: "plan",
          requestId: again.requestId,
          revision: again.revision,
        });
        expect(empty.plan!.report.deleteCounts.conversations).toBe(0);
      },
    );
  },
);
