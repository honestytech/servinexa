# Servinexa GCP cost governance and implementation evolution

**Status: Proposed. Planning only; no implementation, account, billing,
infrastructure or deployment changes authorized. 2026-11-08.**

Companion documents: [architecture](../architecture/gcp-cost-optimized-architecture.md),
[OSS evaluation](../architecture/open-source-evaluation.md),
[official pricing](gcp-pricing-register.md) and [scenario costs](gcp-monthly-cost-model.md).
All original S01-S24, NEW-01-09 and ADR 0001-0009 identifiers remain intact.

## 1. Cost controls without false spending guarantees

| Control | Proposed baseline | Boundary / owner |
|---|---|---|
| Billing budgets/alerts | Illustrative resource/support planning budgets: development $10/month, pilot $175, commercial $650; alert at 50/80/100% and forecast exceedance. Provider/AI budgets separate. | Finance/operations approves actual limits/account allocation. **Alerts are notifications, not hard caps**; no automatic production shutdown. Other organization usage affects credits/support. |
| Cloud Run | Proposed per-role min/max/memory/concurrency in architecture; bound processes and revision overlap; no GPU/default always-on worker. | Operations owns resource ceilings and measured capacity. Max instances can be exceeded transiently; ingress and other services still cost. Not a guaranteed invoice cap. |
| SQL | Small measured pools, zero overflow, connection reserve; storage-growth alerts and owner-approved capacity changes. | DB owner tests failover/restore and growth. Stopping SQL still bills storage; auto-growth needs forecasts, not an assumption of bounded spend. |
| Tasks | Separate workload classes if needed; bounded rate/concurrency, task envelope <32 KiB, controlled retry deadlines and journal attempt budgets. | Runtime/integration owners prevent a tenant/provider outage from creating retry storms. Queue retries are not a substitute for application idempotency or fairness. |
| Tenant conversation/message quotas | Versioned tenant/environment allowance; atomic admission/reservations after event deduplication, warnings, explicit grace/overage and cancellation rules. | Product/finance must approve quantities and pricing. One replay is not a new charge; unknown external outcome retains reconciliation state. No invented bundled tariffs. |
| AI usage | Default off for runtime navigation; tenant aggregate token/invocation ceilings plus existing user credit attribution; reserve bounded maximum before authoring call and settle actual usage. | Product/privacy approves model/context and cost ceilings. Concurrent authoring cannot bypass tenant limits; do not silently merge user wallets. |
| Abuse/rate limiting | Early authenticated binding/token checks, per-tenant/channel burst limits, bounded payload/graph/loop/HTTP/poll budgets, upload byte/type limits. | Security owns policy; invalid traffic can still incur Cloud Run ingress/compute. A paid edge/WAF is a measured additional architecture/cost decision, not assumed included. |
| Logs/traces/metrics | Redact before ingest; bounded fields, sample verbose success traces, retain security/audit completeness in scoped durable records; operational logs initially 30 days. | Security/legal approve retention/holds. No raw phone, transcript, credentials or verification document in telemetry. Shorter retention does not refund ingestion. |
| Object/image retention | Regional Standard for short-lived files; scoped lifecycle for old versions/soft deletes, preview artifacts and unneeded images; retain approved rollback releases/holds. | Storage/release owners review policy. Archive classes have minimum-duration/retrieval costs; deletion/hold changes are separately authorized. |
| Cost dashboards | Service/project labels for infrastructure; SQL usage ledger by tenant/channel/capability/release; daily bounded aggregates and monthly billing reports. | Finance/engineering publish allocated estimates versus actual provider invoices separately. No Kafka/ClickHouse/BigQuery database needed for initial dashboards. |

Application limits protect allowed business usage; they do not stop every possible
cloud charge or denial-of-service bill. Returning `429` blindly to a carrier may
break its protocol; quota outcomes must use the selected channel's approved
error/pending UX without bypassing authorization or admitting unlimited work.
Never kill production resources when a budget notification arrives.

### Tenant/channel/service allocation and commercial reconciliation

Record accepted/deduplicated events, conversation turns, message category/status,
task attempts, invocation outcomes, byte counts, and actual AI input/output/cache
tokens under tenant/environment/release scope. These are usage records, not raw
conversations. Meter admission, successful effect and delivery separately so
duplicates/retries/unknown results cannot silently create contradictory invoices.

Allocate shared SQL, support and warm-instance floors by an explicitly disclosed
policy (for example fixed tenant share plus weighted storage/usage); allocate
variable network/compute from measured bytes/billable-time approximations.
Allocated tenant cost is an estimate, **not a GCP per-tenant invoice**. Avoid
creating 50 services/databases merely to label costs or promising exact resource
attribution that Cloud Run's shared-instance billing cannot supply.

Monthly reconciliation compares GCP service reports with usage estimates and
selected carrier/BSP/business API/AI invoices. Track provider rate-card currency,
effective date, recipient/template category, billing unit, retries/credits and
tax. Unknown rates remain pending; close variances with append-only adjustments
and independent review, not by rewriting usage history.

Bundled conversations/messages/AI tokens require approved definitions of billable
units, included channels, warnings, grace, overage caps, contractual exclusions,
invoice corrections and refund/unknown-effect policy. No numeric commercial
tariff is adopted in this task. Recheck official pricing monthly and before
renewal/region/feature changes, including the future 2027-09-01 alerting change.

## 2. AI cost and safety policy

Deterministic Runtime uses no LLM for ordinary menus, validation, branching,
confirmed actions, retries or recovery. AI authoring is optional and produces
schema-valid drafts only; human review/publication gates remain authoritative.

Select a smaller model for constrained copy/schema proposals when quality tests
allow; use a stronger model only for approved complex authoring, not all turns.
Set input/output token and invocation limits, timeouts and per-tenant monthly
budgets, including unsuccessful/retried calls. Record selected model/rate-card
version, actual token counts and reservation settlement; estimate unknown usage
conservatively and reconcile rather than assume no charge after timeout.

Cache/reuse a **validated** result only with tenant, prompt/schema/model/revision,
locale and authorization/privacy scope in the key. Do not share private business
inputs across tenants. Invalidate when definitions/policy change; never reuse
AI output as an unreviewed release or side-effect instruction. Redact credentials
and verification documents before any approved provider call.

Retain existing `AssistantModel`, validation/review and reservation mechanisms.
LiteLLM SDK routing is optional if multiple approved providers warrant it; no
mandatory proxy, LangChain server, self-hosted GPU/Ollama cloud service or AI
runtime. Provider prices and data-processing/residency terms must be verified
before enabling calls; optional does not mean free.

## 3. Security, reliability and operational tradeoffs

| Cost-saving choice | Retained protection / remaining tradeoff |
|---|---|
| One modular backend and SQL database | Explicit tenant/environment keys, repository invariants, scoped secrets/jobs/roles and isolation tests; operators do not inherit business access. Logical separation is not automatic physical isolation. |
| Public co-located channel ingress | Provider auth/signatures, trusted binding resolution and cumulative deadline budgets. Extract gateway only for measured isolation/performance; public deployment cannot use per-route IAM to privatize workers. |
| Separate same-image private task role | IAM OIDC invoker and restricted router composition, live authorization, SQL work references/fencing; no separate workflow engine or database. |
| Serverless request billing | No lifespan-only delivery reliance, scheduled outbox/timer recovery, bounded request work and correct shutdown/replay. Cold starts remain a carrier qualification issue. |
| Managed SQL versus low-price VM | Dedicated/HA where required, controlled migrations and tested backups/PITR. Shared-core/single-zone does not qualify for current SQL SLA; SQL SLA does not certify app SLO. |
| No second-region database by default | Regional HA and tested backup restore only. If approved regional-disaster RTO/RPO needs a live replica, re-estimate/add it before enterprise contracts. |
| No caching/broker/analytics cluster | SQL authoritative journal/usage and managed push/telemetry; monitor DB pressure and revisit measured bottlenecks. No loss of durable state to save Redis fees. |
| Thin telemetry | Redacted bounded logs/metrics/traces and complete required audit records with approved retention/holds. No sampling away security/accounting evidence to hit a free tier. |
| Retain separate operator/customer UI | Separate grants/trust tests; private operator backend/proxy if policy requires it. Do not weaken auth merely to obtain static Hosting. |
| Cloud support plan | Commercial case budgets Enhanced escalation; our on-call, security response, tenant support and contractual remedies still require funding/staffing. |

## 4. Infrastructure evolution and approval gates

| Phase | Proposed work / exit evidence | Not authorized or implied |
|---|---|---|
| Architecture/domain approval | Accept/amend canonical contracts, nine ADRs, region/data processing, team/budget, carrier deadline, recovery and operator isolation decisions. | Product naming or this assessment does not authorize code/IaC/account actions. |
| Technical proof | Existing M1-M3: two configuration-only workflows, one generic engine, three synthetic channel fixtures; local PostgreSQL, existing tests. A separately approved cloud spike can measure cold start/pooling. | No provider traffic, compulsory Cloud SQL, facade/dual runtime, Network or live SLO. |
| Pilot-enabling GCP | Approved IaC/CI identity, current standalone frontends, one core/private handler, dedicated SQL, Tasks/Scheduler, secrets/files/logging, quotas and isolated previews; cold/replay/dispatch-gap/restore tests. | No live traffic until independent pilot/provider/legal permission; min 0 USSD only if measured safe. |
| Commercial qualification | HA/failover/PITR drills, warm capacity, scoped operational access, invoice reconciliation, 30-day monitored pilot, funded on-call/vendor escalation and signed achievable terms. | HA SKU/support purchase is not enough; no hypothetical cross-region guarantee. |
| Measured scale evolution | Tune concurrency/pools/SQL storage; static conversion, fixed IP/gateway extraction, cache, fan-out Pub/Sub or richer orchestration only with measured need. | No automatic Redis/Kafka/Temporal/Kubernetes/analytics service; Network remains future opt-in scope. |

Development is local-first. Cloud previews use synthetic/authorized test data,
separate service accounts/secrets/DB scope and approved TTL/owner labels. Avoid
one always-on SQL database per PR; CI PostgreSQL or scoped disposable test
databases can serve most tests. No untrusted PR receives deploy/provider secrets.

Automated cleanup is **a future approved policy**, not an action now: delete only
explicit preview-owned resources whose exact identity/TTL/owner is validated,
after protecting holds, release rollback artifacts and production dependencies.
Default cloud min 0, expire old images/preview objects, stop/delete unused test
databases with snapshot/retention approval. Stopping alone does not remove
storage bills. Stable provider-certified staging is a separately approved
exception, not an unlimited permanent environment.

## 5. Additional cloud implementation work, separately proposed

The 216-348 person-day baseline removed legacy compatibility work. It itemized
generic state/leases/retries, identity, usage, CI and recovery, **not specific
Cloud Tasks APIs/IAM, OpenTofu resource provisioning or Cloud Run/SQL fleet
qualification**. Do not claim every new cloud integration is already free.

These CLOUD labels are **proposed additions**, not replacements for S01-S24/
NEW-01-09, new ADR IDs, created issues or approved work.

| Proposed story | Incremental scope / exclusions | Dependencies / primary acceptance | Person-days |
|---|---|---|---|
| CLOUD-01 GCP resource topology and workload identity | OpenTofu Cloud Run/SQL/Tasks/Scheduler/storage/secrets topology, restricted state, workload federation and role IAM. Generic protected CI/review logic remains in NEW-08; no new repo restructuring. | M0 cloud/Git/region approval; S05 and the early protected-deployment slice of NEW-08; pilot-enabling. | 6-10 |
| CLOUD-02 Serverless task transport and reconciler | Cloud Tasks client/HTTP OIDC role, dispatch gap/timer sweep scheduling, stable task identity and private-handler contract/failure qualification. Generic journal/leases/unknown/retry semantics stay in S14/S15/NEW-03. | CLOUD-01, S14, S15, NEW-03; pilot-enabling. | 4-6 |
| CLOUD-03 Cloud SQL connection and deployment qualification | Managed connection setup, fleet/revision/process pool limits, migration identity/configuration and Cloud Run restart/HA connection qualification. Generic schema and recovery/runbook tests remain in S12/S16/NEW-06. | CLOUD-01, S12, S16; pilot baseline plus commercial HA qualification. | 3-5 |
| CLOUD-04 GCP cost/retention resource qualification | Cloud-specific budget/usage visibility, log/secret/image lifecycle configuration, preview TTL safeguards and resource-cost smoke qualification. Generic tenant quotas/ledger/provider invoice work remains in S22/NEW-05; ordinary operations in NEW-06. | CLOUD-01-03, S22 and NEW-06 preparation; pilot baseline then commercial evidence. | 3-5 |
| **Incremental cloud implementation** | No static frontend conversion, extra gateway/operator API, regional replica or new analytics stack. | Refine overlaps/task sizes before accepting estimates. | **16-26** |

Dependency references to early NEW-08/NEW-06 slices mean their baseline control/
preparation, not waiting for whole final-M5 acceptance to begin. Existing stories
do not depend on CLOUD labels; the combined graph remains acyclic. These are
engineering judgments, not measured rate/capacity guarantees.

| Accounting | Person-days / interpretation |
|---|---|
| Existing domain-agnostic baseline | 216-348; retained S01-S24/NEW-01-09 scopes and no compatibility facade work. |
| Separately estimated GCP delta | 16-26; sum CLOUD-01-04 only, no duplicate generic runtime/tenancy/CI implementation. |
| **GCP-inclusive base** | **232-374** |
| Single 25% contingency | **290-467.5**, budget upper rounding **468**; do not add a second contingency to elapsed weeks. |
| Five engineers x5 days x70% | 17.5 person-days/week; inclusive capacity **16.57-26.71 weeks**. |
| Whole-week capacity | **17-27 weeks** after M0. |
| Planning envelope with up to one handoff week | **17-28 weeks**, conditional on capacity, dependencies and timely pilot/external gates. Not a delivery commitment. |

Primary acceptance accounting: proof **104-167**, pilot-enabling **113-179**
(existing 97-153 plus cloud 16-26), enterprise evidence **15-28** =232-374.
These are not sequential staffing blocks. Cloud topology work can overlap stable
M2 contract work after approval; the offline proof needs none of it. Tasks
qualification needs real journal/runtime contracts; HA/cost qualification overlaps
safe pilot preparation, not prerequisite legal/provider approvals.

Critical path remains domain/contracts -> generic state/runtime/effects ->
configuration proof -> cloud task/pooling and live channel safety -> authorized
pilot -> observed recovery/invoice evidence -> enterprise signoff. Cloud IAM and
dispatch qualification add a branch joining pilot entry. Legal/carrier/WhatsApp
access, region approval, Git/reviews, staffing and support selection remain
unbounded external dependencies. A 30-day pilot is ~4.29 elapsed weeks; it must
start early enough to overlap remaining safe work or extends the calendar.

Optional static conversion is **not included**: provisionally 3-6 additional
person-days for both-portal inventory, API-origin/SSO/proxy security design and
build/browser qualification, pending actual feasibility. Private operator API,
gateway/static IP, cross-region DR, paid edge protection or unusual enterprise
identity requirements need their own scoped estimates/quotes. Network/rebranding/
domain registration remain outside this estimate and authorization.

## 6. Final approvals and first PR

For the isolated four-file first PR, use
[scoped 0001/0002/0005 contract approval and implementation gates](final-architecture-first-pr-review.md).
Do not require all cloud/provider/launch decisions to close first.

Before the corresponding cloud/runtime/launch work, record the relevant revised
ADR decisions; choose region/residency/
carrier budget and measured warm minimums; approve SQL HA/backup/PITR/SLO and
funded support model; confirm private-worker/operator access design, provider
terms, tenant quotas and cost allocation; accept/refine cloud delta and staffing.
Every cloud deployment/provider operation needs its own explicit authorization.

The recommended first implementation PR remains the **four-file canonical
contract/test proposal** in [canonical first PR](canonical-first-pr-proposal.md).
It introduces no dependencies, API/runtime wiring, migration or cloud resources.
After explicit approval, establish/identify the Git remote and protected human
plus Copilot review workflow. This task creates no PR, initializes no repository,
registers no domain and deploys nothing.
