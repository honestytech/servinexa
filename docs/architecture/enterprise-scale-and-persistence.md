# Enterprise scale and persistence

**Status:** architecture decisions and source hardening, with capacity qualification
in progress. This is not a claim that the accepted single-host deployment can
already sustain unspecified "huge traffic", or authorization to provision cloud
resources, move customer data or run load against production.

The [current architecture](../../ARCHITECTURE.md) and
[deployment guide](../deployment.md) describe what is installed. Proposed GCP
services below are target options, not already deployed infrastructure.

## Persistence decisions

| Data / responsibility                                                                | Storage decision                                                                                                                                      | Reason and boundary                                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workspaces, membership, configuration, drafts, versions and approvals                | PostgreSQL, with tenant/application keys, constraints and immutable publication records.                                                              | Relational ownership and transactions matter more than adding a second database. JSON documents are stored inside PostgreSQL, not loose filesystem JSON files.                                                        |
| Active conversations, turns, invocations, deduplication and recovery                 | PostgreSQL journal and scoped durable session records.                                                                                                | State must survive process/replica changes; ambiguous effects cannot be replayed as new operations. Browser state, process memory and caches are not the authority.                                                   |
| Plans, accepted commercial references, entitlements, usage, invoices and adjustments | PostgreSQL immutable records plus transactional counters/claims.                                                                                      | Exact decimal strings/BigInt and constrained numeric counters; deterministic keys and atomic admission prevent duplicate charges and overspending. Draft invoices remain distinct from legal invoices and settlement. |
| Portal authentication/session state                                                  | PostgreSQL server-side scoped records.                                                                                                                | Revocation and membership changes must apply across replicas; frontend role/tenant fields are not authoritative.                                                                                                      |
| Verification metadata and document bytes                                             | PostgreSQL metadata; current optional implementation encrypts bounded document payloads in PostgreSQL.                                                | Appropriate for the current bounded delivery, not a bulk-document-storage strategy. Current uploads are limited to 5 MiB. Private documents stay outside public logs, releases, AI and billing notes.                 |
| Large private files, exports and future release bundles                              | Target: private object storage such as GCS, with authorization, integrity/provenance and lifecycle controls; PostgreSQL retains ownership/references. | Introduce a qualified adapter/migration when file volume requires it. No bucket or document migration is implied by this decision. Do not put large blobs in a new distributed cache.                                 |
| Delivery/reconciliation jobs                                                         | Current durable SQL journal/outbox; independently bounded workers.                                                                                    | Retries and recovery remain durable. A future managed queue requires transactional-outbox bridging, deduplication and acknowledged delivery; the queue alone is not financial/business truth.                         |
| Cache / distributed rate coordination                                                | Optional, measured need only; Redis or equivalent would be non-authoritative.                                                                         | Never move financial ledgers, sole conversation state or only-once claims into an evictable cache. Cache loss must not lose business work or grant extra allowance.                                                   |
| Heavy analytics and historical reporting                                             | Start with scoped indexed PostgreSQL reads; move qualified workloads to read replicas/warehouse when measured.                                        | Reports must not compete indefinitely with the Runtime writer. Reporting replication lag is unsuitable for entitlement or spend-cap decisions.                                                                        |

Keep the canonical JSON representation required for lossless numbers and Runtime
compatibility. A cosmetic conversion of every document to JSONB would not prove
scalability and may change representation semantics; indexed ownership columns
and targeted expression indexes already serve specific access patterns.

## Runtime and control-plane responsibilities

Keep the modular monolith and clear Studio, Connect and Runtime boundaries.
Scale independent stateless API instances over shared durable state before
introducing microservices or sharding. Decompose a deployment only for measured
isolation, reliability or capacity needs, not to make the architecture look large.

Runtime keeps deterministic transitions separate from authentication,
authorization, database persistence and external effects. Payment/provider
control calls do not belong in synchronous financial admission. Provider-facing
I/O has its own deadlines and retry/reconciliation contracts.

Studio remains on Servinexa GCP. Optional customer-premises placement concerns
Runtime only and still needs enrollment, signed releases, bounded offline
authorization, local secret/journal ownership and qualified delivery. A commercial
placement field does not install a remote Runtime or transfer customer secrets.

## Source hardening for concurrent traffic

| Area                       | Source behavior / qualification                                                                                                                                                                                                        |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Production guards          | Read/execute guards use shared workspace/member locks, allowing independent conversations to progress concurrently. Approval/revocation mutations retain exclusive locking so a committed change fences subsequent work.               |
| Financial connection reuse | Publication admission and first-session metering reuse their existing transaction clients; operator finance revalidation can use its current client. No extra checkout is required inside those critical scopes.                       |
| Atomic managed admission   | First durable Production session save commits usage, counter and session together. Failed saves roll back all three; durable replay/continuation does not create another platform charge.                                              |
| Rejected-start persistence | Initial channel receipt claims commit with admission, before Runtime creation. Invalid or allowance-denied starts roll back claims instead of accumulating unused Runtime conversations or orphaned receipts.                          |
| Financial hot reads        | Period counters and period/invoice indexes avoid summing all-time history for each admission. Financial reads do not acquire the exclusive finance-write lock.                                                                         |
| Invocation recovery        | An additive `(conversation_id,status,lease_until)` index supports scoped expired-claim recovery instead of unrelated invocation-history scans.                                                                                         |
| Channel replay budget      | An additive session index supports receipt counts bounded to the current session, rather than a full receipt-table scan on each turn.                                                                                                  |
| Pool backpressure          | Per process, default maximum 8 database connections and 32 queued checkouts. Excess admission returns retryable `503 DATABASE_BUSY` with `Retry-After`, rather than retaining an unlimited queue. Existing durable work is not erased. |
| Database timeouts          | Served pools default to 3-second connection acquisition/lock timeouts and a 10-second statement timeout; tighter operation-specific lock budgets remain in force. These are safety bounds, not promised request latency.               |
| Resource evidence          | HTTP logs expose connection/waiter counts without credentials or message bodies; owned tests cover queue bounds/recovery, shared guards and revocation fencing.                                                                        |

Pool budgets are configurable through `SERVINEXA_DATABASE_POOL_MAX` (2-64) and
`SERVINEXA_DATABASE_POOL_WAITING` (1-256). Increasing either is not a capacity fix
by itself. The main and restricted-provider compositions use the same bounded
adapter; schema-provisioning commands remain separately bounded and authorized.

For the database connection budget, require:

```text
API replicas * pool connections
+ worker replicas * worker connections
+ maintenance / monitoring / recovery reserve
<= reviewed database connection limit
```

Budget nested connection scopes as well: some channel execution paths hold a
session client and a separate authorization client. Test small-pool behavior and
the number of simultaneously progressing conversations, not just HTTP socket count.

**Do not enable transaction-pooling mode blindly.** Channel persistence currently
uses session-level PostgreSQL advisory locks spanning multiple transactions.
Direct/session-pinned connections preserve that contract; a transaction-pooling
proxy needs a separately qualified locking redesign. More replicas do not remove
per-conversation ordering or strict per-workspace financial serialization.

## Schema and rollout safety

The new Runtime indexes live in
`apps/api/migrations/runtime/0001_hot_path_indexes.sql`; original migrations
are not rewritten. Their explicit provisioning entrypoint is
`apps/api/src/bootstrap/provision-runtime-indexes.ts`, guarded by the retained
database/deployment identity and `SERVINEXA_RUNTIME_INDEX_SCHEMA_APPROVED`.
Startup/readiness verifies the recorded immutable digest; it never creates
indexes or silently migrates.

This provisioning path uses ordinary transactional index creation and a bounded
lock-acquisition timeout. It requires an approved maintenance window. Large
existing tables need a separately reviewed online-index procedure; do not
describe this command as zero-downtime concurrent index creation.
Retained older images keep their own schema requirements during rollback.

Managed metering and workspace commercial onboarding are independently opt-in,
with separately verified schemas. No new source or benchmark changes the
accepted production installation or grants deployment approval.

## Capacity and durability acceptance

Characterize an owned disposable PostgreSQL cluster with actual loopback HTTP
against multiple API instances, synthetic tenants and approved capability-free
flows. Exercise unique starts, duplicate delivery, continuation, allowance
contention and reconstruction/restart against the same database. Verify exact
durable state and billing counts as well as response codes.

Report setup separately from timed traffic; include request mix, concurrency,
duration, throughput, p50/p95/p99 latency, expected policy rejections, unexpected
errors and pool pressure. A short local run is functional/capacity characterization,
not proof of a carrier deadline, production SLA, sustained national traffic or
the capacity of a particular GCP tier.

Run `pnpm test:scale` for the bounded two-instance HTTP proof. It provisions its
own project-local disposable PostgreSQL cluster and refuses external database
URLs or arbitrary traffic targets. Controls allow 2-4 workers, 2-8 synthetic
workspaces and at most 300 unique main-workspace conversations. This deliberately
bounded harness is a correctness/characterization tool, not a saturation test.

A local PostgreSQL 16.15 / Node 26.13 run used two independently pooled Fastify
instances in one process, three workspaces and four workers. Across 121 timed
requests it observed 108 successes, 13 expected policy/authentication/overload
rejections and zero unexpected errors. There were exactly 27 durable sessions
and usage receipts, with zero unadmitted Runtime conversations before and after
API/pool reconstruction. The observed 254 requests/second and 24.5 ms p95 cover
less than one second of synthetic loopback traffic, not production capacity.
One pool's overload is deliberately injected; the other replica still serves.
The harness now also requires zero orphaned channel receipts.

Before a contractual high-traffic rollout, qualify:

- Representative target traffic, bursts and a hot single workspace, not only
  evenly distributed happy-path tenants.
- Production-equivalent database size, indexes, disk/WAL capacity, CPU/memory,
  connection budgets and actual deployed replica topology.
- Soak behavior, backlog growth/draining, provider timeouts, downstream limits,
  retries, unknown outcomes and independently bounded workers.
- Database/process restart, interrupted commit, failover, backup/PITR restoration
  and agreed recovery objectives, with evidence of no lost acknowledged work or
  duplicate business effects/charges.
- Edge/IP/account/global throttling, per-tenant concurrency/fairness and overload
  recovery. Database backpressure does not replace all abuse controls.
- Retention, archival/export and lawful deletion without unbounded hot tables or
  destruction of pending-operation, audit and financial evidence.

## Remaining scale gates

The installed composition is a single-host managed deployment, not HA. A
production-scale GCP option is managed PostgreSQL/Cloud SQL with appropriately
qualified HA, backups/PITR, storage/connection sizing and private connectivity,
plus stateless service replicas and appropriate worker hosting. No such migration
or failover capacity is certified here.

Anonymous website chat currently retains conservative global/binding limits and
a serialized global admission count. It must not be marketed as unrestricted
large-scale anonymous traffic. Workspace member/publication reads and hot
financial-account contention also require representative measurement and
targeted optimization before promising very large customers.

The current VM worker model can use its managed process lifetime. A future
scale-to-zero service cannot depend on in-process polling timers alone for
durable delivery. Dedicated workers/managed tasks and their wake-up/retry contract
must be qualified before adopting that topology.

Do not introduce a second database, Redis, Kafka, Kubernetes or sharding merely
because growth is expected. Measure the bottleneck, preserve consistency and
recovery contracts, then add the smallest justified storage/deployment change.
