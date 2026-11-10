# Servinexa product organization and deployment boundaries

**Current operating boundary:** Servinexa is deployed at
https://servinexa.honestytech.cd with Google authentication and restricted,
capability-free production Web Chat. The [OS guide](../deployment.md) owns the
accepted release and exact infrastructure identities.
Studio remains on GCP; optional customer-premises placement concerns only Runtime,
whose delivery/package remains unimplemented. See
[environments and placement](../environments-and-runtime-placement.md) for
source-vs-live status, workspace verification and promotion boundaries.

The dated assessment below preserves pre-TypeScript, predeployment source and
approval evidence. Its Python composition, proposed branding, no-production
assumptions and Cloud Run baseline are historical, not current operating claims.

**Direction accepted as the proposed baseline; recorded ADR/contract approval
and implementation authorization remain separate. Reviewed 2026-11-08.**

## Direction and naming boundary

The existing Signal Studio repository will evolve into **Servinexa**. Prefer one
monorepo, the existing technology stack and a domain-agnostic modular monolith.
Studio, Connect, Runtime and Network name logical product capabilities, not four
services, repositories, databases, package directories or mandatory deployments.
Do not rearrange files to match these names.

`servinexa.com` is **reported available by the user**, not independently verified
or registered by this assessment. Availability, registration and trademark review
remain separate owner actions. No DNS, hostname, OAuth callback, application
branding, repository name or deployment configuration changes are authorized.
Current source names and historical assessment evidence remain Signal Studio.
The user confirms no production deployment/customer/session compatibility
obligation. Refactor the pre-production core directly; useful existing features
do not require a facade, dual runtime or old-schema support.

## Product areas

| Area              | Responsibility                                                                                                                                                                | Boundary                                                                                                                                                          |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Servinexa Studio  | Visual/structured design, configuration, validation, simulation, drafts, versioning, publication and reviewed AI authoring.                                                   | Produces approved definitions; does not execute business effects during saving/preview or confer end-customer authority.                                          |
| Servinexa Connect | USSD, WhatsApp, Web Chat and future transport adapters; business integration bindings, credential resolution, safe HTTP encoding, webhook verification and delivery receipts. | Translates authenticated ingress and typed execution/delivery commands; does not own workflow branching or infer successful effects.                              |
| Servinexa Runtime | Channel-independent interpretation, capability contracts/policies, typed state, business-principal authorization, invocations, timers, retries, compensation and recovery.    | One generic engine; business types/names are configuration. No required vertical module or engine per channel.                                                    |
| Servinexa Network | Future opt-in business discovery, approved service publication for discovery and scoped AI-agent interoperability.                                                            | Post-MVP consumer of approved, explicitly opted-in metadata/contracts; not the private application catalog, runtime registry or ordinary Studio publication path. |

Tenant governance, operator administration, audit, usage, retention and operational
security are shared concerns, not a fifth customer product or privileges granted
automatically by an area name. Preserve the separately authenticated operator
surface. Existing reviewed authoring AI belongs to Studio; it does not require
Network or future agent access.

## Existing components and proposed bounded contexts

Paths below are existing repository seams, not proposed file moves. Context names
are retained from [target architecture](target-architecture.md).

| Existing / proposed context | Primary product responsibility and collaboration                                                                                 | Existing component evidence / proposed extension                                                                                                                                     |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Organization and trust      | Shared governance; Studio administration, Connect binding checks, Runtime execution checks.                                      | `ussd_app/domain/apps.py:Customer`, onboarding/identity stores, operator APIs; extend scoped membership/policy without merging trust surfaces.                                       |
| Service catalog             | Runtime owns typed executable capability contracts; Studio configures/reviews them; Connect supplies approved bindings.          | `UssdApplication` and embedded `Action`; proposed generic registry. This private catalog is not Network discovery.                                                                   |
| Experience authoring        | Studio owns authoring; Runtime validates canonical execution semantics.                                                          | `ussd_app/domain/menu.py:MenuConfig`, `web/components/dashboard.tsx`, configuration APIs; extend one canonical graph, not another source of truth.                                   |
| Release management          | Studio owns review/publication/activation; Runtime pins releases; Connect checks channel compatibility.                          | `ussd_app/infrastructure/store.py:Transaction.publish`, versions/drafts/audit; proposed dependency-pinned releases.                                                                  |
| Channel connectivity        | Connect owns ingress/projection/receipts; Runtime owns committed transitions.                                                    | `ussd_app/api/gateway.py:ussd`; proposed WhatsApp/Web Chat contracts. Refactor rendering/validation into provider codecs over one generic runtime.                                   |
| Conversation execution      | Runtime owns state, inbox semantics, invocation journal, deadlines and recovery.                                                 | `ussd_app/application/ussd.py:SessionService`, session/replay/claim storage; generic engine replaces this pre-production executor.                                                   |
| Business integration        | Connect owns transport/credentials/mappings; Runtime owns invocation policy, intent and outcome.                                 | `ussd_app/application/connectors.py:ConnectorClient`, integration editor/tests, `application/delivery.py:DeliveryWorker`; split responsibilities logically, not by moving files now. |
| End-customer identity       | Runtime owns business assurance/resource authorization; Connect supplies channel provenance; Studio administers approved policy. | New business-principal context; existing portal OIDC is not business authentication.                                                                                                 |
| Operations and usage        | Shared; Runtime effect/turn records, Connect provider delivery/cost attribution, Studio/operator administration.                 | Existing telemetry/outbox/record tables; proposed scoped ledgers, retention and recovery controls.                                                                                   |
| AI authoring assistance     | Studio owns reviewed suggestions and existing individual credit accounting.                                                      | `MenuAssistant`, `AssistantModel`, `CreditStore`; deterministic execution remains independent of AI availability.                                                                    |
| Discovery and agent access  | Network, future only; consumes opt-in approved metadata and invokes authorized generic contracts.                                | No implemented discovery context established. Separate later review, consent, grants and lifecycle required.                                                                         |

The same public business operation may be configured in Studio, transported by
Connect and authorized/executed by Runtime. That collaboration is not duplicate
ownership of its workflow or a reason to create three implementations.

## Logical modules versus deployment units

A logical module defines ownership and allowed dependencies. A deployment unit
defines process lifecycle, secrets, ingress, scaling, release and failure domain.
One unit can contain several modules; the same module can appear in more than
one role-scoped unit built from the monorepo. Independent processes can share
PostgreSQL and versioned libraries without becoming independently owned
microservices/databases.

**Composition verified in the original assessment:** customer and operator Next.js frontends and
FastAPI surfaces are separately deployable. `ussd_app/main.py:create_app`
selects router surfaces; `operator_main.py` disables the worker. Completion
delivery currently runs inside the customer API lifespan, not as a standalone
worker. Deployment files describe a lean shared-VM/shared-PostgreSQL arrangement;
this is not verified enterprise high availability.

| Deployment candidate               | Initial recommendation / justification                                                                                                                                                            | Extraction gate and obligations                                                                                                                                                                                                 |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Customer and operator portals/APIs | Retain two frontends and distinct grants/router tests; the GCP proposal starts with one core API. Current separate API entry points remain reusable, not mandatory deployments.                   | A private operator API is a separately approved trust/topology decision with additional cost; never weaken authorization to consolidate.                                                                                        |
| USSD synchronous gateway           | Reuse useful in-process transport composition over the generic runtime; no legacy route/executor parity obligation. Separate ingress rules alone do not require another process.                  | Dedicated gateway requires demonstrated latency/concurrency/trust isolation; benchmark added hops against the carrier budget.                                                                                                   |
| WhatsApp/Web Chat ingress          | Start with role-scoped routes and independent rollout controls in the shared codebase.                                                                                                            | Dedicated ingress deployment can be justified by untrusted public traffic, separate credential/egress policy, burst/load or failure containment. Authenticate and durably enqueue before ACK; expose no portal/operator routes. |
| Invocation/timer/delivery workers  | Embedded execution is suitable only for local proof or an explicitly CPU-funded worker. The GCP baseline uses private same-image Cloud Run handlers with Tasks/Scheduler and SQL outbox recovery. | Request-billed scale-to-zero and service-level IAM justify this role split now; future wiring needs explicit approval, scoped secrets, fencing, bounded work and recovery tests. A permanent polling worker is not the default. |
| Network                            | No MVP deployment, database, endpoint or runtime dependency.                                                                                                                                      | Later opt-in discovery/agent workloads may justify independent security or scaling, but need separate scope, ADR review and deployment authorization.                                                                           |

Separating workers does not automatically isolate shared persistence or prove an
enterprise SLO. Concurrency limits and provider quotas remain aggregate across
replicas. Use one controlled migration owner and pinned releases. Safe overlapping
reader/job versions become requirements for actual future deployed work, not a
reason to keep the pre-production USSD executor. Do not have every process
independently alter schemas on startup. [The GCP proposal](gcp-cost-optimized-architecture.md)
defines that proposal's deployment-role baseline and conditional HA/recovery costs.

A true service extraction with an independently owned data model/API is a
separate decision; do not introduce network RPC, a broker, Kubernetes or four
databases merely to enforce product labels. Approved local calls and durable
relational commands remain the modular-monolith default.

## Network exclusion and dependency direction

Studio -> approved definitions/releases; Connect -> canonical ingress and
execution/delivery ports; Runtime -> typed contracts/state and approved Connect
transport; Network later -> explicitly public projections and authorized ports.
The initial runtime, private capability registry, publishing, identity and
channel routing must all work with Network absent/disabled.

MVP acceptance requires the two configuration-only workflows, all three channel
contracts and functional safety without loading a Network module, querying
discovery or acquiring an agent credential. Future Network does not grant business
authorization, share cross-channel conversations or publish private tenants by
default. No Network effort is included in the MVP estimate.

## Identifier and approval continuity

Retain ADR 0001-0009, S01-S24 and separately proposed NEW-01-NEW-09 identifiers.
ADR 0001 records modular-monolith/deployment intent; the other existing ADRs keep
their subject boundaries, not one ADR per brand area. No new ADR/story identifier
or issue is created by this mapping. All nine ADR statuses remain Proposed.
See [delivery gates](../readiness/delivery-gates-and-estimates.md) and
[canonical first-PR review](../readiness/canonical-first-pr-proposal.md) for separate approvals.
