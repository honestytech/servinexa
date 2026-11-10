# Servinexa: open-source-first, cost-optimized GCP architecture

> Historical pre-TypeScript Cloud Run proposal and cost rationale. Its
> FastAPI/SQLAlchemy recommendations and pre-production baseline are superseded
> for current implementation by the [TypeScript architecture](../../ARCHITECTURE.md).
> The [accepted deployment](../deployment.md) is a Debian VM/Compose installation,
> not Cloud Run/Cloud SQL/Tasks. Preserve the alternatives below as planning
> evidence, not current deployment instructions or implementation status.

**Status: Proposed; analysis and planning only. Research snapshot: 2026-11-08.**

No application, dependency, schema, infrastructure, deployment or repository
change is authorized. The existing system is pre-production. These diagrams
describe a recommendation, not deployed resources. Studio, Connect and Runtime
remain logical boundaries within one monorepo/modular-monolith backend; Network
is excluded from the MVP. Arbitrary typed business workflows remain the product
model; no appointment module or channel-specific executor is introduced.

## Review package

| Requested deliverable                                    | Location                                                                                                                |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Recommended stack and minimum deployment                 | This document, sections below.                                                                                          |
| OSS alternatives, licenses, maturity and duplication     | [Open-source evaluation](open-source-evaluation.md).                                                                    |
| Minimum-cost and enterprise diagrams                     | This document, two Mermaid diagrams.                                                                                    |
| A/B/C itemized costs and low/high configurations         | [Monthly cost model](../readiness/gcp-monthly-cost-model.md), [planning workbook](../readiness/gcp-cost-workbook.json). |
| Official prices, free tiers and evidence limits          | [Pricing register](../readiness/gcp-pricing-register.md).                                                               |
| Security/reliability tradeoffs and deferred technologies | This document and the OSS evaluation.                                                                                   |
| Cost governance, evolution and incremental effort        | [Governance and delivery plan](../readiness/gcp-governance-and-delivery.md).                                            |
| Updated ADR/technology proposals                         | Existing ADRs 0001-0009 retain identifiers/statuses; technology decisions below.                                        |

## 1. Final recommended stack

| Area                   | Recommendation                                                                                                                                                                 | Existing evidence / necessary change                                                                                                                                                                           |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Studio and operator UI | Retain Next.js, React, TypeScript, Fluent UI v2; retain React Flow for graph authoring.                                                                                        | `web/package.json`, `admin-web/package.json`; `web` authoring components `MenuEditor`/`MenuGraph`. A graph editor is not a workflow runtime.                                                                   |
| Backend                | Retain FastAPI/Pydantic, SQLAlchemy Core, HTTPX and Alembic. One generic deterministic interpreter with JSON-Schema-compatible versioned definitions.                          | `ussd_app/main.py:create_app`, `domain/menu.py:MenuConfig`, `infrastructure/store.py:RelationalStore`, `application/connectors.py:ConnectorClient`; canonical contracts/runtime are proposed, not implemented. |
| Durable data           | PostgreSQL, explicit tenant/environment keys, inbox, fenced conversation state, invocation journal and transactional outbox. SQLite only for local tests/development.          | Reuse relational persistence and terminal outbox mechanisms, not phone/sequence or menu-only schema assumptions. No Redis as state authority.                                                                  |
| Compute                | Request-billed Cloud Run: one core API with co-located adapters, two existing frontends, private task-handler deployment from the same backend image/codebase.                 | Containers and separate portals already exist; actual Cloud Run/IAM/role wiring is future work. The private handler is a deployment role, not a fourth backend product or separate database.                   |
| Async delivery         | Cloud Tasks authenticated HTTP push, plus a small Cloud Scheduler reconciler/sweeper. SQL remains authoritative.                                                               | Existing `DeliveryWorker.once` is reusable effect/delivery logic; lifespan polling must not be relied on under request billing.                                                                                |
| Database hosting       | Local PostgreSQL first; shared Cloud SQL only for disposable/noncritical testing; dedicated Cloud SQL for a real pilot; dedicated HA when commercial SLO/recovery requires it. | Retain SQLAlchemy/Alembic rather than changing databases to seek a misleading free tier.                                                                                                                       |
| Files/secrets          | Private regional Cloud Storage; Secret Manager; runtime service accounts/ADC, no long-lived service-account keys.                                                              | Existing GCS document transport and approved connector-secret boundaries can be reused.                                                                                                                        |
| Observability          | Existing OpenTelemetry; Cloud Logging/Monitoring, built-in metrics and bounded trace sampling.                                                                                 | No self-hosted monitoring cluster. Tenant cost detail belongs in a scoped usage ledger, not unbounded metric labels.                                                                                           |
| Engineering            | Retain Docker, GitHub Actions, Ruff, pytest, Vitest and Playwright; add OpenTofu only to an explicitly approved infrastructure PR.                                             | `Dockerfile`, requirements files, frontend manifests, `.github/workflows/ci.yml`. CI exists; automated cloud CD/IaC does not.                                                                                  |
| Optional components    | No Redis/Valkey, Pub/Sub, Temporal, Kafka, Kubernetes, dedicated analytics database or Network deployment by default.                                                          | Add only against a measured problem, with an owner and a separately approved cost/reliability case.                                                                                                            |

## 2. Repository-grounded suitability and gaps

The comprehensive [as-is assessment](../product/current-state-assessment.md)
and [current-to-target mapping](current-to-target.md) remain authoritative for
implemented behavior. The current container/VM configuration is evidence of
deployment capability, not proof of production customers or an achieved SLO.

| Current implementation                                                                             | GCP implication                                                                                                                                   | Proposed action after approval                                                                                                                                                                |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ussd_app/main.py:create_app`, lifespan's nested `deliveries()` calling `DeliveryWorker.once`      | Request-billed containers need not receive CPU between requests; scale-to-zero stops a polling loop. A warm instance does not fix CPU suspension. | Disable lifespan delivery polling in the serverless deployment role; private HTTP handlers perform bounded, durably journaled work during requests. Scheduler closes undispatched/timer gaps. |
| `store.py:RelationalStore.__init__` uses `pool_size=20,max_overflow=20` for PostgreSQL             | Up to 40 connections per ASGI process; horizontal scaling/revisions can exhaust a small database.                                                 | Explicit small pools, zero overflow, bounded service/process/revision counts and acquisition timeouts; do not treat the Cloud SQL Auth Proxy/connector as a pooler.                           |
| Store initialization uses `metadata.create_all`                                                    | Cold-start DDL conflicts with least-privilege database identities and controlled migrations.                                                      | A separately authorized Alembic migration job and migration role; application startup validates compatibility without DDL authority.                                                          |
| `web/next.config.ts`, `admin-web/next.config.ts`: standalone output and `/backend` server rewrites | Existing frontends are not static-export drop-ins. Firebase Hosting cannot supply Next.js server rewrites.                                        | Start with existing standalone frontends on Cloud Run. Evaluate static conversion separately; no automatic file/config changes.                                                               |
| `operator_main.py` selects an operator-only surface and disables its worker                        | Operator/customer authorization is valuable, not legacy debt.                                                                                     | Preserve distinct router/grant tests even if core API deployments are consolidated. An operator-only private deployment is justified if policy requires stronger network isolation.           |
| `ConnectorClient` bounds HTTPX calls, approved hosts/secrets and sanitized output                  | Good reusable Connect transport; not a durable orchestration/journal system.                                                                      | Retain transport protections; journal outcomes, cumulative time budgets, provider idempotency and live authorization in Runtime.                                                              |
| Existing AI proposals, validation, reservations and human-reviewed drafts                          | No inference cost is needed for navigation.                                                                                                       | Preserve optional authoring only; tenant limits and canonical-schema review, not a new mandatory AI service.                                                                                  |
| Existing CI covers backend/PostgreSQL and customer UI                                              | Cloud deployment, operator build/onboarding gates, IAM, rollback and cost smoke tests are not established.                                        | Extend reviewed CI after approval; do not confuse an existing passing build with production qualification.                                                                                    |

## 3. Minimum viable deployment

```mermaid
flowchart LR
  People["Business authors and operators"] --> UI["Two Next.js Cloud Run frontends<br/>min 0; distinct authorization"]
  Users["USSD / WhatsApp / Web Chat users"] --> Providers["Carrier / Meta or approved BSP / browser"]
  Providers --> Core["Cloud Run FastAPI core<br/>Studio + Connect adapters + Runtime<br/>one backend codebase"]
  UI --> Core
  Core --> SQL["Cloud SQL PostgreSQL<br/>state + inbox + journal + outbox"]
  Core --> External["Approved business REST systems"]
  Core --> Tasks["Cloud Tasks<br/>scoped work references"]
  Tasks --> Worker["Private Cloud Run handler<br/>same backend image; min 0"]
  Scheduler["Cloud Scheduler<br/>bounded sweeper / cleanup"] --> Worker
  Worker --> SQL
  Worker --> Tasks
  Worker --> External
  Core --> Files["Private Cloud Storage"]
  Core --> Secrets["Secret Manager"]
  Worker --> Secrets
  Core --> Telemetry["Logging / Monitoring / OpenTelemetry"]
  Worker --> Telemetry
```

Four Cloud Run service roles are the initial recommendation: two frontends,
one core API and one private handler. They share one backend repository/database,
not four product microservices. A combined frontend bundle is not required;
rebuilding the existing customer/operator boundary merely to save a near-zero
idle frontend bill would add risk. Artifact Registry and approved CI/IaC manage
images; they are supporting services, not extra application contexts.

Keep adapters inside the core initially: synchronous USSD avoids a needless
gateway-to-core hop. Separate a channel gateway only for demonstrated carrier
latency/capacity, webhook flood containment, provider IP restrictions, independent
release needs or regulatory isolation. An independent gateway without those
requirements duplicates warm compute, auth and network failure modes.

The public core must authenticate control APIs, validate provider signatures/
credentials and resolve bindings server-side. Cloud Run IAM is service-level:
a public API cannot make just `/internal/tasks` private through IAM. Therefore
the task endpoint belongs to a separate **private deployment role**, with the
Cloud Tasks OIDC service account granted invoker access. Its handler loads the
tenant/environment/invocation from SQL, rechecks live policy and rejects task-body
scope overrides. Do not mount public customer/gateway/admin routers there.

## 4. Enterprise-ready, not prematurely distributed

```mermaid
flowchart TB
  Channels["Verified channel ingress and authenticated portals"]
  subgraph Region["Approved GCP region: residency and measured latency gate"]
    Core["Cloud Run core / co-located channel adapters<br/>bounded autoscaling; measured warm capacity"]
    UI["Two Cloud Run frontends<br/>or separately approved static Hosting"]
    Tasks["Cloud Tasks<br/>bounded retries/rate/concurrency"]
    Private["Private task handler / reconciler<br/>same backend; fenced execution"]
    DB["Dedicated Cloud SQL Enterprise HA<br/>primary + standby; private connectivity"]
    Backup["Backups / PITR<br/>approved retention and restore evidence"]
    Storage["Private regional object storage<br/>lifecycle; legal holds where required"]
    Secret["Scoped Secret Manager + workload identities"]
    Observe["Redacted logs, traces, SLOs and cost alerts"]
    Scheduler["Scheduled outbox/timer recovery"]
  end
  Channels --> Core
  Channels --> UI
  UI --> Core
  Core --> DB
  Core --> Tasks
  Tasks --> Private
  Scheduler --> Private
  Private --> DB
  Private --> Tasks
  DB --> Backup
  Core --> Storage
  Core --> Secret
  Private --> Secret
  Core --> Observe
  Private --> Observe
  Ops["Staffed on-call + proposed Enhanced Support<br/>runbooks and approved incident authority"] --> Observe
  Backup -. "Restore drill / separately priced regional DR if required" .-> DR["Recovery target approved before enterprise contracts"]
```

HA is zonal resilience, not automatic cross-region disaster recovery. The
commercial cost case assumes a signed target compatible with regional HA and
tested backup/PITR recovery, **not a sub-minute regional RTO**. If the approved
contract requires a second-region live replica, failover routing, extra database,
warm gateway, private operator backend, WAF/load balancer or static provider
egress IP, recost that topology before approval. None is silently included here.

Current Cloud SQL SLA excludes shared-core and single-zone instances. Provider
SLA coverage/credits, maintenance exclusions and support response targets do not
become Servinexa availability or restoration guarantees. An HA database still
needs application fencing, retry classification, connection recovery and tested
effect reconciliation. Enhanced Support supplies vendor escalation, not our
on-call staff or tenant support.

## 5. Reliable scale-to-zero execution

1. Validate a channel event and trusted binding; commit inbox deduplication,
   deterministic state revision, invocation identity and outbox record together.
2. Synchronous USSD returns a committed, bounded semantic response. Only safe
   operations within the selected carrier's total response budget run inline.
   Authored pending/error behavior must fit the channel; Cloud Tasks dispatch
   latency is never a synchronous USSD dependency.
3. After commit, attempt to create a task with a stable work identity. SQL commit
   and Cloud Tasks creation are not atomic; a scheduled, indexed sweeper recovers
   commits whose dispatch failed or whose process died.
4. A private task handler claims a SQL lease/revision, rechecks authorization,
   performs bounded external I/O outside database transactions, and commits its
   journal/output/outbox outcome under fenced ownership. ACK only after durable
   handling. Recoverable transport failures may be retried; ambiguous external
   effects become `unknown`, not silently successful or blindly repeated.
5. The journal, not queue retention or a task name, controls replay, business
   idempotency, cancellation, exhausted retries, dead letters and reconciliation.
   Provider callbacks are separately authenticated and deduplicated.

Cloud Tasks is at-least-once and can duplicate. Its current deduplication window
is up to 24 hours, task retention 31 days and future scheduling limit 30 days;
HTTP dispatch deadlines cap at 30 minutes. Longer product deadlines live in SQL
and are materialized when within the queue window. These are platform limits,
not proposed workflow wait entitlements. Exhausted/deleted tasks cannot erase
the business journal. A one-minute sweeper is a modeled recovery assumption,
not a guaranteed one-minute completion SLA.

This replaces no production legacy runtime. One canonical schema and one engine
are still proposed; no dual engine, facade or mandatory old-menu reader returns.

## 6. Sizing, cold starts, connections and network

| Role            | Initial sizing hypothesis                                                                   | Scaling hypothesis                                                   | Qualification                                                                                                                                                 |
| --------------- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Core API        | 1 vCPU / 1 GiB, one ASGI process, concurrency 16                                            | Development min 0/max 1; pilot min 1/max 3; commercial min 3/max 10  | Measure RSS, event-loop blocking, cold/warm p95/p99, DB contention and selected carrier end-to-end deadline. A 512 MiB core is a later measured optimization. |
| Private handler | 1 vCPU / 512 MiB, concurrency 8                                                             | min 0; max 1/2/4 for dev/pilot/commercial                            | Bound payloads and HTTP timeouts; increase memory if retained libraries require it. Queue rate/concurrency must fit database and vendor limits.               |
| Each frontend   | 1 vCPU / 512 MiB, concurrency 40                                                            | min 0; maximum 1/2/3 per frontend                                    | Measure build/runtime RSS; set actual container port/health probes after approval. Long-lived WebSockets are not in the baseline cost model.                  |
| PostgreSQL      | Local/test shared; pilot dedicated 2 vCPU/8 GiB; commercial same dedicated capacity with HA | Storage growth and connection limits monitored, not assumed infinite | Inspect actual supported configuration/max connections/IOPS and verify restore/failover under load.                                                           |

These are proposed starting points, not applied configuration or proven capacity.
Cloud Run minimum instances reduce cold starts but can restart; even three warm
instances do not guarantee zone placement or carrier latency. Current guidance
recommends considering at least three minimum instances for high availability.
Startup CPU boost can help after measuring import/container costs, but its extra
billable CPU belongs in the startup allowance. Avoid keeping both an extracted
gateway and core warm unless the measured topology needs it.

Keep Cloud Run, SQL, tasks, images and buckets regional. `us-central1` is only a
pricing reference, not a DRC latency/data-residency recommendation. Compare
Johannesburg and suitable European regions against carrier RTT, provider support,
legal transfer restrictions, service availability and their own SKUs.

Use managed Cloud SQL connectivity/short-lived workload authentication. For a
noncritical pilot, authenticated encrypted Cloud SQL public-IP connectivity
without broad authorized networks avoids an always-on VPC connector. For a
commercial private-IP requirement, prefer Direct VPC egress with private-range
routing over an always-on connector; leave public provider traffic on normal
egress. A provider-required fixed outgoing IP may require Cloud NAT/all-traffic
routing and an additional quote. Do not open PostgreSQL to the Internet.

Start with SQLAlchemy `pool_size=2,max_overflow=0` **as a proposal**, bounded
acquisition and one process. For the commercial API max 10 and worker max 4:
`2 revisions x (10 x 2 + 4 x 2) = 56` potential application connections.
Add migration, monitoring, admin and recovery reserve; fit the observed usable
DB limit. More ASGI processes, rollouts or operator backend replicas multiply
that number. Frontends have no SQL pool. PgBouncer is justified only if measured
connection churn/capacity needs it; its serverless sidecar alone does not create
a central fleet-wide pool.

## 7. Static hosting decision

[Next.js static export](https://nextjs.org/docs/app/guides/static-exports)
explicitly excludes server rewrites and other server-only features. A safe
assessment must inventory cookies/SSO, route handlers, server actions, dynamic
rendering, image handling and the API origin/proxy path in **both** portals.
Browser-callable APIs need explicit CORS, CSRF/origin controls, authorized token
handling and unchanged customer/operator boundaries. A private operator API
needs an authenticated server proxy or another approved access design.

Classic Firebase Hosting can be cheaper for an approved static frontend;
Firebase **App Hosting** is not the same free/static product and adds underlying
Cloud Run/build charges. Do not move files or change output/rewrite configuration
now. Retain Cloud Run standalone until a measured, security-reviewed static
conversion saves more than its one-time engineering cost.

## 8. Technology decision proposals

These are review labels, **not additional ADR numbers or accepted decisions**.

| Label   | Recommendation / approval question                                                                         | Existing ADRs          |
| ------- | ---------------------------------------------------------------------------------------------------------- | ---------------------- |
| GCP-T01 | Retain installed OSS stack; own small typed deterministic interpreter, not another workflow platform.      | 0001, 0002, 0004, 0005 |
| GCP-T02 | Request-billed Cloud Run with co-located channel adapters and a private same-image task-handler role.      | 0001, 0003, 0004, 0007 |
| GCP-T03 | Cloud Tasks + SQL outbox/journal + Scheduler; no background lifespan polling dependency.                   | 0004, 0006             |
| GCP-T04 | Managed dedicated SQL for real pilot; HA/retention/recovery topology gated by commercial targets.          | 0006, 0007             |
| GCP-T05 | Cloud Run frontends initially; Firebase static conversion only by separate feasibility/security approval.  | 0001, 0003, 0007       |
| GCP-T06 | OpenTofu + protected CI/workload identities; controlled Alembic migration role, no startup DDL.            | 0001, 0006, 0008       |
| GCP-T07 | Thin OTel/GCP monitoring and first-party tenant usage ledger; no separate analytics/flags cluster.         | 0006, 0007             |
| GCP-T08 | Optional reviewed AI authoring with tenant reservations and real token metering; no GPU/runtime inference. | 0009                   |

Recheck the [pricing register](../readiness/gcp-pricing-register.md), license
inventory, provider permissions and staffing before accepting any implementation
or enterprise deployment proposal.
