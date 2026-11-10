# Phase 4: local canonical control plane

> Historical Phase 4 scope and validation. Later phases and the
> [accepted deployment](../deployment.md) supersede the Python-backed services
> and local-only rollout status below. Python is now a frozen reference, not a
> deployed page/API backend. See the [current architecture](../../ARCHITECTURE.md).

## Inventory and migration decisions

During Phase 4, Python remained the reference and served the existing legacy pages.
The new canonical control plane uses `/control/api`, never a USSD compatibility facade.

| Python routes                                                                                              | Existing consumers                                    | Phase 4 treatment                                                                                                                                                                                                       |
| ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/admin/api/me`, `/apps` GET/POST/PATCH                                                                    | dashboard, app-catalogue, app-settings                | Refactor into tenant identity and phone-free business applications.                                                                                                                                                     |
| `/menu` GET/PUT, `/drafts` GET/POST/DELETE, `/drafts/{id}/publish`, `/versions`                            | dashboard, menu-editor, menu-graph, history-table     | Replace legacy menu documents with validated canonical experiences, independently stored canvas metadata and immutable publications.                                                                                    |
| `/preview`                                                                                                 | trusted-preview, phone-simulator                      | Replace single-node rendering with authorized, durable canonical mock simulation. No channel transport.                                                                                                                 |
| `/integrations/test`                                                                                       | integrations-editor, integration-test, request-fields | Reuse Phase 3 configuration validation; configuration does not approve egress or dispatch. Local mock testing uses the existing trusted journal. Real HTTP activation stays disabled.                                   |
| `/auth/config`, `/auth/exchange`                                                                           | shared SSO client, both portal login screens          | Preserve existing Python OIDC code/PKCE/state/nonce flow. New identity port is independently verified; local development credentials are explicitly non-production. Production OIDC adapter/cutover is deferred.        |
| `/operator/me`, `/customers`                                                                               | operator page, customer-review                        | Add separate canonical operator identity and tenant directory. Do not equate operator grants with tenant editor/publisher grants.                                                                                       |
| `/onboarding` GET/PUT/submit, documents upload/download/delete; `/customers/{id}`/review/documents/members | customer-onboarding, customer-review                  | Keep Python-backed: jurisdiction checklists, revision checks, private object storage, retention/expiry, invitation/verified-email binding and approval audits must migrate together, not through placeholder approvals. |
| `/ai/propose`, `/ai/explain`, `/ai/credits`; customer credits/reconcile                                    | ai-assistant, dashboard, credit-management            | Keep Python-backed: provider calls, prepaid reservation, immutable rate snapshots, usage-unknown recovery and ledger reconciliation require a separate accounting milestone. No dummy balances or payment activation.   |
| `/overview`, `/audit`, `/outbox` GET/retry                                                                 | dashboard, history-table                              | Canonical application audit is new; worker-global USSD counters and legacy completion outbox stay Python-backed. Do not relabel them canonical usage.                                                                   |
| `/api/v1/ussd/endpoint`                                                                                    | carrier XML-RPC                                       | Deferred transport/cutover. No WhatsApp/Web Chat adapters or Network.                                                                                                                                                   |

The reference files inspected are `ussd_app/api/{admin,identity,onboarding}.py`,
`infrastructure/{store,onboarding,credits,identity}.py`, the Phase 3 connector
implementations, and actual customer/operator API consumers. The legacy application
table requires a unique shortcode and its menu version/draft foreign keys model
USSD publications. Reusing those rows would introduce channel assumptions or change
frozen Python semantics. Additive canonical tables therefore reference **the existing
customers table**, while all four Runtime journal tables are reused unchanged.

## Boundaries and local-only gates

Studio owns applications, draft validation, publication and simulation preparation.
Connect owns inert bindings and scoped integration configuration. Platform owns
verified identities and the operator tenant directory. The existing trusted
execution service remains the only durable execution engine. Application ports
do not import PostgreSQL, Fastify or frontend code.

Canonical documents travel as lossless JSON strings inside ordinary typed HTTP
envelopes. Metadata is not executable. No schema version, numeric representation
or Runtime serialization changes are authorized here.

Publication is a **local immutable version**, not production activation or customer
verification approval. Real HTTP, production identities and channel dispatch are
disabled. Sandbox capability grants authorize only deterministic mocks, never
providers. Existing Python onboarding approval cannot be bypassed to activate a
provider through this control plane.

The new migration is an explicit, additive SQL extension after the unchanged
Alembic baseline. It is executed only by disposable test/demo provisioning; there
is no startup synchronization, `drizzle-kit push`, operational migration or
deployment modification. Production migration consolidation is a later review.

## Verification and final coverage

**The authorized local milestone is complete. This is not a production cutover.**

### Implemented endpoints

All paths below are relative to `/control/api`. Except for `/auth/config`,
requests require an independently verified identity. Resource lookups are
tenant-filtered; simulations are additionally bound to their creating actor.
`admin` is the local tenant publisher/application-administrator role, not a
platform operator.

| Module         | Method and path                                                                                             | Behavior and authority                                                                                                                  |
| -------------- | ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Platform       | `GET /auth/config`, `GET /platform/me`                                                                      | Explicit development/non-production status; authenticated identity.                                                                     |
| Platform       | `GET`, `POST /platform/tenants`                                                                             | Operator-only paginated directory and local registration. Registration creates a draft onboarding gate, not approval.                   |
| Studio         | `GET /studio/templates`, `GET /studio/apps`                                                                 | Tenant-reader templates and paginated applications.                                                                                     |
| Studio         | `POST /studio/apps`, `GET`, `PATCH /studio/apps/:appId`                                                     | Admin creation/update/archive; tenant-reader retrieval. No shortcode required.                                                          |
| Studio         | `POST /studio/apps/:appId/validate`                                                                         | Strict canonical and semantic validation, including references, policies and canvas ownership. Available to tenant readers.             |
| Studio         | `GET`, `POST /studio/apps/:appId/drafts`, `PUT`, `DELETE /studio/apps/:appId/drafts/:id`                    | Reader listing; editor/admin saves with base-version/revision checks and audited unpublished deletion.                                  |
| Studio         | `POST /studio/apps/:appId/drafts/:id/publish`                                                               | Admin-only validated, idempotent immutable local publication.                                                                           |
| Studio         | `GET /studio/apps/:appId/versions`, `GET /studio/apps/:appId/versions/:id`, `GET /studio/apps/:appId/audit` | Tenant-reader version/history/audit retrieval.                                                                                          |
| Studio/Runtime | `POST /studio/apps/:appId/simulations`, `GET /studio/apps/:appId/simulations/:id`                           | Editor/admin durable mock preparation and actor-owned restoration.                                                                      |
| Studio/Runtime | `POST /studio/apps/:appId/simulations/:id/input`, `/confirm`, `/execute`                                    | Revision/turn receipts, actor/input-bound evidence and trusted one-attempt mock claims/results.                                         |
| Connect        | `GET`, `POST /connect/apps/:appId/integrations`                                                             | Reader listing; editor/admin typed mock or disabled HTTP configuration. Server owns tenant/capability association and activation flags. |
| Connect        | `POST /connect/apps/:appId/integrations/:id/test`                                                           | Authorized mock simulation; HTTP returns `503 HTTP_ACTIVATION_DISABLED`.                                                                |
| Connect        | `GET`, `POST /connect/apps/:appId/bindings`                                                                 | Reader listing; admin configuration of inert metadata only. No channel allocation or transport.                                         |

The implementation is a modular monolith, not separate services or workspace
packages for each API module. `apps/api/src/application/control-plane.ts` holds
the logical Studio/Connect/Platform application operations and explicit
`ControlRepository`, `ControlVerifier`, `StudioRuntime` and `IntegrationValidator`
ports. Framework-owned schemas/routes are in `http/control-plane.ts`;
Drizzle/PostgreSQL, identity verification and connector/Runtime adapters are in
`infrastructure`. Contracts and the pure Runtime remain independent of HTTP,
PostgreSQL, Next.js and GCP.

### Persistence and trusted execution

`0001_control_plane.sql` adds `studio_applications`, `studio_drafts`,
`studio_versions`, `connect_integrations`, `connect_bindings`,
`studio_simulations` and `studio_audit`. These are configuration/history tables,
not a competing invocation journal. Existing customers, the unchanged Alembic
baseline through 0005, and the four existing Runtime tables remain intact.
Foreign keys, publication uniqueness, positive versions and immutable
version/audit triggers enforce the lifecycle. Tenant-filtered application row
locks serialize changes; configuration and audit diffs commit atomically.
Independent database connections demonstrate competing publication behavior.

Simulation preparation is durable before conversation creation; subsequent
operations can idempotently restore creation after interruption. The bridge
uses the existing `TrustedExecutionService`, journal, confirmation service and
`MockCapabilityExecutor`. It does not manufacture successful results through a
new orchestration path. Exact authored capabilities receive development-only
mock sandbox grants; no grant enables a provider or HTTP execution.
Executor/result-validation keys are privately injected and never returned or
serialized in definitions. Concurrent claims, receipt verification, dispatch
fencing and unknown-outcome recovery remain the Phase 2/3 implementations.

Development tokens are verified against privately held hashes, not accepted as
actor/tenant claims from the request body. The development verifier rejects
production construction/use. Operator identity has no tenant editor/publisher
authority. Confirmation requests must match the pending input digest: the
server issues and consumes actor/context-bound evidence through the trusted
service. Repeating a valid request while ready issues **distinct fresh evidence**;
it does not replay previously consumed evidence or accept a confirmation boolean.

HTTP configuration uses the actual Phase 3 registry validator with execution
disabled and a secret provider that cannot resolve secrets. Caller approval,
local-fixture exceptions, unsafe egress and malformed output contracts reject.
Known development credentials, credential-like fields and private-key/Bearer
payloads cannot enter ordinary persisted configuration. Only validated secret
references are allowed in designated HTTP credential fields. This guard is
defense in depth, not a universal detector of arbitrary unknown secrets.

### Existing frontend integration and demonstration

The existing customer Next.js application now has `/studio`; the operator
application has `/platform`. Existing root pages, onboarding, SSO, accounting and
legacy authoring remain available against Python. The customer login links to
canonical Studio. API/SSO implementation is shared through
`@servinexa/api-client`; `web/lib/api.ts` and `web/lib/sso.ts` remain compatible
re-export entry points. Operator API/SSO imports no longer reach into the customer
application. Existing shared visual/onboarding imports remain for incremental
cleanup, rather than an unnecessary frontend rewrite.

The canonical page reuses Fluent UI, locale context and React Flow. The tested
slice creates an application, visually edits messages/names and canvas positions,
validates, saves/restores a draft, configures mocks, runs the pure workflow through
durable trusted execution, displays typed results, and publishes an immutable
local version. Write simulation requires actor/input-bound confirmation. Five
canonical node types render; advanced canonical JSON remains available for
structure/policy editing not yet covered by dedicated visual forms. Mock response
JSON is under collapsed technical details, not a production integration wizard.
Canvas names/positions stay outside the executable definition and fingerprint.
Typed client projections strip template/draft metadata from strict request DTOs.
Tokens are memory-only; pagination and dirty-edit warnings preserve existing UX.

From the repository root, using its declared Node version and installed native
PostgreSQL tools:

```sh
pnpm install --frozen-lockfile
pnpm studio:local
```

The command builds the TypeScript packages/API and provisions its **own
disposable loopback PostgreSQL cluster**, API, and both Next.js servers. It prints
the `/studio` and `/platform` URLs plus explicitly synthetic development tokens.
Use the admin token in Studio; use the separate operator token in Platform.
Select the lookup template for a read or request template for confirmation.
No external provider is called. Ctrl-C stops the owned servers/cluster and removes
their named local directories; this demo is intentionally not persistent product
storage. Externally supplied database URLs are refused. Tests use the same runner,
unique Next build directories and actual API/PostgreSQL, not route mocks.

### Actual file inventory

Created:

| Area                     | Files                                                                                                                                                                                                                       |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Contracts                | `packages/contracts/src/control-plane.ts`                                                                                                                                                                                   |
| Application/HTTP         | `apps/api/src/application/control-plane.ts`, `apps/api/src/http/control-plane.ts`                                                                                                                                           |
| Infrastructure           | `apps/api/src/infrastructure/control-schema.ts`, `control-repository.ts`, `control-identity.ts`, `control-integrations.ts`, `studio-runtime.ts`                                                                             |
| Explicit local migration | `apps/api/migrations/0001_control_plane.sql`                                                                                                                                                                                |
| Shared client            | `packages/api-client/package.json`, `tsconfig.json`, `tsconfig.build.json`, `src/index.ts`, `src/control.ts`, `src/api.ts`, `src/sso.ts` (the last two reuse the existing implementation)                                   |
| Customer UI              | `web/app/studio/page.tsx`, `web/app/studio/studio.css`, `web/components/canonical-studio.tsx`, `web/components/experience-canvas.tsx`                                                                                       |
| Operator UI              | `admin-web/app/platform/page.tsx`                                                                                                                                                                                           |
| Tests/demo               | `apps/api/src/control-identity.test.ts`, `tests/control/fixture-data.ts`, `support.ts`, `local.ts`, `reference.py`, `tests/postgres/control.test.ts`, `web/playwright.studio.config.ts`, `web/e2e/canonical-studio.spec.ts` |
| Report                   | `docs/architecture/typescript-phase-4.md`                                                                                                                                                                                   |

Modified:

| Area                     | Files                                                                                                                                                                                                                                                 |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workspace/tooling        | `package.json`, `pnpm-lock.yaml`, `tsconfig.json`, `tsconfig.base.json`, `vitest.config.ts`, `vitest.postgres.config.ts`                                                                                                                              |
| Public source resolution | `packages/contracts/package.json`, `packages/runtime/package.json`                                                                                                                                                                                    |
| Existing entry points    | `packages/contracts/src/index.ts`, `apps/api/src/app.ts`                                                                                                                                                                                              |
| Frontend integration     | `web/package.json`, `admin-web/package.json`, `web/next.config.ts`, `admin-web/next.config.ts`, `web/lib/api.ts`, `web/lib/sso.ts`, `web/lib/messages-fr.ts`, `web/components/dashboard.tsx`, `admin-web/app/page.tsx`, `web/tests/operator.test.tsx` |
| Owned test runner        | `tests/postgres/run.ts`                                                                                                                                                                                                                               |

No Python implementation, existing operational schema/migration, cloud resource
or deployment script was changed for this milestone. Browser diagnostics stay
in the session artifact directory, not application source.

### Measured verification and equivalence

| Command/coverage                  | Result                                                                                                                                                                                                                |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Frozen workspace install          | Passed for all seven projects; final reproducibility check also passed with lifecycle scripts disabled.                                                                                                               |
| `pnpm verify`                     | Strict package/API/root checks, ESLint with zero warnings, and **224** unit/contract/Runtime/REST equivalence tests passed.                                                                                           |
| Both frontend `typecheck` scripts | Passed.                                                                                                                                                                                                               |
| `pnpm build:frontends`            | Both Next.js production builds passed, including `/studio` and `/platform`.                                                                                                                                           |
| Existing customer frontend suite  | **106 passed**, including legacy API, SSO-dependent operator, authoring, permissions, onboarding, credits and dirty-edit safeguards. The relocated operator SSO mock was updated to the shared package.               |
| `pnpm test:postgres`              | **110 passed**: 37 durable, 56 HTTP and 17 new control-plane tests, on an owned actual PostgreSQL cluster. **163** frozen Python durable/migration/HTTP/action tests passed.                                          |
| Final `pnpm test:control`         | All **17** control-plane tests passed after adding credential-in-static-header and credential-reference cases; **33** frozen Python API/application tests passed. These 17 overlap the full PostgreSQL run.           |
| Final `pnpm test:studio`          | **4 passed**: actual desktop/mobile read/publication and write-confirmation/French/operator-denial workflows. Draft restoration, result display, dialog keyboard focus containment and no horizontal overflow passed. |

Existing Python deprecation warnings (Starlette TestClient and Alembic
configuration) remain; they were not converted into unrelated source changes.
The browser Axe scan checks authored controls against WCAG 2 A/AA, 2.1 AA and
2.2 AA tags. It narrowly excludes only Fluent/Tabster-generated
`i[data-tabster-dummy]` hidden focus-transfer sentinels, which Axe otherwise flags
as `aria-hidden-focus`; no application control or accessibility rule is excluded.
Dialog keyboard focus containment is checked separately. Automated scans are not
a claim of complete manual accessibility certification.

| Reference behavior                                                       | TypeScript evidence                                                                                                                                                                                                           |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Python API role/status and published-draft conflicts                     | `tests/control/reference.py` directly compares six HTTP lifecycle/status outcomes with `tests/postgres/control.test.ts`; unchanged API/application suites remain runnable.                                                    |
| Tenant ownership and operator/editor/publisher separation                | Actual Fastify/PostgreSQL denial tests; new-tenant draft onboarding gate; hard production exclusion unit tests.                                                                                                               |
| Draft CAS, atomic changes, publication uniqueness and history            | Revision/base-version conflicts, immutable DB triggers, audited deletion, rollback and independent publication connections.                                                                                                   |
| Strict canonical references, bounds, numeric categories and fingerprints | Existing 194 contract/Runtime equivalence cases plus control-plane lossless integer, unsafe metadata, extra-field/coercion and canvas fingerprint tests.                                                                      |
| Durable restoration, result duplicates and confirmation                  | Actual journal restart/restoration, single-attempt mock results, actor ownership, incorrect digest/boolean denial and distinct one-use evidence renewal; unchanged 37-test durable suite covers fencing/concurrency/recovery. |
| HTTP encoding, authentication, egress, outcomes and secrets              | Unchanged 26 REST helper and 56 PostgreSQL HTTP cases; control-plane validator reuse, unsafe configuration/activation denial and static credential rejection/reference acceptance.                                            |
| Legacy frontend compatibility and canonical vertical slice               | Existing 106 frontend tests plus four browser cases using real API/PostgreSQL.                                                                                                                                                |

Equivalence is behavioral, not identical test counts or copied USSD response
documents. Deferred onboarding/accounting/provider features are not represented
as migrated by these comparisons.

### Intentional differences and limitations

Canonical APIs are separate from `/admin/api`; phone-free applications use version
zero before first publication. A local publication is immutable history, not
runtime/provider/channel activation. Validation and simulation consume canonical
schema 1.0/1.1 documents rather than legacy menu JSON. Lossless canonical strings
inside safe ordinary HTTP envelopes preserve the existing numeric codec; no
breaking numeric, timestamp, fingerprint or Runtime state representation was
introduced.

Package source resolution uses the dedicated `servinexa-source` condition for
TypeScript/Vitest. Next.js consumes built public JavaScript exports; the generic
`development` condition would incorrectly select `.ts` sources whose `.js`
re-exports Turbopack cannot resolve. Shared builds precede frontend builds and the
local runner. This is tooling behavior, not a contract change.

The PostgreSQL repository currently loads one application's
configuration/history records before slicing response pages; moving pagination
and larger history queries into SQL is a future scalability improvement.
The authoring UI is a usable local slice, not full dedicated visual forms for
every schema/policy or a finished HTTP configuration wizard. New production APIs
are not activated by the normal deployment. Existing Python backend dependencies
include root legacy APIs, OIDC exchange/verification, complete onboarding/private
documents/member invitations, AI accounting/credit reconciliation, completion
outbox/operational metrics and existing carrier transport. Python is also the
frozen test oracle and disposable schema baseline.

Production gaps remain explicit: independently verified OIDC identity and
membership/grant adapters; complete approval and document lifecycle; persistent
executor/confirmation key custody and rotation; server-owned endpoint approval,
production secret resolution, provider test permissions and trusted
reconciliation; operational rate limits/monitoring and reviewed backup/cutover
procedures. Development sandbox grants are not a production authorization model.
Secret heuristics cannot recognize arbitrary undisclosed credentials. No
exactly-once guarantee is made for external providers. Real provider execution,
payments, production credentials, live migrations and GCP deployment remain
disabled/unauthorized.

### Recommended Phase 5 (requires separate authorization)

Prioritize verified production OIDC identity, tenant membership and explicit
publisher/operator permissions, then migrate the complete onboarding/document/
invitation lifecycle without weakening approval or retention guarantees. Port
AI/credit accounting as a separate coherent lifecycle with its reservation,
unknown-usage and reconciliation tests rather than placeholder balances.

Prepare a reviewed migration/cutover plan: consolidate the additive schema
extension into operational migration history, rehearse against disposable data,
define backups/rollback and keep a single authorized dispatch worker per journal.
Review server-owned egress approval, secret/key providers and provider reconciliation
before any production HTTP activation. Preserve the current simple GCP modular
monolith deployment approach; no new microservices or mandatory PR/CI workflow
is needed. This recommendation does not authorize Phase 5, deployment, live
migration or removal of Python.
