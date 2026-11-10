# ADR 0001: Evolve a modular monolith

**Status: Proposed. Date: 2026-11-07.**

## Context and evidence

`ussd_app/main.py:create_app` composes shared domain/application/infrastructure
modules and selects customer/operator routers. `operator_main.py` already creates
an operator-only surface. Compose supports separate portals/API deployments;
the current lean deployment does not require independent services for every
domain capability.

## Proposed decision

Retain Python/FastAPI and the existing frontend/database stack. Establish the
bounded contexts in [target architecture](../target-architecture.md) within one
backend codebase. Preserve customer/operator authorization and frontend
boundaries; backend deployment isolation is an explicit trust-policy decision.
Use focused ports/repositories, dependency injection and durable database
journals/outboxes with separately selected queue transport.

Core bounded contexts are domain-agnostic. No appointment/scheduling or other
vertical module is a mandatory dependency; optional providers sit behind generic
contracts. Prove two configured workflows without core source changes.

Do not introduce Kubernetes, a broker or a microservice per adapter/context.
The architecture is a modular monolith even when the same code is deployed
with separate trust surfaces or a worker is later run independently.

## GCP cost-optimized amendment (2026-11-08; Proposed)

Use the [GCP architecture](../gcp-cost-optimized-architecture.md) as the proposed
deployment decision: existing standalone frontends and one FastAPI core on
Cloud Run, with co-located adapters and a private task-handler role from the
same backend image. SQL journal/outbox plus Cloud Tasks/Scheduler replace an
assumption of perpetual in-process polling. This remains one monorepo/modular
monolith, not a service/database for each product area. No Redis, Kafka,
Kubernetes, Network service or analytics cluster is required initially.

OpenTofu/managed SQL/support are costed future decisions, not implemented
dependencies. Optional gateway/private operator extraction and static Hosting
need explicit latency/security/TCO evidence. Single-zone/shared SQL does not
establish enterprise availability; review the HA/recovery and staffing quote.

Servinexa Studio, Connect, Runtime and future Network are logical product areas.
Prefer one monorepo; do not rename/move source or create a service/database per
area. The [product/deployment mapping](../servinexa-product-organization.md)
preserves customer/operator grants and frontend boundaries, not a mandatory
separate API deployment count, and defines evidence gates for
separating public channel ingress or asynchronous workers from the same codebase.
Network is post-MVP and cannot be a dependency of the private registry/runtime.
Product-direction alignment is recorded separately from formal ADR acceptance;
this ADR remains Proposed and does not authorize implementation.

## Alternatives

Microservices now offer isolation but introduce distributed transactions,
operations/cost and contract migration before bottlenecks are known. A new stack
does not solve domain coupling. Keeping all changes in the existing broad
`RelationalStore` indefinitely is cheaper initially but weakens context boundaries.

## Consequences and acceptance

Lowest-risk reuse, fewer deployment changes and local contract calls; module
boundaries require discipline and tests. Shared failure domains remain.
Accept after reviewing context ownership and functional safety gates. The user
confirms pre-production: no legacy facade, dual runtime or schema preservation
is required. Breaking internal/domain/schema changes may be approved when useful.
Extract services only when measured throughput, regulatory isolation, independent
release cadence or failure containment justifies the cost.
