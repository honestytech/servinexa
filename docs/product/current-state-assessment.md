# Current-state repository assessment

> Historical pre-TypeScript source assessment. Use the
> [current architecture](../../ARCHITECTURE.md) and
> [actual OS deployment](../deployment.md) for today's implementation.

**Status: verified source assessment plus proposed recommendations; 2026-11-07.**

**Operating-context correction:** the user confirms Signal Studio is not in
production: no production customers, sessions or deployments require compatibility.
This document already covers the repository, portals, backend, persistence,
runtime, integrations, identity, authoring/AI, workers, tests and deployment
configuration. The six as-is diagrams below complete its presentation.
Source capabilities and configured deployment topology are not evidence of an
actual production deployment. Earlier preservation recommendations in this
assessment are superseded by [current-to-target mapping](../architecture/current-to-target.md).

## 1. Executive summary

Signal Studio is already a layered, customer-aware USSD orchestration product,
not merely a menu renderer. It contains configuration/identity/onboarding APIs,
two frontends, a deterministic session service, bounded HTTP actions, immutable
publications, replay storage and a transactional completion outbox.

Its strongest reusable mechanisms are version pinning, draft/publication
separation, customer ownership checks, approved REST execution and the authoring
workspace. Its principal limitation is **semantic coupling**, not the language
or deployment stack: applications must have numeric shortcodes; menus produce
USSD responses; choices are numeric; sessions bind phone numbers and sequence
numbers; integration definitions are embedded in menu documents.

Recommend a modular-monolith evolution with a versioned experience model and
one channel-independent runtime. Under the corrected pre-production context,
replace USSD-specific domain/state directly while reusing valuable functionality.
No dual runtime or compatibility boundary is needed. Do not create per-channel
engines or put AI on the hot path.

## 2. Verified applications and composition

Repository structure: `ussd_app/` contains `domain`, `application`, `api`,
`infrastructure`, composition roots and observability; `web/` and `admin-web/`
are the customer/operator Next.js applications; `tests/`, `migrations/`,
`.github/workflows/` and Docker/Compose files supply verification and deployment
configuration. Python dependency manifests/locks and each frontend's npm
manifests remain separate within the same project. This is distinct from the
parent workspace's unrelated USSD load-testing scripts.

| Application/service | Source evidence | Implemented responsibility |
|---|---|---|
| Customer API and USSD endpoint | `ussd_app/main.py:create_app`, `api/gateway.py:ussd`, `api/admin.py` | Customer JSON administration plus XML-RPC gateway; shared composition root. |
| Operator API | `ussd_app/operator_main.py`, `main.py:create_app(surface="operator")` | Separate router surface; operator identity, onboarding and credits; excludes gateway/menu routes. |
| Completion worker | `main.py:lifespan.deliveries`, `application/delivery.py:DeliveryWorker.once` | Background task inside customer API process, not a separately deployed microservice. |
| Customer frontend | `web/components/dashboard.tsx:Dashboard`, `web/app`, `web/next.config.ts` | Applications, authoring, preview, history, integrations, onboarding and AI. |
| Operator frontend | `admin-web/app/page.tsx:OperatorPortal`, `admin-web/components` | Registration, document review, invitations and individual credit management. |
| Shared frontend primitives | `web/components/ui.tsx`, `web/lib/i18n.tsx`, operator imports | Fluent UI v2, English/French localization, shared transport and SSO helpers. |
| Persistence/adapters | `infrastructure/store.py:RelationalStore`, `cache.py:MenuCache`, `documents.py:DocumentStorage` | SQLAlchemy Core relational tables; optional Redis; local/private-cloud document storage. |

`compose.gcp.yml` defines customer/operator containers and an optional Caddy
proxy. `compose.gcp.nginx.yml` changes the proxy to an optional profile and exposes
frontends on loopback for existing Nginx. `DESIGN.md` describes the single-VM
GCP/Nginx/PostgreSQL rollout. These are repository deployment capabilities and
documentation, **not a live infrastructure audit**.

## 3. Domain and persistence inventory

| Domain/model | Source and symbols | Actual storage/semantics |
|---|---|---|
| Customer | `domain/apps.py:Customer`, `store.py:customers` | Business owner, `id` and name; profile/verification is separate. |
| USSD application | `domain/apps.py:UssdApplication, ApplicationCreate`, `store.py:applications` | `ussd_applications`, mandatory globally unique numeric shortcode, draft/active/paused lifecycle. |
| Menu definition | `domain/menu.py:MenuConfig, Node, Choice, Condition` | JSON in `menu_versions.config` and `menu_drafts.config`; no schema-version discriminator. |
| Connectors/actions | `domain/menu.py:Connector, Action` | Embedded in menu JSON, not independent capability registry rows. |
| Publication | `store.py:versions, Transaction.publish` | Globally allocated integer version PK, application FK, JSON config, publication time and actor. |
| Draft | `store.py:drafts, create_draft, publish_draft, delete_draft` | Scope inherited through `base_version -> menu_versions -> application`; published drafts cannot be deleted through that API. |
| Session/replay | `store.py:sessions, responses, claims` | Phone, pinned menu version, node, sequence, terminal flag, variables JSON, cached responses and request leases. |
| Completion delivery | `store.py:outbox, Transaction.enqueue` | Application FK, unique request key, serialized action/connector/variables, retry and lease state. |
| Audit | `store.py:audit`, `onboarding.py:events` | Menu/application and verification histories; attribution is not uniform across all APIs. |
| Verification | `infrastructure/onboarding.py:define_tables` | `customer_onboarding`, `customer_documents`, `customer_review_events`; revision/expiry/retention gates. |
| Portal membership | `onboarding.py:members, member_for_identity` | `customer_members`: globally unique email and bound identity; current design ties each identity to one customer membership. |
| AI accounting | `credits.py:define_tables, CreditStore` | Actor-keyed wallets, request reservations/settlement and ledger; not subscription/payment accounting. |

Sessions do **not** have explicit tenant/application columns: scope follows
their pinned version, with internal session namespacing. Drafts also inherit
scope through a version join. This is implemented isolation, not absence of
tenancy, but future inbox/identity/binding objects need explicit scope.

`migrations/versions/0001_platform.py`,
`migrations/versions/0002_customer_applications.py` and
`migrations/versions/0003_customer_onboarding.py` establish the progression. Migration 0002 assigns
legacy data to the default application without replacing existing session IDs.
`RelationalStore.__init__` also calls `metadata.create_all`; that is not a
substitute for explicit schema-alteration migrations.

## 4. Definition and execution

`domain/menu.py:MenuConfig.valid_graph` validates destinations, declared
variables/actions, reachability, termination paths, templates and rendered size.
`Choice.input` accepts only digits, `*` and `#` with length at most four.
`Node` is either a choice menu or a terminal message; there is no typed
collect-input, form, confirmation, subflow or wait-node definition.
`Condition` tests equality against a variable. Shared defaults are strings;
mapped action results may become bounded scalars at runtime.

`MenuConfig.render` returns `USSD_BODY` and string `END_OF_SESSION`.
It formats numbered choices and optional history-based `0. Return`.
`MenuConfig.advance` performs basic navigation/rendering; action-aware execution
and persisted return history live in `application/ussd.py:SessionService.navigate`.

`SessionService.process`:

1. Validates exactly seven string fields (`validate`), including `LANGUAGE=ENG`.
2. Resolves `SERVICE_KEY` using `application_for_code`, checks customer approval
   and namespaces non-default gateway session IDs internally.
3. Claims a sequence in a short transaction and pins the published menu.
4. Calls approved business actions outside database transactions.
5. Commits session state and cached response; terminal actions are enqueued
   atomically with that commit.

`prepare` binds phone/session, requires sequence-zero empty input for new
sessions, rejects changed/skipped sequences, serves identical replays and
recovers five-minute leases. PostgreSQL advisory transaction locks serialize a
session; SQLite uses `BEGIN IMMEDIATE`. TTL defaults to one hour and expiration
is performed during request preparation.

Normal application pause blocks new sessions but preserves existing flows and
replays. Customer verification is checked before preparation/replay, so expiry
or revocation can block an active flow too. Do not describe approval revocation
as equivalent to ordinary app pause.

Automatic Return stores a private 256-transition stack in session JSON, preserves
explicit `0` precedence, does not repeat enter actions and does not roll back
business variables. These are current implementation behaviors and useful safety
evidence, not mandatory legacy compatibility requirements for Servinexa.

There is no general persisted per-action outcome journal. If later work fails,
retry can call earlier actions again with stable keys. External deduplication is
therefore essential. Connector timeouts are bounded individually, but there is
no inspected aggregate per-turn budget; several actions can exceed a carrier's
deadline. A TTL cleanup is not a durable workflow timeout scheduler.

## 5. REST integration reuse

`domain/menu.py:Connector, Action` and
`application/connectors.py:ConnectorClient` support reusable headers/query
defaults, action overrides, none/header/bearer/basic/API-key authentication,
GET/POST/PUT/PATCH/DELETE/HEAD/OPTIONS, legacy/none/JSON/form/multipart-text/raw
bodies, variable templates and JSON-pointer scalar mappings.

Hosts and secret references are approved per deployment/customer.
`main.py:lifespan` constructs customer connector clients from deployment
configuration; it does not provide a general persisted tenant credential or
capability administration service. Runtime secrets resolve from approved
`CONNECTOR_` environment references; browser configuration does not receive them.
HTTP redirects and environment proxy inheritance are disabled. Calls enforce
request/response bounds and sanitized errors.

`api/admin.py:test_integration` accepts **unsaved** connector/action settings,
requires editor permission and explicit confirmation, and returns status,
elapsed time, response size and mapped types, not response content or credentials.
Testing is not automatic, mandatory publication approval or a durable test report.

`DeliveryWorker.once` reuses the same execution path. Completion delivery is at
least once, with leases, exponential backoff and dead-letter after five failures.
This outbox is for configured business completion calls, **not** WhatsApp/Web
Chat message delivery. New workers need ownership/fencing and recovery tests;
existing `finish_delivery` does not accept a lease owner argument.

## 6. Identity, trust and publication

`api/admin.py:authorized, editor, publisher, selected_application` enforce
portal roles and customer ownership; `X-USSD-Application-ID` is a selector,
not ownership proof. `infrastructure/identity.py:IdentityProvider` verifies OIDC
issuer, audience, signature, expiry and nonce during exchange.
Production operator authorization additionally checks subject allowlisting and
configured verified email domains. Development tokens are a separate mode.

`infrastructure/onboarding.py:approved, require_approved` enforces verification
and document/review expiry. Pre-onboarding deployment-managed customers without
a case retain compatibility access. A future tenancy refactor must
scope new tenants explicitly; the later plan removes grandfathered fallback,
rather than retaining it as a production compatibility requirement.

This identity covers **portal users**, not end-customer business accounts.
`MOBILE_NUMBER` is session binding data; there is no business-principal,
authentication-assurance or verified cross-channel linking model.

`Transaction.publish` performs expected-version checks and immutable insertion.
`create_draft` also rejects stale bases. Restoration is a reviewed new
publication, not editing an old version. No explicit environment, deployment
pointer or dependency-pinned capability release exists. Latest menu version
effectively selects the publication for new USSD sessions.

Audit tables exist, but several menu/application API calls pass a role string as
actor; new release/capability controls should use stable authenticated actor
attribution while retaining historical records.

## 7. Authoring and AI

`Dashboard` owns one working `MenuConfig`; `MenuEditor`, `MenuGraph` and
`IntegrationsEditor` consume/update it (`web/components/dashboard.tsx:546-569`).
The XYFlow canvas keeps layout/expansion separate from stored menu behavior.
`web/lib/menu.ts` defines matching TypeScript types and client validation;
server Pydantic validation remains authoritative. They are maintained separately,
so schema drift is a real migration concern.

`JsonEditor` is a reusable parsed JSON field editor, including integration
bodies. JSON configuration APIs already exist; a full canonical experience
JSON/YAML editor, round-trip tooling and generated cross-language contract are
not established by this component.

`PhoneSimulator` and `TrustedPreview` intentionally do not execute integrations.
The simulator reports action-dependent routes as unsupported; backend preview
is rendering, not a complete dry-run workflow engine. Do not treat either as
proof of external execution parity.

`application/models.py:AssistantModel` separates provider transport;
`infrastructure/ai_models.py:OpenAIModel, OllamaModel` implement it.
`MenuAssistant.propose` validates complete menu proposals and rejects enabling
existing unverified choices. `api/admin.py:propose` saves an AI draft, not a
publication. Per-user credits use reservations, usage settlement and uncertain
usage reconciliation. None of this is live natural-language customer routing.

## 8. Tests, observability and deployment evidence

| Area | Inspected evidence | Limit |
|---|---|---|
| Gateway/menu behavior | `tests/test_sessions.py:test_every_captured_menu_and_navigation_response_matches`, `test_publishing_does_not_change_active_sessions`; `tests/test_api.py` | Captured legacy baseline, not proof of every undiscovered business branch. |
| Retries/actions/outbox | `tests/test_actions.py:test_end_action_is_durable_and_terminal_replay_does_not_enqueue_again`, REST encoding/auth tests | New asynchronous action/message journals require additional recovery coverage. |
| Tenant/approval/identity | `tests/test_apps.py`, `tests/test_onboarding.py:test_oidc_uses_verified_invited_roles_not_token_role_claims` | No new channel identity or binding isolation tests yet. |
| PostgreSQL | `tests/test_postgres.py:test_postgres_concurrency_and_versioned_publication` | Skips without isolated `TEST_DATABASE_URL`; not a production throughput benchmark. |
| Frontend | `web/tests/*.test.*`, `web/a11y/workspace.spec.ts`, Playwright/axe | Good UI/keyboard/reflow foundations; not an accessibility certification. |
| Onboarding browser | `web/playwright.onboarding.config.ts`, `web/a11y/onboarding.spec.ts` | Separate suite excluded by default Playwright config. |
| CI | `.github/workflows/ci.yml` | Backend Ruff/pytest/PostgreSQL; customer typecheck/unit/a11y/build. Dedicated operator build/onboarding suite not shown in default jobs. |
| Telemetry | `observability.py:install_observability, RuntimeStats`, connector/runtime/AI/delivery spans | Per-worker USSD counters; no durable tenant/channel usage pipeline. |
| Deployment | Compose files, `Dockerfile`, `web/next.config.ts`, `admin-web/next.config.ts` | Separate surfaces, shared DB; optional Redis/OTel, not proven deployed HA. |

The only workflow currently found under `.github/workflows/` is `ci.yml`; an
automated deployment/CD workflow is not established by it. Docker/Compose support
deployment configuration, not evidence of production rollout.

No tests were rerun for this assessment and no performance claims are inferred
from test counts. Logs/metrics avoid bodies and subscriber identifiers. Future
channel analytics must preserve that minimization and avoid unbounded metric
labels.

## 9. Current reusability classification

This classification follows the pre-production and accepted proposed GCP
direction. The fuller [current-to-target decisions](../architecture/current-to-target.md)
include file seams, technical justification and risk; no historical preservation
recommendation below is an alternate target plan.

| Component | Classification | Reason / migration risk |
|---|---|---|
| Python/FastAPI, Next.js/React/TypeScript, Fluent UI v2 | Reuse unchanged | No demonstrated mismatch; a stack rewrite adds risk without solving domain coupling. |
| Separate customer/operator surfaces | Reuse unchanged | Existing trust boundary; do not collapse privileges when adding channels. |
| Portal localization, accessible controls/tables | Reuse unchanged | Existing UX foundation; extend content, not replace primitives. |
| Visual graph/editor and shared working copy | Extend | Add typed node editors/channel previews; retain draft and layout independence. |
| JSON API and parsed field editor | Extend | Canonical full-definition editor/import/export plus schema-derived validation; YAML is new tooling. |
| XML-RPC adapter/validator | Refactor | Reuse useful codec/authentication under selected carrier contracts; no old wire/error/ENG parity. |
| `MenuConfig` | Replace | One canonical `ExperienceDefinition` schema 1.0; no old reader or parallel version catalog. |
| `SessionService` | Replace assumptions/reuse safeguards | One generic runtime, explicit events and outcomes; no old executor coexistence. |
| `UssdApplication`/shortcode ownership | Replace organizing model | Phone-free business application plus trusted channel bindings; no default-app projection. |
| RelationalStore and transactions | Refactor | Keep technology/atomicity; explicit scope/journals and approved direct development schema changes. |
| Draft/publication/version checks | Refactor/simplify | One draft/release lineage plus activation pointers; pin actual future conversations, not legacy development sessions. |
| REST configuration/execution/testing | Extend | Wrap actions with typed capability contracts, business authorization and environment policy. |
| Outbox/DeliveryWorker | Refactor | Reuse lease/retry pattern; distinguish capability completion from channel response delivery and add fencing. |
| Customer ownership/RBAC/OIDC | Extend | Add multi-membership lifecycle and end-customer assurance; do not reuse portal token as chat login. |
| KYB/KYC documents and operator review | Reuse unchanged | Preserve private storage, expiry and audit; channel/business verification is a separate approval. |
| AI provider contracts and credit accounting | Extend | Canonical proposals later; deterministic execution unchanged. Never repurpose credits as payment processing. |
| Tests/observability | Extend | Reuse semantic safety evidence; add contracts, adapters, recovery, scoped usage, operator CI and measured SLOs. |
| VM/Compose deployment recipes | Reuse useful containers, replace target topology | Cloud Run/SQL/private Tasks handlers are the GCP proposal; no Kubernetes/Redis or always-on poller by default. |
| Public shortcode as universal application identity | Replace | New applications need no telecom provisioning; carrier addresses belong to bindings. |
| Inbox, message renderer/delivery, capability registry, business identity, environments | New component required | These semantics do not exist; do not disguise connector lists or sessions as sufficient equivalents. |
| Natural-language intents, opt-in discovery and agent interfaces | New component required later | Outside deterministic MVP; separately permissioned publication and access. |

## 10. What must change and what is missing

The mandatory changes are application/binding separation, versioned definitions,
neutral input/output contracts, a durable asynchronous execution/delivery model
and business-principal policy enforcement. New capabilities include a registry,
WhatsApp/Web Chat adapters, channel connection lifecycle, logical environments,
durable usage and future verified discovery.

See [gap analysis](gap-analysis.md) for severity/dependencies, and
[migration strategy](../architecture/migration-strategy.md) for the direct
pre-production transition. This assessment does not establish an exploitable-vulnerability finding
or authorize fixes; trust-boundary observations are architectural requirements.

## 11. Current architecture diagrams: implemented source only

These diagrams describe code/configuration, not the proposed generic engine.
WhatsApp, public Web Chat, business-principal authorization and Network are not
implemented by the existing simulator or REST connector. Evidence for each
component is in sections 2-8; the diagrams do not establish production operation.

### 1. System context

```mermaid
flowchart LR
    Author["Business author / developer"] --> Customer["Customer portal"]
    Operator["Allowlisted operator"] --> Admin["Operator portal"]
    Customer --> API["Customer FastAPI surface"]
    Admin --> Ops["Operator FastAPI surface"]
    Subscriber["USSD user / synthetic test client"] --> Carrier["XML-RPC gateway client"]
    Carrier --> API
    API --> Business["Approved external HTTP business systems"]
    OIDC["Configured OIDC provider"] --> API
    OIDC --> Ops
    API -. "Explicit reviewed authoring" .-> AI["Configured OpenAI or Ollama"]
    API --> Private["Verification document storage"]
    Ops --> Private
```

Evidence: `ussd_app/main.py:create_app`, `operator_main.py`,
`api/gateway.py:ussd`, `api/identity.py`, `application/connectors.py:ConnectorClient`,
`infrastructure/ai_models.py:OpenAIModel, OllamaModel`.

### 2. Container / configured deployment architecture

```mermaid
flowchart TB
    Client["Browser / gateway client"] --> Proxy["Configured Nginx; optional Caddy alternative"]
    subgraph Configured["Existing Compose deployment configuration; not a deployed-production claim"]
        Web["Next.js customer portal: web"]
        AdminWeb["Next.js operator portal: admin-web"]
        API["Customer FastAPI: main.create_app"]
        Ops["Operator FastAPI: operator_main"]
        Embedded["Completion DeliveryWorker inside customer lifespan"]
        DB["Shared PostgreSQL; SQLite for local development"]
        Cache["Optional Redis immutable-menu cache"]
    end
    Proxy --> Web
    Proxy --> AdminWeb
    Proxy --> API
    Web --> API
    AdminWeb --> Ops
    API --> Embedded
    API --> DB
    Ops --> DB
    API -.-> Cache
    API --> Docs["Local or configured private GCS document storage"]
    Ops --> Docs
    Embedded --> HTTP["Approved external HTTP destinations"]
```

Evidence: `compose.gcp.yml`, `compose.gcp.nginx.yml`, `Dockerfile`,
`web/next.config.ts`, `admin-web/next.config.ts`,
`main.py:lifespan, deliveries`, `infrastructure/cache.py:MenuCache`,
`infrastructure/documents.py:DocumentStorage`. The worker is not a standalone
deployment. Proxy roles are configuration; actual deployed topology is not inferred.

### 3. Backend component architecture

```mermaid
flowchart TB
    Composition["main.create_app / lifespan"]
    Gateway["api.gateway.ussd: XML-RPC transport"]
    Admin["api.admin: configuration, drafts, tests, AI"]
    Identity["identity + onboarding customer/operator routers"]
    Session["application.ussd.SessionService"]
    Menu["domain.menu.MenuConfig: graph, templates, render"]
    Connector["application.connectors.ConnectorClient"]
    Worker["application.delivery.DeliveryWorker"]
    AI["application.ai.MenuAssistant"]
    Store["infrastructure.store.RelationalStore / Transaction"]
    Trust["IdentityProvider / OnboardingStore / CreditStore"]
    SQL["SQLAlchemy Core tables / Alembic"]
    Composition --> Gateway
    Composition --> Admin
    Composition --> Identity
    Composition --> Worker
    Gateway --> Session
    Session --> Menu
    Session --> Connector
    Session --> Store
    Admin --> Menu
    Admin --> Store
    Admin --> AI
    AI --> Menu
    Admin --> Connector
    Worker --> Store
    Worker --> Connector
    Identity --> Trust
    Trust --> SQL
    Store --> SQL
```

Evidence: `ussd_app/main.py:create_app`, `api/admin.py:authorized, selected_application,
test_integration, propose`, `application/ussd.py:SessionService.prepare/navigate/process`,
`domain/menu.py:MenuConfig`, `application/delivery.py:DeliveryWorker.once`,
`infrastructure/store.py:RelationalStore, Transaction`. Layers exist, but the broad
store and USSD-shaped domain cross multiple responsibilities.

### 4. Current domain / relational ownership

```mermaid
erDiagram
    CUSTOMERS ||--o{ USSD_APPLICATIONS : owns
    USSD_APPLICATIONS ||--o{ MENU_VERSIONS : publishes
    MENU_VERSIONS ||--o{ MENU_DRAFTS : base_for
    MENU_VERSIONS ||--o{ SESSIONS : pinned_by
    SESSIONS ||--o{ RESPONSES : caches
    SESSIONS ||--o{ REQUEST_CLAIMS : leases
    USSD_APPLICATIONS ||--o{ OUTBOX_EVENTS : scopes
    USSD_APPLICATIONS ||--o{ AUDIT_EVENTS : audits
    MENU_VERSIONS o|--o{ AUDIT_EVENTS : references
    CUSTOMERS ||--o| CUSTOMER_ONBOARDING : has_case
    CUSTOMERS ||--o{ CUSTOMER_DOCUMENTS : owns
    CUSTOMERS ||--o{ CUSTOMER_REVIEW_EVENTS : records
    CUSTOMERS ||--o{ CUSTOMER_MEMBERS : authorizes
    CUSTOMERS ||--o{ AI_CREDIT_WALLETS : scopes
    AI_CREDIT_WALLETS ||--o{ AI_CREDIT_REQUESTS : reserves
    AI_CREDIT_WALLETS ||--o{ AI_CREDIT_LEDGER : records
    AI_CREDIT_REQUESTS o|--o{ AI_CREDIT_LEDGER : correlates
```

These are actual tables/FKs in `infrastructure/store.py`, `onboarding.py:define_tables`
and `credits.py:define_tables`. `Customer`, `UssdApplication`, `MenuConfig`, `Node`,
`Choice`, `Condition`, `Connector` and `Action` are Pydantic domain objects.
Nodes/actions/connectors/variables are embedded JSON in menu config, not separate
SQL entities. Session scope follows menu version/application, not a direct tenant
column; draft scope follows its base version. Schema details are in section 3.

### 5. USSD request-to-response

```mermaid
sequenceDiagram
    participant G as XML-RPC client
    participant A as api.gateway.ussd
    participant S as SessionService
    participant D as RelationalStore
    participant M as MenuConfig
    participant H as ConnectorClient
    G->>A: USSD_MESSAGE with one struct
    A->>A: Token, media, body-size, XML, method/arity checks
    A->>S: process(fields) in threadpool
    S->>S: Validate seven strings and resolve app/customer approval
    S->>D: Claim/prepare: expiry, phone, sequence, digest, pinned version
    alt Identical cached request
        D-->>S: Stored response
    else New accepted turn
        D-->>S: Menu and session snapshot
        S->>M: Resolve navigation / action references
        opt Configured enter action
            S->>H: Approved bounded HTTP outside DB transaction
            H-->>S: Mapped scalar results or sanitized error
        end
        S->>M: Render with resulting variables
        S->>D: Atomically commit state, replay and terminal completion enqueue
        D-->>S: Committed response
    end
    S-->>A: USSD_BODY and END_OF_SESSION, or ProtocolError
    A-->>G: XML-RPC response/fault with current HTTP-status policy
```

Evidence: `api/gateway.py:ussd, fault`, `application/ussd.py:validate,
SessionService.prepare/navigate/process`, `store.py:Transaction.enqueue`.
Claims/prepare and commit are short transactions; HTTP is not performed under
their locks. No general per-action outcome journal is implemented.

### 6. Experience authoring and publication lifecycle

```mermaid
flowchart LR
    Load["Load current menu / owned historical version"] --> Work["Dashboard working MenuConfig"]
    Work --> Editor["MenuEditor + MenuGraph + IntegrationsEditor"]
    Editor --> Work
    Work --> Preview["PhoneSimulator / TrustedPreview: no business I/O"]
    Work --> Save["Explicit editor save"]
    Save --> Draft["Validated draft with expected base"]
    AI["MenuAssistant validated proposal"] --> Draft
    Draft --> Review["Publisher permission + tenant scope + stale-base check"]
    Work --> Review
    Review --> Publish["Transaction.publish: immutable menu version + audit"]
    Publish --> Latest["Latest version for new USSD session"]
    Latest --> Session["Session pins menu_version"]
    Test["Explicit confirmed integration test"] --> External["Approved HTTP; sanitized diagnostics only"]
    Work -. "Unsaved settings; separate permission/confirmation" .-> Test
```

Evidence: `web/components/dashboard.tsx:Dashboard`, `menu-editor.tsx`,
`menu-graph.tsx`, `integrations-editor.tsx`, `phone-simulator.tsx`,
`trusted-preview.tsx`; `api/admin.py:editor, publisher, test_integration, propose`;
`store.py:Transaction.publish, create_draft`. Reviewed historical restoration is
a new working/publication path, not mutation of immutable menu history.
Current publication has no independent environment/channel activation pointer.
