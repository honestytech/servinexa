# Phase 5: platform completion and canonical local USSD

## Scope established from the Python reference

The Phase 4 inventory, `api/gateway.py`, `application/ussd.py`,
`infrastructure/identity.py`, `api/admin.py`, `domain/onboarding.py`,
`api/onboarding.py` and `infrastructure/onboarding.py` are the behavioral reference.

Required locally: existing tenant/application lifecycle, tenant membership-backed
OIDC identity, operator separation, onboarding profile/revision/submission/review
checks, immutable publication bindings, canonical XML-RPC sessions, durable mock
execution, request receipts and non-billing usage inspection.

Deferred: private document upload/download/retention workers and invitation delivery;
financial/AI credit reservation, provider usage reconciliation and payments;
production identity networking, secret/key custody, carrier/provider activation,
legacy menu/outbox compatibility and production cutover. Document requirements
must still gate submission/approval; missing document APIs do not justify fake
approval. Metering is not a substitute for the existing financial ledger.

USSD remains a channel adapter: seven XML-RPC string fields, ENG, 256-character
input, 16 KiB XML, 4096-character response, monotonic sequences and exact replay.
Canonical choices use numbered presentation mapped to choice IDs. Empty input
after the initial request does not restart the experience; no implicit legacy
`0` back stack is injected into business workflows. Confirmation is a channel
presentation of existing trusted actor/input-bound evidence, not a boolean.
All local carrier requests require a separate synthetic carrier credential.
Sessions reference immutable publications and exact configured mock responses;
live transport/provider execution remains disabled.

## Final outcome and migration coverage

**The scoped local milestone is complete. The canonical Studio-to-USSD mock
workflow has a TypeScript-only boot and execution path. This is not complete
legacy parity, permission to remove Python, or production readiness.**

| Python functionality / reference | Phase 5 treatment |
| --- | --- |
| `api/admin.py`: tenant/application administration, drafts and publications | Retain Phase 4 authorized canonical administration. Applications have no mandatory shortcode; channel configuration references immutable versions separately. |
| `infrastructure/identity.py`, existing frontend SSO client | Port isolated RS256/ES256 verification and code-exchange semantics behind an injected provider port. Preserve issuer/audience/signature/time/nonce checks and invited verified-email binding. Live discovery/JWKS/token networking and existing browser SSO cutover remain deferred. |
| Customer membership and tenant RBAC | Reuse `customer_members`; bind identity once under database locks, clear development token hashes, reload roles from PostgreSQL, and ignore caller JWT role/tenant claims. Add approval-gated pending invitations, tenant-admin role changes/removal, last-admin protection and audit events. Delivery remains disabled. |
| Operator administration | Retain separate operator tenant registration/directory; add operator-only onboarding inspection/review and membership inspection/invitation. An operator does not receive tenant authoring rights. |
| `domain/onboarding.py`, `api/onboarding.py`, `infrastructure/onboarding.py` | Port profile validation, revision checks, submission locks, required/unexpired document metadata gates, permitted review transitions, approval expiration clamping and atomic audit. No missing-case-as-approved shortcut. Binary document lifecycle and jurisdiction-specific production checklists remain deferred. |
| `api/gateway.py`, `application/ussd.py` | Preserve the tested XML-RPC envelope and faults, input bounds and bearer transport authentication; replace legacy menu execution with the generic Runtime adapter described below. |
| Channel configuration | Authorized local code/version binding and deterministic mock response snapshot. Bindings remain `enabled:false`, `local_active:true`; no carrier allocation or activation. |
| Usage and accounting | Add immutable, non-billing channel receipts and application usage inspection. Counts are lossless decimal strings. Financial/AI-credit ledger, reservation, pricing and provider reconciliation remain Python-backed; no synthetic financial balances or payment activation. |
| Legacy menu completion/outbox, provider integrations | Deferred rather than replicated inside the adapter. Canonical end results and journal inspection work locally; existing external delivery remains inactive. |

The new platform APIs are usable with local authenticated requests. Existing
legacy onboarding/document/accounting screens are **not** silently redirected to
partially migrated APIs. `/studio` and the canonical `/platform` directory use
Fastify; legacy root screens and browser SSO still need Python.

## Module boundaries and endpoints

`packages/contracts` owns canonical and channel/control DTOs;
`packages/runtime` remains pure and unchanged. Within the existing Fastify
modular monolith, `application/platform.ts` owns onboarding/membership policy and
`application/ussd.ts` owns channel adaptation through explicit storage,
identity, clock and Runtime ports. Neither imports PostgreSQL or Fastify.
`http` owns request schemas/XML-RPC and authorization hooks. `infrastructure`
owns PostgreSQL transactions, OIDC verification and the explicit local factory.
The existing Studio/Connect control plane, trusted execution service and journal
remain the only orchestration path. No services or redundant engines were added.

New paths are relative to `/control/api`, except the XML-RPC endpoint:

| Method and path | Authority / behavior |
| --- | --- |
| `POST /auth/exchange` | Bounded code/verifier/nonce; injected isolated OIDC provider only. Returns OIDC-disabled failure when absent, never enables a real provider by default. |
| `GET`, `PUT /platform/onboarding`; `POST /platform/onboarding/submit` | Tenant-owned inspection; admin profile/submission with revision and document checks. |
| `GET`, `POST /platform/members`; `PUT`, `DELETE /platform/members/:id` | Tenant membership inspection; admin pending invitations and role/removal operations. Authority is rechecked under locks for membership-backed administrators. |
| `GET /platform/tenants/:tenantId/onboarding`; `POST /platform/tenants/:tenantId/review` | Operator-only inspection and audited review transitions. |
| `GET`, `POST /platform/tenants/:tenantId/members` | Operator-only inspection/pending invitation; no invitation delivery or tenant editor privilege. |
| `POST /connect/apps/:appId/ussd-bindings` | Admin local binding to a validated immutable publication and exact configured mocks. Existing binding-list API includes these bindings. |
| `POST /connect/apps/:appId/ussd-simulate` | Tenant editor/admin simulated carrier turn through the same adapter. |
| `GET /connect/apps/:appId/ussd-sessions/:id` | Tenant/application-owned journal result and session inspection. |
| `GET /studio/apps/:appId/usage` | Tenant-owned non-billing counters. |
| `POST /api/v1/ussd/endpoint` | Separately verified synthetic carrier mapped to a tenant; registered only with explicitly injected local adapter/verifier. Never an unauthenticated Runtime API. |

Local OIDC verification accepts only server-configured keys, issuer, audience and
algorithms. Required identity/time claims, verified invited email and optional
verified operator-domain restriction are enforced. Tenant/role authority comes
from database membership, not token assertions. Provider exchange must enforce
PKCE/code consumption; the isolated fixture does so and checks nonce binding.
Both construction and use reject ambient production. The default demo uses
explicit development credentials, not a production OIDC integration.

Onboarding and member/audit updates reuse existing PostgreSQL tables and row
locks. Submission/under-review prevents profile editing; approval dates cannot
exceed the next document expiry/retention limit or one year. All approval and
invitation responses remain `production_allowed:false`. Required document
metadata is seeded only in disposable tests; missing documents block real API
submission, not trigger an automatic approval.

## Canonical USSD and durable behavior

The seven string fields are `SEQUENCE`, `END_OF_SESSION`, `LANGUAGE`,
`SESSION_ID`, `SERVICE_KEY`, `USSD_BODY`, `MOBILE_NUMBER`. Validation keeps ENG,
bounded digit/code/session identifiers, 256 Unicode code points of input,
16 KiB XML, fatal UTF-8 decoding, denial of DTD/entity declarations and 4096
Unicode code points of rendered output. XML is validated before parsing without
number coercion or string trimming. Separate synthetic carrier credentials are
hashed privately; a Studio token cannot authenticate as a carrier.

Menu labels are numbered and mapped back to canonical choice IDs; disabled
choices remain unavailable. String collection stays string; other scalar inputs
use the existing lossless JSON codec. Validation errors redisplay the interaction.
`1` confirms using server-issued actor/invocation/input-bound evidence;
`2` declines through the existing failure transition. Action execution uses
`TrustedExecutionService`, confirmation, stable invocation IDs, signed results
and durable fencing. Only a `ready` invocation can dispatch the deterministic
mock; pending/claimed/unknown never trigger an automatic retry.

Sessions pin immutable published definitions and configured mock responses,
even after a later publication. MSISDN and channel session identities use HMAC
pseudonyms; known credentials, Bearer/private-key/JWT-like input reject before
preparation persistence. This is defense in depth, not universal detection of
arbitrary unknown secrets.

The channel store holds a signed 64-bit PostgreSQL session advisory lock while
Runtime operations commit through independent journal transactions. Before
effects, it persists the original event/revision/request digest. Recovery
reuses that prepared turn rather than manufacturing a new turn against the
latest revision. Final wire receipt and usage row commit atomically. Exact
sequence replay returns the frozen response without advancing or metering;
changed replay and sequence conflicts fail safely.

Absolute session lifetime is at most 3600 seconds and turn count at most 256.
Replay does not extend lifetime. Expired IDs are not reopened. Caller-end closes
the channel without inventing an action outcome. Advisory-lock cleanup destroys
an unsafe connection instead of returning a leaked lock to the pool.
Actual SIGKILL after a committed trusted claim releases the channel lock; a fresh
instance with the same key recovers the expired claim as unknown, keeps one
attempt and does not redispatch. Existing authenticated late-result and trusted
reconciliation behavior remains covered by the durable execution suites.

### Explicit behavior differences and limits

* Canonical numbered choices replace legacy node/key assumptions. Empty input
  after initialization does not reset; there is no implicit `0` back stack.
  Canonical `navigation.history_return:false` remains unchanged.
* Tested decoded XML-RPC faults/HTTP status agree with Python, not byte-for-byte
  XML whitespace/serialization. Duplicate struct keys reject rather than being
  overwritten. Exotic malformed XML-RPC variants are not claimed equivalent.
* Canonical end displays only declared `interaction.data`, losslessly; it does
  not run a legacy completion webhook/outbox.
* Immutable version selection, absolute expiration, session tombstones and
  exact sequence receipts are intentional canonical safety semantics, not a
  claim of identical legacy menu-session storage.
* Schema versions 1.0/1.1, numeric codec, Runtime fingerprints and journal
  serialization are unchanged. Channel counts do not narrow 64-bit values.
* Local publication/channel/mock permission is separate from production
  onboarding/activation. There is no exactly-once external-provider claim.

## Database handling

`0002_canonical_ussd.sql` is explicit and additive: routing columns on
`connect_bindings`, a tenant/code unique index and same-application version
foreign key, `connect_ussd_sessions` for channel state/prepared turns/receipts,
and `channel_usage_receipts` for immutable non-billing metering. These are not
competing operational Runtime tables. The four Runtime journal tables, their
constraints, timestamp representation and frozen Alembic history remain intact.

`tests/control/bootstrap.sql` is a disposable fixture projection, **not a new
operational migration baseline**. PostgreSQL tests compare its required table
columns and Runtime constraints with the frozen Alembic schema. The owned local
runner applies that projection and the two explicit canonical extensions through
Node/pg, avoiding Python at boot. No schema synchronization, operational startup
migration, live database access or GCP configuration changes were performed.

## Files created and modified

Created:

| Area | Files |
| --- | --- |
| Application | `apps/api/src/application/platform.ts`, `apps/api/src/application/ussd.ts` |
| HTTP | `apps/api/src/http/platform.ts`, `apps/api/src/http/ussd.ts` |
| Infrastructure | `apps/api/src/infrastructure/platform-repository.ts`, `ussd-store.ts`, `oidc-identity.ts`, `local-platform.ts` |
| Schema/contracts | `apps/api/migrations/0002_canonical_ussd.sql`, `packages/contracts/src/ussd.ts` |
| Studio | `web/components/canonical-ussd.tsx` |
| Tests/local fixture | `apps/api/src/oidc-identity.test.ts`, `tests/control/bootstrap.sql`, `tests/control/ussd_reference.py`, `tests/postgres/platform.test.ts`, `tests/postgres/ussd.test.ts`, `tests/postgres/ussd-worker.ts` |
| Report | `docs/architecture/typescript-phase-5.md` |

Modified:

| Area | Files |
| --- | --- |
| Workspace | `package.json`, `apps/api/package.json`, `pnpm-lock.yaml` (`jose`, `fast-xml-parser`; prerequisite build before root typecheck; targeted platform script) |
| Contracts/client | `packages/contracts/src/control-plane.ts`, `packages/contracts/src/index.ts`, `packages/api-client/src/control.ts` |
| API wiring | `apps/api/src/app.ts`, `apps/api/src/application/control-plane.ts`, `apps/api/src/http/control-plane.ts` |
| Infrastructure integration | `apps/api/src/infrastructure/control-schema.ts`, `control-repository.ts`, `studio-runtime.ts` |
| Owned runners | `tests/control/fixture-data.ts`, `tests/control/support.ts`, `tests/control/local.ts`, `tests/postgres/run.ts` |
| Existing UI/regression | `web/components/canonical-studio.tsx`, `web/lib/messages-fr.ts`, `web/e2e/canonical-studio.spec.ts` |

The repository is not a Git worktree; this inventory describes implementation
files, not a generated commit diff. Existing working applications were not
renamed, removed or rewritten.

## Verification and equivalence matrix

| Gate | Measured result |
| --- | --- |
| `pnpm install --frozen-lockfile` | Passed with Node 26 / pnpm 11.21.0; no lockfile update needed. |
| `pnpm verify` | Strict package/API/root checks and ESLint passed; 226 unit/contract/Runtime/equivalence tests passed. |
| `pnpm test:postgres` | 125 TypeScript PostgreSQL tests passed: 37 durable, 56 HTTP, 17 control, 10 USSD, 5 platform. 202 frozen Python reference tests passed. |
| `pnpm test:platform` | 32 targeted PostgreSQL tests and 72 frozen Python API/application/session/onboarding tests passed, including the formatted gateway oracle. |
| `pnpm test:studio` | Four desktop/mobile browser cases passed: visual authoring/draft/validation/mock/publication/binding/customer execution/result/replay plus confirmation, French UI and operator separation. Includes existing accessibility/overflow/dialog checks. |
| `pnpm --filter ussd-menu-studio test` | 106 existing frontend regression tests passed. |
| `pnpm build:frontends` | Both existing Next.js production builds passed, including their TypeScript checks. |
| Existing Ruff on `tests/control/ussd_reference.py` | Import organization/formatting applied; check passed. Frozen implementation unchanged. |

The 32-test platform selector is a subset of the 125-test PostgreSQL gate;
Python selections overlap and must not be summed as distinct coverage.
Existing Starlette/Alembic deprecation warnings remain (nine in the full frozen
gate and three in the targeted gate), not new functional failures.

| Reference behavior | TypeScript evidence / boundary |
| --- | --- |
| Canonical contracts, transitions, signatures, serialization | Retained shared Python/TypeScript equivalence harness and existing durable/HTTP comparisons; no new codec or engine. |
| XML-RPC input/type/content/authentication/error bounds | `tests/control/ussd_reference.py` invokes the actual frozen gateway; USSD PostgreSQL test compares standard decoded fault/status cases. Canonical success is exercised against the real Fastify XML endpoint, not asserted identical to a legacy menu. |
| OIDC signatures and identity checks | RS256/ES256 tokens also decoded by Python PyJWT; TypeScript independently tests expiration/future-iat, issuer/audience, signature, nonce, PKCE fixture, operator separation, verified email and production rejection. Python time checks are disabled only for the deterministic future-clock signature oracle. |
| Tenant roles, drafts, publication conflicts | Existing control reference comparisons and PostgreSQL tests retained; cross-tenant channel/session denial added. |
| Profile/review/document gates | Frozen Python session/onboarding suites remain available and pass; TypeScript platform tests exercise CAS, lock states, required documents, allowed transitions, date clamping and audited persistence. This is mapped behavior coverage, not identical fixture/test counts or binary document parity. |
| Membership binding/concurrency | Independent PostgreSQL pools compete for one invited identity; only one binds, roles reload from DB. API tests cover approval-gated invitations, duplicate conflicts, last-admin and tenant boundaries. |
| Session replay, limits, navigation and immutable version | USSD tests cover validation, numbered choices, confirmed/declined writes, conflict/replay, timeout/turn limits and publication pinning. |
| Restart, rollback, unknown and dispatch fences | Fresh instances/independent connections, receipt-commit interruption and actual SIGKILL tests; retained separate-process durable/HTTP fencing, rollback, authenticated late results and reconciliation tests. |

## Local demonstration

With supported Node 26 and local PostgreSQL tools installed:

```sh
pnpm install --frozen-lockfile
pnpm studio:local
```

The command prints owned loopback Studio `/studio`, operator `/platform`,
XML-RPC endpoint and synthetic development credentials. Use the printed Studio
admin token, create/select an application, design the canonical experience,
configure its exact mock capability, save/validate/publish, and use the USSD
panel to bind the immutable version to a local code. Start a synthetic session,
submit collection/menu input, confirm an applicable write, inspect the result,
and replay the last request to observe unchanged execution/usage.

The panel reuses Fluent UI and the existing Studio editor/React Flow canvas;
canvas metadata stays separate from executable definitions. Browser automation
completed this flow on desktop/mobile against Fastify and an owned disposable
PostgreSQL cluster. Local boot and request execution do not invoke Python.
Stop the foreground runner with Ctrl-C; owned servers and named fixture
resources are cleaned up. Data is disposable, not a persistent deployment.

## Remaining dependencies, security gaps and next milestone

**Local readiness: GO** for canonical design/publication, local USSD sessions,
confirmed deterministic mocks, result inspection and non-billing usage through
TypeScript. **NO-GO** for production, full legacy replacement or Python removal.

Python remains necessary for frozen equivalence suites/Alembic schema oracle,
legacy root frontend APIs/SSO, private document lifecycle, invitation delivery,
financial/AI-credit management, legacy outbox and uncut-over carrier/provider
paths. Migrated profile/membership services do not imply complete onboarding UI
or production identity migration.

Production gaps include live OIDC discovery/key rotation/token exchange and
browser cutover; private document custody, retention and approved jurisdiction
rules; invitation delivery/acceptance; durable HMAC/signing-key custody and
rotation; production secret management; deployed egress controls/provider
allowlists and reconciliation; carrier authentication, session retention and
operational abuse/rate controls; billing/ledger parity and reviewed migration/
cutover procedures. Unknown outcomes remain explicit and require trusted
resolution; no production reconciliation operation was activated here.

The recommended next milestone is **identity/onboarding and operational cutover
readiness**, separately authorized: complete private document and invitation
lifecycle plus browser OIDC integration, establish production key/secret/egress
and reconciliation protections, and agree financial-ledger migration/equivalence
scope before enabling providers. Validate reviewed schema/cutover/rollback
procedures and essential legacy parity before considering Python removal.
No deployment, live migration, telecom/business-provider activation, payment
activation or Python removal occurred in Phase 5.
