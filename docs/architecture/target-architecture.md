# Target architecture

> Historical pre-TypeScript target proposal, not a current completion report or
> host topology. Python composition, initial approval limits and no-production
> assumptions below describe the original snapshot. See
> [current architecture](../../ARCHITECTURE.md) and
> [OS deployment](../deployment.md).

**Direction accepted as the proposed baseline; reviewed 2026-11-08.
Scoped ADR 0001/0002/0005 contract foundation is approved and implemented.
Full runtime/provider/infrastructure implementation remains future work.**

## Recommendation

The proposed product brand is **Servinexa**, evolving from the existing Signal
Studio repository. [Product organization and deployment boundaries](servinexa-product-organization.md)
maps Studio, Connect, Runtime and future Network to the existing components and
bounded contexts. Prefer one monorepo; these names do not require new folders,
four services or four databases. Network is absent from MVP dependencies.

Retain the stack and useful authorization surfaces. Evolve the backend into a **modular
monolith with focused bounded contexts**, one deterministic experience runtime
and protocol/provider adapters. Customer/operator grants and router tests remain
distinct while sharing implementation libraries and PostgreSQL. Physical API
isolation is a trust-policy decision, not a mandatory deployment count.
Local proof may use embedded execution; the proposed request-billed GCP baseline
uses a private same-image task-handler role and SQL outbox/Tasks/Scheduler, not
perpetual polling inside the customer API.

**Pre-production revision:** the user confirms no production deployment/customer/
session compatibility obligation. Refactor the USSD-centric domain directly;
one canonical schema and one generic runtime replace it. No compatibility facade,
dual interpreter or mandatory old-menu reader is part of the target.
Reuse valuable safety algorithms/UI/transport, not the historical internal shape.

The core is domain-agnostic: no appointment/scheduling aggregate, special booking
API or vertical-specific adapter belongs in the required platform. Configurable
typed capabilities dispatch to approved HTTP integrations or allowlisted generic
platform operations. Bounded transformations/subflows/waits are reusable engine
primitives, not business-specific handlers. New business workflows must be
configuration changes, not core-code releases.

Existing `main.py:create_app` already separates routes and composes dependencies.
`domain`, `application`, `api` and `infrastructure` already express useful layer
boundaries. New context-owned ports should gradually replace the broad
`RelationalStore` dependency without moving SQL into domain logic.

## 1. System context

```mermaid
flowchart LR
    Author["Business author / developer"] --> Portal["Servinexa Studio: customer portal and configuration API"]
    Operator["Platform operator"] --> Admin["Operator administration"]
    Person["End customer"] --> Telco["Telco USSD gateway"]
    Person --> WhatsApp["WhatsApp provider"]
    Person --> Chat["Web Chat widget"]
    Telco --> Platform["Servinexa Connect + Runtime"]
    WhatsApp --> Platform
    Chat --> Platform
    Portal --> Platform
    Admin --> Platform
    Platform --> Business["Tenant-approved business systems"]
    Platform --> BusinessAuth["Business identity / authorization provider"]
    OIDC["Portal OIDC provider"] --> Portal
    OIDC --> Admin
    Platform -. "Reviewed authoring only" .-> AI["Explicitly selected AI provider"]
    Agent["Future Servinexa Network: approved agents / discovery"] -. "Opt-in, separately governed; not MVP" .-> Platform
```

The platform orchestrates; participating businesses remain authoritative for
accounts, eligibility, products and transaction outcomes. A gateway/account
address identifies a route, not proof of the end customer's business identity.

## 2. Containers and components

```mermaid
flowchart TB
    subgraph Frontends["Existing separately deployable Next.js frontends"]
        Portal["Customer portal: visual + structured authoring"]
        Admin["Operator portal: tenancy, verification and platform policy"]
    end
    subgraph Backend["Python/FastAPI codebase: modular monolith"]
        Control["Customer control-plane API"]
        Ops["Separate operator API surface"]
        Adapters["USSD / WhatsApp / Web Chat adapters"]
        Catalog["Experience and capability publication services"]
        Trust["Tenant, binding and business-principal policy"]
        Runtime["Deterministic transition runtime"]
        Jobs["Inbox processing / invocation / delivery workers"]
        Integration["Approved REST execution adapter"]
        GenericOps["Allowlisted generic operation implementations"]
        Control --> Catalog
        Ops --> Trust
        Catalog --> Trust
        Adapters --> Trust
        Adapters --> Runtime
        Runtime --> Catalog
        Runtime --> Jobs
        Jobs --> Runtime
        Jobs --> Integration
        Jobs --> GenericOps
    end
    Portal --> Control
    Admin --> Ops
    Backend --> DB["Shared PostgreSQL; SQLite locally"]
    Trust --> Private["Existing private verification document storage"]
    Integration --> Remote["Approved external business systems"]
    Jobs --> Adapters
```

Diagram boxes are logical responsibilities, **not requests for a container per
box** or product area. Customer/operator authorization and separate frontend
surfaces remain. The [GCP supplement](gcp-cost-optimized-architecture.md) proposes
one core API plus a private same-image task role; an operator-only private API
remains an explicit policy decision, not an automatic product microservice.
Gateway/worker splits require latency/load, trust or reliable-execution
justification and separate approval; they reuse the same monorepo/database.
New webhook/chat routes need explicit ingress approval; they must not be
exposed by widening the existing telco-only hostname indiscriminately.
Retain role-scoped routing, not fixed historical hostnames; proposed ingress can be separately
allowlisted paths or a dedicated hostname after routing/security review.

## 3. Bounded contexts

| Context                    | Owns                                                                        | Existing seam                                                                                                                 |
| -------------------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Organization and trust     | Tenants, portal memberships, verification, approvals, suspension            | `domain/apps.py:Customer`, onboarding/identity stores and operator APIs.                                                      |
| Service catalog            | Business applications and configurable versioned typed capabilities         | `UssdApplication`, embedded `Action`; registry dispatches approved HTTP or generic platform operations, not vertical modules. |
| Experience authoring       | Canonical graph, validation, drafts, visual/structured projections          | `MenuConfig`, menu editor/graph, configuration APIs.                                                                          |
| Release management         | Immutable artifacts/dependency manifest, approvals, environment pointers    | `Transaction.publish`, draft/version/audit history.                                                                           |
| Channel connectivity       | Provider/account bindings, normalization, rendering, receipts               | Existing XML-RPC adapter; new WhatsApp/Web Chat adapters.                                                                     |
| Conversation execution     | State, transitions, inbox, action journal, deadlines/history                | `SessionService`, claims/replays/session storage.                                                                             |
| Business integration       | Approved egress, credential resolution, encoding, mappings, delivery        | `ConnectorClient`, integration editor/tests, `DeliveryWorker`.                                                                |
| End-customer identity      | Business principals, assurance and authorization/handoff                    | New; deliberately separate from portal OIDC memberships.                                                                      |
| Operations and usage       | Scoped audit, usage, quotas, diagnostics, replay/dead-letter administration | Existing telemetry/outbox/record tables; extend.                                                                              |
| AI authoring assistance    | Reviewed proposals, provider contract and individual credit accounting      | `MenuAssistant`, `AssistantModel`, `CreditStore`; not runtime routing.                                                        |
| Discovery and agent access | Future opt-in listings and capability grants                                | New post-MVP context; consumes approved catalog, never private tenant data.                                                   |

Use synchronous application-service calls across contexts inside the monolith.
Use a transactional outbox for durable work; do not introduce a distributed
event bus just to enforce boundaries. Workers consume context-owned commands.

## 4. Core model and contracts

See [domain model](domain-model.md), [adapter contracts](channel-adapters.md)
and [experience definition](experience-definition.md) for proposed contracts.

The ownership chain becomes
`Tenant -> Application -> Experience -> Release`.
`Environment + ChannelBinding` selects the active release for **new**
conversations. A conversation pins that release, interpreter/schema version,
capability versions and non-secret integration revision. Live trust policy and
credential revocation are evaluated again at execution time.

Business capability contracts are channel-independent, typed and versioned.
An experience invokes a capability by reference with explicit inputs/outputs.
Channel affordances change rendering, not eligibility, authorization or effects.

Business-specific records and rules remain in tenant definitions/external
systems or separately approved optional extensions; their types are not required
core entities. [Capability contract proposal](../readiness/capability-contracts.md)
and [two-workflow proof](../readiness/mvp-scope.md) are architecture acceptance gates.

## 5. Deterministic execution flow

1. Authenticate adapter ingress; resolve trusted binding, tenant, application
   and environment. Validate size/provenance; do not trust tenant IDs in payloads.
2. Normalize input into an `InteractionEvent`. Persist a scoped inbox identity
   before acknowledging asynchronous provider traffic.
3. Claim a conversation with fenced ownership/optimistic revision. Deduplicate
   the event, load its pinned release, validate expected prompt/choice revision
   and establish current business-principal assurance.
4. Run a pure transition calculation over typed graph/state/input. Produce
   state updates, semantic outputs and capability-invocation commands.
5. For a capability, validate schemas, reauthorize and require confirmation when
   applicable. Persist stable invocation identity before external I/O. Execute
   via the approved REST adapter outside the transaction.
6. Persist a typed action outcome or `unknown` outcome, then resume the same
   deterministic graph from an internal result event. Retry only under the
   capability/receiver contract; never convert uncertainty to success.
7. Atomically commit state, handled-event marker and response-delivery intents.
   A renderer projects committed semantic output; delivery receipts update
   delivery state, not workflow success.
8. USSD returns a selected-carrier synchronous XML-RPC response within its approved
   budget. WhatsApp acknowledges durable ingress and delivers asynchronously;
   Web Chat uses idempotent HTTP commands and bounded event polling initially.

The runtime is deterministic given state, input, persisted action results and
explicit time events. External systems and delivery order are not inherently
deterministic. Timeouts are persisted scheduled events, not calls to wall-clock
time hidden inside transition logic.

USSD executes only capability paths proven compatible with its total time/size
budget. A slow asynchronous step needs an authored, approved fallback (such as
an accepted request/reference and later lookup), or publication to USSD is
rejected. Do not keep a USSD session open indefinitely or infer completion.

## 6. Persistence and integration

Retain SQLAlchemy Core/Alembic; retain selected valuable development data only
under an approved import/reset policy. Add focused tables after
approval for applications/bindings/environments, canonical releases, conversation
state/inbox, invocations, semantic outputs/delivery and business principals.
Use portable relational columns plus bounded JSON serialized in Text where
helpful; PostgreSQL-specific indexes may optimize production later.

Keep tenant/application/environment explicit on new records, use scoped unique
keys and foreign-key invariants, and verify all repository/worker access.
Development data may be exported/imported or reset only by explicit approval;
old tables/IDs are not architectural invariants. PostgreSQL row/advisory locks,
optimistic revisions and leases handle concurrency; SQLite remains local-only.
No Redis/Valkey service is in the initial GCP baseline. Reuse bounded in-process
immutable caching where safe; add distributed cache only for a measured need,
never as the conversation source of truth.

Reuse `ConnectorClient` request encoding, approvals, secret references, mappings
and safe testing. A capability invocation service supplies typed contracts,
business authorization, total budgets, stable invocation IDs and persisted
outcomes. New environment policy resolves credential aliases to approved
backend references without serializing secret values in releases.

Separate business-completion delivery from conversational response delivery.
Both reuse transactional enqueue/retry/dead-letter patterns with ownership
fencing. Exactly-once effects cannot be promised for an external business API
that does not honor the deduplication contract.

## 7. Security and privacy boundaries

Portal identities administer tenant resources; channel identities address
messages; business identities authorize business operations. These principals
are not interchangeable. Every capability invocation is authorized even if the
graph was previously published or the customer previously authenticated.

Bind confirmations to capability version, canonical arguments, principal,
conversation and expiry. Verify stale buttons/nonces, minimize PII in variables,
redact logs, separate environment secrets and block unsupported attachments or
arbitrary script execution. Preserve private verification storage and operator
separation. Future MCP scopes must not give agents portal-admin permissions.

Provider webhook verification authenticates the provider, not a customer's
account. Cross-channel handoff is explicit proof-based linking, never a merge by
phone number. Configure retention and consent; verification documents and
credentials do not enter AI prompts.

## 8. Deployment, scalability and operations

The 2026-11-08 [GCP deployment proposal](gcp-cost-optimized-architecture.md)
supersedes the earlier lean-VM starting recommendation: retain local-first
technical proof, then approved Cloud Run core/frontends/private task handler,
Cloud SQL, Tasks/Scheduler and essential storage/secrets/monitoring. No
Kubernetes, always-on worker or extra analytics/cache cluster is required.
Request-billed deployments cannot rely on the current lifespan polling loop.
Use database journals/leases and scheduled dispatch recovery, not in-memory-only
ownership. This is planning; current configuration remains unchanged.

Track channel ingress age, deduplication/conflicts, turn latency, invocation
latency/uncertainty, outbox backlog/retries, delivery status, publish/rollback
audit and scoped usage. High-cardinality tenant IDs belong in access-controlled
usage records, not unconstrained public Prometheus labels.

Launch requires measured carrier/provider budgets, load using isolated fixtures,
restore/recovery exercises, provider authorization and approved routing changes.
The checked-in single-VM recipe is not HA or proof of live infrastructure. The commercial proposal costs
dedicated SQL HA and vendor escalation, but approved SLO/region/restore evidence
is still required. Extract services only for demonstrated throughput, failure
isolation, independent release cadence or regulatory needs; preserve contracts.

## Approval gate

The architectural direction is accepted as the proposed baseline. Record scoped
contract/ADR decisions and explicit implementation permission using
[the final first-PR gates](../readiness/final-architecture-first-pr-review.md).
Data cutover, live channels, cloud resources and enterprise obligations require
their own later approvals; do not block isolated contracts on every launch choice.
