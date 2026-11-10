# Servinexa

Servinexa is the official multichannel service-workflow product, deployed at
https://servinexa.honestytech.cd. The current installation remains access-restricted
and uses Google SSO. Scoped production supports only explicitly approved,
capability-free Web Chat; external providers remain disabled.

Source: https://github.com/honestytech/servinexa. The canonical local checkout
directory is `servinexa`. See the [OS deployment guide and diagram](docs/deployment.md)
for the actual Linux services, containers, ports, storage and release procedure.

The local [product normalization and rollout guide](docs/readiness/product-identity-normalization.md)
documents the neutral `apps/api/src/bootstrap/`, `config/` and explicit `simulation/`
boundaries, configuration aliases, retained deployment identities and deployment
approval requirements. No deployment is implied by these source changes.

**Google SSO:** the canonical backend and both legacy interfaces now support
explicit Google sign-in, with existing tenant memberships, restricted
operator subjects, durable expiring sessions and revocable logout. Google mode
rejects demo-token authentication, including Web Chat. See the
[Google setup, rollout and rollback guide](docs/readiness/google-sso.md).
The Google SSO foundation first deployed in release `20261109T183623Z-google-sso`
is retained by the scoped production release below. Admin is restricted to approved
`honestytech.cd` Workspace subjects; Studio supports Google accounts from any
domain, with isolated registration for new customers. Live desktop/mobile Google handoff passed;
real Google operator sign-in is confirmed. Customer acceptance and live
logout/expiry acceptance remain pending.

**Studio first-sign-in repair (deployed):** release
`20261109T205100Z-studio-signup` enables
`SERVINEXA_STUDIO_SIGNUP=isolated`, letting a new verified Google customer create an
isolated draft workspace and its first tenant administrator. It does not enroll
the account into any existing tenant, approve verification or grant production.
The installed production overlay selects this mode. Admin policy, existing
memberships and production approval gates are unchanged; no database migration
was required.

**Production activation (deployed):** audited, revisioned tenant activation and
suspension, operator controls and a separate Google-authenticated production Web
Chat composition are deployed in release
`20261109T201700Z-production-web-chat` and retained by
`20261109T212500Z-production-guidance`. No tenant was activated automatically.
This does not enable HTTP business connectors, USSD/Meta or paid credits.
Original evidence must be verified outside the portal; document-byte onboarding
remains unavailable. Google policy, HTTP Basic perimeter, existing keys,
database and shared services are unchanged. See the
[scope, prerequisites and rollout gate](docs/readiness/production-activation.md).

**Studio production guidance (deployed):** release
`20261109T212500Z-production-guidance` distinguishes configured production from
tenant approval. Catalogue, app creation and workspace guidance describe Web Chat
verification and separate Admin approval instead of local test-code instructions.
Local USSD controls are hidden in production; sandbox guidance remains unchanged.
This correction grants no production access and required no database migration.

**Modern Studio (deployed):** current release
`20261110T074500Z-modern-studio` adds direct canvas editing, compact icon controls,
global-only Flow settings, a separate phone simulator and a taller canvas without
library attribution. The release preserves the existing production composition,
Google authentication, HTTP Basic perimeter and customer data. No database
migration, customer-flow publication, tenant activation or provider activation
was performed. Existing legacy-compatible menus also open directly in the modern
canvas, without an opt-in button, content conversion or automatic step-editor
popup. Private documents and anonymous website chat remain disabled.

**Private verification onboarding (implemented, not deployed):** the canonical
Studio now supports business profiles, private document uploads and submission
for review. Admin can download authenticated attachments. Document bytes use
tenant-bound authenticated encryption, bounded storage and retention cleanup.
The responsive English/French verification journey shows profile, document and
operator-review readiness. The qualified AMD64 candidate is
`20261109T222500Z-private-onboarding`; enabling this feature in production still
requires its additive document migration and bounded upload
proxy route. No business has been approved or activated automatically.
Production carrier USSD and unrestricted WhatsApp remain separate, unfinished
work; the existing Meta adapter is a restricted pilot.

**Local sign-in:** `pnpm studio:local` automatically connects Studio and Admin
with their separate synthetic fixture identities; no pasted tokens are needed.
Credentials stay in memory, and production Google sign-in is unchanged.
Sign-out stays signed out until a refresh. For manual role testing, open
`/studio?local_auth=manual` or `/admin?local_auth=manual`.
Restart an existing local runner to enable this change; stopping it removes its
disposable database and uploaded documents.

**Shared menu variables (deployed; demo templates remain local):** schema 1.2 adds generic, typed
choice assignments, typed `assign_from` copies from other session variables,
and public `{variable}` text substitution. Built-in `0` Return / `00` Main menu
controls are available on every interactive screen, including entry. Configure
a terminal `goodbye_target` to offer `99` Goodbye. Shared switches live in Settings;
individual menu/collect steps can override them without navigation graph branches.
Variables can represent any menu data, not just currencies.
Earlier schema behavior is unchanged. New local runners seed `JobAlert (4308)`
as an example, with one `welcome`, `domain`, `validity` and terminal `payment`
path, displayed as five linear canvas steps. Currency, domain, period and price
belong to each conversation; all five domains support daily, weekly and monthly
selection in CDF and USD. Original known prices are retained. The unspecified USD
daily price is explicitly marked **Tarif à configurer**, not invented. These are
subscription previews, not live subscriptions or payments. Unsubscribe remains
unavailable. The Goodbye terminal is configured navigation, not a forward branch.
Shared variables are in **Flow settings > Variables**, and shared navigation
switches are in **General**. Individual steps are edited directly on the canvas.
Existing drafts are not automatically converted or replaced. The **Simulator** button
opens a phone-only dialog rather than stretching the canvas page.
Existing local runners must not be stopped merely to refresh this feature:
their disposable data and document files would be lost. Deployment does not
publish or activate these demo flows.

**Deterministic API-directed processes (source/local only):** the same engine
handles menu choices, typed collection, decisions, API actions and terminal
steps. Schema 1.2 actions can use a `routing` block such as
`{"output":"next_node","targets":{"accepted":"accepted","review":"review"}}`.
The pinned capability must declare that output as a required string enum
matching the configured routes. Only declared graph targets are permitted.
Validated, signed results select the next step atomically; failures follow the
failure path, while uncertain outcomes remain pending without automatic
redispatch. Receipt replay preserves the recorded decision.
The canvas step editor edits API routing and the canvas shows each response branch.
The **API-directed process (mock)** template demonstrates a non-currency flow.
Studio previews remain mock-only. Real HTTP execution still requires the
existing explicit nonproduction opt-in, approved pinned egress and scoped
connector configuration; this feature enables no production provider.

**Local document testing:** `pnpm studio:local` enables onboarding uploads to a
private, owner-only temporary folder on this machine, printed at startup.
PDF/PNG/JPEG files are encrypted and available only through authenticated
Studio/Admin downloads, never public static URLs. No cloud storage or Google
setup is required for this disposable development fixture. Its files, encryption
key and database are removed when the runner stops; use synthetic documents.
This filesystem adapter is forbidden in production. Production continues to
require the explicit private PostgreSQL document adapter.

**Phone preview repair:** draft previews no longer
require production activation. A separate authenticated author-preview adapter
uses only explicitly configured mock outputs, with an independent result key
and conversation namespace; it never sends provider requests or grants
production access. Canvas-only changes no longer reset an active phone session.
Production availability depends on the approved runtime configuration.
Restart an already-running localhost fixture to load backend changes.

**Studio interface (deployed):** phone previews use
iPhone-like chrome, a live computer-local clock, an interactive dial pad and
call/reply/cancel controls. Menus expand without an inner scrollbar, and the
reply label is visually hidden. Canvas connectors curve, colliding loaded cards
are separated using their measured sizes, and dragging retains dropped
positions when saving. Generated node names such as
`node_usd_welcome_<32-hex-ID>` display as `usd_welcome`; technical IDs remain
unchanged. These changes are included in the modern Studio release.

**Anonymous website chat (qualified locally, not deployed):** a separate opt-in adapter
now supports the same capability-free published flows for website visitors,
without customer sign-in. Studio provides exact HTTPS-origin settings, a company
privacy URL and copyable embed code. Admin approval fingerprints the anonymous
connection separately from member Web Chat; changing settings or pausing a
connection invalidates its approval. Visitor proofs and encrypted, bounded,
30-minute sessions are separate from Google accounts. AMD64 candidate
`20261110T000312Z-website-chat` passed synthetic desktop/mobile setup, strict-CSP
embedding, private-document review and full encrypted-session backup recovery.
Google endpoints were stubbed; this is not live Google or provider acceptance. See
[`production-activation.md`](docs/readiness/production-activation.md) for the
explicit schema, proxy and activation requirements. No real provider or live
tenant has been activated by this work.

**Legacy UI reconnection:** `/`, `/portal` and `/studio` now reuse the original
customer catalogue, workspace, visual menu editor, graph and phone controls.
`/admin` and `/admin/platform` reuse the original operator interface in single-host mode, which
connects these interfaces exclusively to the TypeScript control-plane APIs;
there is no Python fallback. The replacement customer/Studio/operator shells
have been retired from the active deployment. Canonical collect/action experiences retain their
full definitions, capability contracts and canvas metadata inside the legacy
workspace. Author previews use the shared server-side Runtime in the separate
sandbox; the installed production composition deliberately denies author simulation.
Draft saving, immutable publication, history, channel bindings and scoped
operator review remain separate operations. Unscoped production
activation, paid-credit operations, AI, document-byte transfer and credential
issuance remain unavailable rather than being simulated as successful.
Reference-mode Python UI regression support remains isolated. These interfaces
are retained in the scoped production release; no real provider is activated.

**Local 4308 migration:** `pnpm studio:local` now seeds **JobAlert (4308)** from
the canonical snapshot of local published legacy version 4 and restores its draft
when selected. Restarting this disposable fixture resets its data; the original
SQLite database is untouched. Publish the draft, enter `4308` under **Local USSD
code**, bind it and start a simulated session. The existing menu inspector,
React Flow graph, phone frame and dial pad are reused; execution remains on the
shared TypeScript Runtime. No payment, PIN collection or provider call is enabled.
Automatic return was compiled into explicit configuration for this unambiguous
menu tree. Unsupported execution hooks or history-dependent graphs are rejected,
not silently migrated.

**HonestyTech deployment:** the existing target is project `airtel-vas`, VM
`airtel-4308`, zone `africa-south1-b`; see the
[private-demo deployment proposal](docs/readiness/gcp-private-demo-deployment.md).
The approved deployment is recorded there; additional rollout approval remains required.
The existing legacy services/databases and root-domain DNS must not be changed.

**Historical implementation notes below, reviewed 2026-11-08; current identity and deployment are described above.**
At that review, the former Signal Studio source was pre-production, without a
production customer/session/deployment compatibility obligation. These notes are
historical source references, not the current deployment status. The
domain-agnostic Servinexa and cost-optimized GCP direction was the
accepted **proposed baseline**. The internal four-file contract foundation under
ADRs 0001/0002/0005, the Compose deployment wrapper, Milestone 2's pure four-node
engine, Milestone 3's typed actions, Milestone 4's durable invocation/trusted
execution and Milestone 5's secure non-production HTTP connector foundation are
authorized. Local additive migration files and disposable database/mock HTTP
tests are authorized; production credentials, live migrations, real provider
activation and deployment are not.

**TypeScript migration Phase 1 is implemented locally:** the pnpm workspace,
strict TypeBox contracts, pure five-node Runtime, health-only Fastify shell and
Python equivalence harness. See [the Phase 1 guide](docs/architecture/typescript-phase-1.md)
for installation, numeric/serialization rules, mock workflows and remaining
authorization gates. The Python application remains intact; no API/database
cutover, connector port or deployment is included.

**TypeScript migration Phase 2 is implemented locally:** Drizzle/`pg` durable
execution on the existing Alembic journal, trusted development authorization,
actor-bound confirmation, dispatch fencing and recovery. The
[Phase 2 guide](docs/architecture/typescript-phase-2.md) records the file
inventory, Python equivalence coverage and 37 actual PostgreSQL test results.
No operational schema, public Runtime API, HTTP connector or deployment cutover
is enabled.

**TypeScript migration Phase 3 is implemented locally:** a shared REST encoder,
scoped secret interface and pinned HTTP/TLS capability executor integrated with
trusted claims and PostgreSQL dispatch fencing. The
[Phase 3 report](docs/architecture/typescript-phase-3.md) records HTTP equivalence,
negative security tests, intentional differences and remaining production gates.
Production HTTP activation, platform API cutover and deployment remain disabled.

Start with [the documentation index](docs/README.md) and
[the final architecture/first-PR review](docs/readiness/final-architecture-first-pr-review.md)
for architecture proposals and subsequent approval gates. The USSD APIs, default
account exceptions, optional Redis and VM recipes below describe existing
source/configuration only; they are not target requirements. Setup/deployment
commands are reference instructions, not permission to run migrations, contact
providers or provision/deploy resources.

An **independent, AI-assisted XML-RPC USSD orchestration application**. Customer
service can configure menus, prices, navigation, application calls and
end-of-session actions without changing backend code.

This project has no dependency on the load-test script or its project.

See [platform design diagrams](DESIGN.md) for Mermaid deployment, authentication,
USSD, publishing, verification and credit-accounting flows, and
[architecture](ARCHITECTURE.md) for implementation boundaries.

The monorepo-style layout contains the backend, `web` customer portal, and
`admin-web` operator portal. Project requirements for future agents are in
`.github/copilot-instructions.md`. Application assistance depends on the
`AssistantModel` contract, with OpenAI/Ollama HTTP adapters in infrastructure.
Frontend features depend on focused JSON/document/application API contracts;
customer assistant rendering and operator credit management are separate features.
Both portals share Fluent UI v2 primitives and server-rendered theme styles.
Use shared `Button`/`DialogButton` with icons and visible labels for primary
actions, forms, dialogs and expanded/mobile navigation. Reserve `iconOnly` for
compact contextual controls, table-row actions and the collapsed navigation rail. Hover/focus
tooltips, screen-reader names, disabled permissions and minimum 44px targets
remain available. Phone keys use digit/symbol icons.
Application styling uses classes, not JSX styles or direct DOM style mutation;
the canvas and component libraries manage their own runtime positioning.

Drafts, published versions, audit and completion-delivery tables have server-side
pagination, accurate totals and sorting on every data column. Choose 10, 25, 50 or
100 rows per page; sort with Fluent UI v2's built-in column headers or the
mobile-friendly Sort by and Order controls. Page-size controls sit with pagination.
Refresh returns tables to their newest first page. List APIs accept `limit` (1–100),
`offset`, allowlisted `sort` and `order` (`asc`/`desc`), returning `items`, `total`,
`limit` and `offset`. Older records remain accessible beyond the initial batch.

## What is included

- Separately deployable Next.js/TypeScript customer and operator portals using
  Microsoft Fluent UI v2 components and class-based styling, with visual menu graph, editing, phone preview,
  shared values, drafts, version history, audit history and delivery monitoring.
- FastAPI XML-RPC session runtime with durable state and response replay.
- Configurable HTTP application actions during navigation: response mappings,
  session variables, conditional routes and configured error menus.
- Durable completion-action outbox, retry/backoff, dead-letter inspection and
  administrative retry with stable idempotency keys.
- Explicitly selected OpenAI or private Ollama AI assistance that creates validated drafts for human review.
  AI never publishes changes or controls live USSD routing.
- PostgreSQL support, optional Redis menu cache, JSON logs, Prometheus metrics,
  OpenTelemetry traces, CI, database migrations and Docker Compose.
- Admin, editor and viewer permissions through separate bearer role tokens.

**No real payment or subscriber integration is enabled by default.** The
captured PIN message is response text only. This application does not generate
a mobile-money handset prompt, receive PINs or charge money on its own.

## Authoritative menu baseline

The source endpoint was browsed on November 6, 2026 using 74 requests.
`menus/discovery.json` preserves the responses without phone numbers or session
IDs. `menus/default.json` reproduces the captured welcome, domain, currency,
CDF validity, USD validity, back navigation, invalid welcome choice and exit.

The **USD menu has only weekly 2.0 USD and monthly 6.0 USD**, not a daily option.
The CDF daily payment message was observed during the earlier five-step test.

Unsubscribe and the other payment-completion branches were not safely
discovered. Their visible choice labels are preserved, but destinations remain
explicitly unconfigured. Selecting one returns an XML-RPC fault 501, not an
invented menu. Customer service must supply verified definitions before enabling
those branches. Nothing contacts the original endpoint during normal operation.

## Local setup

Python 3.10+ and a Node.js version supported by the installed Next.js release
(Node 22 LTS recommended):

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.lock -r requirements-dev.txt
cp .env.example .env
```

Generate distinct role tokens with `openssl rand -hex 32` and populate
`CS_ADMIN_TOKEN`, optionally `CS_EDITOR_TOKEN` and `CS_VIEWER_TOKEN`, in `.env`.
Do not commit `.env`. Missing role tokens disable the corresponding access.

Development is **Develop locally -> Test -> Commit where Git exists -> Deploy
manually after authorization**. PRs, feature branches, GitHub Actions and external
reviewers are optional, not prerequisites. Use AI-assisted inspection and the
existing checks:

```sh
.venv/bin/ruff check ussd_app tests migrations
.venv/bin/ruff format --check ussd_app tests migrations
.venv/bin/python -m pytest -q
(cd web && npm run typecheck && npm test)
(cd admin-web && npm run typecheck && npm test)
```

Run relevant frontend builds/accessibility checks when UI changes require them.
Inspect changes and make a focused local Git commit only if a Git worktree exists;
do not initialize Git or configure a remote implicitly. The new canonical
contracts support the internal schema 1.0 `menu`/`collect`/`decision`/`end` subset
and schema 1.1 capability actions. The pure runtime can execute these bounded
contracts, but they are **not a complete MVP or publication-ready
experience format**.

### Milestone 2: pure deterministic runtime

`ussd_app/domain/runtime.py` implements the logical Servinexa Runtime boundary
inside the existing Python package. The inherited `ussd_app` name is not a USSD
dependency; no package-wide rename/import migration is part of this milestone.
There is one engine, not separate implementations for communication channels.
It has no HTTP, database, GCP, clock, AI or provider calls.

```python
from pathlib import Path

from ussd_app.domain.experience import ExperienceDefinition
from ussd_app.domain.runtime import (
    ExecutionState, SelectionInput, TransitionEngine, ValueInput,
)

# File loading belongs to the caller, not the transition engine.
definition = ExperienceDefinition.model_validate_json(
    Path("demos/service-selection.experience.json").read_text()
)
engine = TransitionEngine(definition)
outcome = engine.initialize()
outcome = engine.advance(outcome.state, SelectionInput(choice_id="group"))
outcome = engine.advance(outcome.state, ValueInput(value=4))
assert outcome.status == "completed"
saved = outcome.state.canonical_json()
restored = ExecutionState.model_validate_json(saved)
assert engine.resume(restored) == outcome
```

The same `TransitionEngine` runs
[`service-selection`](demos/service-selection.experience.json) and
[`incident-intake`](demos/incident-intake.experience.json) demonstration definitions.
Both use only the four supported node types. They collect/select local data and
finish; **neither submits anything to a business system**.

* `initialize()` seeds declared defaults, follows automatic decisions and returns
  a menu/collect interaction or completion. `resume(state)` reconstructs a
  checkpoint without consuming customer input.
* `advance(state, event)` consumes an exact enabled choice ID or a typed scalar.
  Serialized events have `type:"selection", choice_id` or `type:"value", value`;
  numeric menu indexes, string-to-number coercion, whitespace trimming, message
  templates and channel formatting are not implicit runtime behavior.
* Interactions contain literal authored messages/locale metadata, ordered choices
  or the narrowed scalar input schema. Decision cases use ordered `equals`
  comparison, first match wins, otherwise the declared default. An evaluated
  case with a missing variable is an execution error, not silently false.
* State is distinct from the definition: state/schema versions, experience ID,
  canonical-definition SHA-256 digest, current node, scalar values, completion/
  input expectations and committed transition count. The engine snapshots the
  definition and copies state; returned interaction objects cannot mutate its
  private definition/schema. Changed definitions cannot resume old states.
* Each call permits at most 128 automatic decision edges; a state permits 1,024
  committed transitions and <=256 KiB canonical state JSON. Exited interactive
  cycles are supported. Automatic cycles, total exhaustion and state capacity
  return structured execution errors.
* Outcomes are `waiting`, `completed` or `error`, with typed interactions/errors.
  Invalid input and failed automatic chains preserve the prior checkpoint rather
  than committing partial values/transitions. Malformed/wrong-definition state
  returns an error without a trusted continuation. Error messages do not echo
  rejected input values. Completion is stable on resume; further input is rejected.

```sh
.venv/bin/python -m pytest -q tests/test_runtime.py
.venv/bin/ruff check ussd_app/domain/runtime.py tests/test_runtime.py
.venv/bin/ruff format --check ussd_app/domain/runtime.py tests/test_runtime.py
```

**Limits:** caller-owned state must be trusted/protected, especially sensitive
values. Schema validation and the definition digest do not authenticate state,
prove its transition history or supply replay deduplication, tenant authorization,
encryption, persistence, immutable publication pinning, asynchronous execution
services or delivery guarantees. Milestone 3 adds the pure invocation boundary;
Milestone 4 separately adds application-level persistence and trusted execution
below. No current USSD/API consumers are
wired to the new engine. `state_version` describes this internal state format,
not a deployed release/interpreter identity. Those orchestration/integration
concerns remain separately scoped future work; no deployment is authorized.

### Milestone 3: typed actions and mock capability execution

Experience schema **1.1** adds `action` and optional `end.display`; existing
schema **1.0** definitions and canonical serialization remain compatible.
An action names an alias in `capability_refs`, which pins exact capability ID/
version. `inputs` map capability fields from workflow variables; `outputs` map
capability fields to unique workflow variables. The engine validates assignable
scalar types, enum domains and bounds against its caller-supplied catalog.

```json
{
  "type": "action",
  "message": "submit",
  "capability": "submit",
  "inputs": {"category": "category", "description": "description"},
  "outputs": {"reference": "reference"},
  "success": "done",
  "failure": "failed",
  "authorization": {"permission": "request.submit"},
  "confirmation_required": true
}
```

This is a node excerpt, not a standalone definition. Executable configuration-only
bundles are [`status inquiry`](demos/status-inquiry.mock.json) and
[`service request`](demos/service-request.mock.json). Both use the same engine,
`CapabilityExecutor.execute(InvocationRequest) -> InvocationResult` interface and
`MockCapabilityExecutor`; HTTP/generic bindings are metadata only. Their returned
status/reference is synthetic: **nothing is submitted to an external system**.

```python
import json
from pathlib import Path

from ussd_app.domain.capabilities import CapabilityVersion
from ussd_app.domain.experience import ExperienceDefinition
from ussd_app.domain.runtime import TransitionEngine, ValueInput
from ussd_app.infrastructure.mock_capabilities import MockCapabilityExecutor, MockResponse

bundle = json.loads(Path("demos/status-inquiry.mock.json").read_text())
definition = ExperienceDefinition.model_validate(bundle["experience"])
catalog = tuple(CapabilityVersion.model_validate(c) for c in bundle["capabilities"])
responses = {
    (definition.capability_refs[alias].id, definition.capability_refs[alias].version):
    MockResponse.model_validate(response)
    for alias, response in bundle["responses"].items()
}
key = b"synthetic-documentation-mock-key-0001"  # Not a production credential.
executor = MockCapabilityExecutor(
    catalog, responses, permissions=frozenset(bundle["permissions"]), result_key=key
)
engine = TransitionEngine(definition, capabilities=catalog, result_key=key)
outcome = engine.initialize(execution_id="unique-local-example-001")
outcome = engine.advance(outcome.state, ValueInput(value="synthetic"))
assert outcome.status == "pending"
result = executor.execute(outcome.invocation)  # Caller dispatches, never the runtime.
outcome = engine.accept_result(outcome.state, result)
assert outcome.interaction.data == {"status": "available"}
```

* State schema 1.1 adds a caller-owned unique `execution_id`, pending request,
  sticky unknown-outcome flag and bounded terminal receipt digests. Invocation
  IDs bind execution/definition/node/transition ordinal and capability/input
  digests. Catalog content changes invalidate pending intent even if its version
  string was reused. State and pending requests are serializable.
* Writes and R1-R3 capabilities require confirmation policy; actions cannot weaken
  it. `ConfirmationInput(confirmed=True)` releases a waiting action; `False`
  follows failure without dispatch. Only `pending` outcomes expose an executable
  invocation. Action permission/risk declarations are **not authorization**.
* Signed success validates outputs before mapping and takes `success`; definitive
  signed failure takes `failure`. `pending`/`unknown` remain paused, never infer
  failure from a timeout, and permit a later trusted terminal result. Identical
  terminal duplicates do not advance again; conflicts/stale/untrusted receipts
  return structured errors. Failed transitions preserve the checkpoint.
* Local HMAC receipts prove possession of the supplied mock key, not provider
  execution, tenant authorization or authenticated human confirmation. A future
  trusted execution service must enforce principal/resource/environment policy
  and confirmation evidence before any live execution is enabled. Milestone 4
  implements that boundary with explicit development identities and grants;
  production identity/provider integration remains excluded.
* There is **one attempt and no automatic retry**. The mock's 1,024-entry cache
  replays identical requests and rejects changed requests with the same ID.
  Denied requests do not poison the cache. Pending/unknown fixture responses
  replay until the caller supplies a later signed receipt; no background worker
  or reconciliation service exists.
* Cache/receipt history is **in-memory, not durable exactly-once enforcement**.
  Caller uniqueness, trusted state, encrypted storage, execution journals and
  real provider idempotency remain future requirements. Raw state/request/result
  JSON carries business values; protect it and use `.safe_summary()` for logs.
  Inputs/outputs are masked in summaries and hidden from object representations.
  `end.display` rejects variables classified sensitive, but classifications are
  declarations, not automatic sensitive-data detection. Keep secrets outside all
  workflow payloads; use symbolic result error codes, never provider error text.
  This describes the standalone Milestone 3 engine/mock; Milestone 4 adds durable
  database suppression below, still without external exactly-once guarantees.
* Milestone 3 added no live HTTP, payment, channel adapter, persistence, migration,
  autonomous AI, arbitrary script execution, infrastructure or deployment.

```sh
.venv/bin/python -m pytest -q tests/test_generic_actions.py tests/test_runtime.py tests/test_experience_contracts.py tests/test_capability_contracts.py
```

### Milestone 4: durable invocation and trusted local execution

`ussd_app/application/execution.py` wraps the **unchanged deterministic Runtime**
with the existing relational store's transactions. No new engine, microservice,
public endpoint, channel authentication or live connector is introduced.

| Persistent table | Purpose |
| --- | --- |
| `runtime_conversations` | Tenant FK, actor ownership, unique execution ID, canonical definition/digest, pinned capability snapshots, current state and revision. |
| `runtime_invocations` | Unique invocation/idempotency identity, bound request, lifecycle/attempts/timestamps, hashed claim credential, authorization/confirmation references, validated result and bounded receipt/status/time history, recovery codes. |
| `runtime_confirmations` | Actor/tenant/invocation/context-bound evidence, expiration and transactional single-use consumption. |
| `runtime_turns` | Durable accepted-turn identity/digest and outcome/revision receipts. |

The journal's committed **`ready` row is the dispatch outbox**: state and intent
are written in one transaction. Workers must successfully `claim()` the row
before executing. PostgreSQL uses the existing conversation-key transaction
advisory lock plus row locks; SQLite uses existing `BEGIN IMMEDIATE`. Unique/FK/
status/attempt constraints and revision checks provide additional safeguards.
This is serialized database commitment and one dispatch authorization attempt,
**not exactly-once external execution**.

Lifecycle: `awaiting_authorization` or `awaiting_confirmation` -> `ready` ->
`claimed` -> `succeeded` / `failed` / `unknown`. Provider `pending` results keep an
active claim; unknown state remains sticky. Customer decline before confirmation
records `failed`/`DECLINED` with zero execution attempts.
Identical accepted turns/results replay current state without another commitment;
changed keys/results and stale revisions reject. Only validated, authenticated
results update output variables and durable receipt/state atomically.

**Trust and confirmation:** `DevelopmentAuthenticator` is an explicitly injected
credential-to-principal registry, with hashed credential lookup, role/expiry
verification and revocation. There is no anonymous/default authentication.
`TrustedPrincipal` identifies tenant/actor and exact capability/version/permission/
risk grants, including optional input-resource allowlists. The service checks
conversation ownership before customer access and rechecks current owner grants
and pinned capability content before every execution claim. Executors and
reconcilers have independent tenant-scoped credentials/grants. A mock HMAC result
alone cannot authorize an operation or submit a result: executor identity and its
specific hashed claim credential must also match.

`issue_confirmation()` requires the authenticated conversation owner and the exact
input digest. Evidence binds tenant, actor, conversation, invocation/execution,
definition, capability content/version, input payload and declared permission/
policy. `authorize()` consumes it transactionally and releases the pure runtime's
confirmation gate. Evidence expires after 120 seconds by default (1–300 seconds
allowed), is checked again at `claim()`, and cannot transfer/replay. Expired evidence
can be renewed **before execution**, not after a claim. The controlled
`confirmed=False` -> `True` flag is excluded from the immutable context digest;
changing any operation input/context invalidates evidence.

**Recovery:** reconstruct the service with the same protected database, result key,
trusted catalog and identity configuration; `get()` restores persisted state.
`recover()` is a tenant-scoped reconciler operation that marks expired claims
unknown in both journal and runtime state. `reconcile()` accepts a validated trusted
receipt; the original executor may also submit a late result using its original
claim credential. Unknown work is never automatically re-queued. There is **one
dispatch attempt and zero automatic retries**, even for a crash that might have
occurred before sending. Caller/worker polling and actual provider reconciliation
are not implemented.

Run the five durable mock demonstrations locally; this command creates and cleans
only its own temporary SQLite database and contacts no external system:

```sh
.venv/bin/python -m demos.durable_mock
```

It proves restart restoration, duplicate turn suppression, authorization denial,
bound write confirmation, and a lost response becoming unknown with unsafe retry
rejected. Explicit mock reconciliation completes the write. Exactly two synthetic
operations are performed; **zero external operations**.

**Local migration:** `migrations/versions/0004_durable_invocations.py` is additive,
following revision `0003`. Existing customer/menu/session data is untouched.
Upgrade/downgrade and ORM metadata parity are tested on disposable SQLite and
PostgreSQL databases. Downgrade drops the four new tables and is destructive if
populated: never use it for application rollback. The existing store's development
`create_all` behavior remains; use reviewed Alembic upgrades to record schema
history. The deployment wrapper is unchanged.

```sh
# Explicitly select a disposable LOCAL database, never a live GCP URL.
DATABASE_URL=sqlite+pysqlite:////absolute/local/path/test.sqlite3 .venv/bin/alembic upgrade 0004
# PostgreSQL integration URL must identify an isolated test database.
TEST_DATABASE_URL='postgresql+psycopg://localhost/servinexa_test' .venv/bin/python -m pytest -q tests/test_durable_execution.py tests/test_invocation_migration.py
.venv/bin/ruff check ussd_app tests migrations demos/durable_mock.py
.venv/bin/ruff format --check ussd_app tests migrations demos/durable_mock.py
.venv/bin/python -m pytest -q
```

Before any later production migration, obtain separate authorization, back up and
test restore, review generated SQL/locks and validate staging behavior. Application
image rollback never rolls back invocation/customer database history.

**Security limits:** these are local development credentials and trusted configured
resource allowlists, not production IAM or authoritative business-resource lookup.
Actual customer confirmation is authenticated through this local application
interface, not a channel/customer identity-provider proof. Auth/result-key rotation,
production policy provisioning, encrypted storage/access/retention and operational
reconciliation remain required before live enablement. State/result data contains
business values; restrict DB/file access and use redacted summaries.
Credential-named fields, configured credentials and recognizable bearer/private-key
values are rejected before commit; symbolic error codes alone are logged. This is
not universal secret/DLP detection: approved schemas and callers must remain
secret-free, including descriptive metadata. Lease expiry is not proof of failure,
and recovery cannot invent a provider outcome.

The foundation is ready for **separately scoped non-production HTTP connector
development**, with secret resolution, egress/SSRF controls, deadlines/bounds and
provider idempotency/reconciliation contracts. It is **not ready for live connector
activation or production deployment**.

### Milestone 5: secure non-production HTTP capability connectors

`HttpCapabilityExecutor` implements the existing invocation interface without
changing the pure Runtime or schema 1.0/1.1. It is **disabled by default**;
`enable_nonproduction=True` is an explicit local development opt-in, not production
approval. No new public endpoint, worker service or channel adapter is added.

**Existing REST reuse:** `application/connectors.py:ConnectorClient.prepare_request`
extracts the existing request builder for both legacy REST execution and canonical
capabilities. Existing `domain/menu.py:Connector` authentication/secret references,
headers, encoded path/query parameters, typed JSON construction and scalar JSON
pointers are reused. Bearer, basic and header/API-key authentication are supported;
query credentials are deliberately disabled on the canonical HTTP path. Legacy
customer host/secret approvals and `/admin/integrations/test` remain intact.
That unsaved-settings test UI uses the legacy executor, **not** the new trusted
canonical dispatch boundary; this milestone does not harden every legacy network
caller or enable canonical HTTP execution through that UI.

`HttpIntegration` is trusted server configuration pinned to tenant, exact
capability/version/content and integration revision. It supplies approved origin/
address pins, typed path/query/flat JSON input mappings, scalar output pointers,
terminal success/failure contracts and optional provider idempotency support.
Customer input cannot choose endpoints, methods, credentials or expressions.
Path inputs are non-traversing ASCII unreserved segments; query/JSON strings may
contain Unicode. Nested input objects, arbitrary header templates, multipart
uploads and production connector configuration APIs are not implemented.

**Egress policy:** `infrastructure/http_egress.py:EgressPolicy` requires an exact
HTTPS origin and up to eight operator-reviewed globally routable IPv4 pins.
Sockets connect directly to a literal approved IP, verify the connected peer and
retain the original host for TLS/SNI/certificate validation. There is no DNS
resolution/re-resolution, redirect following, proxy-environment use, cookie jar
or transport retry. Internal/private/metadata/link-local/reserved addresses,
noncanonical hosts, Unix sockets and tunneled/global IPv6 are rejected. Fixed
pins require manual review/update when the provider changes addresses; no automatic
fallback occurs. Only an explicitly marked local fixture may use a literal
loopback HTTP/HTTPS origin and matching loopback pin.

This socket restriction applies to this adapter, not the entire VM or legacy REST
stack. **Before any production enablement, independently enforce deny-by-default
container/VM egress** permitting only reviewed destinations and required trusted
credential-service access, and deny internal/GCP metadata routes. Review routing,
NAT/proxies, TLS trust, pin rotation and credential scope in that deployment.
No firewall, paid GCP service or running infrastructure was changed.

**Secrets:** the provider-neutral `SecretProvider.resolve(tenant_id,
integration_revision, reference)` interface resolves only approved references.
`EnvironmentSecrets` uses explicitly supplied scoped aliases, with no cross-tenant
or cross-revision fallback:

```python
from ussd_app.infrastructure.http_capabilities import EnvironmentSecrets

secrets = EnvironmentSecrets({
    ("tenant-example", "integration.v1", "CONNECTOR_API_TOKEN"):
        "SERVINEXA_NONPRODUCTION_API_TOKEN"
})
```

Supply that environment variable securely outside source control; do not put its
value in capability/workflow definitions, logs, CLI arguments or image layers.
Secrets are read afresh for each dispatch, allowing rotation without rewriting
workflow state. Reference authorization and integration changes require trusted
operator review and a new pinned revision. Environment fixture access is not a
production secret-management solution. A future GCP provider should use Secret
Manager with workload/service identity, least-privilege access to exact approved
tenant/revision/secret versions, audited reference resolution and controlled
rotation/revocation. No Secret Manager access or production credentials are enabled.

**Dispatch and outcomes:** call `TrustedExecutionService.execute_http()` with an
authenticated executor credential and the pending conversation/invocation.
The service claims the committed intent; the adapter rechecks tenant, current
owner/executor grants, capability, request, lease and bound unexpired confirmation
before secrets and immediately before sending. Only the actual trusted service
may bind a claim. A transaction commits `dispatch_started_at` and
`integration_digest` before socket I/O, fencing concurrent/repeated dispatches.
Network I/O remains outside database transactions.

Requests/responses are bounded to at most 64 KiB, with an 8 KiB response-header
limit, one overall deadline and cancellation polling. Compressed responses are
rejected. JSON must have finite values and unique keys; projected outputs must
satisfy the pinned capability schema. Errors contain symbolic codes, not exception
payloads; HTTPX request logging is avoided and this transport's httpcore DEBUG
traces are suppressed, including credential-bearing response headers. Configured
credential echoes are rejected before output persistence. This is not universal
DLP: operators must keep schemas and configuration secret-free.

Terminal success and definitive rejection require explicit provider contracts;
HTTP status alone does not prove business success. `202` remains pending.
Ambiguous write responses, lost responses, cancellation/timeouts after dispatch
and uncommitted outcomes become **unknown**, never unsafe automatic retries.
Pre-send rejection is definitive failure; safe read errors may fail without
claiming a write occurred. Every request carries `x-servinexa-invocation-id`;
`idempotency-key` is forwarded only with explicit provider support. One local
dispatch authorization does **not** guarantee exactly-once external effects.
Use the existing trusted `recover()`/`reconcile()` interfaces for unknown work;
provider-specific status lookup, callback authentication and polling are deferred.

**Local migration and demonstrations:** revision
`0005_http_dispatch_fence.py` adds two nullable journal columns after `0004`.
Existing databases require an explicit reviewed upgrade; `create_all` does not
add columns to existing tables. No live migration was run. Removing the safety
fence by downgrade is not application rollback and must not be done on an active
journal. Back up/test restore and review staging SQL/locks before any separately
authorized production migration.

```sh
# Reference only: explicitly select a disposable LOCAL database.
DATABASE_URL=sqlite+pysqlite:////absolute/local/path/test.sqlite3 .venv/bin/alembic upgrade 0005
# Owned loopback HTTP/HTTPS fixtures; no external provider calls.
.venv/bin/python -m pytest -q tests/test_http_capabilities.py
# Isolated PostgreSQL locking, journal and migration checks.
TEST_DATABASE_URL='postgresql+psycopg://localhost/servinexa_test' .venv/bin/python -m pytest -q tests/test_http_capabilities.py tests/test_durable_execution.py tests/test_invocation_migration.py
```

The HTTP fixtures configure both existing status inquiry and service-request
workflows on the same engine/interface: GET lookup, confirmed typed POST,
authenticated secret scope/rotation, bounded failures, unknown outcomes and
concurrent duplicate suppression. They also exercise PUT/PATCH/DELETE/HEAD/OPTIONS
and verified local TLS. No actual business data is submitted.

**Next gate:** implement provider-specific reconciliation/receipt contracts and
durable worker recovery, then production identity/secret/egress governance and
staging fault testing before separately approving real provider activation.
The connector foundation is ready for further controlled local integration work,
**not production HTTP execution or deployment**.

Start the backend:

```sh
.venv/bin/python -m uvicorn ussd_app.main:app --env-file .env --host 127.0.0.1 --port 8082 --no-access-log
```

In another terminal, start the dashboard:

```sh
cd web && npm ci && npm run dev
```

Open **http://localhost:3000** and sign in using the appropriate role token.
Backend readiness: `http://127.0.0.1:8082/health`.
API documentation: `http://127.0.0.1:8082/docs`.

Local development uses SQLite unless `DATABASE_URL` is set. Deployed instances
should share PostgreSQL. `API_INTERNAL_URL` is a frontend **build-time** setting;
rebuild when changing the backend target.

## Customer-service workflow

1. Select a USSD application from My apps, then open its Menu Studio.
2. Edit menu text, choice labels/destinations, shared prices or workflow actions.
3. Preview using the phone simulator. It never calls connected applications.
4. Save a draft, or ask AI for a proposal and review it before applying it locally.
5. An administrator validates and publishes. Existing sessions retain their
   original version; only new sessions use the new publication.

Editors can create drafts but cannot publish. Viewers can inspect configuration
and operations. Restoring a prior version loads it for review; it does not
silently publish or mutate active sessions.

### Automatic Return

In **Menu Studio → Shared settings**, enable **Automatic 0. Return** and set
the label (for example, `Retour`). Save the draft and publish separately when
approved. The runtime, trusted preview, canvas cards and phone simulator add
`0. Return` to every non-entry, non-terminal node without storing extra choices.
An existing `0` choice always wins, including a deliberately unsupported choice.
Older menus default to disabled, and active sessions keep their pinned settings.

Return goes to the actually previously visited menu, including when a node has
multiple incoming routes. It does not repeat enter actions or restore earlier
variable values. Invalid input and self-loops do not add history; empty input or
a route to the entry resets it. Configured `0` routes back to an ancestor unwind
the stack but still execute their configured actions. Terminal sessions remain
closed. History survives restarts and identical retries do not pop it again.
The most recent 256 transitions are retained; if history is exhausted, Return
goes to entry. Private history is separate from action/connector variables and
uses the existing session JSON column, so no database migration is required.

Canvas cards label this option **History** instead of drawing a guessed parent
arrow. Trusted rendering previews show the option but do not simulate a session
or know its previous node. The local simulator tracks its own history and never
calls connectors.
Terminal-path validation includes possible history returns, so an unverified
branch can return without a manually configured `0` choice. This does not enable
its unverified choices or make an unvisited node reachable.

## Customer-owned USSD apps

A customer owns one or more apps. Each app has its own name, description,
globally unique numeric short code (`SERVICE_KEY`), lifecycle and menu history.
Create an app by copying an owned app's menu or approving a starter menu.
New apps are drafts until explicitly activated. Pausing blocks new sessions
without interrupting sessions already browsing their pinned menu version.

App settings manage the friendly name, description and active/paused status.
Codes are immutable here; registering one does not allocate a code from a
telco. Use a code assigned by your operator.

`GET/POST /admin/api/apps` and `PATCH /admin/api/apps/{id}` manage apps. Existing
configuration endpoints are scoped with `X-USSD-Application-ID`. The server
verifies customer ownership for every selected app. The legacy header-free
configuration API selects the default customer's 4308 app only.

The existing `CS_*_TOKEN` credentials belong to the default customer. For another
customer, configure `CUSTOMER_ACCOUNTS` using role secret references, for example:

```json
[{"id":"acme","name":"Acme","tokens":{"admin":"CS_ACME_ADMIN_TOKEN"},"connector_hosts":["billing.example.internal"],"connector_secrets":["CONNECTOR_ACME_BILLING_TOKEN"]}]
```

App IDs are generated by the server when an app is created. New node, variable,
connector and action IDs are generated automatically when **Add** is clicked,
without new-ID fields or generation buttons. Existing IDs remain read-only for
reference under collapsed **Technical details**, with an icon-only **Copy ID**
control available even to read-only users. Friendly names appear in resource
headings, selectors and canvas cards. Existing IDs and references are
never renamed. Assigned shortcodes are telco identifiers, not generated UIDs.

Connectors and actions also support an optional friendly `name` (up to 120
characters). Editors and assignment lists show names instead of IDs; changing a
name does not change references. Older configurations without names remain valid.

Expand **Test connector** for a safe GET health/lookup probe, or **Test action**
to execute the current unsaved action with temporary sample variables. Each
external call requires editor permission and explicit confirmation; use sandbox
endpoints, especially for mutating actions. Tests reuse customer-approved hosts,
secret references, body encoding, response mappings and runtime limits. Results
show HTTP status, elapsed time, response size and mapped types; raw response
payloads and extracted values are withheld. Tests do not save, publish, enqueue
completion deliveries or alter live sessions. Results are temporary and cease
to apply when the request settings or sample inputs change.

Editors and admins can delete unpublished saved drafts from Menu Studio or
Versions / Audit after confirmation. Deletion is app-scoped and audited; it does
not change the local working menu or remove published versions.

Generate a customer ID during deployment onboarding with:

```sh
.venv/bin/python -m ussd_app.ids customer
```

Save that value as the account's `id` in `CUSTOMER_ACCOUNTS`; keep it unchanged
across restarts and credential rotations. This is the legacy deployment-managed
path; new customers can instead be registered in the separate operator portal.
The command also accepts
`app`, `node`, `variable`, `connector` and `action`, and only generates an identifier: it does not
create a resource, allocate a shortcode or grant access.

Supply the referenced environment variables separately. Tokens must be
distinct across roles and customers. Other customers cannot use the default
customer's connector credentials or hosts unless separately approved.
Shared role tokens are development-only when `AUTH_MODE=production`; production
uses verified OIDC identities and database-managed customer invitations.

## Customer verification and separate operator deployment

The customer portal (`web`, port 3000) submits business profiles and private
documents. The independent operator portal (`admin-web`, port 3002) registers
customers, reviews submissions, records decisions, invites users and grants AI
credits. Both share PostgreSQL and private document storage, not authorization.
The customer API mounts no operator review endpoints. The operator API mounts no
USSD gateway or customer menu endpoints.

```sh
# Customer service: existing deployment
.venv/bin/python -m uvicorn ussd_app.main:app --env-file .env --host 127.0.0.1 --port 8082
# Separate operator service (configure CS_OPERATOR_TOKEN for development)
.venv/bin/python -m uvicorn ussd_app.operator_main:app --env-file .env --host 127.0.0.1 --port 8084
# Separate operator frontend
cd admin-web && npm ci && npm run build && npm start
```

Docker Compose deploys `backend`/`dashboard` and
`operator-api`/`operator-dashboard` as separate services. The same backend image
can deploy to two independent Cloud Run services: the customer entry point is
`ussd_app.main:app`, the operator entry point is `ussd_app.operator_main:app`.
Build the operator frontend from the project root using
`docker build -f admin-web/Dockerfile --build-arg API_INTERNAL_URL=<operator-api-url> .`.
Use independent frontend origins, OIDC clients, service accounts and ingress
policies. Protect the operator origin with IAP/restricted ingress.

New accounts receive generated customer UIDs and start in `draft`. The primary
representative receives a database invitation; email delivery is not connected.
In development, the operator receives a one-time per-user token, stored only as
a hash. Production never issues or accepts these tokens. `ALLOW_LEGACY_OPERATOR=true`
explicitly permits the existing default admin token on the local operator service
only; it has no effect in production.

Verification flows through `draft`, `submitted`, `under_review`, `approved`,
`needs_information`, `rejected` and `suspended`. Profile/document edits reset
approval. Submitted cases are locked. Reviews require a reason and an optimistic
revision; approval requires a future review date and all mandatory documents.
The backend blocks activation, menu publication, USSD processing and completion
delivery for unapproved, suspended or expired cases. Pre-existing
deployment-managed accounts keep their prior access during migration.

Configure `ONBOARDING_DOCUMENT_REQUIREMENTS` as JSON keyed by two-letter country
code with a `default` checklist. Items have `id`, `label` and `required` fields.
The demonstration default requires business registration and representative
authorization; it is not a jurisdiction-specific legal KYC/KYB certification.
Use your compliance team's approved checklist and manual verification process.

Documents accept PDF/PNG/JPEG signatures, maximum 5 MB each and 20 per customer
(`MAX_DOCUMENTS_PER_CUSTOMER`). Document contents are never stored in database
rows or sent to AI. Downloads are scoped, audited, non-cacheable attachments.
Local development uses `DOCUMENT_STORAGE_DIR` (default
`data/customer-documents`); files are owner-readable/writable only.

Production requires `AUTH_MODE=production`, `DOCUMENT_GCS_BUCKET` and OIDC.
The GCS bucket must have uniform bucket-level access and **enforced public access
prevention**. Grant only bucket-scoped permissions needed by each service;
operator reviews require read access, while customer uploads/removals require
object write/delete permissions. Bucket metadata access is needed to verify its
private configuration. Store secrets in Secret Manager, not image build arguments.
Set `DOCUMENT_RETENTION_DAYS` according to your approved retention policy (365
by default). Run `.venv/bin/python -m ussd_app.purge_documents` from a scheduled
trusted job to delete expired objects and record retention events. Expired
documents already block production access even before cleanup.

Set `OIDC_ISSUER_URL`, `OIDC_CLIENT_ID`, `OIDC_REDIRECT_URI` and, for confidential
clients, `OIDC_CLIENT_SECRET` independently for each service. Configure the
operator service's comma-separated `OIDC_OPERATOR_SUBJECTS` allowlist. Compose
uses `OPERATOR_OIDC_CLIENT_ID` and `OPERATOR_OIDC_REDIRECT_URI` for that service.
Production operator services also require `OIDC_OPERATOR_EMAIL_DOMAINS`; this
deployment sets it to `honestytech.cd`. Both an explicitly allowlisted subject
and a verified email from an allowed domain are required. Keep the shared Google
project audience External for customers; the API independently restricts admin
access. An email suffix alone never grants operator privileges.
The browser uses authorization-code flow with PKCE, state and nonce checks;
API verification enforces signature, issuer, audience and expiry. Customer
roles come from invitations bound to a verified email/subject, never user-supplied
role or tenant claims. JWTs stay in browser memory; only transient PKCE state
uses session storage. Changing identity providers requires explicit membership
reconciliation.

## XML-RPC contract

`POST /api/v1/ussd/endpoint`, with `Content-Type: application/xml` or `text/xml`.
Method `USSD_MESSAGE` receives one struct containing seven **string** fields:

```text
SEQUENCE, END_OF_SESSION, LANGUAGE, SESSION_ID,
SERVICE_KEY, USSD_BODY, MOBILE_NUMBER
```

Start with `SEQUENCE=0`, empty `USSD_BODY`, your app's numeric service key
(`4308` for the initial JobAlert app), language `ENG`,
and `END_OF_SESSION=FALSE`. Subsequent requests reuse the session ID and mobile
number and increment sequence by one. A five-step captured flow is empty,
`1`, `1`, `1`, `1`.

Responses contain `USSD_BODY` and `END_OF_SESSION`. Protocol errors use XML-RPC
faults, conventionally with HTTP 200. Authentication, XML transport limits and
storage outages use corresponding HTTP error statuses. Check XML-RPC faults as
well as HTTP status. After a failed application action, retry the **identical**
request; do not change input for that sequence.

## Connecting other applications

Use the dashboard's connectors/actions configuration:

| Setting | Purpose |
|---|---|
| Connector base URL | An application host explicitly allowed by deployment |
| Secret reference | Environment variable such as `CONNECTOR_BILLING_TOKEN`; never a credential value |
| Authentication | None, complete header value (legacy), Bearer, Basic, or API key in a header/query parameter |
| Connector defaults | Reusable headers and query parameters; secret-valued headers use environment references |
| Action | GET, POST, PUT, PATCH, DELETE, HEAD or OPTIONS; relative path, headers and query parameters |
| Request body | None, JSON objects/arrays/scalars, URL-encoded forms, multipart text fields, or raw text/XML |
| Result variables | Declared session variable to JSON-pointer mappings |
| Choice actions / menu entry actions | Execute before rendering the next menu |
| Conditional routes | Compare mapped variables and select a configured target |
| Error target | Display a customer-defined fallback when a synchronous call fails |
| Completion / terminal actions | Queue delivery after committing the final response |

Set `CONNECTOR_ALLOWED_HOSTS` to the comma-separated approved hostnames. A
connector outside that list cannot be published or executed. Redirects are not
followed. Add actual authorization values in referenced `CONNECTOR_*`
environment variables on the backend, not in menu JSON or AI instructions.

Templates support declared variables and the connector-only context values
`{session_id}`, `{mobile_number}` and `{input}`. Response mappings use JSON
pointers such as `/data/balance` and must resolve to scalar values. These values
can populate menu templates and conditional routing.

Use the compact name/value editors rather than writing headers and parameters
as JSON. Repeat query/form names for multiple values. Action values override
connector defaults; header matching is case-insensitive. Path substitutions and
query/form values are URL-encoded. JSON placeholders preserve scalar types.
Optional response mappings require JSON; without mappings, any successful 2xx
response is accepted, including empty, text and XML responses.

`auth_secret` remains a backend environment reference. The default
`auth_type: "header"` preserves existing complete Authorization values.
`bearer` adds the prefix to a stored token; `basic` uses `auth_username_secret`
and `auth_secret` as username/password references. `api_key` uses `auth_header`
as the header/parameter name and `auth_location: "header"` or `"query"`.
All references, including `header_secrets`, must be approved for the customer.
Never paste credentials into ordinary header/body fields.
For credentials required inside JSON/raw bodies or query/form parameters, use
`{secret:CONNECTOR_API_KEY}` templates. These resolve only on the backend after
customer approval and are not recursively expanded from subscriber input or
secret values. Secret templates are not permitted in request paths.

Existing actions without `body_type` keep their GET-body-as-query / JSON-body
behavior. New actions explicitly select `none`, `json`, `form`, `multipart` or
`raw`; `form_fields`, `raw_body` and optional `content_type` configure those
formats. Multipart is text-only; file upload and OAuth token acquisition are
not implemented. Supply deployment-managed OAuth access tokens using Bearer
authentication. Multipart boundaries, transport headers and Idempotency-Key
are backend-managed. The editor never executes calls; saving remains a draft,
and changing live integrations requires explicit publication.

Mutating actions require `idempotent: true`, meaning the **receiving application
must actually honor `Idempotency-Key`**. This is a contractual prerequisite,
not something this layer can enforce inside a remote application. Delivery is
at least once, not universally exactly once.

See `ARCHITECTURE.md` for concurrency, action execution and outbox behavior.

## AI providers and credits

Set `OLLAMA_URL` to your self-hosted Ollama service and `OLLAMA_MODEL` to a
locally available model. Default model identifier: `qwen2.5:0.5b`.
Use `AI_PROVIDER=ollama` (default) for private hosting, or `AI_PROVIDER=openai`
with server-side `OPENAI_API_KEY` and `OPENAI_MODEL` (default `gpt-4.1-mini`).
OpenAI uses the Responses API with `store=false`; this is not a claim of zero
provider retention. Provider processing/data policies still apply. OpenAI
receives the selected menu and instruction, not KYC documents or connector
credentials. Never put actual credentials or personal data in menu variables.
The provider is explicit: there is no silent external fallback.

The assistant validates the complete proposed graph, keeps disabled branches
disabled, saves a draft, and requires manual publication. If the model is
missing or unavailable, it reports that explicitly; there are no fake AI
responses or automatic fallback changes.

AI calls require a funded **per-user** wallet; new wallets start at zero.
Operators grant credits with an audited payment reference or promotional reason.
Legacy development role credentials use role-scoped wallets; OIDC and invited
users have individual wallets. Credits are internal prepaid units, not currency
or payment receipts. Subscriptions and payment collection are not connected.

Credits are reserved atomically before a provider call, preventing concurrent
overspending, then settled from reported input/output/cached token usage.
Default: one credit per 1,000 weighted tokens, rounded up. Configure
`AI_TOKENS_PER_CREDIT`, `AI_INPUT_CREDIT_WEIGHT`, `AI_OUTPUT_CREDIT_WEIGHT` and
`AI_CACHED_CREDIT_WEIGHT` for the selected model's pricing policy; each request
stores its rate snapshot. Reported provider usage remains billable even if a
proposal fails validation. Known failures without usage refund reservations;
timeouts or unknown usage stay reserved for audited operator reconciliation.
`Idempotency-Key` prevents a repeated AI request from being billed twice.
Operators can inspect `/admin/api/customers/{id}/credits?actor=...` and reconcile
uncertain usage at `/admin/api/customers/{id}/credits/{request-id}/reconcile`.
Customer balances/history are available at `/admin/api/ai/credits`.

Migrate existing deployments with `alembic upgrade head` before starting the new
services. Migration 0003 adds verification and credit tables without changing
existing applications, menus, sessions or customer credentials.

## Docker

Fill `.env` role tokens and `POSTGRES_PASSWORD` before starting:

```sh
docker compose up --build
```

Customer dashboard: localhost:3000. Customer API: localhost:8082.
Operator dashboard: localhost:3002. Operator API: localhost:8084.
Database and Redis are
internal; published ports bind to loopback.

To enable private AI, set `OLLAMA_URL=http://ollama:11434`, then:

```sh
docker compose --profile ai up --build
docker compose exec ollama ollama pull qwen2.5:0.5b
```

For observability, set `GRAFANA_ADMIN_PASSWORD` and
`OTEL_EXPORTER_OTLP_ENDPOINT=http://tempo:4318`, then:

```sh
docker compose --profile observability up --build
```

With that optional profile running, Prometheus is at localhost:9090 and Grafana
at localhost:3001; its configuration provisions Prometheus/Tempo data sources.
`/metrics` is internal/read-only; do not
expose it publicly without protected ingress. Dashboard counters describe the
current backend worker; Prometheus is the source for aggregate fleet metrics.

Docker images/configuration are provided, but running Docker requires a
working daemon and the chosen AI model to be downloaded.

## Existing VM deployment recipe (not the Servinexa baseline)

This section is the **historical Python deployment reference**, not the intended
Servinexa target. The deployment wrapper now defaults to the TypeScript private
demo stack. The current [HonestyTech replacement plan](docs/readiness/gcp-private-demo-deployment.md)
uses one hostname: `/admin`, `/portal` and `/studio`, without deploying Python.
Commands in this historical section require explicit `--stack legacy`; retain
them for reviewed recovery only, not a permanent dual-backend deployment.

Use `compose.gcp.yml` independently of the local `compose.yml`: it does not start
another PostgreSQL database. It defines separate customer/operator APIs and portals,
an explicit migration job, and Caddy for HTTPS. This single-VM development/test configuration
does not require Redis, Kubernetes, autoscaling, or a new database service.

On a Linux VM with Docker Engine and the Compose plugin installed, copy the
project source without `.env` files, local databases, `.venv`, `node_modules`,
or `.next` directories. Back up the existing PostgreSQL database first.

The lightweight wrapper is `scripts/deploy-gcp.sh`. Run it **on the intended
VM**, not through a remote Docker context. It never provisions GCP resources,
changes DNS/IAM/Nginx, installs Docker, or requires GitHub. It checks Docker/Compose,
owner-only configuration permissions, environment/hostname identity, required
configuration, TLS database settings and Compose validity before changes.
`.env.gcp` and `.env.gcp.development` are ignored by `.gitignore` and excluded
from Docker build contexts. Do not put credentials in build arguments or images.

### Development deployment

```sh
cp .env.gcp.example .env.gcp.development
chmod 600 .env.gcp.development
# Edit literal KEY=value entries: real settings, DEPLOY_ENVIRONMENT=development,
# a unique DEPLOY_ID and DEPLOY_HOSTNAME equal to `hostname` on the target VM.
bash scripts/deploy-gcp.sh deploy --stack legacy --environment development --version dev-20261108-1 --dry-run
```

Dry-run validates configuration with `docker compose config --quiet` and prints
the plan. It does **not** contact a Docker daemon, build/pull images, start containers,
run migrations or change cloud resources. Validation errors and normal command
output never print secret values; configuration must contain actual non-placeholder
values even for dry-run. Literal dotenv values are read without `source`/`eval`;
variable interpolation in required values is rejected. Keep one environment per VM
with distinct databases/buckets/identities; selecting a project name alone does
not separate the existing fixed ingress ports or shared Nginx network.

After separate deployment authorization, use a unique version tag (not `local`
or `latest`). Build does not start services:

```sh
bash scripts/deploy-gcp.sh build --stack legacy --environment development --version dev-20261108-1
# On first standalone-Caddy use only, explicitly obtain its existing base image:
docker pull caddy:2-alpine
# Complete the separately confirmed migration procedure below when needed.
bash scripts/deploy-gcp.sh deploy --stack legacy --environment development --version dev-20261108-1 --no-build
```

For an already-compatible database, `deploy` without `--no-build` builds and
starts only the selected application services. `--services api` selects both APIs;
`--services web` selects both portals; default `all` includes Caddy unless
`--nginx` is supplied. Existing version tags are never overwritten by a build.
Selected images build sequentially to limit peak memory on a small VM; retain
build cache rather than rebuilding dependencies unnecessarily.
Deploy uses `--no-deps --no-build --pull never`, so Compose's migration dependency
does not execute and missing images fail instead of being silently pulled.

### Production deployment and database migrations

Production is **not authorized by this documentation**. Before a separately
authorized production deployment, copy/edit `.env.gcp`, set
`DEPLOY_ENVIRONMENT=production`, a production-specific `DEPLOY_ID` and the exact
target `DEPLOY_HOSTNAME`. Keep `chmod 600`, dedicated database/roles, private GCS,
separate OIDC clients and restricted operator ingress. `AUTH_MODE=production`
in Compose enforces security configuration even for development/test deployments.

Review every pending Alembic migration and its generated SQL. Take a consistent
database backup (for example a protected PostgreSQL custom-format export or the
database host's approved backup mechanism), verify restore in an isolated database,
and record its location, schema revision and retention. Never put passwords in
command arguments, terminal output or tracked files. Coordinate writes/downtime
where the migration requires it; a VM disk snapshot alone is not proof of a
consistent, restorable PostgreSQL backup.

```sh
bash scripts/deploy-gcp.sh build --stack legacy --environment production --version release-20261108-1 \
  --confirm-production signalstudio-production
# Privately review the migration plan using the retained API image, if needed:
# APP_VERSION=release-20261108-1 GCP_ENV_FILE=.env.gcp docker compose \
#   --project-name signalstudio-production --env-file .env.gcp \
#   -f compose.gcp.yml run --rm -T --no-deps --pull never migrate \
#   python -m alembic upgrade head --sql
bash scripts/deploy-gcp.sh migrate --stack legacy --environment production --version release-20261108-1 \
  --confirm-production signalstudio-production \
  --confirm-migration signalstudio-production --backup-confirmed
bash scripts/deploy-gcp.sh deploy --stack legacy --environment production --version release-20261108-1 \
  --no-build --confirm-production signalstudio-production
```

Replace confirmation IDs with the file's exact `DEPLOY_ID`. The `migrate` command
first verifies the retained API image and database connectivity with
`alembic current`, then explicitly runs `upgrade head`. It does not build an image,
deploy the applications, downgrade a database or infer backup success. Confirmation
flags attest operator review and backup verification; the script cannot prove
those actions occurred. Development migrations use the same separate command
with `--confirm-migration DEPLOY_ID --backup-confirmed`, without the production flag.
Never use the old unrestricted Compose `up` recipe to bypass this separation.

### Health verification, rollback and troubleshooting

```sh
bash scripts/deploy-gcp.sh status --stack legacy --environment development
bash scripts/deploy-gcp.sh rollback --stack legacy --environment development --version dev-previous --dry-run
# Only after authorizing the actual rollback:
bash scripts/deploy-gcp.sh rollback --stack legacy --environment development --version dev-previous
```

After deploy/rollback/status, the script verifies running containers, API Docker
health and HTTP readiness of both portals (up to 120 seconds per service).
Caddy is checked for running state; verify public TLS, DNS, proxy routing and
operator restrictions separately on the authorized deployment. Readiness is not
a business-workflow, provider-delivery or availability guarantee.

Rollback requires previously retained API and portal images, does not build or
pull them, and **never changes database schema**. Confirm the old application is
compatible with the current schema before rollback. Production rollback requires
`--environment production --confirm-production DEPLOY_ID`. Migration recovery
is a separate, reviewed restore/forward-fix procedure, not automatic downgrade.
Run only one deployment/migration at a time; this lightweight wrapper is not a
concurrent release orchestrator or an atomic multi-service deployment.

If preflight fails, check the selected file, its permissions/marker/hostname,
literal required values, Docker plugin and local context. If images are missing,
build a new version or restore the retained image explicitly. If health fails,
inspect Compose/container logs privately for startup, DB TLS/permissions, OIDC or
GCS IAM problems; do not paste secrets into reports. There is no automatic rollback.
Keep the previous release and backups until the new version is accepted.

Point the three domain A records at the VM and permit inbound TCP 80/443 in the
GCP firewall. Caddy obtains HTTPS certificates automatically. APIs and frontends
are not published directly. Customer and operator SSO use separate
clients; invite a customer user from the operator portal before their first login.
Restrict the operator origin further with IAP, a VPN, or a private load balancer.

For PostgreSQL installed on the same VM, `127.0.0.1` inside a container is not the
host. `host.docker.internal` maps to the host gateway; PostgreSQL must listen on
a reachable private/bridge address, and `pg_hba.conf` must allow only the needed
Docker subnet and application role. Do not expose 5432 to the Internet. Use a
dedicated application database/role. `PGSSLMODE=require` requires database TLS;
use `verify-full` with a trusted CA and matching hostname for remote connections.

Inspect the installed PostgreSQL version and active configuration paths rather
than assuming a version-specific `/etc/postgresql` directory. Create a new
database with the application role as its owner; database-level grants alone
may not permit Alembic to create tables in the `public` schema:

```sh
# Run only after confirming this role and database do not already exist.
sudo -u postgres psql
```

```sql
CREATE ROLE signalstudio LOGIN;
\password signalstudio
CREATE DATABASE signalstudio OWNER signalstudio;
```

The `\password` command prompts privately; do not put a password in SQL history.
Scope `pg_hba.conf` to this database, role, and the actual Docker source subnet
using `scram-sha-256` (`hostssl` when database TLS is configured). An allow rule
for the VM's own IP does not necessarily admit container connections. Preserve
existing rules needed by other workloads; never allow all hosts or all roles.

Production also requires configured OIDC and a private GCS bucket with uniform
bucket-level access and public access prevention. The VM's attached service
account needs bucket metadata read access and object create/read/delete access
for that bucket; enable suitable VM access scopes as well as IAM permissions.
Object permissions alone are insufficient: startup reads the bucket's private
configuration and requires `storage.buckets.get`. Grant this through an
appropriately scoped metadata-read role or custom role, not a project-wide
administrator grant. A legacy read-only storage scope still blocks uploads and
deletions even when IAM allows them. Changing VM access scopes requires a
stop/start: obtain maintenance approval first and preserve the attached service
account and other workloads.
No service-account key is baked into the images. Do not deploy placeholder
credentials. Configure the country-specific verification checklist before use.

Customer portal: `https://portal.example.com/`; operator portal:
`https://admin.example.com/`; XML-RPC gateway:
`POST https://studio.example.com/api/v1/ussd/endpoint`.

### Existing Nginx on the VM

Do not replace an existing Nginx service or compete for its ports. Use the
loopback-only frontend ports in the optional override instead:

```sh
# Create once; inspect its gateway/subnet for PostgreSQL's private access rules.
docker network create --driver bridge signalstudio-app
docker network inspect signalstudio-app
bash scripts/deploy-gcp.sh deploy --stack legacy --environment development \
  --version dev-20261108-1 --nginx --dry-run
# After authorization, use the same command without --dry-run.
```

The override uses this external network, so an already-created network must
exist before startup. For same-VM PostgreSQL, set `POSTGRES_HOST` to this bridge's
gateway. Keep the localhost listener and add only that gateway to PostgreSQL's
`listen_addresses`; allow `hostssl` access only for the application database,
role and network subnet using `scram-sha-256`. This avoids listening on the
VM's public/private network interfaces. Changing the listener requires an
approved PostgreSQL restart; preserve existing local authentication rules.
Order the PostgreSQL cluster after Docker at boot (`Wants=docker.service` and
`After=docker.service` in its systemd unit drop-in) so the bridge gateway exists
when PostgreSQL binds its private listener.

This leaves Caddy behind the inactive `standalone-caddy` profile. Add separate
HTTPS virtual hosts to the existing Nginx configuration, without changing its
current sites: the customer host proxies to `http://127.0.0.1:3100`, and the
operator host to `http://127.0.0.1:3102`. On the separate gateway host, the exact
location `/api/v1/ussd/endpoint` must proxy to
`http://127.0.0.1:3100/backend/api/v1/ussd/endpoint`; Next.js forwards it to the
private customer API. Return 404 for all other gateway-host routes and for
`/api/v1/ussd/endpoint` and `/backend/api/v1/ussd/endpoint` on the customer host.
Preserve the original request method, body and
Authorization header, and set `Host`, `X-Forwarded-Proto` and `X-Forwarded-For`
appropriately. Enable TLS for the actual domains before configuring OIDC.
Validate with `sudo nginx -t` before reloading; never stop existing sites.

The checked-in Nginx example uses `admin.honestytech.cd` for administration,
`portal.honestytech.cd` for customers, and `studio.honestytech.cd` only for the
XML-RPC gateway. `ops/nginx.signalstudio.conf` contains these virtual hosts.
Issue the `signalstudio` certificate for all three names before enabling the
configuration. It preserves existing sites, uses only loopback frontend ports,
and returns a deployment-pending 503 when an application upstream is absent.
The gateway needs an API token, not a third Google OIDC client.

A single VM is not high availability or a throughput guarantee. The proposed
Servinexa baseline uses bounded Cloud Run roles, PostgreSQL and essential managed
services; Redis, a paid load balancer and independent gateways are deferred unless
measured requirements justify them. Budget fleet/revision database connections
and qualify carrier latency before any authorized deployment.

### VM costs and a future Cloud Run comparison

No paid service is enabled by the wrapper. Measure CPU/RAM utilization and actual
disk/network charges before resizing the existing VM; E2 shared-core capacity is
not a dedicated-core guarantee. Keep production reliability requirements separate
from low-cost development. Inspect `docker system df` and retained releases;
remove only explicitly identified unused image tags/build cache after checking
other VM workloads. Do not automatically prune all images, volumes or networks.
Keep rollback images and database backups.

The GCP Compose path adds no PostgreSQL, Redis, Ollama, Prometheus, Grafana or Tempo
containers. Do not combine it with `compose.yml` just to enable those defaults.
AI is optional and paid provider calls remain separately metered. Bound Docker log
rotation at the approved host/Compose level, redact payloads and monitor disk use;
the wrapper suppresses command output but does not change daemon logging policy.
Private same-region DB/GCS access reduces traffic; public IPv4, snapshots, egress,
backups and operator time remain costs. No blanket free-tier claim is appropriate.

For **equal application traffic, external database/storage and single-zone
non-HA assumptions**, the existing pricing snapshot illustrates:

| Compute only | Monthly illustration | Important exclusions |
|---|---|---|
| E2-medium VM, 730h + 20 GiB balanced boot disk | $24.46 + $2.00 = **$26.46** | Confirm it fits four app containers; public IP, snapshots, operations and shared DB resources extra. |
| Proposed pilot Cloud Run roles, same pilot workload | **$9.69** after modeled shared credits | From the existing cost workbook; warm roles included. Requires later application/deployment adaptation. |
| Proposed commercial Cloud Run roles, same commercial workload | **$50.89** after modeled credits | Do not compare this higher traffic to an unqualified small VM or assume equivalent availability. |

Source/region/workload/credit assumptions:
[existing monthly cost model](docs/readiness/gcp-monthly-cost-model.md).
The pilot illustration uses 10,000 conversations, eight inbound turns/eight
replies each, 40% USSD/40% WhatsApp/20% Web Chat and approximately 10 interactive
events/second at peak. Those are equivalent **hypothetical target workloads**
for both hosting options, not implemented WhatsApp/Web Chat or measured VM capacity.
For the illustrative pilot, holding all other scenario-B costs constant would
replace $9.68702 with $26.46: $126.35 -> approximately **$143.12**, before VM-specific
IP/snapshot/operations differences. This is a sensitivity comparison, not a VM
capacity validation or quotation. If both alternatives use the same self-managed
DB instead of Cloud SQL, substitute that same DB/backup cost in both. Co-locating
DB and apps requires separate sizing and failure-domain qualification.
Cloud Run scale-to-zero may save low-traffic compute but introduces cold starts,
database-pool limits and later durable-worker changes. Neither a single VM nor a
single-zone deployment supplies enterprise HA; compare equal recovery targets,
including database HA, support and operational labor. Continue with Compose now;
no Cloud Run migration, Cloud Build or IaC is part of this milestone.

## Accessibility

The UI targets WCAG 2.2 AA. Automated accessibility checks run in Chromium
at desktop and mobile viewport sizes, using axe-core's WCAG A/AA and
best-practice rules. Browser scenarios also cover keyboard-only navigation,
skip links, modal focus containment/return, inspector tabs, error descriptions,
320-CSS-pixel reflow, 200% root text resizing, user-defined text spacing,
reduced motion and forced-colors emulation. Typography uses relative units,
with a default 16px body/input size and 14px supporting text. Compact spacing
and container-responsive panels preserve 44px minimum control targets.

```sh
cd web
npx playwright install chromium
npm run test:a11y
```

The suite uses synthetic customer data and intercepted API responses on an
isolated local development server at port 3400. It does not publish menus,
contact connected business systems or use real customer tokens. CI runs it
alongside the existing frontend checks.

Passing automated checks is not an ADA certification or a complete WCAG
conformance assessment. Before public release, perform human VoiceOver/NVDA
testing, native high-contrast and 200%/400% browser-zoom checks, and review
customer-authored menu content (including its language) and identity-provider
flows. These depend on assistive technology, deployment and authored content
and cannot be certified by axe alone.

## Tests and operations

```sh
.venv/bin/ruff check ussd_app tests migrations
.venv/bin/ruff format --check ussd_app tests migrations
.venv/bin/python -m pytest -q
cd web && npm run typecheck && npm test && npm run build
```

Set `TEST_DATABASE_URL` to an isolated PostgreSQL database to run the database
concurrency test. It creates and removes its own randomly named schema.
Tests do not contact the source endpoint or initiate payments.

For schema changes, add and review a new Alembic migration. For a fresh
database, run `.venv/bin/alembic upgrade head` before starting. Existing initial
tables are also bootstrapped for local development; if initialized that way,
confirm their schema before using `alembic stamp 0001`.

For an existing version-0001 database, stop the backend, take a backup, and run
`alembic upgrade head`. Migration 0002 preserves the existing 4308 menus,
drafts and active sessions while assigning them to the default customer's app.
If the old database was bootstrapped without Alembic, verify its initial schema
before stamping 0001 and upgrading. Do not stamp a newer schema as 0001.

Before public production exposure: provision TLS and authenticated ingress,
map operators through your identity provider rather than shared role tokens,
add rate/connection limits, use approved network egress, configure monitoring
and retention, back up PostgreSQL, and verify downstream idempotency contracts.
No throughput or availability SLA is claimed without deployment-specific
capacity and failure testing.
