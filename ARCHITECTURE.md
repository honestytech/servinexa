# Architecture: configurable XML-RPC USSD orchestration

For the current Servinexa bootstrap/configuration structure and deployment
compatibility boundaries, see the [normalization guide](docs/readiness/product-identity-normalization.md).
The following is the historical Python/USSD architecture reference.

**As-is source/configuration reference; reviewed 2026-11-08.** This describes the
existing pre-production Signal Studio implementation, not target invariants or
verified production infrastructure. No production compatibility obligation
exists. Historical default-app namespaces, shortcodes and menu contracts below
may be replaced in explicitly approved Servinexa implementation.

Use [the source-grounded assessment](docs/product/current-state-assessment.md),
[Servinexa target](docs/architecture/target-architecture.md),
[GCP baseline](docs/architecture/gcp-cost-optimized-architecture.md) and
[final contract/first-PR review](docs/readiness/final-architecture-first-pr-review.md)
for the current evolution plan. The proposed baseline is accepted; formal ADR/
contract approval and implementation authorization remain separate.

## Scope and boundaries

The application owns the XML-RPC runtime and customer-service configuration.
An upstream USSD gateway sends one request for each user input. Business
applications remain authoritative for subscriber data, eligibility, products,
subscriptions and payments. No real business connector is enabled in the seed.

Observed upstream menu responses are the baseline; undiscovered actions are
explicitly disabled. Customer-defined changes are versioned publications, not
claims about the original endpoint.

## Customer-owned USSD application model

`Customer -> USSD application -> menu publications / drafts / sessions /
completion deliveries`. An application has a stable ID, customer owner,
friendly name, description, numeric short code and lifecycle status.

- A menu is identified by its short code, supplied as the XML-RPC
  `SERVICE_KEY` string.
- Each menu short code belongs to a customer.
- Incoming requests resolve the short code to its customer-owned published
  menu, rather than selecting a single application-wide menu.
- Drafts, publications, versions, sessions and completion deliveries must
  remain isolated by customer and short code. Existing sessions retain their
  original menu version and cannot switch customers or codes mid-session.
- An unknown code is rejected. Draft and paused applications reject new
  sessions; existing sessions and identical replays can finish using their
  pinned version. Nothing falls back to another application's menu.

### Customer self-service experience

Customers must be able to manage their assigned short codes through the
dashboard without writing XML, editing configuration files or changing backend
code:

- Show an easy-to-find "My apps" view with each assigned code, a friendly
  name, its status and the currently published menu version.
- Keep the selected short code visible throughout editing, preview, publishing
  and delivery monitoring so changes cannot accidentally affect another menu.
- Open a short code directly into its visual menu editor. Support editing text,
  choices, navigation, shared prices and approved application actions.
- Provide a phone preview, understandable validation errors and a reviewed
  draft-to-publication flow scoped to that short code.
- Make version history, restoration for review and completion-delivery status
  accessible from the same short-code workspace.
- Apply customer-scoped permissions on the server, not just by hiding controls.
  Customers cannot view or modify another customer's codes or configuration.

Managing an assigned code is distinct from allocating a telecom short code.
Creating an app registers its code in this platform only; it does not allocate
a carrier code or configure an operator's gateway. Customers must supply an
operator-assigned code. The numeric code cannot be silently renamed through
application settings.

The implemented assumptions are one or more applications per customer and
globally unique short codes. Telco-scoped uniqueness would require trusted
gateway/telco context in addition to `SERVICE_KEY`; the current seven-field
payload alone cannot distinguish the same code on different networks.

Customer role credentials select the owner on the server. The
`X-USSD-Application-ID` header selects the app for configuration APIs, but is
never trusted as proof of ownership. Versions, drafts, audit, active-session
counts and deliveries are scoped to that app. Protocol counters remain shared
current-worker counters and are labelled accordingly.

Application IDs namespace gateway session IDs and downstream idempotency keys.
The original gateway session ID remains available to business connectors.
The default 4308 application keeps its pre-existing session IDs for migration
compatibility; other internal IDs use a prefix forbidden in gateway IDs.
Additional customers receive explicit connector-host and secret-reference
allowlists, applied both during navigation and completion delivery.

Migration 0002 assigns the existing data to the default customer's active 4308
application, preserving published menus, drafts, session state and replays.

## Components

```mermaid
flowchart LR
    Customer["Customer Next.js"] --> CustomerAPI["Customer configuration and USSD API"]
    Operator["Operator Next.js"] --> OperatorAPI["Operator verification and credits API"]
    Gateway["Restricted XML-RPC gateway route"] --> CustomerAPI
    CustomerAPI --> DB["PostgreSQL versions, sessions, drafts and audit"]
    OperatorAPI --> DB
    CustomerAPI --> Outbox["Durable completion outbox"]
    Outbox --> Worker["Leased delivery worker"]
    Worker -. "Configured only" .-> Business["Approved business applications"]
    CustomerAPI -. "Optional" .-> Redis["Immutable menu cache"]
    CustomerAPI -. "Optional" .-> Tracing["OpenTelemetry exporter"]
```

See [DESIGN.md](DESIGN.md) for the current deployment and detailed Mermaid
sequence/state diagrams. Metrics and tracing support do not mean a
Prometheus/Grafana/Tempo stack or a production VM has been deployed.

## Backend layers

| Layer | Responsibility |
|---|---|
| `ussd_app/api` | XML-RPC parsing/serialization; authenticated JSON control APIs |
| `ussd_app/domain` | Validated menu graph, template rendering and navigation definitions |
| `ussd_app/application` | Session orchestration, application actions, AI proposals and delivery |
| `ussd_app/infrastructure` | Relational transactions and optional Redis cache |
| `ussd_app/main.py` | Dependency composition, lifecycle and health/metrics endpoints |

Business navigation contains no FastAPI or SQL statements. Database access is
isolated in the storage adapter. The same relational implementation supports
SQLite locally and PostgreSQL deployments. Separate services and external
business logic can evolve without embedding provider logic into menus.

## Configuration model

A publication includes:

- Menu nodes with exact text, visible choices and terminal status.
- Shared variable defaults such as prices, referenced through `{name}`.
- Approved application connectors with secret references.
- Named HTTP actions and JSON-pointer result mappings.
- Choice actions, node-entry actions, conditional routes and error destinations.
- Global completion actions and terminal-node completion actions.

Validation rejects unknown destinations/actions/variables, duplicate inputs,
unreachable menus, menus with no route to termination, oversized definitions,
unsafe connector URL shapes and non-idempotent mutating actions. Publishing
also checks deployment host approval. Disabled choices remain visible to
preserve captured menus but have no executable destination.

## Versioning and authorization

Publication inserts an immutable version. Active sessions bind that version
when initialized. Configuration and price changes therefore do not alter
in-progress flows.

Draft creation and publication carry an expected base version. Concurrent
edits cannot silently overwrite one another; stale publication returns 409.
Restoration means reviewing and publishing a previous definition as a new
version. Audit records track publications and draft source.

Production identity uses Google OIDC with independent portal clients and
customer-scoped invited memberships. Customer admins can publish/retry
deliveries, editors can create drafts/AI proposals, and viewers can inspect.
Operator access additionally requires a verified `honestytech.cd` email and an
explicitly allowlisted Google subject. Tokens stay in browser memory;
configuration secrets remain backend environment references. Development role
tokens are not a production authentication strategy.

## Request execution and concurrency

1. Validate all seven XML-RPC fields.
2. In a short transaction, verify mobile/session binding and sequence, return
   cached replays, or claim the request and load its pinned configuration.
3. Release the database transaction before any network application call.
4. Execute configured actions with stable idempotency keys, bounded I/O and
   response sizes; map data into declared variables and choose the next node.
5. In a second transaction, verify claim ownership, commit session state and
   cache the response. If terminal, enqueue completion actions atomically.
6. Return the XML-RPC response.

PostgreSQL advisory transaction locks serialize a given session's updates.
Other sessions proceed independently. SQLite uses short serialized write
transactions and is only the local-development option.

Duplicate input with the same sequence and payload returns the cached
response. A conflicting payload or skipped sequence is rejected. In-progress
duplicates wait briefly, then ask the gateway to retry. Failed action requests
retain their digest so a different input cannot replace a potentially
side-effecting operation. Abandoned claims have a five-minute lease; replay
uses the same downstream idempotency key after recovery.

Gateway retry policy must preserve session ID, sequence and complete payload.
The gateway's timeout should reflect configured synchronous application calls.
The layer does not hold a database transaction open while waiting on them.

## Completion reliability

The final response and outbox insert share one database transaction. Completion
actions cannot be lost between those commits. Workers claim one event in a
short transaction, perform I/O outside it, then record success or retry.

Attempts use exponential backoff and dead-letter after five failures.
Administrators may explicitly retry a dead-letter event. Every attempt keeps
the same downstream idempotency key. Leases allow a worker's abandoned event to
be recovered by another replica.

Delivery is **at least once**. Exactly-once business effects depend on the
receiving application deduplicating `Idempotency-Key`; merely declaring an
action idempotent cannot make a remote implementation so.

## AI-first, human-controlled

AI is part of the authoring workflow, not the live USSD hot path. An explicitly
configured OpenAI or private Ollama provider receives the current menu and requested edit, returns a structured
proposal, and undergoes graph/connector validation. It cannot enable an
unverified existing branch. Accepted proposals become drafts, never automatic
publications.

Model unavailability leaves published menus and live sessions unaffected.
Menu simulation does not call business applications, even when action hooks
are configured. Customer service can review a proposal and test navigation
before a publisher approves it. Real-application staging tests require approved
connectors and separate operational authorization.

## Scale and observability

- Stateless API replicas share PostgreSQL; versions and response caching make
  client retries deterministic. No load-balancer session affinity is required.
- Redis caches immutable version definitions and falls back to PostgreSQL when
  unavailable. It is not the source of session correctness.
- Each replica can deliver outbox events; leases coordinate claims.
- Structured logs contain request IDs, route templates, status and latency, not
  phone numbers, XML bodies, PINs, credentials or AI prompts.
- Prometheus measures HTTP outcomes/latency and distinct USSD protocol outcomes,
  so HTTP 200 XML-RPC faults are not mistaken for business success.
- OpenTelemetry spans cover navigation, application calls, AI and completion.
  Trace context follows the outbox; credential and message bodies are excluded.

Connection pools, synchronous call budgets, database indexes, gateway retries,
ingress limits and downstream capacity must be tuned together. There is no
universal throughput number inferred from the earlier remote load tests.

## Deployment and evolution

The repository supplies a VM/Compose/Nginx recipe, PostgreSQL/private-GCS
configuration and separately deployable customer/operator portal/API surfaces.
OIDC and protected configuration are implemented capabilities, not evidence of
live customer access, a provisioned bucket or production operation. Redis and
AI/observability services are optional source capabilities, not the proposed
Servinexa deployment floor.

The accepted proposed GCP direction is Cloud Run core/frontends plus a private
same-image task-handler role, Cloud SQL, Tasks/Scheduler and essential storage/
secrets/monitoring. Request-billed scale-to-zero cannot rely on the current
lifespan polling loop. Broader alerting, retention and measured SLO qualification
remain approved future work; health checks alone do not establish them.

Use Alembic revisions for schema evolution and review migrations before
deployment. CI runs lint/format, backend tests including PostgreSQL concurrency,
frontend tests/typecheck and a production frontend build. The source endpoint
is not contacted by CI.
