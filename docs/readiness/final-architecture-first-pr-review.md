# Servinexa final architecture and first-PR review

**Review date: 2026-11-08; status subsequently updated.** The user approved and
authorized the ADR 0001/0002/0005 four-file contract foundation and separate Compose
wrapper. The foundation is implemented; full runtime/deployment remain unauthorized.
All nine full ADR records still say **Proposed**; scoped foundation approval is not
blanket acceptance of their later runtime decisions.

The exact internal schema subset/capability grammar and implementation permission
are recorded in [the approval sheet](pr-1-final-approval-sheet.md). GitHub/PR/external
review controls are not required for this solo developer. Telecom, live identity methods and cloud deployment
are **not prerequisites for writing isolated contract models**.

## A. Architecture contracts

### Source of truth and completeness

| Contract | Authoritative document | What is actually specified |
|---|---|---|
| Experience | [Experience definition](../architecture/experience-definition.md) | Metadata, typed variables, capability aliases, nine node kinds and validation/authoring semantics; one illustrative JSON definition. |
| Business capabilities | [Capability contracts](capability-contracts.md), [ADR 0005](../architecture/adr/0005-capability-registry.md) | Versioned input/output schemas, execution/policy responsibilities and HTTP configuration example. |
| Interactions/bindings | [Channel contracts](../architecture/channel-adapters.md) | Seven adapter ports, normalized event/response examples, trusted binding context and profile rules. |
| State/execution | [Domain model](../architecture/domain-model.md), [target execution flow](../architecture/target-architecture.md) | Ownership, identities, states, fenced processing, deterministic transitions and typed outcomes. |
| Immutable publication | [ADR 0008](../architecture/adr/0008-publishing-versioning.md), domain model | Mutable draft revision, immutable dependency-pinned release, atomic environment activation and in-flight pinning. |
| First-PR subset | [Canonical first PR](canonical-first-pr-proposal.md) | Four new files; only `menu`, `collect`, `decision`, `end` initially; contracts/tests, no execution or publication. |

**Important limitation:** these are documented proposed contracts, not a
complete generated JSON Schema, implemented Python Protocols or a working
channel-independent runtime. The four internal foundation files now exist. Do not call
the examples below current API payloads or claim execution proof already passed.

### Proposed logical schemas

These are field/relationship inventories from those documents, **not new DDL,
public API envelopes or an invented finalized serialization**.

| Record | Proposed fields / typed content | Required invariants |
|---|---|---|
| `ExperienceDefinition` | `schema_version`, `id`, `name`, `entry`, `default_locale`, `messages`, `variables`, `capability_refs`, `nodes`, `navigation`, `presentation` | Canonical version initially `"1.0"`; stable references; bounded typed state; no executable scripts, business-specific node types or channel routing logic. Required/optional/default details still need a support matrix. |
| Variable | Type, bounds/default, sensitivity, persistence; examples use `string`, `max_length`, `enum`, `sensitivity:"public"`, `persistence:"conversation"` | Collect/decision/assignment types agree; invalid input does not overwrite accepted state. Object/array and sensitivity/persistence enum details are not fully frozen. |
| Capability reference | Alias -> `{ "id": "...", "version": "1.0" }` | Version selects the target definition's `contract_version`; release resolves/pins an authorized immutable capability version. No unversioned "latest." |
| `CapabilityVersion` | Existing JSON spelling: `id`, `contract_version`, `inputs`, `outputs`, `execution`, `policy` | Input/output bounded JSON Schemas; configured business names are data. HTTP example has `kind`, `integration_revision`, `method`, `path`; generic-operation discriminator/field spelling remains to approve. |
| Capability policy | Effect/risk/confirmation; assurance/resource scopes, budgets/retries, receiver idempotency, unknown reconciliation and optional compensation | No policy declaration grants authority by itself. R1 writes need constrained business-approved proof and argument-bound confirmation; transport 200/202 does not prove business success. Not every policy field has finalized JSON spelling. |
| `InteractionEvent` | `event_version`, `event_id`, `binding_id`, `conversation_id`, `kind`, `input`, `expected_prompt_revision`, `locale`, `received_at` | User kinds: start/select/text/cancel/close; result/timeout are authorized internal events. Trusted tenant/application/environment/principal context is derived server-side, not asserted by clients. |
| `InteractionResponse` | `response_version`, `response_id`, conversation/prompt revisions, semantic `message`, `choices`, `input`, `lifecycle` | Contains committed presentation semantics, not credentials/raw provider output/full state. Stable choice/prompt mapping prevents old inputs selecting new actions. |
| `Conversation` | Scope, binding/participant, pinned release/schema/interpreter, revision/node, typed variables, history/subflow frames, deadlines/correlation, principal/assurance | Optimistic revision/fenced ownership; no required phone identity or numeric provider sequence. Principal assurance can expire/revoke independently of graph state. |
| `CapabilityInvocation` | Conversation/turn/position/ordinal identity, pinned contract, input digest, principal/confirmation evidence, lease/revision, status/result/budget | Same operation key/input replays; changed input conflicts. `pending`/`unknown` never become success by timeout or redelivery. |
| `Release` | Immutable experience artifact/hash, schema/interpreter versions, exact capability/integration/subflow/locale/profile/compiler dependencies, approver/audit | One release lineage, no parallel immutable menu catalog; secret values excluded. Draft edit revision, schema version and runtime build differ. |
| `DeploymentPointer` | Application/environment/experience -> active release, compatible bindings and optimistic revision | Activation affects new conversations; existing work remains pinned. Rollback cannot undo remote effects or bypass live revocation. |
| `ChannelBinding` | Trusted application/environment/provider/account/address or widget, ownership/lifecycle and versioned profile | Shortcode is USSD binding data only; provider address is not business identity. Binding does not require a new backend deployment. |

Full node vocabulary: `menu`, `collect`, `transform`, `decision`, `confirm`,
`action`, `subflow`, `wait`, `end`. First-PR support is intentionally only four.
An `action` uses capability aliases and typed input/output mappings; `confirm`
binds exact arguments/principal/revision/expiry; `wait` uses persisted correlation/
deadline and authorized result/timeout paths. Do not accept unsupported variants
and then silently drop their fields.

### Proposed interfaces and dependency rules

| Boundary / proposed port | Input -> output | Enforcement owner |
|---|---|---|
| `verify_ingress` | Raw request -> authenticated provider provenance | Connect; bounded request/signature/token verification. |
| `resolve_binding` | Verified provenance/address -> trusted binding context | Server policy/repository; tenant/application/environment ownership. |
| `normalize` | Verified payload +binding -> `InteractionEvent` | Connect; pure codec mapping, not business routing. |
| `describe_capabilities` | Binding/provider configuration -> versioned profile | Connect; supported controls, encoding/size/timing. |
| Pure transition evaluation | Pinned definition +typed state +event +recorded outcomes/time events -> proposed state/output/invocation commands | Runtime; no HTTP, SQL, credentials, hidden clock or LLM in transition logic. This is a semantic interface, not an existing method signature. |
| Capability orchestration | Invocation command +trusted scope/policy -> validated persisted outcome | Application layer; authorization, confirmation, stable identity, bounded external I/O outside DB transactions, fenced result commit. |
| `render` | Committed response +profile -> channel message parts | Connect; no action execution or silent confirmation truncation. |
| `deliver` / `accept_receipt` | Persisted intent /verified receipt -> submission or delivery update | Connect worker; retries do not re-execute business transitions. |
| Publication/activation | Valid draft +authorized dependencies/review -> immutable release /atomic pointer update | Studio application services; not the pure domain validator. Exact public endpoints remain later work. |

Dependency direction is `API/Connect -> application orchestration -> domain
contracts`. Infrastructure implements context-owned ports; domain models do not
import routers, `SessionService`, SQLAlchemy stores, HTTPX, cloud SDKs or AI
providers. Within the first PR, experience models may import capability reference/
schema declarations **one way**, not form a circular model dependency or add a
third "shared framework" file.

Ownership is `Tenant -> BusinessApplication -> Experience -> Draft/Release`;
applications own environments; environments own bindings and activation pointers.
Bindings route conversations; conversations pin releases and own inbox events,
invocations and semantic outputs; outputs own delivery attempts. Tenants govern
capability versions; release dependencies pin them. Business principals and
portal memberships are separate from channel participants.

Conversation states include `created`, `awaiting_input`, `executing`,
`waiting_external`, `completed`, `expired`, `cancelled`, `blocked_by_policy`.
Invocation states: `planned -> running -> succeeded | pending | failed | unknown`.
Delivery submission/receipt state is not invocation success.

Proposed execution caps already documented: depth <=5, acyclic subflow references,
<=50 internal transitions/turn, <=3 automatic attempts within approved budget,
<=24-hour proof wait. **These are not approved static maximum graph/schema
sizes**. Node graphs may contain intentional bounded loops; do not confuse
acyclic subflow references with a universal DAG-only workflow restriction.

### Concrete configuration examples

These review examples use the documented canonical spelling and the **same
future interpreter and generic HTTP dispatcher**. Neither runs through the
current USSD-only executor or first-PR subset. They demonstrate different
configuration paths, not completed M3 runtime proof.

#### Workflow 1: public service-status lookup

The existing capability fixture is `service_status_lookup@1.0`, accepts bounded
`service_code`, returns `state: available|degraded`, and binds an approved GET
integration under R0/no-confirmation policy. Its JSON is in
[capability contracts](capability-contracts.md). The narrower 16-character
experience input is valid under its 32-character capability input ceiling.

```json
{
  "schema_version": "1.0",
  "id": "experience_service_status",
  "name": "Service availability",
  "entry": "code",
  "default_locale": "en",
  "messages": {
    "code": "Enter the service code.",
    "available": "The service is available.",
    "degraded": "The service is degraded.",
    "failed": "The status could not be confirmed."
  },
  "variables": {
    "service_code": {
      "type": "string", "max_length": 16,
      "sensitivity": "public", "persistence": "conversation"
    },
    "availability": {
      "type": "string", "enum": ["available", "degraded"],
      "sensitivity": "public", "persistence": "conversation"
    }
  },
  "capability_refs": {
    "lookup": { "id": "service_status_lookup", "version": "1.0" }
  },
  "nodes": {
    "code": {
      "type": "collect", "message": "code", "variable": "service_code",
      "validation": { "min_length": 1, "max_length": 16, "pattern": "^[A-Za-z0-9_-]+$" },
      "next": "lookup"
    },
    "lookup": {
      "type": "action", "capability": "lookup",
      "inputs": { "service_code": { "variable": "service_code" } },
      "outputs": { "state": "availability" },
      "on_success": "result", "on_error": "failed"
    },
    "result": {
      "type": "decision",
      "cases": [
        { "variable": "availability", "operator": "equals", "value": "available", "target": "available" }
      ],
      "default": "degraded"
    },
    "available": { "type": "end", "message": "available" },
    "degraded": { "type": "end", "message": "degraded" },
    "failed": { "type": "end", "message": "failed" }
  },
  "navigation": { "history_return": false }
}
```

#### Workflow 2: constrained non-sensitive incident intake

Proposed synthetic capability configuration excerpt, **not a complete approved
write policy or a current registry payload**:

```json
{
  "id": "incident_submission",
  "contract_version": "1.0",
  "inputs": {
    "type": "object",
    "properties": {
      "category": { "type": "string", "enum": ["support", "feedback"] },
      "summary": { "type": "string", "minLength": 1, "maxLength": 120 }
    },
    "required": ["category", "summary"],
    "additionalProperties": false
  },
  "outputs": {
    "type": "object",
    "properties": {
      "reference": { "type": "string", "maxLength": 32 },
      "state": { "type": "string", "enum": ["recorded"] }
    },
    "required": ["reference", "state"],
    "additionalProperties": false
  },
  "execution": {
    "kind": "http",
    "integration_revision": "synthetic_incident_revision",
    "method": "POST",
    "path": "/requests"
  },
  "policy": { "effect": "write", "risk": "R1", "confirmation_required": true }
}
```

For this fixture only, a business-approved constrained principal is supplied in
trusted test context. The registry must additionally supply approved authorization,
receiver idempotency, deadline/retry, callback/lookup and uncertainty policies
before write execution. No workflow ID, participant phone or menu choice grants
that authority. Synthetic summaries contain no personal data; `"public"` is not
a recommendation for real free-form customer input.

```json
{
  "schema_version": "1.0",
  "id": "experience_incident_intake",
  "name": "Incident intake",
  "entry": "category",
  "default_locale": "en",
  "messages": {
    "category": "Enter support or feedback.",
    "summary": "Describe the issue without personal information.",
    "review": "Submit the category and summary you entered?",
    "saved": "The request has been recorded.",
    "cancelled": "Cancelled. Nothing was submitted.",
    "unconfirmed": "The request was not confirmed. Check with business support before retrying."
  },
  "variables": {
    "category": {
      "type": "string", "enum": ["support", "feedback"],
      "sensitivity": "public", "persistence": "conversation"
    },
    "summary": {
      "type": "string", "max_length": 120,
      "sensitivity": "public", "persistence": "conversation"
    },
    "request_reference": {
      "type": "string", "max_length": 32,
      "sensitivity": "public", "persistence": "conversation"
    },
    "submission_state": {
      "type": "string", "enum": ["recorded"],
      "sensitivity": "public", "persistence": "conversation"
    }
  },
  "capability_refs": {
    "submit": { "id": "incident_submission", "version": "1.0" }
  },
  "nodes": {
    "category": {
      "type": "collect", "message": "category", "variable": "category",
      "validation": { "min_length": 1, "max_length": 16 }, "next": "summary"
    },
    "summary": {
      "type": "collect", "message": "summary", "variable": "summary",
      "validation": { "min_length": 1, "max_length": 120 }, "next": "review"
    },
    "review": {
      "type": "confirm", "message": "review", "capability": "submit",
      "inputs": {
        "category": { "variable": "category" },
        "summary": { "variable": "summary" }
      },
      "on_confirm": "submit", "on_cancel": "cancelled",
      "expires_after_seconds": 300
    },
    "submit": {
      "type": "action", "capability": "submit",
      "inputs": {
        "category": { "variable": "category" },
        "summary": { "variable": "summary" }
      },
      "outputs": { "reference": "request_reference", "state": "submission_state" },
      "on_success": "saved", "on_error": "unconfirmed"
    },
    "saved": { "type": "end", "message": "saved" },
    "cancelled": { "type": "end", "message": "cancelled" },
    "unconfirmed": { "type": "end", "message": "unconfirmed" }
  },
  "navigation": { "history_return": false }
}
```

**Encoding caveat:** `confirm`'s `inputs/on_confirm/on_cancel/expires_after_seconds`
above is a review encoding of already-documented semantics; the source documents
have not frozen those field names. Five minutes and the 120-character summary
are fixture values, not approved platform/carrier defaults. They are outside the
first PR. Do not silently treat this example as a new accepted schema.

Only validated authoritative `succeeded` outcomes may enter `on_success`.
Pending/unknown results remain journaled and cannot show "recorded." Exact
serialized pending/unknown/wait/callback routing must be settled before execution
implementation; the existing action example does not fully encode those paths.
Unknown writes retain reconciliation evidence even after conversation completion.

The complete M3 proof also requires the shared locale subflow, transformations,
durable wait/recovery and supported optional compensation cases listed in
[MVP proof scope](mvp-scope.md). These minimal read/write examples do not replace
that acceptance gate. Runtime/registry/API/adapter hashes must remain identical
when those full definitions are eventually exercised.

### Assumptions and unresolved contract decisions

No critical reason to redesign the monolith or engine was found. Remaining work
is contract precision, not another architecture program:

| Decision | First-PR blocker? | Why / boundary |
|---|---|---|
| Exact four-node field/required/default matrix; typed variable/predicate/choice shapes and serialized size/type bounds | **Yes** | "Bounded/strict" is not an implementable numerical/keyword support specification by itself. |
| Supported embedded JSON Schema keywords/dialect, allowed `$ref`/regex behavior, object/array caps | **Yes** | Do not claim arbitrary JSON Schema support or remote schema fetching without an approved safe subset. |
| Capability version/reference mapping, external/generic execution discriminators and policy field/default vocabulary | **Yes** | Must freeze the models tested by this PR; no permissive placeholder dictionaries that later change silently. |
| Initial contract support is internal/partial, not publicly usable complete 1.0 | **Yes, record scope** | Full action/confirm/wait examples must be rejected by the first-PR validator rather than imply execution/publication. |
| Full action/confirmation/wait/subflow serialization and pending/unknown routing | No, before corresponding runtime/extended-contract PR | Already planned generic semantics; the first four-node contract need not implement these variants. |
| Selected business assurance/idempotency/callback methods, real provider bindings | No, before authorized capability execution/live proof | Static declaration/negative tests can use synthetic policy. |
| Development data import/reset, migrations, SLO/region/support/retention quantities | No, before data/deployment-bearing work | First PR has no persistence or external effects. |

## B. Exact first implementation PR

The approved-for-review direction remains **partial S06/S09**, with no facade,
runtime wiring or business module.

| File | Proposed additions / dependency boundary | Acceptance evidence |
|---|---|---|
| `ussd_app/domain/capabilities.py` (new) | Capability/reference/version, bounded schema and external/generic binding/policy declarations using existing Pydantic; pure configuration, no dispatcher or I/O. Shared declarations needed by experience may live here. | Exact supported grammar, invalid policy/binding/version/schema rejection, no credentials/script/remote schema resolution. |
| `ussd_app/domain/experience.py` (new) | Canonical 1.0 metadata; typed variables; discriminated `menu/collect/decision/end`; message/variable/choice/node reference checks and semantic round-trip. One-way import of capability declarations if needed. | Strict supported subset, no coercive invalid state, dangling references/unsupported kinds rejected, order/content retained. |
| `tests/test_experience_contracts.py` (new) | Synthetic valid graph/round-trip and focused invalid graph/type/reference/unsupported-version cases. | Meaningful assertions on graph integrity and supported contract behavior, not trivial getters. |
| `tests/test_capability_contracts.py` (new) | Synthetic HTTP/generic declaration and invalid configuration tests within approved subset. | Policy/schema/binding/version limits, no arbitrary executable configuration or effects while validating. |
| Existing application/configuration files | **None** | No `__init__`, current `MenuConfig`, API, runtime, store, migrations, manifests, CI, frontend, Docker/IaC or provider edits without a scope amendment. |

Review confirms both package initializers contain only docstrings, so importing
the isolated modules need not initialize the application. Keep them that way.
Use existing Pydantic/test tooling; do not add `jsonschema`, a plugin framework,
cloud client or extra common-module file merely to fill the proposal.

### Focused tests and definition of done

Experience cases: a valid collect/decision/end graph and menu choices;
serialization preserves ordered choices/cases; missing entry/node/message/variable
or duplicate choice identity; type/constraint mismatch; unsupported schema/node;
permitted loop versus unreachable terminal policy **as approved**, not blanket
acyclic-node enforcement. Reject `action/confirm/wait` explicitly in the initial
subset. This PR must not use the full workflows above as positive parser fixtures.

Capability cases: approved valid external/generic variants; missing/invalid exact
version; invalid schema bounds/unsupported types/keywords; unauthorized remote
`$ref` or arbitrary executable shape; contradictory risk/confirmation/effect
declarations under the approved policy matrix; secret values rather than references.
Runtime authorization/idempotency enforcement is not "tested" by accepting a flag.

Migration impact: **none**. No tables, stored menus, session records, APIs,
published releases or provider settings change. No feature flag or old-schema
facade is needed. Future direct cutover/import/reset is a separately approved PR.
Rollback is a reviewed revert of the four additions, with no data rollback.

After explicit authorization and implementation:

```bash
.venv/bin/python -m pytest -q tests/test_experience_contracts.py tests/test_capability_contracts.py
.venv/bin/ruff check ussd_app/domain/experience.py ussd_app/domain/capabilities.py tests/test_experience_contracts.py tests/test_capability_contracts.py
.venv/bin/ruff format --check ussd_app/domain/experience.py ussd_app/domain/capabilities.py tests/test_experience_contracts.py tests/test_capability_contracts.py
```

The existing CI already runs backend Ruff/format/pytest with PostgreSQL and
customer frontend type/unit/accessibility/build gates; new test filenames are
discoverable without a CI edit. The operator/onboarding CI expansion is S23,
not a reason to expand this first PR.

Done means exact approved diff, approved field/support matrix attached to review,
targeted checks and existing required CI green, named human **and Copilot** review,
underlying issues fixed before resolving threads, and no domain-specific types/
branches or validation/import effects. No current green result can be claimed
for tests that have not yet been written. This does not complete S06/S09 or M3.

## C. Cost validation

Source: [cost model/calculator](gcp-monthly-cost-model.md),
[workbook](gcp-cost-workbook.json), [official pricing register](gcp-pricing-register.md).
Offline recalculation reproduces all three expected totals.

| Monthly USD | Development A | Pilot B | Commercial C |
|---|---:|---:|---:|
| Cloud Run | 0.00 | 9.69 | 50.89 |
| Cloud SQL compute | 1.26 | 101.18 | 202.36 |
| SQL SSD | 1.70 | 3.40 | 34.00 |
| Retained billable backup/PITR allowance | 0.40 | 1.60 | 16.00 |
| GCS storage/operations | 0.00 | 0.50 | 5.26 |
| Cloud Tasks | 0.00 | 0.00 | 0.14 |
| Cloud Scheduler | 0.00 | 0.00 | 0.00 |
| Internet/network | 0.75 | 7.50 | 90.00 |
| Logging/additional retention | 0.00 | 0.00 | 0.00 |
| Monitoring/trace/Prometheus | 0.00 | 0.00 | 3.60 |
| Secrets | 0.39 | 1.53 | 10.11 |
| Artifact Registry | 0.45 | 0.95 | 3.95 |
| Enhanced Support | 0.00 | 0.00 | 100.00 |
| **Total, before individual-row rounding** | **4.95** | **126.35** | **516.31** |

### Line-item assumptions and independent checks

All cases use USD reference prices in us-central1, 730 hours/month, without
tax/CUD/promotional credits. This is not an approved DRC residency/latency choice.

| Input | A | B | C |
|---|---|---|---|
| Conversations/tenants | 500 synthetic; no production tenants/telecom | 10k /5 | 100k /50 |
| Channels/turns | Fixtures | 40% USSD/40% WhatsApp/20% Web; eight user turns/replies | Same mix/turns |
| Cloud Run requests | 50,000 | 338,000 | 2,985,800 |
| Active CPU-seconds including startup | 10,000 | 74,080 | 686,380 |
| Allocated memory GiB-seconds | 8,000 | 2,651,240 | 8,089,190 |
| Core minimum /memory | 0 /1 GiB | 1 /1 GiB | 3 /1 GiB |
| Worker/frontends | min 0, 1 CPU/0.5 GiB | Same; no always-on worker | Same |
| SQL | f1-micro 120 running hours, local-first tests | Dedicated 2 CPU/8 GiB, single zone 730h | Same capacity **HA**, 730h |
| SSD/backup billable GiB | 10 /5 | 20 /20 | 100 /200 |
| GCS average GiB, A/B operations | 2; 2k/10k | 25; 20k/100k | 200; 200k/1m |
| Tasks create +attempts +control | 2k +2.2k +0.5k | 62k +68.2k +5k | 620k +682k +50k |
| Internet egress GiB | 5 | 50 | 600 |
| Logs GiB/custom metrics MiB | 5 /20 | 15 /50 | 40 /100 |
| Spans /Prometheus samples /read series | 0.1m /0 /0.1m | 2m /0 /0.5m | 12m /20m /2m |
| Secret versions/accesses | 12 /20k | 30 /40k | 150 /500k |
| Artifact GiB | 5 | 10 | 40 |

Request durations: interactive/control 0.2s, receipts/polls 0.1s, task handler
0.5s, minute sweeper 0.1s. B/C include 43,800 sweeper requests, four bounded
Web polls/turn, one WhatsApp receipt/outbound and 10% task retries. Frontend
proxy time is billed as well as backend time; expected serialized occupancy is
conservative and not measured production CPU demand.

Independent major-charge checks:

* Cloud Run B: gross CPU `74,080 x0.000024 +2,600,400 x0.0000025
  =8.27892`; gross memory `2,651,240 x0.0000025 =6.6281`.
  After shared $4.32 CPU/$0.90 memory credits, requests remain below 2m:
  total `9.68702`. C gross CPU `35.49312`, memory `20.222975`, paid requests
  `985,800 x0.40/1m =0.39432` -> `50.890415`. A gross CPU/memory
  `0.24/0.02` fall within those credits. Idle CPU and warm memory are included.
* SQL B: `730 x(2 x0.0413 +8 x0.007) =101.178`.
  SQL C: same x2 for HA =202.356; do not double again.
* SSD C: `100 x0.17 x2 =34`; backups C: `200 x0.08 =16`.
  Backup quantity is assumed retained billable bytes, not verified sufficiency
  for 30-day retention/PITR/RPO or a promise of free transaction logs.
* Enhanced C: `max(100, 0.10 x416.31) =100`. A/B use Basic, not Enhanced.
  Organization-wide spending/actual support charge base must be checked; vendor
  response targets do not fund our staff or guarantee restoration.
* Network: `5/50/600 x0.15 =0.75/7.50/90` for modeled African egress.
  No NA-only free credit; same-region reads/services are assumed uncharged.
  No separate direct-GCS download bytes are billed for the same files.
* Logging: `max(0,5/15/40 -50) x0.50 =0`, with included 30-day retention and
  no extra-retention GiB-months. This is a conditional free-tier result, **not
  omission of logging**. Higher ingestion or approved longer retention costs.
* C telemetry: 9.5m paid trace spans x0.20/million =1.90; 20m Prometheus
  samples x0.06/million =1.20; 1m paid read series x0.50/million =0.50.
* Tasks count API creation **and** push attempts/retries. C has 1.352m
  operations ->0.1408 after its account allowance. Two Scheduler jobs are
  within the three-job allowance; handler calls are not free compute.
* GCS: storage `max(0,GiB -5,000,000,000/2^30) x0.02`, plus Class A above
  5k at $0.005/1k and Class B above 50k at $0.0004/1k. This gives
  `0 /0.501868 /5.261868`; the storage allowance is decimal 5 GB.
* Secrets: `(versions -6) x0.06 +max(0, accesses -10k) x0.03/10k`
  gives `0.39 /1.53 /10.11`. Artifact storage above 0.5 GiB at $0.10/GiB
  gives `0.45 /0.95 /3.95`. No registry scanning/build charge is assumed.

CPU/memory/request credits, secrets/images/GCS and trace allowances are applied
once at their documented account/project scopes. If modeled free credits are
unavailable, expected totals are **13.66 /153.58 /570.31**, respectively. These
are sensitivities, not a second estimate with fresh credits for every project.

**Excluded:** selected carrier/shortcode/setup/per-session tariffs; WhatsApp
recipient/category/window/BSP fees; business API tariffs; identity/MFA/SMS;
optional AI token/call charges; private GitHub runner/plan/artifact charges;
staffed on-call, tenant support, legal/security operations, audits/testing and
tax/exchange. Baseline AI invocation count is zero, not an assertion that AI
is free. Also absent are fixed-IP NAT, paid edge/LB/WAF, extra gateway/private
operator service, live regional DR replica, Redis/Pub/Sub/GPU and unusual incident/
PITR-clone costs. Approving those requires a new scoped quote, not this subtotal.

No HA/SLA/backup-support assumption certifies enterprise availability. Pilot B's
single-zone SQL and A's shared core are not covered by the current SQL HA SLA.

## D. Existing ADRs and dispositions

All files below remain **Proposed**; the disposition is a recommendation.

| ADR / exact document | Recommended disposition | Unresolved decision / first-PR relevance |
|---|---|---|
| [0001 Modular monolith](../architecture/adr/0001-modular-monolith.md) | Accept amended baseline | Record monorepo/layer/deployment-role direction; no four product services. Before PR, record boundary endorsement; actual cloud topology approval later. |
| [0002 Canonical schema](../architecture/adr/0002-canonical-experience-schema.md) | Accept after focused schema-subset amendment/approval | **Mandatory before first PR:** exact partial grammar/type/bounds/version and unsupported-node behavior. Import/reset can wait until cutover. |
| [0003 Channel adapters](../architecture/adr/0003-channel-adapter-model.md) | Accept principles; defer provider/profile details | One semantic interface, no legacy parity. Exact carrier/window/origin profiles before adapters, not isolated model PR. |
| [0004 Deterministic runtime](../architecture/adr/0004-deterministic-workflow-runtime.md) | Accept deterministic/effect boundaries; approve full orchestration grammar later | Endorse no I/O in domain validation and no LLM execution now; pending/wait/retry semantics before execution PR. |
| [0005 Capability registry](../architecture/adr/0005-capability-registry.md) | Accept after contract/policy grammar approval | **Mandatory before first PR:** version/reference, schema subset, HTTP/generic binding and policy declarations. Real receiver/assurance contracts later. |
| [0006 Durable persistence](../architecture/adr/0006-session-persistence.md) | Accept relational/state/journal principles; defer sizing/recovery decisions | No first-PR persistence. Data reset/import, tables, HA/PITR/retention and recovery evidence before corresponding implementation. |
| [0007 Tenancy/identity](../architecture/adr/0007-multi-tenancy-and-identity.md) | Accept separation/invariants; defer actual proof/provider selection | Endorse declarations do not grant authority and tenant context is trusted; live assurance methods are not static-model prerequisites. |
| [0008 Publication/versioning](../architecture/adr/0008-publishing-versioning.md) | Accept draft/release/pinning model; defer activation implementation | Endorse schema/version versus draft/release/build distinction before contract naming; maker/checker and deployment mechanics later. |
| [0009 AI boundaries](../architecture/adr/0009-ai-integration-boundaries.md) | Accept optional draft-only AI; defer intent/agents/Network | First PR adds no AI/provider dependency. Model/context/budget choices before optional AI changes. |

**Before first PR:** formally record 0001's endorsed boundary and approve the
specific 0002/0005 contract foundation. Attach a scoped acknowledgement of
0004/0007/0008/0009 invariants, without treating all future runtime/cloud/identity
details as first-PR blockers. Full 0003/0006 implementation decisions can wait.
No blanket approval of an ADR substitutes for permission to implement four files.

## E. Readiness recommendation and remaining blockers

**Foundation GO: scoped decisions/authorization are recorded and implementation
checks pass.** The former blockers below are resolved for this milestone only.

| Gate | Evidence now | Required closeout |
|---|---|---|
| Baseline architecture direction | Accepted proposed baseline; scoped ADR 0001/0002/0005 approval | No additional architecture program. |
| Implementation authorization | User explicitly authorized exactly four contract/test files | No later runtime/API/provider permission implied. |
| Frozen model grammar and validation support | Approved bounded internal subset, implemented using Pydantic | Advanced variants remain later work. |
| Git/PR/review controls | User removed mandatory GitHub/PR/Actions/external reviewers | Local checks and AI-assisted inspection; Git commits where available. |
| Implementation/test evidence | Four files implemented; 193 focused tests and Ruff checks pass | No execution/publication/registry proof claimed. |

Formal provider accounts, telecom tariffs, WhatsApp onboarding, real business
proof, data migration/reset, live SLOs, cloud resources and 30-day pilot evidence
are later **execution/deployment/launch gates**, not reasons to broaden or block
this isolated static-contract PR once its actual gates close.

Documentation now consistently distinguishes existing source/configuration from
the accepted proposed target, including GCP deployment roles, scoped first-PR
gates and retention/cost assumptions. Superseded PR paths contain redirect notices
instead of obsolete plans. Status capability/example identifier/output/enum agree;
the 16-versus-32 input bound remains compatible narrowing.
No new business module, runtime, schema engine, public API or infrastructure
component was introduced. All existing story/ADR identifiers and first-PR
four-file scope remain intact.
