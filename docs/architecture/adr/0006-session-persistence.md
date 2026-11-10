# ADR 0006: Relational durable conversation persistence

**Status: Proposed. Date: 2026-11-07.**

## Context and evidence

`store.py` persists sessions, replays, claims and outbox. PostgreSQL advisory locks
and SQLite serialized transactions provide existing correctness. Sessions require
phone/sequence and inherit app scope through menu versions. Redis caches menu
artifacts, not authoritative session state.

## Proposed decision

Keep PostgreSQL authoritative and SQLite local. Add explicitly scoped conversation
state, inbox identities, action outcomes, deadlines, semantic outputs and delivery
records through explicitly approved Alembic/schema changes. Breaking development
schema replacement or reset may be preferable; no production old-reader obligation.
Use relational keys/
indexes plus bounded JSON; optimistic revisions and fenced leases coordinate work.

Persist generic typed state, subflow frames, correlation/deadlines and operation
outcomes. No required appointment/slot or other vertical tables. Tenant-defined
payload schemas do not force a core database migration per business workflow.
Retention/holds and restore replay safety apply independently of business type.

Replace mandatory phone/sequence state; existing IDs/replays need not be carried
forward. Keep functional replay/fencing correctness. Redis remains
optional cache. Store minimal necessary PII/results under approved retention.

## Alternatives

In-memory/Redis-only sessions lose correctness on recovery. Database-per-tenant
adds operations without a current requirement. Full event sourcing may improve
historical replay but requires more storage/evolution discipline than the MVP;
snapshot state plus selected durable journals is sufficient initially.

## Consequences and acceptance

Database queue/index/retention work is needed. Async recovery and replay gain
portable correctness. Accept with upgrade/restore, tenant/environment scope,
concurrency/crash fixtures and bounded retention rules; no production migration
is authorized by this ADR.

## GCP cost-optimized amendment (2026-11-08; Proposed)

Use local PostgreSQL/SQLite appropriately; shared Cloud SQL only for noncritical
tests, dedicated SQL for a real pilot and HA when approved commercial targets
need it. Shared-core/single-zone exclusions and provider credits are not an
application SLO. Backups/PITR, actual retained bytes, connection recovery and
region-disaster targets require measured qualification and cost approval.

Bound SQLAlchemy pools across processes/services/revisions; managed connection
authentication is not pooling. Replace startup DDL with a controlled migration
role after schema/deployment approval. SQL journal/outbox remains authoritative
even when Cloud Tasks dispatch fails, duplicates or expires. No Redis/Valkey
cache or PgBouncer service without a measured need.
