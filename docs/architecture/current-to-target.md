# Historical Signal Studio to target Servinexa mapping

> Pre-TypeScript, predeployment recommendation retained for migration decisions.
> The Python stack and incomplete-runtime statements below describe that snapshot,
> not current source or authorization. Use the [current architecture](../../ARCHITECTURE.md),
> [environment/placement guide](../environments-and-runtime-placement.md) and
> [accepted deployment](../deployment.md) for today's boundaries.

**Status: revised pre-production recommendation. The four-file contract foundation
is approved and implemented; full target runtime/channel/data cutover remains
unauthorized.**

At the time of this recommendation, the user confirmed no production customers,
sessions or deployment compatibility obligation. The comprehensive
[as-is assessment and six diagrams](../product/current-state-assessment.md)
already existed. This document preserves the historical recommendation, not a
claim the generic runtime and adapters are implemented.

## Component decisions

| Existing component                                | Current responsibility                                 | Proposed Servinexa component                            | Change / classification                                                   | Technical justification                                                                                     | Risk                                   |
| ------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| Python/FastAPI layered backend                    | Composition, API/domain/store/provider logic           | Shared modular-monolith backend                         | Reuse stack; refactor context dependencies                                | No demonstrated need for rebuild/microservices                                                              | Medium: broad store coupling           |
| Customer/operator Next.js portals                 | Authoring and separately privileged administration     | Studio plus separate operator trust surface             | Reuse Fluent/XYFlow/i18n; refactor workflow forms                         | Valuable accessible UI; product names are not deployment units                                              | Medium: shared state/schema drift      |
| `Customer`, `UssdApplication`                     | Owner plus mandatory globally unique shortcode         | Tenant, Application, ChannelBinding                     | Replace USSD-centric model directly                                       | Applications need no phone/address; binding owns provider route                                             | Medium: dev fixtures/API consumers     |
| `MenuConfig`, `Node`, numeric `Choice`            | Strict USSD graph and embedded integrations            | Canonical ExperienceDefinition                          | Replace with one generic schema                                           | Typed input/transform/subflow/wait cannot be cleanly added as legacy wrappers                               | High: validator/editor scope           |
| `MenuConfig.render`, `validate`                   | USSD body, terminal flag, ENG/size and field rules     | Connect USSD codec/profile                              | Refactor transport-specific pieces; remove core restrictions              | Carrier envelope may remain useful by provider contract, not as a universal workflow model                  | Medium: actual carrier qualification   |
| `SessionService`                                  | Phone/sequence navigation, actions and state           | Runtime transition evaluator + orchestration            | Replace assumptions; reuse proven algorithms/tests                        | One generic deterministic engine, not old/new executor coexistence                                          | High: durable recovery                 |
| Phone/sequence PK and `@` app namespace           | Prevent default/non-default session collisions         | Conversation ID + scoped InboxEvent                     | Replace                                                                   | Channel-specific sequence is ingress provenance, not universal state identity                               | Medium: event ordering                 |
| `ConnectorClient` and REST forms                  | Approved encoding/auth/bounds/explicit testing         | Connect HTTP transport + bindings                       | Reuse/refactor                                                            | Keep safe transport; Runtime owns typed contract/auth/outcome                                               | Medium: collection mapping and policy  |
| Embedded `Action` contract                        | Method/mapping attached to menu                        | CapabilityVersion and IntegrationRevision               | Replace contract; reuse encoding                                          | Capability is schema/policy/binding, not a renamed HTTP request                                             | Medium                                 |
| `RelationalStore`, SQLAlchemy/Alembic             | Broad persistence and transactions                     | Focused scoped repositories/shared PostgreSQL           | Refactor; approved breaking development schema changes allowed            | Explicit tenancy/inbox/journals, no database per product area                                               | High: schema/state correctness         |
| `metadata.create_all` at startup                  | Creates absent tables                                  | Controlled schema/migration lifecycle                   | Remove as schema evolution mechanism                                      | Single schema owner; deterministic installs/upgrades                                                        | Medium                                 |
| Menu draft/base/publication integers              | Immutable publish, latest version routing              | Draft revision + immutable Release + activation         | Refactor/simplify                                                         | One artifact lineage; schema version distinct from revision; no parallel old publication catalog            | Medium                                 |
| Completion outbox and `DeliveryWorker`            | At-least-once external completion calls                | Runtime invocation recovery / Connect response delivery | Refactor, consolidate shared durable-job mechanics                        | Distinct effects/receipts; fencing missing from current finish path                                         | High                                   |
| Customer RBAC/OIDC                                | Portal authorization and app ownership                 | Scoped Membership/Permissions                           | Reuse authentication; refactor grants                                     | Do not merge operator and tenant authority                                                                  | High: tenancy/privilege tests          |
| Default deployment/customer approval exceptions   | Allows pre-onboarding compatibility cases              | Explicit tenant onboarding/policy                       | Remove implicit fallback; choose documented dev seed policy               | No production grandfathering needed                                                                         | Medium                                 |
| Business identity absent                          | Phone is provenance only                               | BusinessPrincipal and capability risk policy            | New                                                                       | Sensitive operations require actual customer/resource authorization                                         | High: external auth dependency         |
| Simulator/trusted rendering preview               | No integration execution; incomplete action simulation | Studio deterministic simulator with synthetic results   | Replace simulation engine; reuse UI                                       | Simulate same generic transition semantics, never uncontrolled external I/O                                 | Medium                                 |
| Reviewed `MenuAssistant`, providers/credits       | Validated menu drafts, per-user usage                  | Studio canonical proposals                              | Refactor schema validation; retain review/privacy/credits                 | AI not runtime authority; no permanent rule freezing undiscovered demo choices                              | Medium                                 |
| Existing tests/captured menus                     | USSD behavior and safety baseline                      | Functional regression + generic contract/runtime suites | Reuse useful tests; retire obsolete assertions explicitly                 | Preserve intent, not byte/ID parity or undiscovered menu reconstruction                                     | Medium                                 |
| Metrics/record tables                             | Worker-local USSD telemetry                            | Scoped Runtime/Connect audit/usage                      | Extend                                                                    | Durable metering, uncertainty and provider attribution required                                             | Medium                                 |
| Compose/portal API separation                     | Configured VM topology, not live production            | Cloud Run role-scoped units in one monorepo             | Reuse containers/grants; private same-image task role is the GCP baseline | Request billing and service-level IAM justify task isolation; commercial HA remains evidence/approval-gated | Medium: cloud/enterprise qualification |
| Compatibility facade, dual runtime, legacy reader | Earlier proposals only; not implemented                | None required                                           | Remove from target/backlog                                                | No production obligation or proven development benefit                                                      | Low: simplifies architecture           |
| Discovery/MCP                                     | Not implemented                                        | Network, future opt-in                                  | Defer                                                                     | No initial runtime/catalog/channel dependency                                                               | Future separate risk                   |

## Keep invariants, discard historical shape

Retain tenant authorization, explicit effect confirmation, immutable reviewed
releases, future conversation pinning, deterministic replay/idempotency, bounded
I/O, private documents, accessibility and human-controlled AI. These are product
safety properties, not backward compatibility.

Remove mandatory phone/sequence state, globally unique shortcode application
identity, ENG-only core, USSD body/terminal keys in canonical responses, numeric-only
core choices, inherited-only tenant scope, implicit default-tenant approval,
global latest-menu activation, conversion parity gates and old/new interpreter
routing. Actual USSD field/encoding/size rules belong to the selected carrier
adapter; they may be retained when useful without constraining the core.

No automatic retention of every development row/identifier is promised. Before
implementation choose export/import of valuable definitions, selected explicit
conversion fixtures or an approved development reset. Import is an offline tool,
not a runtime legacy reader. It must not invent missing branches or business
effects. No actual data/reset/migration is performed here.

## Target architecture diagrams

```mermaid
flowchart TB
    Studio["Studio: visual / structured authoring, simulation, tenant admin"]
    Ops["Separate operator administration"]
    Connect["Connect: USSD / WhatsApp / Web Chat + HTTP bindings"]
    Runtime["Runtime: one generic interpreter, policy, state and recovery"]
    Releases["Canonical contracts / immutable releases / activation"]
    Governance["Shared tenancy, identity, audit, usage and retention"]
    DB["Shared PostgreSQL; SQLite development"]
    External["Approved business APIs / identity providers"]
    Future["Network: future opt-in directory and agents"]
    Studio --> Releases
    Ops --> Governance
    Studio --> Governance
    Connect --> Runtime
    Runtime --> Releases
    Runtime --> Governance
    Runtime --> Connect
    Connect --> External
    Runtime --> DB
    Releases --> DB
    Governance --> DB
    Future -. "Later authorized public projections only" .-> Releases
    Future -. "Later scoped invocation only" .-> Runtime
```

Boxes are logical contexts. The existing independent portals/API trust surfaces
can remain deployment units; dedicated public gateways or asynchronous workers
require demonstrated security/load/recovery benefit and separate approval.
Network is absent at technical proof, pilot and enterprise MVP launch.

```mermaid
sequenceDiagram
    participant C as Connect adapter
    participant R as Runtime orchestration
    participant D as Scoped persistence
    participant T as Pure transition evaluator
    participant H as Approved Connect transport
    C->>D: Authenticated scoped inbox identity
    C-->>C: Durable async ACK or bounded synchronous path
    R->>D: Fenced claim + pinned release/state
    R->>T: Typed input + state + persisted results/time events
    T-->>R: Transition, semantic output, invocation commands
    R->>R: Contract validation, authorization and confirmation
    R->>D: Invocation intent with stable key
    R->>H: Bounded effect outside DB transaction
    H-->>R: Typed success/pending/failure/unknown
    R->>D: Result and state/output/delivery intents atomically as applicable
    R-->>C: Committed semantic response
```

External intent/result cannot be one distributed transaction. Timeout/missing
response never proves success. USSD has bounded synchronous/fallback semantics;
asynchronous channels acknowledge persistence separately from business success.
See [revised domain model](domain-model.md) and [transition plan](migration-strategy.md).
