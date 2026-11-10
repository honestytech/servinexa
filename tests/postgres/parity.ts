import { canonicalJson, cloneJson, parseExperience, PythonFloat, signResult, type InvocationResult } from "@servinexa/contracts";
import { ExecutionRejected } from "../../apps/api/src/application/authorization.js";
import { TrustedExecutionService, type ConversationView, type ExecutionClaim } from "../../apps/api/src/application/execution.js";
import { PostgresInvocationJournal } from "../../apps/api/src/infrastructure/postgres-journal.js";
import { KEY, TOKENS, poolFor, snapshot, system, type Actor } from "./support.js";

export interface Step {
  op: string; cid?: string; actor?: string; workflow?: string; value?: string | number | boolean;
  type?: string; revision?: number; turn?: string; save?: string; input_digest?: string; ttl?: number;
  evidence?: string; lease?: number; source?: string; duplicate?: boolean; status?: InvocationResult["status"];
  outputs?: InvocationResult["outputs"]; patch?: object; bad_signature?: boolean;
  claim_token?: string; integration?: string; consume?: boolean;
}
export interface Scenario { name: string; steps: Step[] }
export async function runScenario(schema: string, steps: Step[]) {
  const s = system(schema);
  let { service, pool } = s;
  const views = new Map<string, ConversationView>(), claims = new Map<string, ExecutionClaim>(), evidence = new Map<string, string>(), results = new Map<string, InvocationResult>();
  const trace: unknown[] = [];
  try {
    for (const step of steps) {
      const cid = step.cid ?? "conversation", token = TOKENS[step.actor as Actor ?? "customer"] ?? "not-a-credential";
      const pending = () => views.get(cid)!.outcome.state.pending!.request;
      try {
        let view: ConversationView;
        switch (step.op) {
          case "create": view = await service.create(token, cid, parseExperience(s.bundles[step.workflow ?? "status-inquiry"]!.experience)); break;
          case "advance": view = await service.advance(token, cid, step.type === "confirmation" ? { type: "confirmation", confirmed: step.value } : { type: "value", value: step.value ?? "synthetic" }, { revision: step.revision ?? views.get(cid)!.revision, turn_id: step.turn ?? "first" }); break;
          case "get": view = await service.get(token, cid); break;
          case "issue": {
            const request = pending(), id = await service.issueConfirmation(token, cid, request.invocation_id, { input_digest: step.input_digest ?? request.input_digest, ...(step.ttl === undefined ? {} : { ttl: step.ttl }) });
            evidence.set(step.save ?? cid, id); trace.push({ evidence: id }); continue;
          }
          case "authorize": view = await service.authorize(token, cid, pending().invocation_id, evidence.get(step.evidence ?? cid)); break;
          case "claim": {
            const claim = await service.claim(token, cid, pending().invocation_id, step.lease);
            claims.set(cid, claim); trace.push({ claim }); continue;
          }
          case "result":
          case "reconcile": {
            const claim = claims.get(step.source ?? cid), request = claim?.request ?? pending();
            const result = step.duplicate ? cloneJson(results.get(cid)!) : signResult({
              invocation_id: request.invocation_id, input_digest: request.input_digest,
              capability_digest: request.capability_digest, status: step.status ?? "succeeded",
              outputs: step.outputs ?? { status: "available" }, ...step.patch,
            }, KEY);
            if (!step.duplicate) results.set(cid, result);
            if (step.bad_signature) result.signature = "0".repeat(64);
            const iid = claims.get(cid)?.invocation_id ?? request.invocation_id;
            view = step.op === "reconcile" ? await service.reconcile(token, cid, iid, result) : await service.submitResult(token, cid, iid, step.claim_token ?? claims.get(cid)!.token, result);
            break;
          }
          case "dispatch": {
            const claim = claims.get(cid)!;
            await service.authorizeDispatch(token, cid, claim.invocation_id, step.claim_token ?? claim.token, claim.request, step.integration ?? "a".repeat(64), step.consume);
            trace.push({ dispatch: true }); continue;
          }
          case "lost": view = await service.executeMock(token, cid, pending().invocation_id, s.executor, true); break;
          case "recover": view = await service.recover(token, cid); break;
          case "clock": s.clock.now = step.value as number; trace.push({ clock: new PythonFloat(s.clock.now) }); continue;
          case "revoke": s.auth.revoke(token); trace.push({ revoked: true }); continue;
          case "restart":
            await pool.end(); pool = poolFor(schema);
            service = new TrustedExecutionService({ ...s.options, journal: new PostgresInvocationJournal(pool) });
            trace.push({ restarted: true }); continue;
          default: throw new Error("Unsupported fixture operation");
        }
        views.set(cid, view); trace.push(view);
      } catch (error) {
        if (!(error instanceof ExecutionRejected)) throw error;
        trace.push({ error: error.message });
      }
    }
    return { trace: canonicalJson(trace, false), snapshot: await snapshot(pool), executions: s.executor.executions };
  } finally { await pool.end(); }
}
