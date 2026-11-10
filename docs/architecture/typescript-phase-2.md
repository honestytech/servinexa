# TypeScript migration: Phase 2

This guide records Phase 2 scope and validation. The separately authorized
[Phase 3 report](typescript-phase-3.md) now covers the local secure HTTP connector
port. The Phase 2 statements about unported HTTP execution are historical;
production activation and operational cutover remain unauthorized.

## Result and scope

Durable execution, trusted development authorization, confirmation and recovery
are implemented locally in the existing modular monolith. PostgreSQL is accessed
through Drizzle ORM and `pg`, using the existing Alembic schema. Python remains
an unchanged behavioral reference and the backend serving the existing portals.

No live database was accessed or migrated, no production worker or Runtime
route was enabled, and no deployment configuration or GCP resource was changed.
HTTP connectors, channel adapters, production identity and migration cutover
remain outside this authorization. The Fastify application still exposes only
its existing health route.

## Files and module boundaries

Created:

| Location | Files and responsibility |
| --- | --- |
| `apps/api/src/application/` | `authorization.ts`: verified principal, grant, proof and logging ports; `journal.ts`: persistence transaction ports and row types; `execution.ts`: trusted orchestration |
| `apps/api/src/infrastructure/` | `schema.ts`: existing PostgreSQL declarations; `postgres-journal.ts`: transactions, locks and revision updates; `development-auth.ts`: development verifier, crypto proofs, clock and identifiers; `mock-executor.ts`: deterministic fixtures |
| `tests/postgres/` | `run.ts`: owned cluster lifecycle; `support.ts`: guarded schema fixtures; `reference.py`: frozen Python oracle; `scenarios.json`: shared scenarios; `parity.ts`: TypeScript oracle; `worker.ts`: independent-process fixture worker; `execution.test.ts`: equivalence and PostgreSQL integration tests |
| Root | `vitest.postgres.config.ts` |
| Documentation | This guide |

Modified: root `package.json`, `pnpm-lock.yaml`, `tsconfig.json`,
`eslint.config.js`, `apps/api/package.json`, `README.md`, `docs/README.md`,
`docs/architecture/typescript-phase-1.md` and `.github/copilot-instructions.md`.
Generated dependencies and build outputs are not source deliverables.

```text
packages/contracts          infrastructure-independent canonical contracts/codec
packages/runtime            unchanged pure deterministic transition engine
apps/api/src/application    trusted durable Runtime application module
apps/api/src/infrastructure PostgreSQL and development-only adapters
apps/api/src/app.ts          unchanged health-only Fastify composition boundary
web                         unchanged existing Studio/customer application
admin-web                   unchanged existing operator application
ussd_app                    unchanged Python implementation/reference
tests/equivalence           Phase 1 contracts/Runtime reference harness
tests/postgres              Phase 2 durable/security reference harness
```

The application layer imports only contracts, Runtime and its own ports.
ESLint enforces this boundary. It does not import Drizzle, `pg`, Node crypto,
Fastify or GCP. Infrastructure implements the injected journal, identity and
proof interfaces. Clock, identifier source, result key, capability catalog and
logger are also injected. No extra package, service or workflow engine was added.
Future Studio and Connect services remain internal modules; Network is outside
the MVP.

## Database baseline

Drizzle maps the existing four tables:

| Table | Preserved contents |
| --- | --- |
| `runtime_conversations` | Tenant/actor ownership, execution identity, canonical definition and digest, pinned catalog, serialized state, revision and timestamps |
| `runtime_invocations` | Stable invocation/idempotency keys, pinned request/digest, lifecycle, attempt count, claim digest/owner/lease, confirmation/authorization, dispatch fence/integration digest, result/receipts and recovery error |
| `runtime_confirmations` | Invocation/tenant/actor-bound request digest, creation/expiry and consumption |
| `runtime_turns` | Conversation/turn identity, actor-bound input digest, outcome, committed revision and creation time |

Alembic revisions `0004_durable_invocations` and `0005_http_dispatch_fence`
remain authoritative and unchanged. **No new migration is necessary.** Tests
upgrade the original migration history in uniquely named disposable schemas
and compare column types, nullability, defaults, relevant named constraints and
dispatch indexes against Drizzle declarations.

Epoch timestamps remain PostgreSQL `double precision` seconds. Serialized
documents remain `text`, not JSONB. Existing primary keys, tenant foreign keys,
unique keys and the one-attempt check are retained. The `customers` declaration
is a reference-only key projection, not a replacement schema for that table.
Never use it for automatic schema generation or synchronization.

The adapter takes an explicitly supplied Pool; it neither reads an operational
database URL nor initializes schemas. No `drizzle-kit push`, schema-generation
configuration or competing journal tables were introduced.

## Trusted authorization and confirmation

`DevelopmentAuthenticator` independently verifies supplied credentials against
private SHA-256 credential digests, checks role and expiration, and returns
immutable tenant/actor/grant snapshots. Fixtures support revocation; they are
not production SSO, IAM or channel authentication.

Customer operations require the verified actor to own the tenant conversation.
Executor and reconciler operations require their own independently verified
roles and matching tenant. Grants match exact capability, contract version,
permission and risk, plus configured resource-field ownership. Claim and
dispatch recheck customer authority and the current capability digest.

A signature proves only result integrity under the development result key.
It does not grant customer authorization or replace a claim. Result submission
also checks the authenticated executor, tenant, claim owner/token, correlated
invocation and input/capability digests, output contract and symbolic error code.
Terminal duplicates still undergo signature verification.

Confirmation evidence binds tenant, actor, conversation and the complete request
except its `confirmed` flag. This includes invocation/capability identity,
inputs, policy and execution context. The supplied input digest must match.
Expiration is 1-300 integer seconds, default 120. Evidence is single-use:
consumption and the confirming state transition commit in the same transaction.
Consumed evidence is rechecked at claim and dispatch, including expiration.
Changed inputs/context invalidate it; it cannot transfer to another invocation
or actor. Fresh evidence can renew an expired confirmation before execution.

An ordinary `confirmed: true` event is rejected. An authenticated customer may
decline with `false`; this records `failed`/`DECLINED` with zero attempts.
The positive confirmation method is an internal trusted application boundary,
not evidence that a production customer performed a reviewed confirmation UX.

## Lifecycle, concurrency and recovery

The durable lifecycle distinguishes `awaiting_authorization`,
`awaiting_confirmation`, `ready`, `claimed`, `succeeded`, `failed` and `unknown`.
State and new invocation intent are committed atomically. The committed `ready`
row is the transactional outbox equivalent; no external queue is required.

Each conversation transaction takes PostgreSQL's transaction-scoped advisory
lock and locks rows in conversation/invocation/confirmation order. Isolation is
READ COMMITTED, with revision compare-and-swap and existing uniqueness
constraints. The advisory key is the signed big-endian first eight SHA-256 bytes
of `canonical:<conversation-id>`. It stays `bigint` and is sent as a decimal
string cast to PostgreSQL `bigint`, never narrowed to JavaScript Number.

Stable invocation identity binds execution, definition, node, ordinal,
capability and inputs. Its idempotency key is identical. Duplicate conversation
creation or turns do not commit additional operations. Duplicate turns bind
actor, event and submitted revision, and return the current conversation view,
as Python does. Successful saves retain Python's revision increments.

Claims consume the single allowed attempt. The one-use dispatch fence commits
only after rechecking authority, lease, exact pinned request and confirmation.
It can be previewed without consumption. A committed fence suppresses later
local dispatch authorizations; it is not a proof of external execution.

Accepted outcomes, state and bounded duplicate receipts commit together.
Receipts are limited to 32 per invocation. A changed terminal result or a
cross-session/stale result cannot partially commit. Intermediate `pending`
receipts do not make `unknown` safe to redispatch.

Restart reads durable state and claims. Lease expiry alone does not invent
failure: explicit trusted recovery marks expired claims `unknown` with
`LEASE_EXPIRED`. Lost mock responses and post-operation result-commit failures
also become unknown when persistence is available. If recovery persistence
fails, the committed claim remains recoverable rather than being repeated.
Unknown/non-idempotent operations are never automatically retried.

An authenticated claimed late result can settle an outcome even after lease
expiry or customer revocation. Customer authority is deliberately not rechecked
for this accounting path; executor identity/grants, tenant, claim and result
validation still are. A trusted reconciler can settle unknown outcomes, but
must obtain trustworthy provider evidence outside this development fixture.

These are local transaction/fencing guarantees, **not exactly-once external
execution**. No operational dispatch loop was added.

## Python-to-TypeScript coverage matrix

Shared scenarios execute the unchanged Python service and the TypeScript service
against separate schemas in one owned disposable PostgreSQL cluster. Injected
clocks and identifier sequences make full outcome/error/claim traces, execution
counts and normalized snapshots of all four durable tables comparable.

References below are functions in `tests/test_durable_execution.py`, unless
otherwise indicated. TypeScript scenarios are in `tests/postgres/scenarios.json`;
additional tests are in `tests/postgres/execution.test.ts`.

| Python reference behavior | TypeScript evidence |
| --- | --- |
| `test_durable_restart_and_terminal_duplicate_receipts` | Shared read/restart/fence/duplicate scenario; independent-process duplicate results |
| `test_repeated_turn_does_not_commit_another_invocation`, `test_concurrent_turns_commit_once_and_require_revision` | Shared current-view replay/stale revision scenario; four processes creating the same conversation and committing the same turn |
| `test_tenant_and_actor_ownership_precede_reads_or_transitions` | Shared tenant/actor isolation before reads/transitions |
| `test_unauthorized_owner_and_resource_cannot_execute` | Shared denied-owner and resource-scoped grant scenarios |
| `test_signed_receipt_is_not_authorization_or_execution_claim` | Shared role/claim rejection scenario; wrong executor/expired authentication tests |
| `test_confirmation_is_bound_expiring_single_use_and_required`, `test_confirmation_cannot_transfer_between_invocations_or_actors` | Shared confirmation expiry/replay/renewal and transfer rejection scenarios |
| `test_modified_pending_payload_invalidates_evidence` | Direct persisted payload mutation rejects evidence without consumption |
| `test_lost_response_and_expired_claim_recover_without_retry` | Shared lost-response and expired-claim/restart scenarios; SIGKILL after committed claim; late result without recovery |
| `test_invalid_outputs_and_signature_are_atomic_and_stale_receipts_reject` | Shared invalid outputs/signatures/terminal replacement scenario; cross-session and receipt-bound tests |
| `test_transaction_failure_rolls_back_state_and_dispatch_intent` | Injected write failure; SIGKILL during uncommitted state/intent writes |
| `test_confirmation_consumption_and_result_commit_roll_back_together` | Injected confirmation/result persistence failures with unchanged snapshots |
| `test_authority_and_catalog_are_rechecked_after_confirmation`, `test_changed_capability_and_risk_mismatch_cannot_dispatch` | Changed grants/catalog/risk and expired confirmation at claim/dispatch |
| `test_expired_authentication_and_wrong_claim_owner_are_rejected` | Independently replaced expired/wrong-worker principals and exact version/risk rejection |
| `test_customer_decline_cancels_without_execution` | Shared decline/failure/zero-attempt/restart scenario |
| `test_intermediate_receipts_survive_progress_without_duplicate_commits`, `test_explicit_failure_unknown_and_cross_session_results` | Shared failure and sticky-unknown/intermediate receipt scenarios; cross-session rejection |
| `test_executor_exception_is_redacted_and_never_retried`, `test_secrets_and_credentials_never_enter_workflow_storage` | Shared credential rejection; sensitive schema names/provider exceptions/driver errors redacted; post-operation commit failure becomes unknown |
| `test_schema10_remains_durable_without_actions` | Shared schema 1.0 durable fixture; unchanged Phase 1 contracts/Runtime harness for 1.0 and 1.1 |
| `test_sqlite_serialization_concurrency` | Stronger PostgreSQL evidence: independent Node connections/processes for competing claims, fences and results, with observed advisory-lock waits |
| `tests/test_invocation_migration.py::test_additive_upgrade_schema_parity_and_empty_local_downgrade` | Actual Alembic/Drizzle baseline comparison; unchanged Python SQLite/PostgreSQL migration tests |
| Additional hash/lock compatibility | Full shared digests/signatures/receipts; signed 64-bit lock oracle; original Python lock blocks a separate Node process |

## Validation results and reproduction

| Check | Result |
| --- | --- |
| `pnpm install --frozen-lockfile` | Passed; lockfile unchanged |
| `pnpm verify` | Strict TypeScript and ESLint passed; 195 contract/Runtime/API tests passed |
| `pnpm test:postgres` | 37 TypeScript tests passed: 18 shared scenarios plus 19 focused tests |
| Frozen Python durable/migration suites, run by the PostgreSQL runner | 51 passed, no skips; eight pre-existing Alembic `path_separator` deprecation warnings |
| Ruff check/format for the new Python oracle | Passed |
| Packages and API build, run by `test:postgres` | Passed |
| `pnpm build:frontends` | Existing Studio and operator Next.js builds passed, including their TypeScript checks |

Run from the repository with the pinned Node/pnpm toolchain, the existing Python
virtualenv and native `initdb`/`pg_ctl` on PATH. `pnpm verify` remains the
database-independent Phase 1 regression command; `pnpm test:postgres` is required
for Phase 2.

The database runner refuses an externally supplied test URL. It provisions a
new loopback-only cluster, fixture role/database and guarded per-test schemas.
Independent processes use compiled application modules and separate connections;
tests observe PostgreSQL advisory waits before releasing the blocker. Both
uncommitted-transaction and committed-claim processes are deliberately killed
and restored from a fresh process. The completed run stopped the owned cluster
and removed its exact named temporary directory.

## Representation differences and remaining limitations

No intentional canonical contract, digest, signature, lifecycle or authorization
weakening is accepted. Lossless canonical state/request/result serialization and
signed 64-bit locks retain Phase 1 compatibility. Non-hashed catalog, turn and
receipt text uses canonical spacing/key ordering rather than Python's legacy
JSON formatting; normalized values and hashed fields match.

The typed service accepts `null`/`undefined` for absent optional confirmation
evidence, matching Python `None`. Explicit null expiration is invalid, rather
than silently taking a default. The supplied default Node clock has millisecond
resolution; epoch-double representation, duration bounds and injected-clock
behavior are preserved.

Mock implementation selection uses trusted dependency injection and a checked
`deterministic_mock` discriminator rather than Python's exact-class check.
Mock fixture status/output/error configuration is validated earlier, at
construction. Neither change enables tenant-supplied executable code.
TypeScript persistence is PostgreSQL-only; Python's SQLite support remains intact.

Production identity, shared revocation/grant administration, reviewed customer
confirmation UX, production executor/reconciler identities and key rotation
remain prerequisites. Development credential maps and result keys are
process-local fixtures, not production trust roots.

Credential-like state detection is heuristic, not universal DLP or encryption.
Business state and claims must not be logged wholesale; only redacted summaries
and symbolic service errors are appropriate. Host-level protection, encryption,
retention and operational audit policy still need production design.

The dispatch fence accepts a trusted caller's integration fingerprint; it does
not enforce endpoint/method/secret/egress policy or prove provider side effects.
No live HTTP execution, production secret provider, scheduler, API wiring or
operational cutover is implemented. Never run Python and TypeScript workers
against the same operational journal.

## Recommended Phase 3

Proceed, after separate authorization, with the **non-production TypeScript
secure HTTP connector foundation** through these trusted claims and fences.
Use the existing Python REST/secure-connector implementation as the reference;
reuse its authentication and parameter/body/response mappings rather than
creating a parallel integration model.

Preserve approved HTTPS endpoint/method configuration, fixed-address transport
and deployment-appropriate egress controls, tenant-scoped secret references,
bounded/cancellable I/O, output validation, explicit provider idempotency and
unknown-outcome/reconciliation behavior. Test with owned mock servers and
PostgreSQL. This journal is ready for that scoped port, **not for production
HTTP activation**: identity, secret management, egress governance, provider
contracts and operational cutover remain separately reviewed prerequisites.
