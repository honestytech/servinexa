# Milestones, backlog traceability and effort

**Status: estimates/recommendations only; no milestone is authorized for implementation.**

Servinexa Studio/Connect/Runtime are logical product responsibilities; Network
is future and excluded. All existing story/milestone identifiers remain.
[Delivery gates and arithmetic](delivery-gates-and-estimates.md) separate technical
proof, pilot release and enterprise launch without four services or new IDs.

**Current total:** [GCP-inclusive accounting](gcp-governance-and-delivery.md) adds
CLOUD-01-04 (16-26 person-days) to this generic-engine subtotal: **232-374 base /
290-467.5 contingency-inclusive**, approximately **17-28 weeks**. The 216-348 /
270-435 /16-26-week values below exclude that cloud delta; earlier ranges in
the reduction table are historical comparisons, not competing current estimates.

Source: [original S01-S24 backlog](../product/mvp-backlog.md). Original titles below
are the feature titles actually present in that file, not renamed GitHub issues.
Identifiers and titles remain; acceptance is revised under the pre-production
clarification, not a requirement to preserve old USSD shape. Explicit scope changes
are listed below and in the revised source backlog. The domain-agnostic
clarification supersedes appointment-specific requirements from the previous
approval draft, not the S01-S24 identifiers or titles.

Units: person-days (one engineering contributor-day, nominally eight hours).
Ranges include implementation, review and engineering tests. External approvals,
legal/provider fees, procurement and support operation are excluded. Confidence
is low-to-medium until the generic primitive/proof and provider/auth profiles are
approved. No native scheduling implementation is included in the estimate.

## Original story mapping

Dependencies include the original prerequisite story IDs plus reconciliation ADRs.
PO references are impact links, not approval evidence. Primary milestone records
final acceptance; CI/security/UI/provider preparation may start earlier.

| Original ID / title | PO links | Architecture/story dependencies | Milestone / priority | Added acceptance criteria | Required tests | Principal risk | Effort |
|---|---|---|---|---|---|---|---|
| S01 Characterization | PO-02, PO-05, PO-15 | M0; useful existing tests | M1 / P0 | Functional isolation/navigation/replay/effect/return/review invariants; no old wire or ID parity. | Selected regression fixtures; retire obsolete assertions explicitly. | Tests preserve technical debt. | 2-3 |
| S02 Compatibility facade | PO-02, PO-04, PO-15 | M0; ADR 0003/0004 | Retired / P0 | Historical ID/title retained; no facade or dual reader/runtime. Generic ports belong to S06/S09. | Review retirement and no duplicate implementation. | Unused abstraction recreated. | 0-0 |
| S03 Application/binding model | PO-02, PO-06, PO-08, PO-14 | S01; ADR 0007 | M2 / P0 | Phone-free business apps; scoped provider/binding ownership without legacy projection/default IDs. | Cross-tenant/provider/environment lookup and address collision tests. | Ambiguous/shared accounts. | 4-6 |
| S04 Organization/member lifecycle | PO-03, PO-11, PO-15 | S03; ADR 0007 | M2 / P0 (original P1) | Fine-grained permissions and maker/checker enforcement before new production controls; retain identity/credit actor continuity. | Permission/resource matrix, revoke/self-escalation/role change, operator separation. | Privilege/credit migration. | 6-10 |
| S05 Environment policy | PO-06, PO-08, PO-15 | S03; ADR 0006/0007/0008 | M2 / P0 | Development/production namespaces; preview isolation; approved aliases cannot resolve another environment's credentials. | Egress/credential/binding/job scope and untrusted preview denial. | UI-only separation. | 5-8 |
| S06 V2 schema | PO-01, PO-04, PO-05, PO-14 | S01; ADR 0002 | M2 / P0 | One canonical 1.0 contract; generic typed data/advanced primitives; no required old reader or vertical types. | Schema, reachability/types/caps, locale and canonical round-trip fixtures. | Overbroad primitive scope. | 6-10 |
| S07 Visual evolution | PO-01, PO-04, PO-05 | S06; ADR 0002/0004 | M5 / P1 | Existing designer edits generic typed/transform/subflow/wait nodes without stripping developer fields. | Fluent/XYFlow state, unsupported-node preservation, keyboard/reflow/locale. | Designer hides complexity. | 10-15 |
| S08 Developer editor/import/export | PO-04, PO-05, PO-15 | S06, S07; ADR 0002/0008 | M5 / P1 | Canonical JSON/YAML round-trip of advanced nodes/locales; safe parse and stale-base rejection. | Duplicate tags/keys/depth, schema, semantic round-trip and version conflicts. | Parser/source-of-truth drift. | 5-8 |
| S09 Capability registry | PO-01, PO-03, PO-04, PO-14 | S05, S06; ADR 0005 | M2 / P0 | Configurable schemas/policies/external or generic-operation bindings, bounded typed collections and exact versions. | Schema/policy/mapping/scope and configuration-only dispatch tests. | Vertical handlers replace generic contracts. | 8-12 |
| S10 Business-principal authorization | PO-03, PO-07, PO-11, PO-13 | S09; ADR 0005/0007 | M3 / P0 | Configured risk/step-up/resource ownership, separate channels, argument-bound confirmation; fail closed without proof. | R0-R3 matrix, expiry/replay/changed input, foreign resources and linking denial. | Channel identity grants account access. | 8-15 |
| S11 Safe capability testing | PO-01, PO-03, PO-06, PO-14, PO-15 | S09, S10; ADR 0005 | M3 / P1 | Generic-operation/external development fixtures and confirmed tests; no publish/execution confusion. | Samples, scope/secrets, stale config, unknown response, no automatic execution. | Uncontrolled external effect. | 3-5 |
| S12 Generalized conversation state | PO-04, PO-05, PO-06, PO-07, PO-12 | S03, S05, S06, S16; ADR 0004/0006 | M3 / P0 | Generic scoped IDs/state and pinned release; replace mandatory phone/sequence state directly. | Restart, revision conflicts, isolation, expiry, SQLite/PostgreSQL. | Resume on incompatible release. | 7-10 |
| S13 Inbox/deduplication | PO-02, PO-04, PO-10, PO-15 | S12; ADR 0003/0004/0006 | M3 / P0 | Durable ACK, fenced processing, stale prompt/late callback and opaque provider-ID handling. | Duplicate/conflicting/batched/reordered input, lease loss/crash. | Lost input or duplicate turn. | 5-8 |
| S14 Invocation journal/budgets | PO-01, PO-04, PO-10, PO-14 | S09, S10, S12, S13; ADR 0004/0005/0006 | M3 / P0 | Stable operation keys, typed unknown/reconciled results, turn budget and configured compensation correlation. | Timeout after remote commit, late result, changed key, stale worker, partial turn. | Duplicate effect/false success. | 8-12 |
| S15 Semantic outputs and delivery | PO-02, PO-04, PO-05, PO-10 | S13, S14; ADR 0003/0004/0006 | M3 / P0 | Atomic state/output/intents; generic bilingual delivery independent of business effect; receipts never re-execute. | Crash between commit/send, retries/reordered receipt, locale/template errors. | Duplicate effects from redelivery. | 8-12 |
| S16 Immutable releases | PO-04, PO-05, PO-06, PO-11, PO-15 | S05, S06, S09; ADR 0002/0008 | M2 / P0 | One draft/release lineage with pinned contracts/subflows/locales, stable approver/digest and no secrets. | Dependency mutation, stale base, hash and approval. | Unreviewed dependency changes. | 4-6 |
| S17 Activation/rollback | PO-02, PO-06, PO-10, PO-11, PO-15 | S16, S04; ADR 0008 | M2 / P0 | Scoped single-engine activation and maker/checker; future in-flight work pinned, no legacy routing. | Unauthorized activation, profile/pointer race and rollback/revocation. | Rollback reruns writes. | 3-5 |
| S18 Live Web Chat | PO-01, PO-02, PO-03, PO-05, PO-07 | S15, S17; ADR 0003/0007 | M4 / P1 | Anonymous/authenticated generic typed prompts, two workflows on unchanged adapter, idempotent reconnect/poll. | Origin/session/CSRF, stale tab, paging/drop/replay, identity and accessibility. | Public embed leaks administration. | 8-12 |
| S19 V2 USSD adapter | PO-01, PO-02, PO-04, PO-05, PO-10 | S01, S14, S15, S17; ADR 0003 | M4 / P1 | Both workflows' generic projection/auth/pending under selected carrier limits; no parity interpreter. | Codec, timing/encoding, timeout/re-entry and effect ordering. | Carrier mismatch. | 4-7 |
| S20 WhatsApp adapter | PO-01, PO-02, PO-05, PO-07, PO-08 | S15, S17; ADR 0003/0007 | M4 / P1 | Verified hybrid binding, signed callbacks, bilingual window/template policy and opaque participant IDs. | HMAC, duplicates/receipts, wrong account, template pause and offboarding fixtures. | Missing provider entitlement. | 8-15 |
| S21 Cross-channel authoring preview | PO-01, PO-02, PO-04, PO-05, PO-15 | S07, S18-S20; ADR 0002/0003 | M5 / P1 | Two configurations, same core/generic operations/external fixtures; safe bilingual advanced-flow preview. | Three-channel capability parity, core hashes, unsupported limits, keyboard/locale. | Preview implies real external success. | 5-8 |
| S22 Tenant/channel usage and diagnostics | PO-09, PO-10, PO-12, PO-13 | S13-S17; ADR 0006/0007 | M5 / P1 | Scoped generic events/audit/unknown invocation metrics; allowance ledger; no public PII/high-cardinality labels. | Event replay, tenant reports, provider attribution/retention and metric definitions. | Wrong charges or leaked data. | 6-10 |
| S23 Migration/adapter CI gate | PO-02, PO-04, PO-15 | S01; all ADR contract changes | M5 final / P0 continuous M1 onward | Generic schema/recovery/security/customer/operator checks; retire legacy conversion gates. | Ruff/pytest/PostgreSQL, typecheck/unit/build/a11y, provider mocks, security gates. | Tests omitted from protected branch. | 5-8 |
| S24 Pilot/canary runbooks | PO-02, PO-06, PO-08, PO-10, PO-13, PO-15 | S18-S23; draft operational terms; authorization for live exercises | M5 / P1 | Authorized generic-service pilot, SLO/restore/support, canary abort and invocation recovery. | Restore/fenced worker fault, canary rollback, incident exercise, authorized channel qualification. | Local success misreported as enterprise launch. | 5-8 |

Scope changes explained: S04 moves P1->P0 because fine-grained production
permissions precede activation. S05 uses development rather than sandbox.
S06/S07 include generic transformations/advanced orchestration/locale declarations;
generic execution/proof scope is separately estimated below. No appointment
provider/core module is included. S17 gains
S04 dependency. S18-S20 development is parallel, not Web-Chat-first.
S23 final acceptance in M5 does not postpone required baseline checks in M1.

## Missing work: separately proposed new IDs

These NEW identifiers are **not** original S IDs or approved/created issues.
Approve them and their scope before implementation; do not silently overwrite
S01-S24. NEW-01/02 were previously unapproved scheduling/provider proposals and
are explicitly replaced below by generic operations and the configuration-only
proof, with revised effort. No existing story is renumbered. Estimates are
incremental: S09 is registry plumbing, NEW-01 generic implementations; S14
journals, NEW-03 bounded primitive execution; S22 meters, NEW-05 accounting.

| Proposed ID / title | PO / ADR links | Dependencies / milestone | Acceptance / tests | Risk | Effort |
|---|---|---|---|---|---|
| NEW-01 Allowlisted generic platform operations | PO-04/14; ADR 0002/0005 | S05, S09, S10, S14 / M3 P0 | Typed bounded projection/conversion/mapping implementations; no vertical handlers, arbitrary code or SQL; schema/limit/scope tests. | Unbounded operation DSL. | 6-10 |
| NEW-02 Two-workflow configuration-only proof | PO-01/14; ADR 0002/0003/0004/0005 | S01, S06, S09, S12-S15, NEW-01, NEW-03 / M3 P0 | Status lookup and incident intake on one frozen generic engine; no legacy parity path; typed/async/error/replay/locale/adapter tests. | Superficial proof hides hardcoded behavior. | 6-10 |
| NEW-03 Generic transformations, subflows, waits and compensation | PO-04; ADR 0002/0004/0006 | S06, S12-S15, NEW-01 / M3 P0 | Compose approved transformation operations and execute typed stack/timers/correlation/retry caps; compensation unknown/stale/crash tests; no vertical logic/distributed atomicity. | Scope expansion/unsafe compensation. | 15-25 |
| NEW-04 Hybrid WhatsApp onboarding/offboarding | PO-08; ADR 0003/0007 | S03-S05, S20 / M4 P1 | Ownership/grants/credential rotation/billing metadata; supported onboarding, offboarding/pending-job tests and account approval. | Partner permissions/migration limits. | 10-15 |
| NEW-05 Bundled allowances and invoice reconciliation | PO-09; ADR 0006/0007 | S15, S22 / M5 P1 | Versioned allowance/reservations/warnings/grace/overage, append-only invoice adjustments; replay/unknown-cost/mismatch tests. | Unsupported tariff assumptions. | 10-15 |
| NEW-06 Enterprise SLO evidence and recovery hardening | PO-10; ADR 0001/0006/0008 | S14, S15, S22-S24 / M5 P0 | Agreed load/SLOs, restore/recovery evidence, rota and 30-day pilot; budget/incident/rollback tests, resilience approval if required. | HA/recovery evidence and staffing mismatch. | 10-20 |
| NEW-07 Tenant retention/legal-hold/deletion enforcement | PO-12/13; ADR 0006/0007 | S05, S12-S15; counsel / M5 P0 | Policy bounds/dependency checks, holds/tombstones/provider-delete cases; expiry/cross-tenant/restore tests. | Law/provider copy retention. | 10-15 |
| NEW-08 Protected production and isolated previews | PO-06/15; ADR 0001/0008 | M0 environment/deployment approval decisions, S05, S23 / M5 P0; baseline early M1 | Source/release history, AI-assisted inspection/security/test gates, safe previews/cleanup, explicit migration/deployment and rollback procedures; untrusted-secret/egress tests. No mandatory GitHub workflow. | No qualified provider sandbox/production recovery evidence. | 10-15 |
| NEW-09 Bilingual authored workflow/catalog content | PO-05; ADR 0002/0003 | S06, S07, S18-S21 / M5 P1 | Release-pinned French/English typed prompts/catalogs/templates; both proofs' missing-locale/confirmation/round-trip tests. | Portal localization mistaken for workflow localization. | 6-10 |

## Dependency-ordered milestones

| Milestone | Scope / dependencies | Deliverables and acceptance / exit gate | Test strategy | Rollback | Owner roles | Engineering effort |
|---|---|---|---|---|---|---|
| M0 Product and architecture approval | PO/ADR reconciliation, pilot/provider/risk/SLO/staging/budget decisions. | Versioned approval register and exact first-PR authorization; provider/counsel contacts; no automatic code approval. | Review contracts, scope and evidence gaps; no application modifications. | Revise proposals; no runtime effect. | Product owner, architect, security, legal/commercial, operations. | 2-4 planning days, separate from implementation totals; external waits unknown. |
| M1 Functional baseline and harness | M0 plus approved Git workflow; S01; S02 retirement recorded. | Useful safety tests and canonical-contract PR scope; no facade/parity requirement. | Selected isolated regression fixtures; no upstream calls. | Reviewed code/test revert after implementation approval. | Backend lead, QA, reviewers. | 2-3 person-days |
| M2 Canonical schema/capabilities/releases | M1; S03-S06, S09, S16/S17; permission/environment/data policy. | One schema/contracts, scoped apps/roles/env and one release lineage; direct development redesign allowed. | Types/round-trip, scope, fresh-install/approved migration and dependency tests. | Approved development restore/reseed or reviewed code revert. | Backend/domain lead, frontend contract lead, security. | 36-57 person-days |
| M3 Durable generic orchestration and proof | M2; S10-S15, NEW-01/02/03. | One engine, generic state/inbox/journal/delivery and two definitions with unchanged core hashes. | PostgreSQL lease/replay races, timers/unknown/compensation and auth tests. | Stop execution and reconcile authorized effects; no old engine fallback. | Runtime/backend, integration, QA/security. | 66-107 person-days |
| M4 Parallel channel workstreams | M2 fixtures; live acceptance after M3; S18-S20, NEW-04. | Selected carrier USSD, WhatsApp and Web Chat on generic contracts; independent provider/rollout gates. | Independent codec/profile/signature/origin/reconnect contracts and authorized sandbox tests. | Disable affected binding; future pinned work follows safety policy. | USSD, WhatsApp, Web leads; shared runtime owner. | 30-49 person-days |
| M5 Authoring and enterprise readiness | S07/S08/S21-S24, NEW-05-09; baseline security/CI from M1/M2. | Visual/structured authoring, safe simulation, usage/retention/security evidence; separate pilot and enterprise gates. | UI/locale/round-trip, invoice/restore/security, monitored pilot and incident exercises. | Future release/policy rollback; never infer external-effect reversal. | Frontend, QA/SRE, security, legal/commercial/product. | 82-132 person-days |

M2 includes S04/S17, avoiding RBAC postponed until launch. M3 waits for release
contracts and runtime safety. S23/NEW-08 are continuous gates: their M5 totals
include early work, not a license to omit reviews/previews in early milestones.
Provider onboarding, legal/commercial review and staffing proceed in parallel
from M0; actual provider operations still need explicit authorization.

M2 permits adapter fixtures/prototypes to run in parallel with M3. M3 uses those
provider-independent contracts for the configuration-only proof; M4 qualifies
live adapters separately. Visual round-trip acceptance is finalized in M5,
not an undeclared prerequisite for starting M3. S24 drafts/exercises feed NEW-06;
final contractual SLO/provider/legal approval is a joint M5 exit gate, not a
prerequisite to drafting the runbooks that produce its evidence.

## Effort and calendar interpretation

The revised ranges remove compatibility-specific tasks, not the product safety
work. These are provisional engineering judgments, not measured delivery rates.

| Retained ID | Previous person-days | Revised person-days | Scope reduction |
|---|---|---|---|
| S01 | 3-5 | 2-3 | Useful functional tests, no exact wire/ID parity catalog. |
| S02 | 2-4 | 0-0 | Facade retired; neutral contracts counted in S06/S09. |
| S03 | 5-8 | 4-6 | No legacy app/default-code projection. |
| S06 | 8-12 | 6-10 | One canonical schema; no old reader/lossless conversion. |
| S12 | 8-12 | 7-10 | Direct generic state replacement, no old-session carry-forward. |
| S16 | 5-8 | 4-6 | One draft/release lineage, no parallel menu catalog. |
| S17 | 4-6 | 3-5 | Single-engine activation, no strangler routing. |
| S19 | 6-10 | 4-7 | Carrier codec/profile, no old/new interpreter parity. |
| S23 | 6-10 | 5-8 | Retire legacy conversion CI; retain generic assurance suites. |
| NEW-02 | 8-12 | 6-10 | Configuration-only proof, no legacy comparison path. |

All other ranges remain unchanged. Savings are modest because advanced generic
orchestration, tenant/security policy, real channels and launch evidence remain
necessary. Network and speculative infrastructure/rebranding are still excluded.

Retained S01-S24 with revised scopes: **133-213 person-days**.
NEW-01-09 revised: **83-135 person-days**.
Implementation total: **216-348 person-days**.
Add 25% contingency: **270-435 person-days**.
This replaces the previous 230-370 base / 288-463 contingency-inclusive estimate:
14-22 base person-days removed, not the generic runtime/security/launch work.
M0 planning and external legal/provider waits are additional.

Assumption: five engineering contributors (backend/runtime, backend/contracts,
integration/channels, frontend, QA/SRE) at 70% effective capacity, nominal
17.5 delivery person-days/week; part-time product/architect/security/legal review
must be staffed. Engineering estimate approximately **16-26 calendar weeks
after M0**, not a fixed-price commitment. Base capacity alone is 12.34-19.89
weeks; contingency-inclusive effort is 15.43-24.86 weeks, rounded up to
16-25 whole weeks. The 16-26 envelope permits up to one additional
scheduling week; it does not include a second contingency or guarantee external
wait coverage. Three channel leads share specialists; parallelism cannot remove
the runtime/provider critical path.

Illustrative mid-range schedule, not a commitment: M1 weeks 1-2, M2 weeks 3-6,
M3 proof around weeks 13-14; channel fixtures/prototypes and M5 safety/authoring
run in parallel. Authorized pilot entry around weeks 19-20 allows a full
30-day observation and enterprise signoff around weeks 24-26 if work/approvals
are ready. Earlier/later
completion depends on integration/assurance complexity and approved scope.
The 30-day pilot is 4.29 elapsed weeks, not 30 engineering person-days: overlap
is conditional on pilot safety/staffing, and late entry extends the forecast.

Critical path: M0 approvals/Git workflow -> S01 -> canonical schema/
capability/release contracts -> runtime/authorization/invocation recovery ->
configuration-only two-workflow proof -> approved live provider access, adapter
and production-safety qualification -> pilot -> measured enterprise signoff.
Provider access is not required for isolated first-PR tests/fixture proof.
App Review, carrier certification, external callbacks, legal transfer review
and staffed enterprise support may extend the calendar without bounded estimates.
No production date is promised before those blockers are resolved.

Primary accounting across the three delivery outcomes is 104-167 person-days
for M1-M3 proof, 97-153 for M4 plus pilot-enabling M5 work, and 15-28 for
S24/NEW-06 enterprise evidence. Each story is counted once; early runbook/CI/
monitoring work still precedes pilot even when final acceptance is later.
See [delivery gates](delivery-gates-and-estimates.md) for scope and overlap rules.
