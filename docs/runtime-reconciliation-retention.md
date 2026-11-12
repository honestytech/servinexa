# Hybrid effect reconciliation and evidence retention

These are explicit operator operations, not visitor actions, automatic retries,
provider verification, or deployment approval. The customer process remains the
only canonical workflow/journal executor. The broker stores admission, permission,
consumption, acknowledgement and billing evidence; it never re-executes an action.

## Reconcile an uncertain external effect

Use the extracted package's owner-private installation, machine key, approved
policy and local registrations:

```sh
node runner.ts hybrid-reconcile \
  trust.json installation.json policy.json machine.pem operation.json local.json
```

The optional final argument is a private broker CA file, as for `web-chat`.
`operation.json` has precisely:

```json
{ "operation": "reconcile", "input": { "approval": "ROOT-SIGNED-ENVELOPE" } }
```

Replace the placeholder with an actual `HybridEnvelope<HybridReconciliationApproval>`.
`HybridReconciliationApproval` and its deterministic validators are exported by
`@servinexa/runtime`. Sign the canonical payload with the existing independent
operator root authority, **not** the enrolled owner machine key. Do not copy the
root private key into the customer package. The enrolled owner must also sign each
broker request. Knowing a public conversation ID or session token is insufficient.

The closed approval payload contains:

- `kind: "servinexa.hybrid-effect-reconciliation/1"`;
- exact `scope`, `enrollmentId`, `releaseId`, `runtimeDigest`,
  `actionPolicyDigest`, `conversationId`, and `ownerKeyId`;
- distinct `operatorId` and nonhuman `reconcilerId`, `approvalRef`,
  `approvedAt`, and `expiresAt` (maximum lifetime one hour);
- `invocationId`, `requestDigest` of the complete original confirmed canonical
  request (therefore also pins definition, input, capability/version, resource,
  permission and policy), and the journal's `expectedRevision`;
- `expectedAcknowledgementDigest`: the last accepted broker acknowledgement's
  digest, or `digest(null)` when no acknowledgement was received;
- nonhuman `grants`, using the existing exact capability/version/permission/risk
  and optional resource-field/resource-ID grant contract;
- `evidence: {reference,digest,observedAt}` identifying independently reviewed
  provider/customer-system evidence, not a browser assertion. Evidence cannot
  predate dispatch/permission consumption;
- `result`: the complete **unsigned** canonical invocation result, including
  exact invocation/input/capability digests, terminal `succeeded` or `failed`,
  schema-conforming outputs and, if applicable, an allowed error code.

The operator must verify that the evidence establishes this exact effect's
outcome; a digest does not establish a provider document's authenticity. There is
no automatic provider lookup, boolean “mark successful”, or resend fallback.
If evidence remains ambiguous, leave the effect unresolved.

The runner first obtains fresh central policy admission. It then uses
`TrustedExecutionService.reconcile` with a separate nonhuman reconciler principal.
Expired claimed work can first be fenced through canonical `recover`, inside the
same durable local commit. Live leases, different revisions, mismatched requests,
expired grants/approvals and invalid outputs are refused. Success requires durable
dispatch and consumed-permission evidence. Canonical transition plus local audit
receipt use the existing owner-private lock and fsync/rename persistence.

The runner sends signed `status` preflight and `ack` requests to:

```
POST /control/api/hybrid/web-chat/reconcile
{"request": OWNER_MACHINE_SIGNED_WEBCHAT_ENVELOPE, "approval": ROOT_SIGNED_APPROVAL}
```

This endpoint accepts only these operations and rechecks current enrollment,
immutable publication, business approval, entitlement and scoped grants. It can
settle an expired conversation, but cannot bypass expired/revoked current business
authority. Regular `/runtime/api/hybrid/web-chat` cannot change an acknowledged
unknown/pending effect to a known outcome. Neither reconciliation nor maintenance
is a public gateway operation.

Retry the identical approval after interrupted acknowledgement delivery. The
local receipt and immutable `servinexa_hybrid_effect_resolutions` ledger retain
approval/result/evidence digests and actor/revision metadata; duplicate resolution
is idempotent and reuse of the approval reference with different evidence fails.
Local success committed before a lost broker reply is retried as acknowledgement,
never as HTTP dispatch. Renewal/reapproval of genuinely expired business authority
is a separate operator gate, not inferred by reconciliation.

## Explicit broker maintenance

First perform the explicitly approved additive schema upgrade:

```sh
SERVINEXA_HYBRID_WEB_CHAT_SCHEMA_APPROVED="$DEPLOY_ID" \
  node apps/api/dist/bootstrap/provision-hybrid-web-chat.js
```

Use the existing protected production environment and database identity. Migration
`hybrid-web-chat/0003_evidence_retention.sql` adds the immutable resolution ledger,
last-write time, row hold and evidence digest/index. Historical SQL and metadata
digests are unchanged. Existing rows default to held; new broker sessions explicitly
start unheld. Existing-row hold review/release is a separate approved data
operation, never an upgrade side effect. Startup only verifies schema: it does not
run DDL or cleanup.

Provide the existing owner-private `SERVINEXA_RUNTIME_RETENTION_CATALOG_FILE`
format documented in [Runtime journal retention](runtime-journal-retention.md):
market ID, retention seconds, market and assignment holds, tenant/application/
environment assignments, independent current approval, batch and row budgets.
The retention period is jurisdiction-configurable, not universally DRC or USD.

```sh
SERVINEXA_HYBRID_EVIDENCE_MAINTENANCE_APPROVED="$DEPLOY_ID" \
  node apps/api/dist/bootstrap/maintain-hybrid-evidence.js
```

One invocation performs one bounded batch for one assignment. Save the returned
`next: {assignment,expiresAt,id}` cursor in owner-private operator state; pass that
JSON as the next invocation's sole argument. Restart without a cursor is safe:
compacted rows are excluded and replay fences are permanent. Finish a sweep before
restarting at assignment zero; skipped busy/held rows are revisited on a later
sweep. No startup worker or timer is installed.

Only old, expired, fully terminal known outcomes qualify. Cleanup checks the
application environment, market/assignment/row holds, last-write age, authenticated
encrypted terminal acknowledgement, and outstanding permission lease. Advisory
locks coordinate with broker execution; row locks and cursor limits bound work.
Unresolved, live, expired-but-not-terminal and legacy-held evidence is preserved.

The session row is **compacted**, never deleted: it retains its primary key,
scope columns, sequence/request/authority/secret digests, immutable billing receipt,
acknowledgement/result/journal/evidence digests and market approval reference.
Phone data, original inputs/outputs and cached full replies are removed.
Compacted sessions refuse replay/reopening. Billing, publications, phone-provider
audit and the immutable resolution ledger are not deleted.

## Explicit local maintenance

```sh
node runner.ts hybrid-maintain \
  trust.json installation.json policy.json machine.pem operation.json local.json
```

Use `{"operation":"maintain","input":{"approval":ROOT_SIGNED_ENVELOPE}}`.
The closed `HybridRetentionApproval` payload shares the exact scope/publication/
policy/owner/operator/approval/time fields above, with
`kind: "servinexa.hybrid-local-retention/1"`, `marketId`, `retentionSeconds`, and
`legalHold`. A true hold is durably recorded and cannot be cleared by a routine
cleanup request. Hold release needs a separately reviewed owner-private recovery
procedure. This operation does not contact the broker or business endpoint.

One installation/session is the bounded local batch (the existing journal limits
remain enforced). Only completed, sufficiently old, expired, fully acknowledged
known invocations without active invocation/confirmation leases qualify.
Unresolved effects and holds preserve the entire journal. Compaction retains
conversation revisions, invocation/idempotency/request/result digests, consumed
permission and acknowledgement fences, and reconciliation audit receipts. It
removes conversation state, turns, confirmations, inputs, outputs and the cached
view. Repeated maintenance is safe; normal execution of a compacted journal is
refused rather than reconstructed or resent.

For a customer-hosted gateway, invoke this same command separately for each
owner-private `sessions/<HMAC64>.json` installation under its external private
directory. It does not remove `gateway-index.json` entries or grant new peer
capacity. The broker's admission lifetime is capped by the signed gateway
`sessionSeconds`, its existing 600-second maximum and pin expiry; without a
gateway policy the previous lifetime is unchanged. Abandoned/nonterminal sessions
remain ineligible for terminal-evidence compaction.

## Offline gateway directory reclamation

The separate `gateway-maintain` command reclaims counted installation files
without deleting their replay/effect evidence. Stop the gateway first; this
command acquires the **same** exclusive `directory/gateway.lock` and refuses a
running gateway. There is no public HTTP route or scheduled worker.

```sh
SERVINEXA_GATEWAY_APPROVED="approved-deployment" \
SERVINEXA_GATEWAY_MAINTENANCE_APPROVED="approved-deployment" \
node runner.ts gateway-maintain /private/gateway.json /private/reclamation.json
```

`runHybridGatewayMaintenance(args: string[], packageRoot)` takes exactly these two
paths. It reuses the gateway's existing owner-private configuration:

```json
{
  "schemaVersion": 1,
  "deployment": "approved-deployment",
  "origin": "https://approved-public-origin.example",
  "host": "127.0.0.1",
  "port": 4443,
  "directory": "/private/gateway",
  "trustFile": "/private/trust.json",
  "templateFile": "/private/pristine-installation.json",
  "policyFile": "/private/policy.json",
  "machineKeyFile": "/private/machine.pem",
  "localConfigurationFile": "/private/local.json",
  "tlsKeyFile": "/private/tls-key.pem",
  "tlsCertificateFile": "/private/tls-certificate.pem",
  "sessionKeyFile": "/private/stable-session-key",
  "locale": "en"
}
```

`brokerCertificateFile` is the sole optional configuration field. Directories
must be canonical external owner-private directories; private files reject
symlinks and group/world permissions. `inspectHybridWebChatGateway` revalidates
the pristine publication, machine key and current signed gateway policy. Index
deployment, gateway-policy digest, stable session-key digest and monotonic clock
must still match.

The separate protected approval bundle has **only** these fields:

```json
{
  "schemaVersion": 1,
  "deployment": "approved-deployment",
  "gatewayPolicyDigest": "<digest-of-policy.gateway>",
  "entries": [
    {
      "peerId": "<exact-64-lowercase-hex-HMAC-peer-id>",
      "approval": {
        "keyId": "<root-key-id>",
        "signature": "<root-signature>",
        "payload": {
          "kind": "servinexa.hybrid-local-retention/1",
          "scope": {
            "tenantId": "...",
            "applicationId": "...",
            "runtimeId": "...",
            "environment": "production"
          },
          "enrollmentId": "...",
          "releaseId": "...",
          "runtimeDigest": "<sha256>",
          "actionPolicyDigest": "<digest-of-entire-policy>",
          "conversationId": "...",
          "ownerKeyId": "<enrolled-machine-key-id>",
          "operatorId": "independent.operator",
          "approvalRef": "unique.retention.approval",
          "approvedAt": 1794492000,
          "expiresAt": 1794492300,
          "marketId": "approved-market",
          "retentionSeconds": 2592000,
          "legalHold": false
        }
      }
    }
  ]
}
```

Supply 1–25 unique exact peer IDs, each with its own conversation-scoped root
approval. There is no caller-supplied state path, directory scan, wildcard, or
recursive deletion. Every candidate must be absent from the peer index, or have
an expired peer with no pending request/invocation. Current peers, unknown effects,
holds, outstanding leases, interrupted SDK writes/locks and pending gateway work
are preserved. The helper calls the existing canonical local `hybrid-maintain`
operation; it never substitutes an operator boolean for terminal journal proof.

The signed gateway policy requires `maxTombstones` (1–1,000,000 and at least
`maxStoredSessions`). A durable `gateway-retention.json` counter reserves one
permanent tombstone slot before writing evidence. No reservation is double-counted
on retry. At capacity, reclamation refuses rather than deleting old proof or
resetting the counter.

For each eligible installation the order is:

1. Canonically compact the local terminal journal.
2. Durably reserve capacity and record the pending exact peer/approval digest.
3. Write and fsync `sessions/<peerId>.tombstone.json`, then fsync the directory.
4. Unlink only `sessions/<peerId>.json`, then fsync the directory.
5. Durably remove that expired peer mapping from `gateway-index.json`.
6. Durably clear the pending reservation, retaining its count.

Archival also holds the SDK's per-state lock and rereads the source after
acquiring it. Concurrent owner operations cannot insert a hold or change state
between the proof snapshot and unlink.

The tombstone is outside the live-slot `^[a-f0-9]{64}\.json$` filename pattern.
It preserves source/peer digests, deployment and policy/session-key identity,
publication/conversation identity, sequence/expiry, a secret digest rather than
the session secret, complete compacted journal proof, consumed and acknowledgement
fences, reconciliation receipts, and the complete signed root retention approval.
Neither it, the counter, broker replay fences nor immutable billing/audit records
may be removed to regain capacity. Recreated installation IDs, changed source
evidence or conflicting tombstones fail closed.

Matching interrupted `.reclaim.next` copies are resumed, never overwritten with
different content. Retry the same bundle after interruption; an outstanding
reservation must be resumed with that exact peer/approval. Approval and gateway
authority must remain current. A process killed while holding `gateway.lock`
leaves a conservative stale lock: independently prove the gateway/maintenance
process has stopped before explicitly recovering that lock (and any stale
per-state `.json.lock` left by the same interrupted process). Never clear a live
lock, reset the retention counter, or silently replace a conflicting staged file.

The result reports `scanned`, `compacted`, `reclaimed`, and `preserved`. Ordinary
per-state maintenance still does not remove index entries; only this separately
approved offline helper performs the ordered reclamation. This frees live slots
for legitimate future peers while preserving permanent proof. Exhaustion of the
separate tombstone budget requires a separately approved capacity/policy migration,
not automatic proof deletion.

`node --test tests/hybrid/gateway-maintenance.test.ts` exercises the extracted
local maintenance operation with genuine root approvals, terminal/absent-peer
reclamation, unknown/hold/lease/current/pending preservation, each durable crash
boundary, interrupted-copy recovery, identity collisions, locks, signature
refusals and signed tombstone capacity.

## Qualification and external gates

The owned PostgreSQL/HTTPS/Twilio fixture in
`node tests/postgres/run.ts --hybrid-business` exercises actual extracted-package
unknown/restart behavior, no resend, scoped approval/grant/expiry/revision/output
refusals, duplicate/conflicting resolution, immutable audit, held/unresolved/active
lease preservation, bounded broker cursors and durable local/broker replay fences.
Build and type checks cover the additive schema/CLI composition.

Production rollout still needs current deployment/schema/maintenance approvals,
backup/restore qualification, jurisdictional retention and hold decisions,
independently verified external-effect evidence, and current provider/customer
business authority. These source features do not approve live operations.
