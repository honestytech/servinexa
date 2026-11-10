# ADR 0008: Dependency-pinned releases and activation pointers

**Status: Proposed. Date: 2026-11-07.**

## Context and evidence

`Transaction.publish` inserts immutable menu versions with expected-base checks.
Active sessions pin `menu_version`; latest publication selects new sessions.
Independent capability versions and logical environment activation do not exist.

## Proposed decision

Retain draft/review/publication separation, not the old menu-version catalog.
Use mutable draft revision plus immutable
releases containing experience artifact/hash, schema/interpreter, capability/
integration revisions and compatible profile/compiler versions. Keep credential
values outside artifacts and recheck live trust/credential policy at invocation.

Pin subflow, locale, operation binding and channel profile revisions. New
business definitions publish without core releases; development/preview and
protected production remain isolated with independent review/activation.
No vertical-specific launch dependency is introduced by a manifest.

Activate/rollback by atomic environment/application pointers. Existing
conversations/jobs stay pinned. Record stable approver/actor identity and preserve
verification gates. Never mutate an existing release or let AI activate it.

## Alternatives

Embedding all future dependencies without versioning risks mutable business
semantics. Updating future activated releases breaks deterministic pinning.
A single global latest
pointer cannot safely represent independent channel/environment rollout.

## Consequences and acceptance

More manifest/pointer state, but review and rollback have precise meaning.
Credential revocation remains separate from immutable configuration. Accept with
stale-base, dependency, approval and future conversation rollback tests. No
historical development-session preservation or dual publication catalog is needed.

## GCP cost-optimized amendment (2026-11-08; Proposed)

Release artifacts may use private regional object storage with pinned hashes;
credentials remain in Secret Manager and live revocation remains authoritative.
Reviewed OpenTofu/CI, immutable container images, controlled Alembic roles and
bounded revision/pool overlap need separate implementation approval.

Preview TTL/image cleanup must protect approved releases, holds and rollback
artifacts. A budget alert cannot delete production. Cloud revision rollback does
not reverse business effects or make an incompatible state/schema safe.
