# ADR 0004: One deterministic runtime

**Status: Proposed. Date: 2026-11-07.**

## Context and evidence

`SessionService.prepare/navigate/process` already provide deterministic USSD
navigation, pinned menus, retry claims and transactional completion enqueue.
External action I/O is outside transactions, but a generalized async action
result journal/time-event model is absent.

## Proposed decision

Introduce one neutral transition runtime with explicit graph/state/input,
persisted action outcomes and scheduled time events. Pure transition evaluation
produces semantic outputs and invocation commands; orchestration authorizes,
executes bounded I/O and persists results. Include revision/fenced ownership,
stable invocation keys and explicit unknown outcomes.

The engine interprets generic typed primitives, configurable capabilities and
bounded transformations/subflows/waits/compensations. It contains no business-
vertical branching. Compensation is an authorized operation, not distributed
transaction rollback. Two unrelated definitions run with no core code changes.

Replace the pre-production executor with one generic engine. No legacy executor,
artifact-based old/new routing or per-channel engine is required.
AI is not part of deterministic transition authority.

## Milestone 2 scoped implementation (2026-11-08)

The user authorized the minimal four-node pure engine, now implemented in
`ussd_app/domain/runtime.py`. It snapshots validated canonical definitions,
consumes typed selection/scalar events, returns channel-neutral interactions and
structured errors, and copies serializable checkpoint state. Definition digests,
128 automatic edges/call, 1,024 committed transitions/state and bounded state
JSON provide internal mismatch/resource checks, not authentication or durable
execution guarantees. Two unrelated JSON demos execute on the same engine.

This narrow implementation does not accept the entire ADR or implement journals,
fencing, time events, effects, asynchronous recovery, persistence or channel/API
wiring. Those decisions and operational proofs remain Proposed. No deployment is
authorized, and the current USSD executor has not been replaced.

## Milestone 3 scoped implementation

The same pure engine now emits typed capability requests and pauses in explicit
pending state. Caller-supplied local HMAC receipts validate provenance/correlation
and payloads before atomic variable/result transitions. Definitive failures route
explicitly; pending/unknown never infer failure from missing responses. Stable
execution/definition/node/ordinal/capability/input identities, confirmation gates
and bounded non-durable receipt replay are implemented with a configuration-only
mock executor and two workflows. One attempt, zero automatic retries.

This does not implement real authorization, human confirmation evidence, durable
intent/result journals, asynchronous workers/recovery, fencing, scheduled events
or exactly-once external effects. No live I/O, channel wiring, deployment or
replacement of the inherited USSD runtime is authorized. The broader ADR remains
Proposed.

## Milestone 4 scoped implementation

Separately authorized local application orchestration persists canonical tenant/
actor-owned conversations, pinned definitions/capabilities, invocation intent,
confirmation evidence, accepted turns and validated result/receipt digests.
Existing PostgreSQL advisory/row locks and SQLite immediate transactions serialize
state, dispatch claims and results. The committed ready journal row is the outbox.
One attempt; expired claims/lost responses become unknown, never automatic retries.
Trusted development identities/grants enforce ownership, risk/permission/resource
scope, bound confirmation and executor/reconciler provenance independently of
mock signatures. Additive migration 0004 and disposable database tests cover both
supported databases. The pure Runtime is unchanged.

This implements the local durable invocation foundation, not production IAM,
actual HTTP effects, provider reconciliation, scheduler/worker infrastructure,
channel/API wiring or external exactly-once execution. Broader ADR acceptance and
production deployment remain outside scope. See [the original milestone semantics](https://github.com/honestytech/servinexa/blob/c390709/README.md#milestone-4-durable-invocation-and-trusted-local-execution).

## Milestone 5 scoped implementation

The unchanged deterministic Runtime is now wrapped by a trusted non-production
HTTP adapter. Existing REST encoding/authentication is reused; tenant/grant/
confirmation/lease checks and additive migration 0005's committed dispatch fence
prevent concurrent or repeated local dispatch. Verified fixed-IP HTTPS transport
is bounded and outside database transactions. Validated results commit atomically;
lost/ambiguous write responses or post-send commit failures require reconciliation,
never automatic retries. Owned HTTP/HTTPS and PostgreSQL fixtures provide local
evidence only. No production HTTP, worker infrastructure, channel wiring or
deployment is authorized; the broader ADR remains Proposed.

## Alternatives

LLM-driven execution bypasses determinism/governance. Per-channel runtimes drift.
An external durable workflow platform can solve scheduling but adds dependency/
operations and migration; revisit only for demonstrated long-running complexity.

## Consequences and acceptance

More explicit journals/state but recoverable async work and functional safety.
Exactly-once remote effects still depend on receiving-system deduplication.
Accept with crash/replay fixtures, bounded-turn rules, deliberate effect ordering and
[migration strategy](../migration-strategy.md).

## GCP cost-optimized amendment (2026-11-08; Proposed)

Cloud Tasks transports bounded asynchronous work; SQL owns business state,
invocation/delivery identities, deadlines, leases and unknown outcomes. Commit
outbox/state together, dispatch after commit and sweep missing dispatches with
Cloud Scheduler. Request-billed Cloud Run cannot depend on a lifespan worker's
continued CPU. Private handlers ACK only after durable handling; exhausted or
deleted tasks cannot erase reconciliation/dead-letter state.

Queue duplicates/retries/scheduling limits never imply exactly-once remote
effects. No Temporal or second runtime is required. Preserve cumulative carrier/
workflow time and retry budgets and deterministic execution without LLM calls.
