# Independent scoped Production grants

This additive engine is disabled by default until explicitly configured **and**
its schema is qualified. Scoped activation and managed routing are deployed and
enabled in the [accepted installation](deployment.md#accepted-installation);
setup created no business approvals, standing rules, qualifications, scoped
grants or managed customer routes. The engine does not call providers or change
legacy activation records or authoring/publication behavior. Installed controls
do not replace exact-publication, workspace, market or provider authority.

## Integration

Export `packages/contracts/src/scoped-production-grants.ts` through the contracts
entrypoint, then compose:

- `PostgresScopedProductionGrantRepository(pool)`;
- `ScopedProductionGrantService(repository, authority, clock, qualification)`;
- `registerScopedProductionGrants(authenticatedScope, service, resolveIdentity)`
  inside the existing authenticated/CSRF-protected human HTTP scope.

The HTTP adapter exposes workspace/app-scoped paginated grant reads, explicit
exact-publication `request`, `approve`, `revoke` operations and an independently
Operator-authorized global standing-rule read/update. Global rule GET uses
`market_profile_id` plus the six exact market fields as required query parameters
and returns `{ rule: null | rule }`, including its CAS revision. PUT takes
`market_profile_id`, `market` and `expected_revision`, `state`, `expires_at`,
`max_grant_seconds`, `reason`. The shared global path is
`/control/api/operator/production-standing-rule`.
`globalStandingRule(actor, profileId, market)` and
`setGlobalRule(actor, profileId, market, input)` are the application methods.
Rules are reusable across workspaces, are keyed by independently approved
profile ID plus exact market and are never enabled automatically. Optional
workspace rules at
`/control/api/operator/workspaces/:tenantId/production-standing-rule` can only
narrow or revoke this permission; they never replace or widen global approval.
Their existing `setRule`/`standingRule` methods remain optional.
Exact grant reads use
`GET /control/api/workspaces/:tenantId/apps/:appId/production-grants/bindings/:bindingId/publications/:publicationId`
and return `{ grant: null | grant, admission: "absent" | "allowed" | "denied" }`.
Use `inspectGrant(actor, target)` for effective health and CAS revision without
scanning pages. Recorded `state: "active"` is not healthy when admission is
`"denied"`. `getGrant` remains a recorded-state compatibility read. Paginated
lists are explicitly `state_basis: "recorded"` and do not perform N+1 eligibility
lookups. HTTP `limit` is a validated decimal string in `1..100`, then converted
to a number; coercion is not required and repeated/array values are rejected.
Customer requests require the existing
customer Developer (`admin`) identity. Tenant path values are not authority:
current membership and independent Operator identity must be validated.

`authority` must implement transaction-aware `validateActor`, `validateOperator`,
`validateWorkspace`, `validateGlobalOperator(actor, transaction)`,
`validateMarketProfile(profileId, market, transaction)` and bounded
`context(target, transaction)`. Global Operator validation must revalidate the
current session and independent allowlist, without a fabricated tenant wildcard.
The parent/catalog integration owns validation that the selected profile is
approved and matches the exact market; this engine never invents profiles.
Throw `ProductionGrantEligibilityUnavailable(code)` for a known unresolved or
expired current publication/profile/provider. Admission and inspection translate
that condition into `"denied"` while preserving the recorded grant. They also
recognize the engine's known invalid-publication/context/market/provider codes.
Unexpected errors and schema/database failures always propagate; they never
become `"absent"`.
Optional `authority.commitGrant(grant, transaction)` runs after the CAS grant
write and before its append-only decision, for active, denied and revoked grants.
Use it only for transaction-bound managed binding/projection updates; any failure
rolls the whole operation back. Never make provider/network calls from this hook.
Historical revoke requires an existing exact grant but deliberately does not
resolve its current publication/profile/provider. It preserves the stored proof,
CAS, actor/workspace validation and idempotent audit. Binding projection hooks
must match both binding and publication, so revoking a previous publication
cannot disable the binding's new publication.
Operator revocation is sticky: subsequent customer requests are audited as
denied with `OPERATOR_REVOKED`, retaining `operator_revoked: true` even when the
recorded state becomes denied. Only a successful explicit Operator approval
clears the marker; failed approval cannot reopen customer activation.
The PostgreSQL
transaction is available as `transaction.authority` (a `PoolClient`).
Workspace/suspension/verification rows and exact publication/market/provider
authority must be locked through callback completion. Use a consistent locking
order across workspace verification, admission, binding and provider updates.
Do not use the legacy all-publications/member/document workspace loader.

The exact resolver returns the target, fingerprint, current exact market,
workspace verification identity/expiry, current eligibility flags and an
`market_profile_id` and `eligibility_digest`. That digest must cover authoritative country, sector,
provider revision/assets and market-policy identity/revision. Changes invalidate
even independently Operator-approved grants. Standing rules cannot bypass
workspace verification, suspension, provider or market eligibility. They permit
only capability-free, low-risk Developer requests. Consequential actions require
a genuine explicit Operator approval of that exact publication.
Market eligibility retains the original profile approval, commercial policy
version/approval and exact selected market approval, including each individual
reference and time window rather than only their intersection. Rotating any
of these identities invalidates previous grant proof even when the outer profile
and effective dates are unchanged. Explicit reapproval authorizes the new grant;
it never rebinds or releases an older queued reply. That output retains its
original fence and is cancelled; only fresh admitted work may use the new grant.
Upgrading from proof that omitted these identities requires explicit reapproval,
not rewriting stored grants, policy source fields or immutable schema metadata.
Static inputs/replies carrying older connection-only proof remain fenced, never
backfilled from current authority; fresh work requires current admission. Managed
work instead requires an exact scoped grant (no absent-grant legacy fallback),
its complete eligibility identity and the original binding digest. Reapproval
rotates that binding and cancels older queued work without changing its proof.
Grants bind the selected profile and global rule revision. A global rule's
revision, revocation or expiry invalidates its grants without a workspace scan.
Optional local-rule changes also invalidate their affected standing grants.

`ProductionMarketScope` aliases the existing `CommercialMarketScope` exactly:
`country`, `sector`, `channel`, `provider`, `runtime_placement`, and
`processing_region`. Runtime placement uses `managed_gcp`, `customer_premises`,
or `hybrid`. Sector and processing-region changes therefore select different
standing rules. There is no added subscription, billing or commercial-acceptance
prerequisite; this is a shared market-scope type, not a billing entitlement gate.

Independent workspace suspension is durable and does not rewrite grants,
standing rules or legacy activation records. Use
`workspaceSuspension(actor, tenant)` to read and
`setWorkspaceSuspension(actor, tenant, { expected_revision, state, reason })`
for a genuine Operator to set `state: "suspended" | "active"`. The repository
transaction provides `suspension(tenant)` and
`saveSuspension(record, expectedRevision)`. HTTP reads use
`GET /control/api/workspaces/:tenantId/production-suspension` and Operator writes
use `PUT /control/api/operator/workspaces/:tenantId/production-suspension`.
Reads return `{ suspension: null | record }`; null means no independent
suspension, with CAS revision zero. Every successful write appends immutable
history. Workspace-validation hooks must lock/validate the workspace's existence
but permit suspension administration, including explicit resume.
Optional `authority.commitWorkspaceSuspension(record, transaction)` runs after
the suspension row and audit save, before commit, on both suspension and resume.
It cancels persisted static and managed pending inputs/queued replies, across
stored app slots, using the supplied transaction only. Cancellation does not
depend on either transport currently being enabled: disabling transports,
suspending/resuming and restoring identical configuration cannot revive old
work. Unknown sends remain untouched. Genuinely absent optional transport tables
are skipped; a partial workflow schema or database failure rejects the change.
Provider and managed-binding locks preserve ingress ordering. A failure rolls
back the suspension, audit and invalidation together. Never perform
provider/network calls from this hook.

**Admission must execute inside `service.guard(target, async (result, tx) => …)`.**
It holds the workspace and tenant serialization guard, exact grant and policy
locks through the admitted work. Only `absent` allows legacy fallback, and that
fallback must run inside the same callback using the supplied transaction where
necessary. `denied` never falls back; expired, revoked and superseded rows remain
authoritative tombstones. Do not retain an admission result outside the callback.
The integrating admission wrapper must also compare its caller-loaded
publication fingerprint against the locked grant/context before `allowed` work,
so a stale publication object cannot borrow a different current publication's
authority.
Schema/query errors propagate and must fail closed, never become `absent`.
An independent tenant suspension must also govern legacy fallback.
The guard checks its own suspension row before looking for an exact grant, so a
suspended workspace returns `denied` even when the grant is absent.

Every successful explicit mutation uses per-record CAS; request IDs are unique
within a tenant and conflicting reuse fails. Request/decision writes and grant
updates are atomic, and decision/rule-history tables reject update/delete.
Retrying an identical request returns its recorded decision, not a new activation;
admission must still check the current grant and authority.
Read guards (including recorded grant lists) use shared workspace advisory locks
with local `lock_timeout = '3s'`. Writes and schema provisioning use bounded
`lock_timeout = '8s'`, allowing a five-second admitted send to finish.
All set `statement_timeout = '10s'` before advisory locks. Global policy reads
take a shared advisory lock with the same exact profile/market key and seed as
the writer's exclusive lock, before taking the policy row lock; queued global
revocation cannot be starved by new readers. Lock timeout, deadlock,
serialization failure and statement cancellation roll back and become retryable
409 `SCOPED_PRODUCTION_RETRY_REQUIRED`, never a successful revocation.
Schema/database errors are not eligibility denials.
Production composition injects the server credential-recognition predicate into
the scoped grant service. Every grant request/approval/revocation, global or
workspace standing-rule change and suspension/resume validates its reason after
actor/workspace authorization and before persistence or idempotent decision
lookup. Shared market/grant reason validation rejects recognized credentials
(including surrounding whitespace), Bearer tokens, private-key markers and
malformed Unicode. Ordinary English/French authored reasons remain unchanged;
errors never echo rejected content.
Scoped-enabled legacy `withClient` authority reads acquire the same shared
workspace advisory lock before reading any authority rows and retain it through
the caller's transaction. This also fences direct hybrid broker, offline and
settlement callbacks when the first suspension row does not yet exist. New
readers queue behind a waiting suspension writer; caller transaction lock limits
remain in effect and contention is reported as retryable, never as success.

The production deployer's host-supplied preflight also protects retained-image
rollback independently of the new module inside that image. A feature-off
pre-PR image without the activation verifier is accepted only when no scoped
grant/tombstone exists, no workspace is suspended, and the running API's inspected
configuration enables no scoped, managed Meta or onboarding authority. The host
passes only that inspection's enabled/disabled result, never credentials, into
the target preflight. Unknown or failed inspection fails closed. An enabled
current API blocks a non-enforcing target even with empty tables: it could create
authority after the database check. Explicitly resumed
workspace records alone do not prohibit rollback. Any requested new authority
requires the target's config parser and verifier to support it. An existing
verifier's missing dependency, invalid export or schema/database error is never
treated as an old-image fallback. Returning from an authority-enabled deployment
to a pre-PR/non-enforcing image requires separately approved quiescence/recovery:
disable authority using an enforcing release, drain in-flight authority writes,
and verify the persisted-authority conditions before attempting rollback.
Persisted grants/tombstones and suspended workspaces still prohibit bypass;
quiescence does not authorize deleting them. The deployer does not stop workers,
drain requests or perform this recovery automatically. Never-enabled, empty
deployments retain rollback compatibility. This does not provision schema or authorize a
deployment.
Market qualification transactions use the same read/write limits and retryable
conflict mapping. Provider onboarding uses those limits too, but reports
`PROVIDER_RETRY_REQUIRED` for contention rather than a credential-write success.

## Schema and qualification

`apps/api/migrations/scoped-production/0001_grants.sql` and
`0002_workspace_suspension.sql` and `0003_global_standing_rules.sql` add only new tables and
immutable audit triggers. It requires the existing `customers` table and
`studio_immutable_record()` function. The grant primary key is the bounded exact
tenant/app/binding/publication lookup and tenant/app keyset-pagination index.
Rules use a canonical exact-market digest; request deduplication and immutable
decisions have indexed tenant/request keys.
Suspension uses indexed tenant and tenant/revision keys. Global rules use indexed
profile/market and profile/market/revision keys. The provisioner can add the
second/third migrations to an already-qualified first schema, preserving the
earlier SQL bytes and immutable metadata digests. Qualification requires all
three separate immutable digests.

After explicit live approval (not implied here), the standalone built provisioner
`bootstrap/provision-scoped-production-grants.js` requires
`SERVINEXA_SCOPED_PRODUCTION_SCHEMA_APPROVED` to equal the existing deployment ID.
It verifies deployment/database signing identity, applies the additive SQL under
a schema lock and stores/verifies its byte digest. There is deliberately no
automatic bootstrap migration or enablement. Call
`verifyScopedProductionGrantSchema` before setting `schema_qualified: true`;
`enabled: true` is an additional explicit configuration gate.

Focused source tests: `pnpm exec vitest run apps/api/src/http/scoped-production-grants.test.ts`.

## Integrated customer and Operator workflow

The composition root wires the service into the existing authenticated API,
Studio and Admin. Public authentication configuration and `/platform/me` expose
`scoped_production_configured`; Embedded Signup additionally requires
`meta_onboarding_configured`. Absent flags preserve the existing activation UI.
The customer keeps the single Developer account and explicitly requests
activation of an already-published version; saving, previewing and publishing do
not make that request. Studio displays effective admission separately from the
recorded grant and never treats configured-but-unverified as active.

An independent Operator selects an approved reusable market profile, qualifies
the workspace's exact current business profile and verification revision, and
may enable a reusable global standing rule. These are three different decisions:
the profile is not an approval of every workspace, and workspace qualification
does not create a publication grant. Approved-profile listing exposes only safe
market summaries, not financial defaults or secrets. Qualification changes use
CAS and immutable history. A profile, jurisdiction, verification or provider
revision change invalidates the dependent grant until explicitly reconsidered.
Operator exceptions, exact-publication revocation and workspace suspension remain
separate actions. Suspension and resume cancel old pending inputs and queued
replies; they do not redispatch them after access is restored.

The initial managed Meta executor accepts capability-free English/French menus
only. This is not authorization for payment, PIN, provider actions or arbitrary
consequential integrations. New capabilities require their own approved
implementation and policy qualification, not a new account model.

## Indexed managed routing and recovery

The managed registry replaces per-customer protected-file entries with indexed
phone/account ownership, exact provider bindings and a signalled due-work set.
Webhook route extraction is bounded to 1,000 unique asset keys. The worker claims
at most 20 ready connections per pass; it does not enumerate every customer.
Runtime instances are lazily constructed with a 128-entry cache. The protected
configuration retains the shared app, Graph version, public IPv4 pins and approved
processing region; no customer token belongs in it.
Managed eligibility digests bind that entire protected template. Rotating or
removing Graph pins invalidates existing managed grants even while their stored
bindings retain the old pins. Only an explicit activation decision can replace
the binding with the current template; configuration changes never auto-approve.
Static grants remain bound to their own protected configuration, not the managed
template.

Verified onboarding routes are receive-only until provider, workspace, market
and exact-publication approval all succeed. Shared callback acceptance is not
permission to execute or send. Static customer mappings retain their existing
approval behavior and cannot be silently replaced by managed onboarding.

Managed turns carry their original full configuration digest through the actual
authorization callback, which also verifies the exact inbox work remains pending.
Queued replies retain that full digest, including grant revision and window.
Revoking, superseding or replacing a managed binding quarantines pending inputs
and fails queued sends transactionally. Ingress and completion hold binding locks
so concurrent work cannot escape cancellation. Active routing cannot be rebound
to another binding without an explicit pause/revocation. Unknown sends and
immutable history are never rewritten or automatically retried.

With scoped activation enabled, static Meta turns also retain their original
full protected approval digest, including approval reference and timestamps.
Ingress atomically records that trusted configuration digest on each new static
queue entry. Before claiming a turn or reconciling a cancelled peer, workers
compare the persisted proof with the current protected configuration, including
Graph address pins. A restart cannot assign replacement authority to an older
input, even when its exact scoped grant is absent and legacy admission applies.
The shared static proof also includes the complete selected catalog approval
identity: original profile, policy version/approval and exact market approval,
including their individual references and windows. Runtime, admission, enqueue,
native claims/completion and queued sends use this same proof. A bare connection
digest is not a compatible replacement, including on absent-grant legacy fallback.
Missing or mismatched proof quarantines the input; known terminal approval expiry
retains its expiry classification. Duplicate webhook delivery never replaces
the original proof.
Recognized static approval/catalog denials at enqueue retain the bounded,
deduplicated webhook inbox record without scheduling execution or rolling back
other accounts in the delivery. Later approval does not backfill that work.
Unexpected proof or database failures still roll back ingress. Persisted inputs
and queued replies expire after 24 hours before any proof lookup; recognized
scoped-static eligibility denials also retire unsent work, while transient
failures and uncertain native/provider effects retain their recovery fences.
Admission validates it against the exact configured tenant/app/binding/publication
and checks that an executing input is still pending under the shared grant guard.
Static grant changes and workspace suspension/resume transactionally quarantine
old pending inputs and fail queued replies, even without managed routing enabled.
Reapproval or resume cannot revive that work; unknown sends remain untouched.
Cancelled claimed turns use the native store's abandonment proof before releasing
the peer: only a released, unstarted preparation may be abandoned. An advanced
session or uncertain prepared/pending turn instead becomes durably blocked for
recovery. Ordinary input and restored approval alone do not release that fence.
Missing or replaced originally fenced connections are classified as cancelled
before generic native authorization rejection, including while a grant remains
revoked. Later terminal/expiry handling preserves an existing cancellation row's
reason and due time; only a required recovery transition may advance it to blocked.
With scoped activation enabled, the same sender may explicitly send `START`,
`RESTART` or `RECOMMENCER` to restart a **proven completed** cancelled turn:
current exact-publication admission must succeed, the old claim must be released,
the exact immutable canonical receipt must match the completed session/sequence,
and no preparation, pending interaction or unresolved/unknown send may remain.
One transaction preserves the old session and applied turn, records an encrypted
cancellation tombstone (not a provider reply), fences the old claim, quarantines
blocked inputs and allocates a fresh peer conversation. It never replays the
applied turn or sends its cancelled reply. Uncertain work remains recovery-blocked
for separately authorized investigation/reconciliation; explicit restart is not
an override for unknown outcomes. An unstarted cancellation does not prevent
fresh same-sender input.
Before claiming fresh input, scoped workers reconcile the peer's persisted
cancelled claim from either quarantined or recovery-blocked work, including
transient failure followed by cancellation between worker passes. They reuse
the same unstarted-abandonment proof as in-flight cancellation; ordinary fresh
input may proceed only after that proof succeeds. Completed work still requires
explicit restart and the receipt proof above. Uncertain work is durably marked
recovery-required, and active leases are never cleared or stolen. An expired
lease permits another proof attempt, not blind abandonment or replay.
A fresh input encountering an active cancelled claim remains pending with
`NATIVE_WHATSAPP_BUSY`, due at that claim's durable lease deadline. The managed
scheduler retains that exact deadline across worker reconstruction. The same
input retries after expiry without requiring another incoming message; all
unstarted, completed, prepared and unknown-outcome proofs still apply.
Feature-disabled static execution retains its legacy path and does not require
managed-registry or scoped-grant schema.

Known protected approval expiry or scoped-grant expiry proven under the admission
lock retires queued replies as failed and sends pending inputs through the
existing quarantine/recovery path. Generic admission denial is not proof of
expiry: feature-disabled legacy activation and policy/profile/verification
invalidation retain their existing fenced retry behavior.
They do not automatically resume when approval returns. Managed scheduling drops
the connection once no pending/queued work remains, rather than repeatedly
rescheduling an expired reply. Static workers likewise stop retrying that work.
Retryable contention and other transient failures retain their existing retry
behavior; unknown sends are never changed by this cleanup.

These are bounded-data-access foundations, not measured evidence for a million
concurrent customers or an availability guarantee. Capacity, fairness and recovery
must be measured with owned fixtures before making service commitments. No new
cloud services, extra operational workers or production load runs are implied.

## Deployment and rollback gates

There is no automatic migration or deployment. After separate live approval,
qualify a fresh restored backup and the exact built image with retained signing
keys and database identity. Explicit provisioners require the existing `DEPLOY_ID`
and their respective approval variable:

| Built provisioner                                 | Approval variable, equal to `DEPLOY_ID`       |
| ------------------------------------------------- | --------------------------------------------- |
| `bootstrap/provision-scoped-production-grants.js` | `SERVINEXA_SCOPED_PRODUCTION_SCHEMA_APPROVED` |
| `bootstrap/provision-production-market.js`        | `SERVINEXA_PRODUCTION_MARKET_SCHEMA_APPROVED` |
| `bootstrap/provision-managed-meta.js`             | `SERVINEXA_MANAGED_META_SCHEMA_APPROVED`      |
| `bootstrap/provision-meta-onboarding.js`          | `SERVINEXA_META_ONBOARDING_SCHEMA_APPROVED`   |

The additive `scoped-production/0004_workspace_transport_indexes.sql` supplies
tenant-leading pending-input, queued-reply, binding-lock and scheduler indexes,
plus exact-peer recovery and unresolved-reply indexes. Native cancellation
cleanup uses exact scoped event keys and separate indexed peer probes rather
than scanning retained peer history. Existing migration bytes and immutable
schema/key metadata do not change.

Explicitly rerun the approved scoped-grant, Meta execution or managed-registry
provisioner to qualify retained schemas. Each installs the indexes for currently
present optional transport tables; a subsequently provisioned transport installs
its own indexes. Scoped startup qualification and workspace suspension verify
actual table binding, index validity, columns and partial predicates. Missing or
wrong-shaped indexes fail closed; startup and suspension never run DDL, and a
wrong-shaped named index is never silently replaced. A failed suspension rolls
back its state, audit and transport mutations together. The existing statement
deadline remains: these indexes avoid unrelated-workspace/history scans, not
guarantee cancellation of arbitrarily large workspaces within a fixed latency.

The same explicit provisioners also apply
`meta-workflow/0002_input_authority.sql` and qualify its independent immutable
digest before scoped execution starts. It adds a nullable queue proof field;
it does not rewrite existing migration/key metadata or backfill current authority
onto old inputs. Previously queued static inputs without proof are quarantined
when scoped workers encounter them. Send a genuinely new message after current
approval rather than replaying those entries. Existing native recovery fences
still apply to any previously claimed/uncertain work. Feature-disabled static
workers retain the v1 schema/read path and do not require this extension.

Use the production-only deployer and the [OS guide](deployment.md).
`--scoped-activation-policy PATH` selects the approved owner-only reusable
catalog; `--managed-meta-config PATH` additionally selects the owner-only shared
app/transport template and requires durable shared ingress and workflow
execution. `--meta-onboarding` separately enables already-approved customer
signup configuration. Its credentials and Meta permissions remain subject to
the [signup guide](meta-embedded-signup.md). None of these flags creates workspace
qualification, provider approval, standing rules or publication grants.

Startup verifies each enabled additive schema and immutable digest. Turning the
feature off after scoped grants or an active workspace suspension exist is
rejected rather than reopening legacy fallback. Rollback must retain and enforce
those authority records; do not drop tables, rewrite migration bytes or deploy an
older image that ignores tombstones. Test any recovery against restored isolated
storage before approving it for production.
