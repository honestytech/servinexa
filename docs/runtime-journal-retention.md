# Market-configured Runtime journal retention

Source implementation, not deployment approval or a legal retention determination.
There is **no default retention duration** and no customer-facing purge API.

## Protected configuration

`loadRuntimeRetentionCatalog(environment, epochSeconds)` reads the optional
`SERVINEXA_RUNTIME_RETENTION_CATALOG_FILE`. Missing configuration or the exact
document `{"enabled":false}` disables the feature. An enabled catalog must be an
absolute-path, non-symlink regular file owned by root/the process user, with no
group/other permissions, at most 64 KiB. Mount it read-only; never accept it from
customer input. Invalid, missing-approval, expired and ambiguous enabled
configuration fails startup rather than selecting a default market.

The enabled JSON document has these **required** fields:

- `enabled: true`
- `batchSize`: integer 1–100, maximum conversations examined per pass
- `rowBudget`: integer 4–10,000, maximum journal rows deleted per pass
- `tombstoneCapacity`: integer 2–10,000,000, maximum durable replay-fence entries
- `markets`: 1–64 entries, each containing:
  - `marketId`: explicit stable market identifier
  - `retentionSeconds`: positive integer age selected by the responsible operator
  - `legalHold`: boolean; true prevents all deletion for this market
  - `approval`: `{reference, approvedBy, approvedAt, expiresAt}`; timestamps are
    integer epoch seconds, approval must already be effective and unexpired
  - `assignments`: exact `{tenantId, applicationId, environment, legalHold}` tuples,
    where environment is `sandbox` or `production`

There are at most 256 assignments in total; duplicate JSON keys, duplicate scope
assignments, unknown fields, wildcards, fractional ages and omitted hold/approval
values are rejected.
Approval fields are operator-supplied authorization evidence, **not** platform
certification of legal adequacy. Market IDs do not infer country, legal policy,
commercial eligibility or jurisdiction. Approvals are rechecked every pass and
immediately before deletion; a running worker stops deleting on expiry.

## Composition and explicit provisioning

Production configuration loads optional `runtimeRetention?: RuntimeRetentionCatalog`
with `loadRuntimeRetentionCatalog(env, clock())`. It does not add duration defaults
or infer approval from commercial profile names.

After an approved backup/restore check, explicitly invoke
`provisionRuntimeRetentionSchema(pool)` from
`apps/api/src/bootstrap/runtime-retention-schema.ts`. It accepts only the existing
dedicated `servinexa_demo` database **and** role, uses a transaction/advisory lock,
and records the additive migration digest in immutable metadata. It never rewrites
baseline migrations. Runtime schema provisioning is **not** startup behavior.
The deployment/key-digest guarded CLI is
`node apps/api/dist/bootstrap/provision-runtime-retention.js`, using the existing
deployment environment and an explicit
`SERVINEXA_RUNTIME_RETENTION_SCHEMA_APPROVED` exactly matching the deployment ID.
Schema approval enables no data-deletion policy by itself.

The production `onReady` hook creates the maintainer before starting the existing
maintenance timer:

```ts
retention = await createRuntimeRetention(pool, config.runtimeRetention, clock);
```

The factory in `bootstrap/runtime-retention.ts` verifies explicit schema
provisioning, replay guard triggers and valid indexes. Disabled configuration
does not require or provision the optional schema. The existing non-overlapping
maintenance promise calls `purge()` and the existing shutdown drain awaits it.
No separate operational worker is needed. Startup verification itself deletes nothing.
Failures and the returned `capacityReached` flag produce operational error events,
not successful-retention claims. Result fields distinguish `examined`, `purged`,
`deletedRows`, and newly retained `replayFences`.

The catalog is a frozen startup snapshot. Hold/assignment changes require an
operator-controlled config replacement and worker restart. Do not promise
instant customer-driven legal holds through a UI that does not exist.

## Actual deletion and conservative refusals

One pass considers one eligible assignment, rotating through configured scopes.
An indexed tenant/age keyset scan examines at most `batchSize` conversations.
Only exact persisted Studio simulation IDs and `preview.` namespaced simulations
establish app scope; tenant and immutable app environment must also match.
Scan cursors advance over preserved rows, wrap when exhausted, and may safely
restart from the oldest row after process restart.

Deletion requires a valid parsed completed Runtime state, no pending request,
old timestamps, and **every** invocation to have a known terminal outcome.
Dispatched outcomes require a valid terminal result with its matching unsigned
result digest. Explicitly declined undispatched invocations are also safe.
Pending/prepared/ready/claimed/unknown, malformed, contradictory, young or leased
evidence prevents deletion of the entire conversation. Unexpired confirmations
prevent deletion too. Child queries and deletes respect the total row budget;
oversized individual histories are preserved for explicit investigation.

The pass deletes Runtime confirmations, turns, invocations and the conversation
atomically, in FK-safe order. It retains Studio simulations/drafts, immutable
publications, audit, billing and usage evidence. It does **not** claim that
all personal data or all application storage has been removed.

Apps with **any** channel binding/session (even inactive/expired) are preserved.
Direct unscoped Runtime histories, hashed Sandbox HTTP workflow IDs, website,
USSD, WhatsApp/provider sessions and channel receipts are unsupported for
destructive retention: their authoritative app attribution/replay/reconciliation
dependencies are not proved by the Studio journal mapping. This refusal preserves
active bindings and unexpired sessions without weakening channel replay safety.

## Replay safety and capacity

Deleting journal rows alone would allow the original conversation to be recreated.
Before deletion, the same transaction stores immutable compact replay fences for
conversation ID, execution ID, invocation IDs and global idempotency keys.
Database insert/update guards reject reuse, including a different conversation
reusing an execution ID or a new invocation reusing an old idempotency key.
Identity advisory locks serialize fence checks with concurrent writes.
Runtime writes require `read committed` isolation, matching the existing journal.

Fences have **no TTL and are never evicted**. Old clients have no enforced retry
deadline, so age-based fence deletion would reopen a write-replay vulnerability.
A durable counter enforces the configured finite capacity; reaching it stops
destructive retention, leaving remaining histories intact. Lowering the configured
cap below existing usage also stops deletion. Operators must alert on this
condition; increasing capacity is an explicit storage-policy decision, not an
automatic infinite-growth policy. Never delete/reset fences or the capacity
counter to resume cleanup. Bounds apply to entry count; storage and index byte
capacity still need operational measurement.

## Owned local integration proof

Use the repository's documented Node/pnpm and PostgreSQL toolchain:

```sh
pnpm build
node tests/postgres/runtime-retention-run.ts
```

The dedicated runner refuses external database URLs, owns a loopback cluster and
synthetic databases under `test-results/runtime-retention-owned/`, and removes only
its own UUID directory/cluster. It never touches developer previews or existing
data. Tests exercise real journal transitions, actual PostgreSQL deletion,
cross-scope preservation, legal holds/expiry, restart/budget/capacity refusal,
durable replay rejection, guarded provisioning and authenticated local Studio HTTP
preview integration. No frontend or live installation is enabled by these tests.
The canonical full command `node tests/postgres/run.ts` also includes every
retention test. It provisions a second owned cluster specifically for retention
schema provisioning, leaving private-demo's dedicated database pristine regardless
of suite order. The internal fixture-only
`SERVINEXA_RETENTION_SCHEMA_DATABASE_URL` is assigned by these runners and refused
as external input; it is not an application or Compose setting. No suite is
excluded, and database/schema identity guards are unchanged.
The existing HTTP adapter re-creates a simulation before reading it; a purged
simulation is safely refused by the database fence as HTTP 409 `INTERNAL_ERROR`.
A new explicitly requested simulation gets a fresh ID and works. A friendly
history-expired UI/API response is not implemented by this storage boundary.
The HTTP proof also creates a real publication, channel binding and Web Chat
session. Retention refuses to delete its journal/session/receipt/publication
evidence both before and after session expiry. Existing channel APIs return
410 `CONVERSATION_EXPIRED` after expiry rather than resurrecting the session;
a rejected new message may still retain its existing durable ingress reservation.
