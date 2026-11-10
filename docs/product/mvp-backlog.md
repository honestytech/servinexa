# Proposed MVP backlog

> Historical planning baseline. Story IDs and proposed acceptance criteria are
> retained; use the [current guides](../README.md) for implemented/deployed scope.

**Status: planning proposal; no implementation work is authorized or started.**

**Servinexa alignment:** Studio, Connect and Runtime are logical responsibilities
mapped in [product organization](../architecture/servinexa-product-organization.md),
not new repositories/services or replacement story IDs. Network remains future
scope; no S01-S24 or NEW-01-NEW-09 acceptance depends on it. Delivery separates
[technical proof, pilot release and enterprise launch](../readiness/delivery-gates-and-estimates.md)
without renumbering stories or treating proof as production readiness.

**Domain-agnostic revision:** S01-S24 IDs/titles are retained. Acceptance now
includes configurable typed capabilities, generic transformations, subflows and
asynchronous actions, never a required appointment module. Scope/priority/effort
reconciliation is in [approval traceability](../readiness/milestones-backlog-traceability.md).
The first architectural proof requires two distinct workflows on the same generic
runtime/registry/API/adapter code. Pre-production revision removes legacy wire/ID/
schema parity; useful functionality and safety tests remain. S02's historical
title is retained but its facade scope is retired at zero effort. No story ID is
reused for unrelated work.

Phase 1 delivers deterministic USSD, WhatsApp and Web Chat from one approved
experience. P0 establishes safety/contracts or blocks release; P1 completes the
pilot; P2 is later scope. Priorities do not override technical prerequisites.
Story IDs below are proposed backlog identifiers, not created GitHub issues.

## E01. Architecture foundation and functional test harness

**Outcome:** establish approved generic contracts and reuse valuable safety tests.

| ID / priority | Feature and user story | Acceptance criteria | Dependencies | Risk |
|---|---|---|---|---|
| S01 / P0 | Characterization. As a platform engineer, I identify reusable functional safety requirements. | Isolated tests capture tenant isolation, deterministic navigation, replay/effect ordering, explicit blocked choices, return and reviewed release invariants; exact old wire/ID parity is not required. | Approved assessment/domain plan. | Keeping obsolete tests as product requirements. |
| S02 / P0 | Compatibility facade. Historical story title retained; proposed facade is retired. | No facade/dual runtime/legacy reader implemented; neutral contracts are included in S06/S09, not charged again here. | Architecture approval; scope retirement recorded. | Accidentally retaining unused technical debt. |

## E02. Tenant applications, environments and trust

**Outcome:** business services and channel addresses are independently governed.

| ID / priority | Feature and user story | Acceptance criteria | Dependencies | Risk |
|---|---|---|---|---|
| S03 / P0 | Application/binding model. As a tenant, I create a service without needing a shortcode and attach approved channels. | Business app/binding ownership and provider/account/address uniqueness enforced; wrong-tenant APIs/jobs reject; no default-app projection or automatic carrier allocation. | S01; ADR 0007. | Address collision or accidental tenant fallback. |
| S04 / P0 | Organization/member lifecycle. As an authorized administrator, I manage access to my organization. | Scoped fine-grained permissions/invitation/revocation/role changes audited; operator boundary preserved; revoked membership cannot administer; existing identity/AI wallet attribution preserved. Multi-org selection deferred unless required. | S03; product role/self-service decision. | Identity migration disconnects members or credits. |
| S05 / P0 | Environment policy. As a publisher, I separate development and production bindings/integrations. | Environment included in execution/jobs/keys; credentials use approved references; development/preview cannot resolve production credentials/bindings; platform-managed approvals retained. | S03; operator policy/credential ownership decision. | UI-only environment separation. |

## E03. Canonical experience and synchronized authoring

**Outcome:** one versioned definition, two authoring approaches.

| ID / priority | Feature and user story | Acceptance criteria | Dependencies | Risk |
|---|---|---|---|---|
| S06 / P0 | V2 schema. Historical title retained; as a developer, I define generic interactions, transformations, subflows and waits in one canonical contract. | Initial canonical schema 1.0; typed/reachability/budget/locale validation and shared artifacts; no old reader, conversion parity or required vertical types. | S01; ADR 0002; approved node scope. | Mistaking historical story title or publication revision for schema version. |
| S07 / P1 | Visual evolution. As a business author, I edit V2 workflows in the existing designer. | Existing Fluent/XYFlow controls reused; node forms and validation share canonical working state; stable IDs/content preserved; unsupported nodes read-only, never stripped; draft remains separate. | S06. | Visual save erases developer-only semantics. |
| S08 / P1 | Developer editor/import/export. As a developer, I manage the same experience with JSON/YAML and APIs. | Full-definition round-trip preserves semantics/ordering/IDs; safe YAML parse rejects unsafe tags/duplicate keys/excess expansion; conflicts use expected base; visual->export->import fixtures pass. | S06, S07. | A second source of truth or parser ambiguity. |

## E04. Governed business capabilities

**Outcome:** business operations are reusable, typed and independently authorized.

| ID / priority | Feature and user story | Acceptance criteria | Dependencies | Risk |
|---|---|---|---|---|
| S09 / P0 | Capability registry. As an integration owner, I publish a configurable typed contract independent of channel and vertical. | Exact versions, bounded schemas, approved external/generic-operation binding and risk/retry/budget policy; unresolved/unauthorized references cannot publish or execute; existing REST encoding reused. | S05, S06; ADR 0005. | Registry embeds vertical handlers rather than configurable policy. |
| S10 / P0 | Business-principal authorization. As an end customer, sensitive operations require verified access to my account. | Channel identity never grants business scope; public/read-only policy explicit; business-issued proof/expiry and resource checks enforced at invocation; confirmation binds arguments/version/principal; all protected operations deny when assurance absent. | S09; business auth contract and product assurance decision. | Treating phone/provider authenticity as account ownership. |
| S11 / P1 | Safe capability testing. As an editor, I test approved unsaved operation settings before use. | Existing explicit confirmation/temporary-samples/secret approvals retained; typed diagnostics and sanitized errors; tests never publish or execute automatically; unknown outcomes not shown as successful. | S09, S10. | An authoring test becomes a real uncontrolled write. |

## E05. One durable deterministic runtime

**Outcome:** reliable conversation state and effects independent of transport.

| ID / priority | Feature and user story | Acceptance criteria | Dependencies | Risk |
|---|---|---|---|---|
| S12 / P0 | Generalized conversation state. As an end customer, my workflow resumes consistently without requiring a phone-based sequence. | Explicit tenant/app/environment/binding and release/interpreter pinning; typed variables/history; deterministic time events; restart/concurrent-update tests; SQLite and PostgreSQL behavior covered. | S03, S05, S06, S16; ADRs 0004/0006. | Implicit scope or interpreter switch during resume. |
| S13 / P0 | Inbox/deduplication. As a provider/client, I can safely retry messages. | Durable scoped identity before async ACK; digest conflicts/stale prompts rejected; serialized/fenced claims and recovery; duplicates do not repeat transitions; reordered input policy explicit. | S12. | Duplicates acknowledged before persistence or ambiguous ordering. |
| S14 / P0 | Invocation journal/budgets. As a business, partial retries do not create a new transaction. | Stable execution-position key; schema/auth before sending; I/O outside transactions; succeeded/failed/unknown persisted; crash-after-send reconciliation; approved total USSD budgets; no blanket exactly-once claim. | S09, S10, S12, S13. | Remote success followed by local failure duplicates effects. |
| S15 / P0 | Semantic outputs and delivery. As an end customer, delivery retries do not repeat my business action. | State/output/intents committed atomically; message and business completion jobs distinguished; ownership fencing, backoff/dead letter, reordered receipts tested; provider submission not mislabeled delivered. | S13, S14. | Re-render/re-send reruns workflow or stale worker commits. |

## E06. Governed releases and activation

**Outcome:** same published experience and exact dependencies across channels.

| ID / priority | Feature and user story | Acceptance criteria | Dependencies | Risk |
|---|---|---|---|---|
| S16 / P0 | Immutable releases. As a reviewer, I approve exactly what will run. | Mutable draft revision plus one immutable artifact/hash/dependency release lineage; stable actor and no secrets; no parallel menu-version catalog. | S05, S06, S09; ADR 0008. | Mutable dependencies undermine version pinning. |
| S17 / P0 | Activation/rollback. As a publisher, I activate an approved release per environment and binding. | Channel compatibility validated; atomic optimistic pointer update; old conversations remain pinned; wrong-environment activation rejects; ordinary pause and emergency trust revocation tested separately. | S16, S04. | Rollback alters active workflows or repeats effects. |

## E07. Initial channels and accessible experience

**Outcome:** three deterministic surfaces, one business service.

| ID / priority | Feature and user story | Acceptance criteria | Dependencies | Risk |
|---|---|---|---|---|
| S18 / P1 | Live Web Chat. As a web customer, I navigate the published service and recover after reconnect. | Scoped session proof, origin/session/CSRF controls, idempotent commands, cursored bounded polling and rate limits; accessible buttons/text collection; no portal admin token in embeds. | S15, S17; approved ingress policy. | Mistaking existing simulator for a safe public client. |
| S19 / P1 | V2 USSD adapter. Historical title retained; as a feature-phone customer, I use the generic service through the selected carrier. | Carrier codec/profile, numbered projection, return/blocked-choice policy and measured size/encoding/deadline behavior; no legacy executor or exact old wire parity. | S01, S14, S15, S17; measured carrier profile. | Render adaptation changes business behavior or exceeds deadline. |
| S20 / P1 | WhatsApp adapter. As a messaging customer, I navigate equivalent services asynchronously. | Verified webhook/account ownership; inbox durability; stable choice/text fallback; receipts/retry/stale messages tested; real authorized provider sandbox and approved production account/policy gate. | S15, S17; provider access and policy decision. | Unavailable provider access, duplicate sends or policy-incompatible continuation. |
| S21 / P1 | Cross-channel authoring preview. As an author, I review each supported surface before release. | Safe rendering/dry-run with mocked results; unsupported nodes/budgets explicit; same capability inputs/results across channels; mobile/keyboard/enlarged text and chosen locales preserve edits/content. | S07, S18-S20 for final parity; preview can prototype earlier. | Rich fallback loses choices/confirmations or previews imply real success. |

## E08. Operations, assurance and launch readiness

**Outcome:** a measured, supportable, explicitly approved pilot.

| ID / priority | Feature and user story | Acceptance criteria | Dependencies | Risk |
|---|---|---|---|---|
| S22 / P1 | Tenant/channel usage and diagnostics. As an operator/tenant, I observe scoped health and costs. | Access-controlled usage, backlog/latency/uncertainty/delivery metrics, stable audit; no bodies/secrets/phone metric labels; AI credits remain separate; retention/quota defaults documented. | S13-S17; product usage/retention decision. | Sensitive or high-cardinality telemetry, inaccurate billing claims. |
| S23 / P0 | Migration/adapter CI gate. As a maintainer, I detect regression before routing changes. | Existing backend/frontend suites retained; operator build/onboarding suite included; contract/round-trip, recovery, provider fixtures, PostgreSQL and tenant/environment tests required with explicit skips surfaced. | S01; grow with each story. | New APIs pass local tests but lose coverage in default CI. |
| S24 / P1 | Pilot/canary runbooks. As an operator, I launch and reverse safely. | Backup/restore and worker crash exercises; measured SLO/abort thresholds, provider permissions, downstream deduplication contract and support ownership; approval-gated canary/pointer reversal; no automatic infra expansion. | S18-S23; deployment authorization. | "Works locally" mistaken for capacity or production readiness. |

## Suggested sequence and MVP gate

Start S01, then canonical S06/S09 contracts and S03/S05 scoped foundations;
S02 is retired, not a prerequisite. S09 execution awaits environment policy.
S16 can be built before the
generalized runtime; S12-S15 then establish durable execution. Schema-driven
authoring and provider onboarding can proceed independently once contracts are
approved. S17 enables the channel pilots; S22-S24 finish operational release.
S23 is continuous throughout, not postponed until the end.

The final pilot must demonstrate:

1. One versioned experience, edited visually and through structured configuration,
   executing equivalent approved capability paths on USSD, WhatsApp and Web Chat.
2. Selected carrier contract and deliberate navigation policy, future release pinning,
   blocked-choice safety and no repeated effects; old internal/API parity is not a gate.
3. No cross-tenant/environment access, channel-ID account assumption or automatic
   AI publication; protected operations denied without verified authorization.
4. Duplicate/reordered inputs, crash/uncertain actions and failed delivery recover
   without new internal effects or false success claims.
5. Confirmed provider/carrier compatibility, human release approval and reversible
   new-session routing with historical work retained.
6. Accessible/localized authored UI and observable scoped operations under an
   approved retention/support policy.
7. Two distinct configured workflows invoke typed capabilities with no
   workflow-specific core/API/registry/adapter changes.

If WhatsApp access is unavailable, record S20/S24 as blocked and do not call the
three-channel MVP complete. Provider-independent sandbox progress is still useful.

## Post-MVP backlog (P2 unless product scope changes)

| Epic/feature | User story and acceptance direction | Dependencies / primary risk |
|---|---|---|
| Additional channels | As a tenant, I attach SMS/IVR/Messenger/Telegram through the same adapter contracts; explicit profiles/fallbacks and provider fixtures required. | Mature MVP adapters; provider access/async limitations. |
| Advanced domain forms and richer affordances | As an author, I add optional rich inputs without engine forks; generic typed semantics/fallbacks required. Bounded reusable subflows are already MVP scope. | V2 schema/compiler; channel/schema compatibility. |
| Multi-organization identity | As a portal user, I select independently authorized memberships; tenant context explicit and credit ownership preserved. | Membership normalization; migration/revocation ambiguity. |
| Verified handoff | As an authenticated customer, I transfer a conversation explicitly; single-use proof/expiry/consent/recovery tested, no phone-based auto-merge. | Business identity; shared devices/account takeover risk. |
| Natural-language interpretation | As a customer, I express intent that resolves to allowed transitions/capabilities; ambiguous intent asks for clarification and all deterministic policy gates remain. | Registry/runtime/identity; hallucinated intent or unsupported operation. |
| Verified discovery and agent access | As a business, I opt in to discoverable approved listings/capabilities; separate grants/revocation and audit, MCP only where authorized. | Registry/tenant verification and product publication policy; third-party interoperability/access assumptions. |
| Commercial billing / scale extraction | As an operator, I attribute approved channel costs and scale only measured bottlenecks; separate from AI credits and real payments. | Usage, commercial/infra approval; premature complexity/cost. |

The current GCP-inclusive planning estimate is **232-374 base person-days**,
**290-467.5 with one 25% contingency**, approximately **17-28 weeks** at five
engineers/70% capacity. These are conditional estimates, not committed dates;
the generic-engine subtotal is 216-348 before CLOUD-01-04.
See [cost/delivery accounting](../readiness/gcp-governance-and-delivery.md),
[product-owner questions](product-vision.md) and [migration gates](../architecture/migration-strategy.md).
