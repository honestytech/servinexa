# Servinexa open-source software evaluation

**Status: Proposed selection, not dependency approval. Evidence snapshot:
2026-11-08. No packages installed or application code changed.**

Prefer mature OSS **and existing useful code**, not a new service for every
category. Commercially usable OSS is not operationally free. Permissive licenses
require notices; Apache-2.0 adds patent terms; MPL-2.0 has file-level source
obligations; AGPL-3.0 permits commercial use with covered-work/network-source
obligations. AGPL does not automatically mean every adjacent application must
be open-sourced. Review exact artifacts, linking/modifications and distribution
with counsel rather than claiming this table is legal advice.

## Evidence and maturity interpretation

Official project repositories are linked below. GitHub metadata retrieved in
this session verified unarchived status and recent pushes for the projects with
explicit dates. A push date is a maintenance signal, not a release/security
audit or guaranteed support term. Transitions' last observed push was
2025-09-11; OpenMeter explicitly calls current releases **beta**. Do not describe
either as a recently released, drop-in enterprise execution/accounting system.

Fluent UI repository metadata retrieval was blocked by organization SAML; no
blocked metadata was recovered through another route. Its installed
`@fluentui/react-components` package declares MIT in `package.json`. TypeScript
and Playwright licenses were also checked in installed package metadata;
their current repository maintenance dates were not independently verified.
Production dependency approval must pin versions, scan vulnerabilities, preserve
notices and generate an SBOM including transitive packages and optional paid
extensions. No claim about an entire vendor portfolio follows from a core license.

Integration effort: **L** = reuse/configuration, **M** = focused adapter/policy/UI
work, **H** = new state/operations/identity subsystem. Estimates below are
comparative, not extra person-days secretly added to the roadmap.

## 1. Retain the foundations

| Project / official repository | License / commercial use | Maturity signal | Features used / integration | Security and operating cost / duplication |
|---|---|---|---|---|
| [Next.js](https://github.com/vercel/next.js) | MIT, OSI; no framework license fee | Push 2026-11-08; established framework | Existing standalone portals, routing/build; L | Keep supported releases, server/client boundaries and SSRF/proxy controls. Cloud Run compute/network, not mandatory Vercel hosting. Replacing existing portals duplicates work. |
| [React](https://github.com/react/react) | MIT, OSI | Push 2026-11-07; established UI ecosystem | Existing UI components; L | XSS-safe rendering and accessible interactions remain application work. No separate server/license floor. |
| [TypeScript](https://github.com/microsoft/TypeScript) | Apache-2.0, OSI; installed metadata verified | Established compiler; current push not checked | Existing typed frontend builds; L | Types are not authorization/runtime input validation. CI execution only; no runtime service. |
| [Fluent UI](https://github.com/microsoft/fluentui) | MIT in installed package; preserve notices | Established Microsoft UI toolkit; repository metadata blocked/unverified this pass | Existing accessible v2 components; L | Accessibility needs product testing, not a library-only claim. Browser bundle/network costs; retain rather than rewrite design system. |
| [FastAPI](https://github.com/fastapi/fastapi) | MIT, OSI | Push 2026-11-07; established Python API framework | Existing routers, validation/OpenAPI; L | Authentication, tenant scope and safe exception output still required. Already paid for by core compute. |
| [Pydantic](https://github.com/pydantic/pydantic) | MIT, OSI | Push 2026-11-07; established validation library | Typed canonical definitions, contracts/results; L-M | Validate untrusted schemas/payload size/depth and forbid executable expressions. Extend existing models, not a second validator stack. |
| [SQLAlchemy](https://github.com/sqlalchemy/sqlalchemy) | MIT, OSI | Push 2026-11-07; mature relational toolkit | Existing Core persistence/transactions/pooling; L-M | Scoped queries, bounded pools and transaction ownership. No additional daemon; retain rather than force ORM migration. |
| [Alembic](https://github.com/sqlalchemy/alembic) | MIT, OSI | Push 2026-10-30; mature migrations | Controlled canonical schema changes after approval; L-M | Separate DDL principal, fresh-install/restore fixtures; no `create_all` production migration substitute. Existing tooling, not new infrastructure. |
| [PostgreSQL](https://github.com/postgres/postgres) | [PostgreSQL License](https://www.postgresql.org/about/licence/), OSI/permissive | Push 2026-11-07; mature database | State, inbox, execution journal, outbox, usage; L-M | Patch/backup/HA and isolation are not provided by the license. Local free license; managed SQL fixed monthly floor. Avoid another authoritative store. |
| [PgBouncer](https://github.com/pgbouncer/pgbouncer) | [ISC](https://raw.githubusercontent.com/pgbouncer/pgbouncer/master/COPYRIGHT), OSI | Push 2026-11-06; established pooler | Optional fleet connection multiplexing; M | Transaction-pooling compatibility/session settings need testing; daemon/HA cost if centralized. Defer until SQLAlchemy pooling/limits prove insufficient. |

## 2. Visual editing and workflow/state-machine execution

| Candidate / official repository | License / maturity | Servinexa use / integration | Security and hosting TCO | Duplication / recommendation |
|---|---|---|---|---|
| [React Flow / XYFlow](https://github.com/xyflow/xyflow) | MIT, OSI; push 2026-11-06 | Existing node/edge editor, layout and custom typed controls; L-M | Browser-only; no workflow execution authority. Core is MIT; Pro examples/support are optional paid offerings. Validate saved graphs server-side. | **Retain.** Existing `MenuGraph`/`@xyflow/react` investment; extend canonical node authoring. |
| [Cytoscape.js](https://github.com/cytoscape/cytoscape.js) | MIT, OSI; push 2026-11-05 | Graph rendering/layout alternative; M | No daemon/license floor; build custom form/accessibility/control integration and bound graph size. | Mature but duplicates current React Flow editor; no demonstrated reason to switch. |
| First-party typed interpreter over Pydantic/SQLAlchemy | No third-party engine license; implementation remains governed repository code | Deterministic generic transition/effect contracts, bounded stack/waits and journals; M-H already planned | Safe operation allowlist, no scripts/eval/SQL from authors; effect idempotency/recovery is our responsibility. Same core/DB compute. | **Recommended.** Reuse current deterministic behavior while replacing menu/channel assumptions. No external workflow product required. |
| [Transitions](https://github.com/pytransitions/transitions) | MIT, OSI; last observed push 2025-09-11 | Small Python state machine/helper; M | In-process, no server fee; persistence, fencing, multitenancy and compensation still ours. Review Python/version compatibility and transition callbacks. | Can reduce simple state-machine mechanics but overlaps interpreter and does not solve durable execution. Do not add by default. |
| [XState](https://github.com/statelyai/xstate) | MIT, OSI; push 2026-11-07 | Frontend state-machine/editor interaction; M | Browser/in-process cost; prevent client state becoming backend authority. Stately hosted tooling is a separate commercial product. | Reasonable for complex UI state later; not a Python durable runtime or second canonical engine. |
| [Temporal](https://github.com/temporalio/temporal) | MIT server core, OSI; push 2026-11-08 | Durable workflow history/timers/retries at greater orchestration scale; H | Self-hosted service/storage/operations or paid Cloud; still needs business idempotency and tenant authorization. | Mature but introduces a second runtime and fixed operational burden; **defer** until measured long-running complexity exceeds the small interpreter/journal. |

No workflow-library claim substitutes for the two configuration-only proofs.
The same frozen runtime must execute status lookup and incident intake without
business-specific source changes. Graphs, state-machine libraries and durable
effect orchestration have different responsibilities.

## 3. Identity, authorization, integrations and transformations

| Candidate / official repository | License / maturity | Use / integration | Security and hosting TCO | Duplication / recommendation |
|---|---|---|---|---|
| Existing OIDC/role checks with enterprise-owned identity providers | Underlying installed OSS libraries plus provider service terms | Portal login, tenant role/membership and separate business assurance; L-M | Validate issuer/audience/nonce/PKCE/revocation as applicable; OIDC login is not business-principal proof. Provider MAU/MFA/SMS charges depend on selected contract. | **Reuse first.** Do not self-host identity merely to avoid license charges. |
| [Authlib](https://github.com/authlib/authlib) | BSD-3-Clause, OSI; push 2026-11-07 | Additional standardized OAuth/OIDC integration if existing adapter needs it; M | In-process; careful redirect/JWT/token validation, secret handling. External identity charges remain separate. | Mature library; overlaps existing OIDC transport. Add only for a specific missing protocol feature. |
| [Keycloak](https://github.com/keycloak/keycloak) | Apache-2.0, OSI; push 2026-11-08 | Federation/SAML/OIDC, MFA and identity administration; H | Always-on stateful identity, DB/HA, upgrades, recovery and administrator security. Free license does not make operations free. | Mature but substantial new infrastructure; use customer IdP/managed identity initially. Self-host only for approved identity/control requirements. |
| [PyCasbin](https://github.com/apache/casbin-pycasbin) | Apache-2.0, OSI; push 2026-11-07 | Configured fine-grained policy evaluation; M | In-process SDK; scope attributes and policy-change audit/revocation remain ours. No mandatory policy server. | Evaluate when existing RBAC cannot express approved grants; do not add an engine solely for simple roles. |
| [HTTPX](https://github.com/encode/httpx) | BSD-3-Clause, OSI; push 2026-10-02 | Existing bounded REST connector, authentication and response parsing; L-M | Retain approved hosts, no redirect/proxy escape, secret references, body/time limits and sanitized diagnostics. Network/vendor usage costs; no connector cluster. | **Retain `ConnectorClient`.** Another integration platform duplicates protected transport and UI settings. |
| [jsonschema](https://github.com/python-jsonschema/jsonschema) | MIT, OSI; push 2026-11-02 | Validate configured typed business payloads/JSON Schema; M | Disable arbitrary remote `$ref` fetch; bound depth/schema size/regex execution, choose supported dialect. In-process CPU only. | Justified if Pydantic-generated contracts alone cannot validate tenant-defined schemas; do not maintain conflicting validation rules. |
| Bounded first-party transformations using typed contracts | No new third-party framework license | Approved projection/conversion/mapping and conditions; M, in NEW-01/03 | No Python/JS/eval, shell, uploaded scripts or arbitrary SQL. Schema/result/time bounds; deterministic and tenant scoped. | Simpler than an unrestricted integration DSL. Reuse scalar JSON-pointer mapping where useful. |

Database tenant keys/repository invariants, per-capability authorization and live
revocation remain mandatory whichever policy/identity library is used. A managed
identity product's commercial terms are not an OSS license.

## 4. Jobs, observability, API tools, flags and metering

| Candidate / official repository | License / maturity | Use / integration | Security and hosting TCO | Duplication / recommendation |
|---|---|---|---|---|
| Cloud Tasks + Cloud Run | Managed proprietary service, not OSS; official service limits/pricing | Durable push transport around owned SQL journal/outbox; M | No queue/idle-worker floor; charged operations/retries plus request compute. Private OIDC handler, scoped references and bounded retries. | **Recommended transport.** Existing worker/journal logic retained/refactored, not replaced by queue authority. |
| [PgQueuer](https://github.com/janbjorge/pgqueuer) | MIT, OSI; push 2026-10-29; smaller ecosystem than Celery | PostgreSQL transactional queue, `SKIP LOCKED`, scheduling and `LISTEN/NOTIFY`; M-H | Current README requires Python 3.11+/PostgreSQL 14+; local venv is 3.10, container source is 3.12. Persistent consumer uses always-on CPU/connections; scheduled drain trades latency for scale-to-zero. | Plausible VM/local alternative; new schema/async driver overlaps existing outbox/leases. No adoption absent delivery/driver/TCO proof. |
| [Celery](https://github.com/celery/celery) + [Valkey](https://github.com/valkey-io/valkey) | Celery [BSD-3-Clause](https://raw.githubusercontent.com/celery/celery/main/LICENSE); Valkey BSD-3-Clause; pushes 2026-11-07/08 | Mature queue/task consumers and Redis-compatible broker; H | Broker, worker, persistence/HA, deserialization/ACL and retry/idempotency operations. Do not deserialize untrusted pickle; broker loss needs recovery evidence. | Mature, but duplicates queue/state infrastructure and adds a fixed floor. Defer; use Valkey rather than assume every Redis version has the same license. |
| [OpenTelemetry Python](https://github.com/open-telemetry/opentelemetry-python) | Apache-2.0, OSI; push 2026-11-07 | Existing instrumentation, trace correlation and exporter portability; L-M | Redact before export, bounded attributes/sampling, no customer payloads/secrets. GCP ingest/metric/span fees apply. | **Retain.** Instrumentation is OSS; managed telemetry storage is a billed service. |
| [Prometheus](https://github.com/prometheus/prometheus) / [Grafana](https://github.com/grafana/grafana) | Apache-2.0 / AGPL-3.0, both OSI; pushes 2026-11-07/08 | Metrics/scraping/dashboards if operational requirements later warrant them; H | Self-host storage/HA/patching and restricted dashboards; Grafana covered modifications/network obligations need review. Managed Prometheus is usage-billed, not the self-hosted daemon. | Mature, but built-in GCP monitoring is lower-component initially. No Grafana/Prometheus server by default. |
| [Swagger UI](https://github.com/swagger-api/swagger-ui) / [Bruno](https://github.com/usebruno/bruno) | Apache-2.0 / MIT core, OSI; both push 2026-11-06 | Existing FastAPI OpenAPI; local versioned API collections/test tools; L-M | Protect production docs/test credentials; no real provider calls from unsanitized collections. CI/desktop costs; paid Bruno features separate. | Swagger already supplied by FastAPI; Bruno optional, not a new API service. |
| [OpenFeature Python SDK](https://github.com/open-feature/python-sdk) | Apache-2.0, OSI; push 2026-11-08 | Vendor-neutral flag evaluation interface; M | No required `flagd` server. Scope flags, stable release inputs, audited changes and safe defaults. | Simple existing SQL/environment/release controls first. Add SDK only if multiple providers/evaluation semantics justify it. |
| [OpenMeter](https://github.com/openmeterio/openmeter) | Apache-2.0, OSI; push 2026-11-07; current releases explicitly beta | Metering/entitlements/usage billing at greater volume; H | New aggregation/streaming/storage operations; default deployment must be costed. Events contain tenant usage, not private payloads; accounting corrections still need governance. | Overlaps S22/NEW-05 and existing AI reservations. Defer extra metering stack; use scoped SQL ledger and scheduled aggregates initially. |
| [PostHog](https://github.com/PostHog/posthog) | [MIT core excluding `ee/`](https://raw.githubusercontent.com/PostHog/posthog/master/LICENSE); enterprise parts separately licensed; push 2026-11-08 | Optional product analytics, not invoice source of truth; H self-hosted | Self-host analytics/storage services or paid SaaS; consent, residency and session-replay redaction. Do not capture verification documents or raw conversations. | Hybrid licensing, not universally MIT. Existing usage/audit plus minimal aggregate dashboards suffice; defer. |

The [queue TCO comparison](../readiness/gcp-monthly-cost-model.md) includes the
worker/broker floor and operational labor assumptions. PostgreSQL atomic enqueue
is valuable, but it does not eliminate the need to run or wake a consumer.

## 5. AI and engineering

| Candidate / official repository | License / maturity | Use / integration | Security and hosting TCO | Duplication / recommendation |
|---|---|---|---|---|
| Existing `AssistantModel` / reviewed proposal and reservations | First-party adapters; external model/provider terms separate | Optional authoring, explicit OpenAI/Ollama transport; L-M | Tenant budgets, token/call metering, approved context and human review. No navigation inference; provider/GPU hosting costs not free. | **Reuse.** Do not require LangChain, a proxy or local GPUs for simple reviewed authoring. |
| [LiteLLM](https://github.com/BerriAI/litellm) | [MIT core excluding `enterprise/`](https://raw.githubusercontent.com/BerriAI/litellm/main/LICENSE); push 2026-11-08 | Optional multi-model SDK routing/token accounting; M | SDK can run in-process; a proxy adds service/auth/operating cost. Review enterprise features, dependencies, prompt logging and supply-chain advisories. | Hybrid license. Existing explicit adapters suffice until approved provider routing needs it; never make AI the execution authority. |
| [OpenTofu](https://github.com/opentofu/opentofu) | MPL-2.0, OSI; push 2026-11-06 | Reviewed GCP IaC plan/apply and controlled state; M | State may contain secrets: restricted/encrypted backend, locking, workload identity, approved apply and provider pinning. CI/storage costs. | **Recommend for future IaC**, not installed now. No existing IaC framework to replace; providers/modules have their own licenses. |
| [Docker Engine / Moby](https://github.com/moby/moby) | Apache-2.0, OSI; push 2026-11-06 | Existing reproducible containers; L | Non-root image, patching, pinned dependencies and registry cleanup. Docker Desktop is a separately licensed commercial product; review organization eligibility. | Retain existing Dockerfiles. Linux engine/builds do not require buying Desktop or Kubernetes. |
| [pytest](https://github.com/pytest-dev/pytest), [Vitest](https://github.com/vitest-dev/vitest), [Playwright](https://github.com/microsoft/playwright) | MIT / MIT / Apache-2.0, OSI | Existing backend/UI/browser tests; L | pytest/Vitest pushes 2026-11-08/07; Playwright installed license checked, current push not checked. Isolate credentials/providers, sanitize artifacts, retain accessibility gates. | Retain. Runner minutes/storage are service costs, not framework licensing. |
| [Trivy](https://github.com/aquasecurity/trivy) | Apache-2.0, OSI; push 2026-11-06 | Candidate CI image/dependency/IaC scanning; M | Scanner databases and untrusted PRs require safe network/token policy; scanning is evidence, not a vulnerability-free guarantee. CI minutes still cost. | Use an approved existing scanner first; optional OSS alternative to paid registry scans, not a required new dependency/service now. |
| GitHub Actions service | Hosted commercial service; runner/action repositories have individual licenses | Existing CI, later approved CD/review gates | Private minutes, storage, runners and account plan can cost; untrusted forks must not obtain secrets/deploy authority. | Retain workflow investment; no assumption of unlimited free CI or an existing protected Git remote. |

## 6. Source-available and commercial distinctions

| Product/version | Classification / implications | Servinexa decision |
|---|---|---|
| [Redis licensing](https://redis.io/legal/licenses/) | <=7.2 BSD-3-Clause; 7.4-7.8 RSALv2/SSPLv1 (not OSI); 8+ adds AGPLv3 as an OSI choice alongside RSAL/SSPL. AGPL obligations differ from permissive BSD; RSAL has managed-service restrictions. | Do not call all Redis versions non-OSS or assume all are permissive. No Redis required; Valkey BSD is an evaluated option if a measured broker/cache need arises. |
| [Terraform current source license](https://raw.githubusercontent.com/hashicorp/terraform/main/LICENSE) | Business Source License with additional production-use grant/competitive-hosted-or-embedded restrictions; not OSI for currently covered versions. Historical/relicensed versions can differ. Ordinary internal commercial use is not universally prohibited. | OpenTofu offers the preferred OSI IaC baseline; verify each provider/module independently. |
| [n8n current source license](https://raw.githubusercontent.com/n8n-io/n8n/master/LICENSE.md) | Sustainable Use License: internal business/noncommercial use limitations, with enterprise files separately licensed; not OSI. The documentation route changed, but the official source license was verified. | **Not an approved OSS candidate.** Customer-facing commercial workflow hosting/embedding needs an appropriate commercial agreement; not a free replacement for Servinexa's core. |
| Grafana OSS versus enterprise/cloud | AGPL OSS is commercially usable with obligations; proprietary enterprise extensions/hosted plans are separate. | Optional later; not excluded just because AGPL, but no extra monitoring server now. |
| PostHog / LiteLLM | Root license explicitly excludes enterprise directories. | MIT core is OSS; paid/restricted enterprise features cannot be silently counted as free core capabilities. |
| Cloud Run, Cloud SQL, Cloud Tasks, Firebase Hosting, GCP telemetry | Managed services with commercial terms/SLA/usage pricing, not OSS projects. | Use where operational/security/reliability value exceeds total self-hosted cost. Their interfaces do not eliminate cloud bills. |

## Selection and approval checklist

Retain installed foundations, React Flow, bounded REST transport, identity/role
checks, AI review/reservations and tests. Implement generic semantics as owned
typed code; prefer Cloud Tasks as managed transport and SQL as business truth.
No new identity/flag/analytics/workflow cluster. Revisit alternatives using
measured throughput, required feature gaps, security/legal review, staffing,
recovery evidence and lifecycle cost, not GitHub stars or a zero license price.

Before any new dependency PR: pin and verify the **exact** license/artifact,
maintenance/support compatibility, transitive SBOM and vulnerabilities; specify
the missing feature, integration/rollback tests, ongoing owner and cost. Approval
of this comparison does not authorize adding any package or infrastructure.
