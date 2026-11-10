# Domain-agnostic MVP scope and architectural proof

**Direction accepted as the proposed baseline; scoped contract/ADR approval and
explicit implementation authorization remain required.**

## Mandatory core scope

The proposed product brand is Servinexa. Studio owns authoring, Connect transport
and integrations, Runtime generic execution; Network is future opt-in discovery/
agent scope, absent from proof, pilot and enterprise MVP dependencies.
These logical areas do not mandate separate services/databases or source moves.
See [product mapping](../architecture/servinexa-product-organization.md).

Servinexa will build arbitrary business service experiences from configurable
reusable primitives. Core entities are tenants, applications, capabilities,
experiences, releases, bindings, conversations, typed state and invocations.
No appointment, slot, order, bill or other vertical model/API is required.

One deterministic engine and shared canonical definition support USSD,
WhatsApp and Web Chat, with French/English content, visual and JSON/YAML authoring,
tenant isolation, risk-based authorization and reviewed publication.
Capabilities are typed contracts backed by approved external systems or
allowlisted platform-provided generic operations.

## Generic primitive acceptance

| Primitive | Required configurable behavior / tests |
|---|---|
| Typed inputs and validation | Bounded strings/numbers/booleans/enums/objects/arrays; constraints and errors; reject unknown/invalid data without advancing state. |
| Transformations | Explicit typed mapping, field projection/rename, bounded collection mapping and approved format/conversion operations; deterministic errors; no arbitrary scripts/eval/SQL. |
| Conditional routing | Ordered bounded typed predicates plus explicit default/error routes; no business-specific engine branch. |
| External/generic actions | Configured schema/policy/binding, approved credentials/egress, typed outcomes and result mapping; core code does not name business operations. |
| Confirmations | Version/input/principal/conversation/expiry-bound proof; changed input invalidates it; policy enforced at invocation. |
| Reusable subflows | Version-pinned typed inputs/outputs and persisted stack; bounded acyclic references and explicit return/error behavior. |
| Asynchronous execution | Durable inbox/invocation/timer/callback correlation and authorized internal result events; pending/unknown distinct from success. |
| Retries/timeouts/recovery | Stable keys, bounded provider-aware attempts/deadlines, restart and stale-lease protection; no false success after timeout. |
| Compensation | Optional configured authorized capability invocation with persisted plan/outcome; no distributed transaction guarantee, no compensation of unknown effects by guessing. |
| Authoring and channels | Same definition/types/semantics in visual/developer views; generic channel rendering and safe fallbacks; retain useful USSD navigation/replay/effect safety, not old wire/schema/ID parity. |

Proposed review caps: subflow depth <= 5, acyclic subflow references,
<= 50 internal transitions/turn, <= 3 automatic attempts/operation within its
approved budget, <= 24-hour workflow wait for initial proof. Longer unresolved
operation reconciliation retains evidence and does not imply success.
These are proposed engineering bounds, not existing features or universal
business limits. Carrier profiles impose shorter synchronous limits.

## First architectural proof: two different configured workflows

The proof follows M1 functional test review and M2/M3 generic implementation.
It is not a claim the current menu runtime already supports these primitives.

| Definition | Configuration-only path | Coverage |
|---|---|---|
| A: service-status lookup | Shared locale subflow -> typed service code -> configured read API -> projection/normalization -> status branch -> localized result/error. | Generic read contract, transformation, condition, typed output, safe paging/validation. |
| B: incident intake | Same locale subflow -> typed category/summary -> configured risk/step-up policy -> confirmation -> configured submit API -> durable pending wait/callback or lookup -> reference/error; configured withdrawal compensation only when supported. | Generic write, authorization, confirmation, async/retry/timeout/idempotency/recovery and optional compensation. |

All provider responses use synthetic fixtures or authorized test endpoints.
Proof scope varies only canonical JSON/YAML, capability schema/policy/request
bindings, release metadata and synthetic data. No workflow-specific Python,
TypeScript, core SQL table, API route, adapter branch or provider handler is added
between A and B. Changing integration contracts by configuration is allowed;
changing the generic dispatcher/interpreter to recognize "incident" is not.

Freeze/hash core runtime/registry/API/adapter source before loading A, then load
B and compare hashes. Run both definitions through all three channel contract
fixtures; live channel qualification is a later gate requiring provider approval.
Compare typed capability inputs/results and committed transitions, not pixels.
M3 establishes runtime/configuration proof using parallel adapter fixtures;
M4 qualifies live channels and M5 completes visual->JSON/YAML->visual round-trip.
Across those gates prove tenant/environment denial, duplicates,
late results, validation failure, timeouts, revoked proof and delivery recovery.

## Definition of architectural proof success

Two genuinely distinct workflows complete using the same built/hashed core.
Business-specific schemas/messages/policies/requests exist only as definitions.
Shared primitives are reused without special-casing workflow names.
No vertical module is loaded as a required platform dependency.
Unknown external outcomes stay unknown until authoritative reconciliation.
Useful navigation/replay/effect safety is retained, not old wire/ID/schema parity.
The user confirms no production sessions or deployments require preservation.

An optional [appointment reference](reference-appointment-workflow.md) may
demonstrate further flexibility but cannot replace the two-domain proof, become
a core launch dependency or introduce mandatory scheduling API/entities.

## Explicit exclusions and approval boundary

No arbitrary executable tenant code, unbounded recursion/fan-out, general BPMN,
distributed two-phase commit, mandatory native scheduling, domain-specific core
APIs, AI runtime authority, real payments, attachments or assumed access to
third-party channels. Additional generic primitives require versioned contract
review, not unrestricted plugin execution.

Production release additionally needs protected review/tests/previews, authorized
provider channels, verified identity policies, measured SLO/recovery, usage and
retention/compliance controls. The two-workflow proof is required architecture
evidence, not automatic production approval.
